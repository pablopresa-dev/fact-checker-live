/**
 * Scores saved results against the reference set. No network.
 *
 *   npx tsx apps/server/src/eval/fiabilidad/medir.ts <resultados.jsonl> [--conjunto eval/fiabilidad/conjunto.jsonl]
 *     [--parte ajuste|reserva|todo] [--json]
 *
 * A firm verdict is "respaldado" (Verdadero) or "contradicho" (Falso). It is right only when it equals the reference.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { FIRMES, type Fila, type Modo, type Resultado } from "./tipos.ts";

const Z = 1.959964;
export const OBJETIVO = 0.95;
/** Fewer firm verdicts than this never prove anything, whatever the interval says. */
export const MINIMO_FIRMES = 100;

/** Wilson score interval at 95 %. */
export function wilson(aciertos: number, n: number): { p: number; bajo: number; alto: number } {
  if (n === 0) return { p: NaN, bajo: 0, alto: 1 };
  const p = aciertos / n;
  const z2 = Z * Z;
  const centro = (p + z2 / (2 * n)) / (1 + z2 / n);
  const margen = (Z * Math.sqrt((p * (1 - p)) / n + z2 / (4 * n * n))) / (1 + z2 / n);
  return { p, bajo: Math.max(0, centro - margen), alto: Math.min(1, centro + margen) };
}

/**
 * The smallest number of firm verdicts whose Wilson lower bound passes the goal if the share right stays at `p`.
 * Undefined when it never can (p at or below the goal).
 */
export function firmesNecesarios(p: number, objetivo = OBJETIVO): number | undefined {
  if (!(p > objetivo)) return undefined;
  for (let n = 1; n <= 1_000_000; n++) {
    if (wilson(Math.round(p * n), n).bajo > objetivo && wilson(Math.floor(p * n), n).bajo > objetivo) return Math.max(n, MINIMO_FIRMES);
  }
  return undefined;
}

export interface Cuentas {
  filas: number;
  conResultado: number;
  sinResultado: number;
  errores: number;
  firmes: number;
  aciertosFirmes: number;
  debatibles: number;
  sinDatos: number;
  /** Firm verdicts on rows whose reference is not "en_parte". */
  firmesSinDebatible: number;
  aciertosSinDebatible: number;
  /** "Debatible" verdicts whose reference is "en_parte" too. */
  debatiblesAcertados: number;
  falsas: number;
  falsasDetectadas: number;
  falsasDadasPorVerdaderas: number;
  verdaderas: number;
  verdaderasDadasPorFalsas: number;
  /** Rows whose right answer is to abstain ("sin_datos") and that got a firm verdict. */
  sinRespuestaConFirme: number;
}

function vacias(): Cuentas {
  return {
    filas: 0, conResultado: 0, sinResultado: 0, errores: 0, firmes: 0, aciertosFirmes: 0, debatibles: 0, sinDatos: 0,
    firmesSinDebatible: 0, aciertosSinDebatible: 0, debatiblesAcertados: 0, falsas: 0, falsasDetectadas: 0,
    falsasDadasPorVerdaderas: 0, verdaderas: 0, verdaderasDadasPorFalsas: 0, sinRespuestaConFirme: 0,
  };
}

function sumar(c: Cuentas, fila: Fila, r: Resultado | undefined): void {
  c.filas++;
  if (fila.respuesta === "contradicho") c.falsas++;
  if (fila.respuesta === "respaldado") c.verdaderas++;
  if (!r) {
    c.sinResultado++;
    return;
  }
  c.conResultado++;
  const v = r.veredicto;
  if (!v) {
    c.errores++;
    return;
  }
  if (v === "en_parte") {
    c.debatibles++;
    if (fila.respuesta === "en_parte") c.debatiblesAcertados++;
  }
  if (v === "sin_datos") c.sinDatos++;
  if (FIRMES.includes(v)) {
    c.firmes++;
    const bien = v === fila.respuesta;
    if (bien) c.aciertosFirmes++;
    if (fila.respuesta !== "en_parte") {
      c.firmesSinDebatible++;
      if (bien) c.aciertosSinDebatible++;
    }
    if (fila.respuesta === "sin_datos") c.sinRespuestaConFirme++;
  }
  if (fila.respuesta === "contradicho" && v === "contradicho") c.falsasDetectadas++;
  if (fila.respuesta === "contradicho" && v === "respaldado") c.falsasDadasPorVerdaderas++;
  if (fila.respuesta === "respaldado" && v === "contradicho") c.verdaderasDadasPorFalsas++;
}

