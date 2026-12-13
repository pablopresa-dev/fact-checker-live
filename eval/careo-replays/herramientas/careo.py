"""Adapta capturas en directo al formato de Careo y las puntúa con `evals.puntuar`.

Una captura es el JSONL que escriben `replay-audio.mts` (audio a 1x) o `npm run eval:replay` (transcripción grabada):
eventos `transcript`, `claim`, `notice` y `finished` con `elapsed` (segundos desde el inicio) y `media` (segundo del
audio del pódcast).

    python eval/careo-replays/herramientas/careo.py --careo <copia de Careo en cfdfd79> \
        --sanchez <captura sanchez> --feijoo <captura feijoo> --salida <carpeta> [--tiempos escucha|bloque] [--detalles]

`--tiempos` decide en qué segundo de la referencia (YouTube) se dijo cada cita:
- `bloque` (el de las pasadas del 11-12-2026): segundo de llegada del fragmento definitivo que la contiene, ajustado a
  los subtítulos solo si casan al 85 %. Con fragmentos definitivos de varios minutos sitúa citas hasta 90 s tarde.
- `escucha` (por defecto): primer evento de transcripción, provisional o definitivo, que ya contiene la cita, ajustado
  a la ventana de subtítulos que mejor casa en los 120 s anteriores. La transcripción provisional va por detrás del
  audio (hasta 80 s en intervenciones largas), así que la cita se dijo antes, nunca después.
"""

import argparse
import html
import json
import re
import sys
import unicodedata
from collections import Counter
from pathlib import Path
from statistics import median, quantiles

TRAMOS = {"sanchez": ("sanchez-2", 2581), "feijoo": ("feijoo-1", 1919)}


def norm_words(text: str) -> list[str]:
    text = unicodedata.normalize("NFKD", text.lower())
    text = "".join(c for c in text if not unicodedata.combining(c))
    return re.findall(r"\w+", text)


