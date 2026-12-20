/**
 * Runs the set through the real verifier. Dry by default: it only says how many calls it would make and what they
 * would cost. Spending needs --gastar together with --max-llamadas and --max-euros. It resumes: ids already answered
 * in the output are not checked again, and what was spent before counts against the caps.
 *
 *   npx tsx --env-file-if-exists=apps/server/.env apps/server/src/eval/fiabilidad/ejecutar.ts
 *     [--parte ajuste|reserva|todo] [--grupo real|oficial|alterada] [--muestra N]
 *     [--salida eval/results/fiabilidad/resultados.jsonl] [--usd-por-llamada 0.03]
 *     [--dry-run (default) | --gastar --max-llamadas N --max-euros X]
 *
 * The verifier only gets the sentence and the date it is judged on: never the id, the group or the answer.
 */
import { appendFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Label, Source } from "@fcl/shared";
import { sha } from "./conjunto.ts";
import { CONJUNTO, leerJsonl, parte } from "./medir.ts";
import type { Fila, Modo, Resultado } from "./tipos.ts";

const RAIZ = fileURLToPath(new URL("../../../../../", import.meta.url));
export const CONJUNTO_LOCAL = join(RAIZ, "eval", "results", "fiabilidad", "conjunto-local.jsonl");

/**
 * Cost of one check with Gemini 3.8 Flash and Google Search: about 0.030 USD, measured on 13-12-2026 over 79 claims of
 * the fifth Careo pass (comparison of verifiers in the debate4 folder). The README gives the search part: 14 USD per
 * 1,000 searches after the free 5,000 a month. Dollars count as euros one to one, which overestimates the cost in euros.
 */
export const USD_POR_LLAMADA = 0.03;
export const FUENTE_PRECIO =
  "0,030 $ por comprobación medidos el 13-12-2026 (Gemini 3.8 Flash con búsqueda de Google, 79 afirmaciones); la búsqueda cuesta 14 $ por 1.000 tras las 5.000 gratis al mes (README, consultado el 11-12-2026). Se cuenta 1 $ = 1 €, que sobrestima el gasto en euros.";

export type Verificar = (input: { claim: string; quote: string; today: string }) => Promise<{ label: Label; sources: Source[]; usage?: { costUsd?: number } }>;

export interface Opciones {
  filas: Fila[];
  salida: string;
  gastar: boolean;
  maxLlamadas?: number;
  maxEuros?: number;
  usdPorLlamada: number;
  /** "real" only for the real verifier; anything injected is a simulation. */
  modo: Modo;
  log?: (s: string) => void;
}

export interface Plan {
  pendientes: Fila[];
  hechas: number;
  gastadoUsd: number;
  llamadas: number;
  estimadoUsd: number;
}

/** What is left to check and what has been spent, from the output of earlier runs. */
export function planificar(o: Pick<Opciones, "filas" | "salida" | "usdPorLlamada">): Plan {
  const previos = existsSync(o.salida) ? leerJsonl<Resultado>(o.salida) : [];
  const hechas = new Set(previos.filter((r) => r.veredicto).map((r) => r.id));
  const gastadoUsd = previos.reduce((s, r) => s + (r.costeUsd ?? o.usdPorLlamada), 0);
  const pendientes = o.filas.filter((f) => !hechas.has(f.id));
  return { pendientes, hechas: hechas.size, gastadoUsd, llamadas: pendientes.length, estimadoUsd: pendientes.length * o.usdPorLlamada };
}