export type Veredicto = "cumplido" | "no demostrado";

export interface Informe {
  total: Cuentas;
  porGrupo: Record<string, Cuentas>;
  porTema: Record<string, Cuentas>;
  porTipo: Record<string, Cuentas>;
  modos: Modo[];
  /** Results repeated for the same id: only the first one counts. */
  repetidos: number;
  /** Results for ids the set does not have. */
  desconocidos: number;
  objetivo: { veredicto: Veredicto; motivo: string; necesarios?: number };
}

export function medir(filas: Fila[], resultados: Resultado[]): Informe {
  const claves = new Set<string>();
  for (const f of filas) {
    if (claves.has(f.clave)) throw new Error(`El conjunto repite un hecho (${f.clave}): cada hecho cuenta una vez.`);
    claves.add(f.clave);
  }
  const ids = new Set(filas.map((f) => f.id));
  const porId = new Map<string, Resultado>();
  let repetidos = 0;
  let desconocidos = 0;
  for (const r of resultados) {
    if (!ids.has(r.id)) desconocidos++;
    else if (porId.has(r.id)) repetidos++;
    else porId.set(r.id, r);
  }
  const total = vacias();
  const porGrupo: Record<string, Cuentas> = {};
  const porTema: Record<string, Cuentas> = {};
  const porTipo: Record<string, Cuentas> = {};
  for (const f of filas) {
    const r = porId.get(f.id);
    sumar(total, f, r);
    sumar((porGrupo[f.grupo] ??= vacias()), f, r);
    sumar((porTema[f.tema] ??= vacias()), f, r);
    sumar((porTipo[f.tipo] ??= vacias()), f, r);
  }
  const modos = [...new Set([...porId.values()].map((r) => r.modo))].sort();
  return { total, porGrupo, porTema, porTipo, modos, repetidos, desconocidos, objetivo: juzgar(total, modos) };
}

/** The goal is "cumplido" only with real calls, enough firm verdicts and a Wilson lower bound above 95 %. */
export function juzgar(c: Cuentas, modos: Modo[]): Informe["objetivo"] {
  const { p, bajo } = wilson(c.aciertosFirmes, c.firmes);
  const necesarios = c.firmes ? firmesNecesarios(p) : undefined;
  const no = (motivo: string) => ({ veredicto: "no demostrado" as const, motivo, ...(necesarios && { necesarios }) });
  if (modos.includes("simulado")) return no("Hay resultados simulados: una simulación no mide el producto.");
  if (modos.length === 0) return no("No hay resultados.");
  if (modos.some((m) => m !== "real")) return no("Hay resultados grabados con versiones anteriores, no una pasada real del código actual sobre el conjunto.");
  if (c.firmes < MINIMO_FIRMES) return no(`Solo ${c.firmes} veredictos firmes; hacen falta al menos ${MINIMO_FIRMES}.`);
  if (!(bajo > OBJETIVO)) return no(`El límite inferior del intervalo es ${pct(bajo)}, no supera el ${pct(OBJETIVO)}.`);
  return { veredicto: "cumplido", motivo: `Límite inferior ${pct(bajo)} con ${c.firmes} veredictos firmes de una pasada real.` };
}

const pct = (x: number) => (Number.isFinite(x) ? `${(x * 100).toFixed(1).replace(".", ",")} %` : "—");