def contains(words: list[str], text: list[str], share: float = 0.85) -> bool:
    """Whether most of the quote's words appear together (in a window a bit longer than the quote) in the text."""
    ws = [w for w in words if len(w) > 2]
    if not ws:
        return False
    need = share * len(ws)
    span = int(len(words) * 1.5) + 2
    starts = {w for w in ws[:3]}
    for i, w in enumerate(text):
        if w in starts:
            window = set(text[i:i + span])
            if sum(q in window for q in ws) >= need:
                return True
    return False


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--careo", required=True, type=Path)
    ap.add_argument("--sanchez", type=Path)
    ap.add_argument("--feijoo", type=Path)
    ap.add_argument("--salida", required=True, type=Path)
    ap.add_argument("--tiempos", choices=("escucha", "bloque"), default="escucha")
    ap.add_argument("--detalles", action="store_true")
    args = ap.parse_args()
    sys.path.insert(0, str(args.careo))
    from evals.puntuar import casan, entrevista, palabras, pesos, puntuar
    from evals.referencias import segundos, tramos

    args.salida.mkdir(parents=True, exist_ok=True)
    resumen = {}
    for name in ("sanchez", "feijoo"):
        captura = getattr(args, name)
        if not captura:
            continue
        tramo, offset = TRAMOS[name]
        data = []
        for line in captura.read_text(encoding="utf-8").splitlines():
            try:
                data.append(json.loads(line))
            except json.JSONDecodeError:
                continue
        careo_start = segundos(tramos()[tramo]["inicio"])
        captions = []
        for line in (args.careo / f"evals/transcripciones/{tramo}.txt").read_text(encoding="utf-8").splitlines():
            m = re.match(r"^\[(\d{2}:\d{2}:\d{2})\]\s*(.+)", line)
            if m:
                captions.append((segundos(m[1]) - careo_start, m[2]))
        windows = [(t, " ".join(text for _, text in captions[i:i + 5])) for i, (t, _) in enumerate(captions)]
        weights = pesos(entrevista(tramo))
        transcripts = [(e["media"] - offset, norm_words(e["text"])) for e in data if e["type"] == "transcript"]
        seq_to_media = {e["seq"]: e["media"] for e in data if e["type"] == "transcript" and e.get("kind") == "final"}

        def heard_at(quote: str, fallback: float) -> float:
            """Primer momento en que la transcripción (provisional o definitiva) ya contenía la cita."""
            words = norm_words(quote)
            return next((t for t, ws in transcripts if contains(words, ws)), fallback)

        def when_said(claim: dict, event: dict) -> float:
            quote = claim["quote"]
            if args.tiempos == "bloque":
                media = seq_to_media.get(claim["segSeq"])
                t = (media - offset) if media is not None else (
                    event["media"] - offset - (claim["timings"].get("queueMs", 0) + claim["timings"].get("detectMs", 0)) / 1000)
                if len(palabras(quote)) < 5:
                    return max(0, t)
                score, at = max(((casan(quote, content, weights), start) for start, content in windows if abs(start - t) < 110),
                                key=lambda r: (r[0], -abs(r[1] - t)), default=(0, t))
                return max(0, at if score >= .85 else t)
            t = heard_at(quote, event["media"] - offset)
            if len(palabras(quote)) < 3:
                return max(0, t)
            score, at = max(((casan(quote, content, weights), start) for start, content in windows if t - 120 <= start <= t + 10),
                            key=lambda r: (r[0], -abs(r[1] - t)), default=(0, t))
            return max(0, at if score >= .7 else t)

        ids, first, last, checking = {}, {}, {}, {}
        delays, heard_to_card = [], []
        results = []
        repeats_seen: dict[str, int] = {}
        repeat_ids: dict[str, list[tuple[int, str]]] = {}
        carded: set[int] = set()
        for e in data:
            if e["type"] != "claim":
                continue
            c = e["claim"]
            key = c["id"]
            n = ids.setdefault(key, len(ids) + 1)
            last[n] = e
            if n not in first:
                first[n] = e
                first[n]["quote_time"] = when_said(c, e)
                first[n]["heard"] = heard_at(c["quote"], e["media"] - offset)
                results.append(dict(tipo="hallazgo", hallazgo=n, texto=c["quote"], inicio=first[n]["quote_time"]))
            # A repeat of a claim already detected is a new detection shown on the same card, not checked again.
            for r in c.get("repeats", [])[repeats_seen.get(key, 0):]:
                m = len(ids) + 1
                ids[f"{key}#r{m}"] = m
                repeat_ids.setdefault(key, []).append((m, r["quote"]))
                results.append(dict(tipo="hallazgo", hallazgo=m, texto=r["quote"], inicio=when_said({**c, "quote": r["quote"]}, e)))
            repeats_seen[key] = len(c.get("repeats", []))
            if c["status"] == "checking":
                checking.setdefault(n, e["elapsed"])
            if c["status"] != "done":
                continue
            label = {"en_parte": "respaldado_en_parte", "sin_datos": "sin_evidencia"}.get(c["label"], c["label"])
            links = "".join('<a href="' + html.escape(s["url"], quote=True) + '"></a>' for s in c["sources"])
            if n not in carded:
                carded.add(n)
                if n in checking:
                    delays.append(e["elapsed"] - checking[n])
                heard_to_card.append(e["media"] - offset - first[n]["heard"])
                results.append(dict(tipo="tarjeta", clave=key, hallazgo=n, etiqueta=label, resumen=c["quote"], html=links))
            # The card shows each repeat under the same verdict.
            for m, quote in repeat_ids.get(key, []):
                if m not in carded:
                    carded.add(m)
                    results.append(dict(tipo="tarjeta", clave=f"{key}#r{m}", hallazgo=m, etiqueta=label, resumen=quote, html=links))
        adapted = args.salida / f"{tramo}.jsonl"
        adapted.write_text("\n".join(json.dumps(e, ensure_ascii=False) for e in results), encoding="utf-8")
        report = puntuar(tramo, adapted)
        finished = next((e for e in data if e["type"] == "finished"), {})
        pending = [e["claim"] for e in last.values() if e["claim"]["status"] in ("candidate", "checking")
                   and "cola" in (e["claim"].get("note") or "").lower()]
        pct = lambda xs, q: round(quantiles(xs, n=10, method="inclusive")[q], 1) if len(xs) > 1 else None
        overview = {k: report[k] for k in ("afirmaciones", "etiquetables", "detectadas", "correctas", "incorrectas")}
        overview["detectadas_etiquetables"] = sum(bool(f["detectada"]) for f in report["filas"] if f["veredicto"] in ("respaldado", "contradicho"))
        overview["perdidas"] = report["perdidas"]
        overview["en_parte"] = report["en_parte"]
        overview["fuera_de_la_referencia"] = report["fuera_de_la_referencia"]
        overview["comprobaciones"] = len(checking)
        overview["en_cola_al_final"] = len(pending)
        overview["descartadas_por_tarde"] = sum("tarde" in (e["claim"].get("note") or "") for e in last.values())
        overview["etiquetas"] = dict(Counter(e["claim"].get("label") or e["claim"]["status"] for e in last.values()))
        overview["verificacion_mediana_p90"] = (round(median(delays), 1) if delays else None, pct(delays, 8))
        overview["oida_a_tarjeta_mediana_p90"] = (round(median(heard_to_card), 1) if heard_to_card else None, pct(heard_to_card, 8))
        overview["llamadas_detector"] = finished.get("detectorCalls")
        overview["terminada"] = bool(finished)
        resumen[tramo] = overview
        print(tramo, json.dumps(overview, ensure_ascii=False))
        if args.detalles:
            for f in report["filas"]:
                if f["acierto"] in ("etiqueta_incorrecta", "sin_etiqueta_y_la_habia"):
                    print(f'  {f["n"]:>2} {f["veredicto"]:<12} {f["acierto"]:<24} det={f["detectada"]} tarj={f["tarjetas"]} '
                          f'{f["donde_se_perdio"]} | {f["frase"][:110]}')
            for n, e in last.items():
                c = e["claim"]
                print(f'  #{n:<2} t={first[n]["quote_time"]:5.0f} {c["status"]:<9} {c.get("label") or "":<11} '
                      f'sc={c["score"]:.2f} {c["kind"]:<6} | {c["quote"][:70]} | {c["claim"][:90]} | {(c.get("summary") or "")[:90]}')
    (args.salida / "resumen.json").write_text(json.dumps(resumen, ensure_ascii=False, indent=1), encoding="utf-8")


if __name__ == "__main__":
    main()