export async function ejecutar(o: Opciones, verificar: Verificar): Promise<{ llamadas: number; gastadoUsd: number; parada?: string }> {
  const log = o.log ?? console.log;
  const plan = planificar(o);
  log(`Por comprobar: ${plan.llamadas} (ya hechas: ${plan.hechas}). Coste estimado: ${plan.estimadoUsd.toFixed(2)} $ más ${plan.gastadoUsd.toFixed(2)} $ ya gastados. Precio: ${FUENTE_PRECIO}`);
  if (!o.gastar) {
    log("En seco: no se ha hecho ninguna llamada. Para gastar hace falta --gastar con --max-llamadas y --max-euros.");
    return { llamadas: 0, gastadoUsd: plan.gastadoUsd, parada: "en seco" };
  }
  if (!(o.maxLlamadas! > 0) || !(o.maxEuros! > 0)) throw new Error("--gastar necesita --max-llamadas y --max-euros mayores que cero.");
  mkdirSync(dirname(o.salida), { recursive: true });
  let gastado = plan.gastadoUsd;
  let llamadas = 0;
  for (const f of plan.pendientes) {
    if (llamadas >= o.maxLlamadas!) return { llamadas, gastadoUsd: gastado, parada: "tope de llamadas" };
    if (gastado + o.usdPorLlamada > o.maxEuros!) return { llamadas, gastadoUsd: gastado, parada: "tope de euros" };
    if (!f.texto) {
      log(`${f.id}: sin texto local; se salta.`);
      continue;
    }
    llamadas++;
    const t0 = performance.now();
    let r: Resultado;
    try {
      const v = await verificar({ claim: f.texto, quote: f.texto, today: f.hoy });
      r = { id: f.id, veredicto: v.label, modo: o.modo, fuentes: v.sources, ms: Math.round(performance.now() - t0), costeUsd: v.usage?.costUsd ?? o.usdPorLlamada };
    } catch (err) {
      r = { id: f.id, veredicto: null, modo: o.modo, error: String((err as Error).message ?? err).slice(0, 200), costeUsd: o.usdPorLlamada };
    }
    gastado += r.costeUsd!;
    appendFileSync(o.salida, JSON.stringify(r) + "\n");
    log(`${llamadas}/${plan.llamadas} ${f.id} → ${r.veredicto ?? "error"} (${gastado.toFixed(2)} $)`);
  }
  return { llamadas, gastadoUsd: gastado };
}

/** Local rows whose text still matches the published set. A text that changed is left out and said. */
export function filasLocales(publicas: Fila[], locales: Fila[]): { filas: Fila[]; cambiadas: string[] } {
  const local = new Map(locales.map((f) => [f.id, f]));
  const cambiadas: string[] = [];
  const filas: Fila[] = [];
  for (const p of publicas) {
    const l = local.get(p.id);
    const texto = p.texto ?? l?.texto ?? null;
    if (!texto || (p.texto_sha && sha(texto) !== p.texto_sha)) {
      cambiadas.push(p.id);
      continue;
    }
    filas.push({ ...p, texto });
  }
  return { filas, cambiadas };
}

/** The first n rows in a fixed order that mixes groups and topics. */
export function muestra(filas: Fila[], n: number | undefined): Fila[] {
  if (!n) return filas;
  return [...filas].sort((a, b) => sha(`muestra|${a.id}`).localeCompare(sha(`muestra|${b.id}`))).slice(0, n);
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const opt = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const numero = (n: string) => (opt(n) === undefined ? undefined : Number(opt(n)));
  const publicas = parte(leerJsonl<Fila>(CONJUNTO), opt("--parte") ?? "ajuste").filter((f) => !opt("--grupo") || f.grupo === opt("--grupo"));
  const { filas, cambiadas } = filasLocales(publicas, existsSync(CONJUNTO_LOCAL) ? leerJsonl<Fila>(CONJUNTO_LOCAL) : []);
  if (cambiadas.length) console.log(`${cambiadas.length} filas sin texto local o con el texto cambiado: no se comprueban (genera la copia local con conjunto.ts).`);
  const gastar = argv.includes("--gastar");
  // --dry-run is the default; asking for both is a mistake, so nothing runs.
  if (gastar && argv.includes("--dry-run")) throw new Error("--gastar y --dry-run a la vez: elige uno.");
  let verificar: Verificar = async () => {
    throw new Error("en seco");
  };
  if (gastar) {
    const { config } = await import("../../config.ts");
    // One lane, no cache: the measure is the usual check, as it is shipped.
    Object.assign(config, { verifyFast: false, verifyCache: false, verifyCacheGoogle: false });
    const { verify } = await import("../../verify/index.ts");
    verificar = (input) => verify(input);
  }
  const salida = opt("--salida") ?? join(RAIZ, "eval", "results", "fiabilidad", "resultados.jsonl");
  const fin = await ejecutar(
    { filas: muestra(filas, numero("--muestra")), salida, gastar, maxLlamadas: numero("--max-llamadas"), maxEuros: numero("--max-euros"), usdPorLlamada: numero("--usd-por-llamada") ?? USD_POR_LLAMADA, modo: "real" },
    verificar,
  );
  console.log(`Fin: ${fin.llamadas} llamadas, ${fin.gastadoUsd.toFixed(2)} $ en total${fin.parada ? ` (${fin.parada})` : ""}. Puntúa con: npx tsx apps/server/src/eval/fiabilidad/medir.ts ${salida}`);
}