function linea(nombre: string, c: Cuentas): string {
  const w = wilson(c.aciertosFirmes, c.firmes);
  const s = wilson(c.aciertosSinDebatible, c.firmesSinDebatible);
  return [
    nombre,
    c.filas,
    c.conResultado,
    c.errores,
    c.sinResultado,
    `${c.firmes} (${pct(c.filas ? c.firmes / c.filas : NaN)})`,
    c.firmes ? `${c.aciertosFirmes}/${c.firmes} = ${pct(w.p)} [${pct(w.bajo)}–${pct(w.alto)}]` : "—",
    c.firmesSinDebatible ? `${pct(s.p)} [${pct(s.bajo)}–${pct(s.alto)}]` : "—",
    `${c.debatibles} (${c.debatiblesAcertados} bien)`,
    c.sinDatos,
    `${c.falsasDetectadas}/${c.falsas}`,
    c.falsasDadasPorVerdaderas,
    c.verdaderasDadasPorFalsas,
  ].join(" | ");
}

export function formatear(inf: Informe): string {
  const cabecera =
    "| Parte | Filas | Con resultado | Errores | Sin resultado | Firmes (cobertura) | Acierto firmes [IC 95 %] | Acierto sin filas debatibles | Debatibles | Sin datos | Falsas detectadas | Falsas dadas por verdaderas | Verdaderas dadas por falsas |\n" +
    "| --- | ---: | ---: | ---: | ---: | ---: | --- | --- | ---: | ---: | ---: | ---: | ---: |";
  const tabla = (t: string, grupos: Record<string, Cuentas>) =>
    `\n### ${t}\n\n${cabecera}\n${Object.entries(grupos).sort().map(([k, c]) => `| ${linea(k, c)} |`).join("\n")}\n`;
  const o = inf.objetivo;
  return [
    `Modo de los resultados: ${inf.modos.join(", ") || "ninguno"}. Repetidos ignorados: ${inf.repetidos}. Ids desconocidos: ${inf.desconocidos}.`,
    `\n${cabecera}\n| ${linea("total", inf.total)} |`,
    tabla("Por grupo", inf.porGrupo),
    tabla("Por tema", inf.porTema),
    tabla("Por tipo", inf.porTipo),
    `\nObjetivo (más del 95 % de acierto en veredictos firmes): **${o.veredicto}**. ${o.motivo}` +
      (o.necesarios ? ` Con el acierto observado harían falta unos ${o.necesarios} veredictos firmes para demostrarlo.` : ""),
  ].join("\n");
}

export function leerJsonl<T>(ruta: string): T[] {
  return readFileSync(ruta, "utf8").split(/\r?\n/).filter((l) => l.trim()).map((l) => JSON.parse(l) as T);
}

export const CONJUNTO = fileURLToPath(new URL("../../../../../eval/fiabilidad/conjunto.jsonl", import.meta.url));

export function parte(filas: Fila[], cual: string | undefined): Fila[] {
  if (!cual || cual === "todo") return filas;
  if (cual === "reserva") return filas.filter((f) => f.reserva);
  if (cual === "ajuste") return filas.filter((f) => !f.reserva);
  throw new Error("--parte necesita ajuste, reserva o todo");
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const argv = process.argv.slice(2);
  const opt = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  const archivo = argv.find((a, i) => !a.startsWith("--") && !["--conjunto", "--parte"].includes(argv[i - 1] ?? ""));
  if (!archivo) {
    console.error("uso: medir.ts <resultados.jsonl> [--conjunto <conjunto.jsonl>] [--parte ajuste|reserva|todo] [--json]");
    process.exit(2);
  }
  // npm runs scripts inside apps/server; paths are read from where the command was typed.
  const desde = (f: string) => resolve(process.env.INIT_CWD ?? ".", f);
  const conjunto = opt("--conjunto");
  const filas = parte(leerJsonl<Fila>(conjunto ? desde(conjunto) : CONJUNTO), opt("--parte"));
  const inf = medir(filas, leerJsonl<Resultado>(desde(archivo)));
  console.log(argv.includes("--json") ? JSON.stringify(inf, null, 1) : formatear(inf));
}

