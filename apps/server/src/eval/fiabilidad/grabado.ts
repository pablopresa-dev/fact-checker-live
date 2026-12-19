/**
 * Scores what is already recorded, without calls: the live passes of the four-way debate (whose references are rows
 * of the set) and the summaries of the Careo passes. Older versions of the code, in part over the same minutes: each
 * reference counts once, with the latest pass that checked it.
 *
 *   npx tsx apps/server/src/eval/fiabilidad/grabado.ts --debate <carpeta debate4> [--salida eval/fiabilidad/grabado.jsonl]
 *
 * Only ids, labels and counts are written: not what was said nor what the search returned.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Claim, Label } from "@fcl/shared";
import { contentTokens, numbersIn } from "../../text.ts";
import { formatear, leerJsonl, medir, wilson } from "./medir.ts";
import { FIRMES, type Fila, type Resultado } from "./tipos.ts";

const RAIZ = fileURLToPath(new URL("../../../../../", import.meta.url));

/** Share of the reference's words that the card's quote and claim contain, and whether a figure of the reference is there. */
export function parecido(referencia: string, tarjeta: string): number {
  const a = contentTokens(referencia);
  if (!a.size) return 0;
  const b = contentTokens(tarjeta);
  let comunes = 0;
  for (const t of a) if (b.has(t)) comunes++;
  const cifras = numbersIn(referencia);
  if (cifras.length && !cifras.some((n) => numbersIn(tarjeta).includes(n))) return 0;
  return comunes / a.size;
}

export const UMBRAL = 0.5;

interface Pasada {
  nombre: string;
  fecha: number;
  tarjetas: Claim[];
}

function pasadas(carpeta: string): Pasada[] {
  const out: Pasada[] = [];
  const recorrer = (dir: string) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const ruta = join(dir, e.name);
      if (e.isDirectory()) recorrer(ruta);
      else if (/^debate4-\d+-\d+\.jsonl$/.test(e.name)) {
        const ultimo = new Map<string, Claim>();
        for (const l of readFileSync(ruta, "utf8").split(/\r?\n/)) {
          if (!l.includes('"claim"')) continue;
          const r = JSON.parse(l) as { type: string; claim?: Claim };
          if (r.type === "claim" && r.claim) ultimo.set(r.claim.id, r.claim);
        }
        const tarjetas = [...ultimo.values()].filter((c) => c.status === "done" && c.label);
        out.push({ nombre: ruta.slice(carpeta.length + 1).replaceAll("\\", "/"), fecha: statSync(ruta).mtimeMs, tarjetas });
      }
    }
  };
  recorrer(carpeta);
  return out.sort((a, b) => b.fecha - a.fecha);
}

function host(url: string, titulo: string): string {
  try {
    const h = new URL(url).hostname;
    return h.includes("vertexaisearch") ? titulo.toLowerCase() : h.replace(/^www\./, "");
  } catch {
    return titulo.toLowerCase();
  }
}

export function respaldoDe(c: Pick<Claim, "sources">): NonNullable<Resultado["respaldo"]> {
  const dominios = new Set(c.sources.map((s) => host(s.url, s.title)));
  return { fuentes: c.sources.length, oficiales: c.sources.filter((s) => s.lean === "oficial").length, dominios: dominios.size };
}

/** A firm verdict with an official source or two independent sites. */
export const respaldoFuerte = (r: Resultado) => !!r.respaldo && (r.respaldo.oficiales > 0 || r.respaldo.dominios >= 2);

