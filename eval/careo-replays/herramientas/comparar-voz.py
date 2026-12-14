"""Evaluación de transcripción sin red. La coincidencia de palabras NO mide la verdad."""
import re
import sys
import json
import unicodedata
from pathlib import Path
from statistics import median, quantiles
from collections import Counter


def words(s):
    s = unicodedata.normalize("NFKD", s.casefold())
    return re.findall(r"\w+", "".join(c for c in s if not unicodedata.combining(c)))


def grams(tokens, size=4):
    return [tuple(tokens[i:i + size]) for i in range(len(tokens) - size + 1)]


def events(p):
    return [json.loads(s) for s in p.read_text(encoding="utf8").splitlines() if s.strip()]


def quant(xs):
    return [round(median(xs), 2), round(quantiles(xs, n=10, method="inclusive")[8], 2)] if len(xs) > 1 else []


def times(rows):
    # Look up phrases once, not once per interim update. A final is appended,
    # whereas an interim replaces the unfinished part of the same turn.
    first, ready, final = {}, {}, {}
    prefix = []
    for e in rows:
        if e["type"] not in ("interim", "final"):
            continue
        full = e["text"]
        now = e["elapsed"]
        boundary = list(re.finditer(r"[.!?]+(?=\s+(?:\S+\s+){3}\S+)", full))
        partial = full[:boundary[-1].end()] if boundary else ""
        for g in grams(prefix[-3:] + words(full)):
            first.setdefault(g, now)
        if e["type"] == "final":
            prefix += words(full)
            for g in grams(prefix):
                ready.setdefault(g, now)
                final.setdefault(g, now)
        else:
            for g in grams(prefix[-3:] + words(partial)):
                ready.setdefault(g, now)
    return first, ready, final, prefix


def matched(a, b):
    # Contiguous 4-grams that occur only once in each finalized transcript.
    ca, cb = Counter(grams(a[3])), Counter(grams(b[3]))
    keys = [g for g in ca if ca[g] == cb[g] == 1]
    if not keys:
        raise ValueError("No hay texto común para medir")
    return [dict(first=[x[0][g] for g in keys], ready=[x[1][g] for g in keys],
                 final=[x[2][g] for g in keys]) for x in (a, b)]


def captions(source, track):
    path = source / "evals/transcripciones" / (track + ".txt")
    return words(" ".join(re.sub(r"^\[.*?\] ", "", l) for l in path.read_text(encoding="utf8").splitlines() if l.startswith("[")))


def reference(source, track, text):
    # Lexical signal only: the speaker may be wrong or the reference subtitles inexact.
    refs = json.loads((source / "evals/referencias" / (track + ".json")).read_text(encoding="utf8"))["afirmaciones"]
    tokens = set(grams(text))
    usable = [x for x in refs if x["etiquetable"] and len(words(x["frase"])) >= 4]
    n = sum(any(g in tokens for g in grams(words(x["frase"]))) for x in usable)
    return [n, len(usable)]


def main(source, captures, recordings):
    summary = {}
    names = {"sanchez": "sanchez-2", "feijoo": "feijoo-1"}
    for name, track in names.items():
        cap = events(captures / (name + "-capture.jsonl"))
        google = words(" ".join(e["text"] for e in cap if e.get("kind") == "final"))
        vox = words("".join(e["texto"] for e in events(source / f"evals/oido/{track}.oido-2400.jsonl")))
        ref = set(grams(captions(source, track)))
        summary[track] = {}
        for label, tokens in [("Gemini", google), ("Voxtral", vox)]:
            common = ref & set(grams(tokens))
            summary[track][label] = dict(subtitle_overlap=[len(common), len(ref)],
                                          claim_overlap=reference(source, track, tokens))
    combined = {arm: dict(ready=[], final=[], earlier=[], lag=[]) for arm in ("auto", "hybrid")}
    for p in sorted(recordings.glob("*.jsonl")):
        rows = events(p)
        if not rows or rows[-1]["type"] != "finished" or any(r["type"] in ("error", "close", "no-final") for r in rows):
            raise ValueError(f"Grabación incompleta: {p.name}")
        summary[p.stem] = {}
        base, mod = [times([e for e in rows if e["arm"] == arm]) for arm in combined]
        both = matched(base, mod)
        ref = set(grams(captions(source, names[p.name.split("-")[0]])))
        for arm, tx, timings in zip(combined, [base, mod], both):
            local = dict(ready=[], final=[], earlier=[], lag=[])
            for heard, ready, end, auto_ready in zip(timings["first"], timings["ready"], timings["final"], both[0]["ready"]):
                local["ready"].append(ready-heard)
                local["final"].append(end-heard)
                local["earlier"].append(auto_ready-ready)
                local["lag"].append(ready-auto_ready)
            for k in local:
                combined[arm][k].extend(local[k])
            summary[p.stem][arm] = dict(phrases=len(timings["first"]), words=len(tx[3]),
                final_events=sum(e["type"]=="final" and e["arm"]==arm for e in rows),
                subtitle_matches=len(ref & set(grams(tx[3]))),
                seconds_to_final=quant(local["final"]), seconds_to_complete=quant(local["ready"]),
                faster_by=quant(local["earlier"]))
    for arm, value in combined.items():
        summary[arm] = dict(n=len(value["final"]), seconds_to_final=quant(value["final"]),
                            seconds_to_complete=quant(value["ready"]), faster_by=quant(value["earlier"]),
                            sooner_by_1s=sum(x>=1 for x in value["earlier"]), later_by_1s=sum(x>=1 for x in value["lag"]))
    print(json.dumps(summary, ensure_ascii=False, indent=1))
    (recordings / "voz.json").write_text(json.dumps(summary, indent=1), encoding="utf8")


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
