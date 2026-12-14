"""Puntúa dos series ya guardadas, sin red ni búsquedas. Mantiene Careo en solo lectura."""
import json
import statistics as st
import subprocess
import sys
from collections import Counter
from pathlib import Path

SETS = {"sanchez": "sanchez-2", "feijoo": "feijoo-1"}


def read(path):
    return [json.loads(line) for line in path.read_text(encoding="utf8").splitlines() if line.strip()]


def active(row):
    return [p for p in row["picks"] if p["score"] >= (.35 if p.get("kind") in ("cifra", "ley") else .55)]


def stats(rows):
    audio = [r for r in rows if r["set"] in SETS]
    times = [r["ms"] for r in audio]
    labels = [r for r in rows if r["set"] == "detector"]
    controls = Counter(("tp" if r["expected"] else "fp") if active(r)
                       else ("fn" if r["expected"] else "tn") for r in labels)
    pairs = [r for r in rows if r["set"] == "pairs"]
    # Session checks repeatOf before the auto-verification threshold. A repeat
    # can correctly have a low priority for a fresh search.
    repeats = Counter(("tp" if r["repeated"] else "fp") if any(p["repeat"] >= .8 for p in r["picks"])
                      else ("fn" if r["repeated"] else "tn") for r in pairs)
    return dict(calls=len(audio), positive=sum(bool(active(r)) for r in audio),
                ms50=st.median(times), ms90=round(st.quantiles(times, n=10, method="inclusive")[8], 1),
                usd=sum(r["usd"] for r in audio), total_usd=sum(r["usd"] for r in rows),
                retries=sum(r["attempt"] for r in rows), controls=dict(controls), repeat=dict(repeats))


def careo_score(base, path, source, rows):
    path.mkdir(exist_ok=True)
    cmd = [sys.executable, "-B", "-X", "utf8", str(Path(__file__).with_name("careo.py")),
           "--careo", str(source), "--salida", str(path)]
    duration = 0
    for name in SETS:
        capture = read(base / (name + "-capture.jsonl"))
        duration += next(e["audioSeconds"] for e in capture if e["type"] == "finished")
        events = [e for e in capture if e["type"] == "transcript"]
        offset = events[0]["media"] - events[0]["elapsed"]
        for r in rows:
            if r["set"] != name:
                continue
            for i, p in enumerate(active(r)):
                at = r["at"] + r["ms"] / 1000
                events.append(dict(type="claim", elapsed=at, media=at + offset,
                                   claim=dict(id=f"{r['index']}-{i}", quote=p["quote"],
                                              status="candidate", timings={"detectMs": r["ms"]})))
        dest = path / (name + "-in.jsonl")
        dest.write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in events), encoding="utf8")
        cmd.extend(["--" + name, str(dest)])
    subprocess.run(cmd, check=True, stdout=subprocess.DEVNULL)
    result = json.loads((path / "resumen.json").read_text(encoding="utf8"))
    sys.path.insert(0, str(source))
    from evals.puntuar import puntuar
    details = {}
    for track in SETS.values():
        rep = puntuar(track, path / (track + ".jsonl"))
        miss = [e["n"] for e in rep["filas"] if e["veredicto"] in ("respaldado", "contradicho") and not e["detectada"]]
        noise = [e["n"] for e in rep["filas"] if e["veredicto"] == "no_comprobable" and e["detectada"]]
        details[track] = dict(detected=result[track]["detectadas_etiquetables"], missed=miss, noise=noise)
    return details, duration


def main(base, out, source):
    sys.dont_write_bytecode = True
    jev, flash = [read(out / (name + ".jsonl")) for name in ("jev", "flash")]
    if len(jev) != len(flash) or not jev or sum(r["set"] == "pairs" for r in flash) != 12:
        raise SystemExit("Faltan muestras. No se puntúa una pasada incompleta.")
    for i, (j, f) in enumerate(zip(jev, flash)):
        if (j["index"] != i or f["index"] != i or j["hash"] != f["hash"] or
                any(j[k] != f[k] for k in ("input", "set", "at")) or
                not j["model"].startswith("typesafe/jev-1.14") or not f["model"].startswith("gemini-3.5-flash-lite")):
            raise SystemExit(f"Comparación no emparejada en {i}")
    # Conservative simulation: only skip Flash for a very clear negative, never issue a verdict from Jev.
    cascade, parallel, fallback = [], [], []
    for j, f in zip(jev, flash):
        ask = any(p["score"] >= .10 for p in j["picks"])
        cascade.append(dict(f, picks=f["picks"] if ask else [], ms=j["ms"] + (f["ms"] if ask else 0),
                            usd=j["usd"] + (f["usd"] if ask else 0), attempt=j["attempt"] + (f["attempt"] if ask else 0)))
        # Keep the normal detector. If it passed over a sentence entirely, a literal
        # nomination from Jev could be reviewed, but is never a verdict on that claim.
        selected = {p["quote"] for p in active(f)}
        extra = [p for p in active(j) if p["quote"] not in selected]
        parallel.append(dict(f, picks=f["picks"] + extra, ms=max(j["ms"], f["ms"]),
                             usd=j["usd"] + f["usd"], attempt=j["attempt"] + f["attempt"]))
        fallback.append(dict(parallel[-1], picks=f["picks"]) if selected else parallel[-1])
    results = {}
    for name, rows in [("jev", jev), ("flash", flash), ("serie_simulada", cascade),
                       ("paralelo_simulado", parallel), ("rescate_simulado", fallback)]:
        report = stats(rows)
        report["nominations"] = sum(len(active(r)) for r in rows if r["set"] in SETS)
        report["careo"], duration = careo_score(base, out / name, source, rows)
        report["usd_h"] = report["usd"] * 3600 / duration
        results[name] = report
        print(name, json.dumps(report))
    (out / "comparativa.json").write_text(json.dumps(results, indent=2), encoding="utf8")


if __name__ == "__main__":
    main(*map(Path, sys.argv[1:]))
