"""Compara las primeras detecciones en los dos brazos sin escribir en Careo."""
import json
import sys
from pathlib import Path
from statistics import median
from hashlib import sha256

sys.dont_write_bytecode = True
source, runs = map(Path, sys.argv[1:])
sys.path.insert(0, str(source))
from evals.puntuar import casan, pesos, entrevista, CASA  # noqa: E402
from evals.referencias import segundos, tramos  # noqa: E402

starts = {"sanchez": ("sanchez-2", 2581), "feijoo": ("feijoo-1", 1919)}
result = {}
deltas = []
for audio in sorted(runs.glob("*.jsonl")):
    p = Path(str(audio) + ".picks")
    recorded = audio.read_bytes()
    events = list(map(json.loads, recorded.splitlines()))
    if not events or events[-1]["type"] != "finished" or any(e["type"] in ("error", "close", "no-final") for e in events):
        raise ValueError("Grabación incompleta")
    name, start, length = audio.stem.split("-")
    track, offset = starts[name]
    begin = segundos(tramos()[track]["inicio"]) + int(start) - offset
    refs = json.loads((source / "evals/referencias" / (track + ".json")).read_text(encoding="utf8"))["afirmaciones"]
    refs = [r for r in refs if 0 <= r["segundo"] - begin < int(length)]
    w = pesos(entrevista(track))
    rows = list(map(json.loads, p.read_text(encoding="utf8").splitlines()))
    digest = sha256(recorded).hexdigest()
    if any(x["hash"] != digest or x.get("total", len(rows)) != len(rows) or x["model"] != "gemini-3.5-flash-lite" for x in rows):
        raise ValueError("La captura no coincide con el detector")
    result[audio.stem] = current = {}
    for arm in ("auto", "hybrid"):
        stream = sorted([r for r in rows if r["arm"] == arm], key=lambda r: r["at"])
        if not stream or any(r["id"] != arm+str(i) for i, r in enumerate(stream)):
            raise ValueError("Faltan muestras del detector")
        # Identical serial detector for each arm. Sound timings are real, the serialized
        # finish time is a simulation. Do not charge the time of the web verifier.
        t, found, noise = 0., {}, {}
        for r in stream:
            t = max(t, r["at"]) + r["ms"] / 1000
            for ref in refs:
                dt = r["at"] - (ref["segundo"] - begin)
                if dt < -8 or dt > 45:
                    continue
                if any(casan(q, ref["frase"], w) >= CASA for q in r["quotes"]):
                    dest = found if ref["etiquetable"] else noise
                    dest.setdefault(ref["n"], round(t, 2))
        current[arm] = dict(calls=len(stream), total=sum(r["etiquetable"] for r in refs), found=found, other=noise)
    a, b = (current[arm]["found"] for arm in ("auto", "hybrid"))
    deltas.extend(round(a[k]-b[k], 2) for k in sorted(set(a)&set(b)))
    current["only_auto"] = sorted(set(a)-set(b))
    current["only_hybrid"] = sorted(set(b)-set(a))
if not result:
    raise ValueError("Faltan las grabaciones de voz")
result["paired"] = dict(n=len(deltas), median_advantage_s=median(deltas) if deltas else None, seconds=deltas)
print(json.dumps(result, ensure_ascii=False))
(runs / "deteccion.json").write_text(json.dumps(result, indent=1), encoding="utf8")