export function emparejar(filas: Fila[], lista: Pasada[]): { resultados: Resultado[]; porPasada: Record<string, number>; enVarias: number; cambian: number } {
  const resultados: Resultado[] = [];
  const porPasada: Record<string, number> = {};
  let enVarias = 0;
  let cambian = 0;
  for (const f of filas) {
    const vistas: { pasada: string; c: Claim }[] = [];
    for (const p of lista) {
      let mejor: { s: number; c: Claim } | undefined;
      for (const c of p.tarjetas) {
        const s = parecido(f.texto!, `${c.quote} ${c.claim}`);
        if (s >= UMBRAL && (!mejor || s > mejor.s)) mejor = { s, c };
      }
      if (mejor) vistas.push({ pasada: p.nombre, c: mejor.c });
    }
    if (!vistas.length) continue;
    if (vistas.length > 1) enVarias++;
    if (new Set(vistas.map((v) => v.c.label)).size > 1) cambian++;
    const { pasada, c } = vistas[0]!;
    porPasada[pasada] = (porPasada[pasada] ?? 0) + 1;
    resultados.push({ id: f.id, veredicto: c.label as Label, modo: "grabado", pasada, ms: c.timings?.verifyMs, respaldo: respaldoDe(c) });
  }
  return { resultados, porPasada, enVarias, cambian };
}

/** What demanding stronger support would have done to the firm verdicts: a hint, nothing in the product changes. */
export function pistaRespaldo(filas: Fila[], resultados: Resultado[]) {
  const porId = new Map(filas.map((f) => [f.id, f]));
  const firmes = resultados.filter((r) => r.veredicto && FIRMES.includes(r.veredicto));
  const bien = (r: Resultado) => r.veredicto === porId.get(r.id)?.respuesta;
  const fuertes = firmes.filter(respaldoFuerte);
  return {
    firmes: firmes.length,
    aciertos: firmes.filter(bien).length,
    conRespaldoFuerte: fuertes.length,
    aciertosConRespaldoFuerte: fuertes.filter(bien).length,
    soloOficial: firmes.filter((r) => (r.respaldo?.oficiales ?? 0) > 0).length,
    aciertosSoloOficial: firmes.filter((r) => (r.respaldo?.oficiales ?? 0) > 0 && bien(r)).length,
  };
}

function careo(): string[] {
  const dir = join(RAIZ, "eval", "careo-replays");
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    let resumen: Record<string, { correctas: number; incorrectas: number; etiquetables: number }>;
    try {
      resumen = JSON.parse(readFileSync(join(dir, e.name, "resumen.json"), "utf8"));
    } catch {
      continue;
    }
    for (const [tramo, r] of Object.entries(resumen)) {
      const w = wilson(r.correctas, r.correctas + r.incorrectas);
      out.push(`Careo ${e.name}/${tramo}: ${r.correctas} correctas y ${r.incorrectas} incorrectas de ${r.etiquetables} etiquetables, acierto ${(w.p * 100).toFixed(0)} % [${(w.bajo * 100).toFixed(0)}–${(w.alto * 100).toFixed(0)} %].`);
    }
  }
  return out;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const opt = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const carpeta = opt("--debate");
  if (!carpeta) {
    console.error("uso: grabado.ts --debate <carpeta debate4> [--salida <grabado.jsonl>]");
    process.exit(2);
  }
  const filas = leerJsonl<Fila>(join(RAIZ, "eval", "results", "fiabilidad", "conjunto-local.jsonl")).filter((f) => f.origen.startsWith("Debate"));
  const lista = pasadas(carpeta);
  const { resultados, porPasada, enVarias, cambian } = emparejar(filas, lista);
  writeFileSync(opt("--salida") ?? join(RAIZ, "eval", "fiabilidad", "grabado.jsonl"), resultados.map((r) => JSON.stringify(r)).join("\n") + "\n");
  console.log(`Pasadas: ${lista.map((p) => `${p.nombre} (${p.tarjetas.length} tarjetas con veredicto)`).join("; ")}`);
  console.log(`Referencias del debate: ${filas.length}. Emparejadas: ${resultados.length} (${JSON.stringify(porPasada)}). En más de una pasada: ${enVarias}; con etiqueta distinta entre pasadas: ${cambian}.`);
  console.log(formatear(medir(filas, resultados)));
  console.log("\nPista de respaldo:", JSON.stringify(pistaRespaldo(filas, resultados)));
  console.log("\n" + careo().join("\n"));
}
