/**
 * Builds the reliability set from public data, deterministically. GETs only, with a generic client and nothing about
 * the project in the request. Downloads are kept in eval/results/fiabilidad/crudo/ (git-ignored), so the build can be
 * repeated offline with --sin-red.
 *
 *   npx tsx apps/server/src/eval/fiabilidad/conjunto.ts [--sin-red] [--debate <carpeta con referencia-*.jsonl>]
 *
 * Writes:
 *   eval/fiabilidad/conjunto.jsonl     every row; rows whose text may not be redistributed carry texto: null
 *   eval/fiabilidad/fuentes.json       sources, licences, hashes of the downloads, counts and what was discarded
 *   eval/results/fiabilidad/conjunto-local.jsonl   the same rows with every text, for the runner (git-ignored)
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import type { Label } from "@fcl/shared";
import { contentTokens, jaccard, normalize, numbersIn } from "../../text.ts";
import type { Fila, Grupo, Tipo } from "./tipos.ts";

const RAIZ = fileURLToPath(new URL("../../../../../", import.meta.url));
const SALIDA = join(RAIZ, "eval", "fiabilidad");
const LOCAL = join(RAIZ, "eval", "results", "fiabilidad");
const CRUDO = join(LOCAL, "crudo");
const AGENTE = "Mozilla/5.0 (compatible; open-data-client)";

export const sha = (s: string) => createHash("sha256").update(s).digest("hex");

/** Fixed share kept for the end: about 30 % of ids, chosen by a hash nobody tunes. */
export function enReserva(id: string): boolean {
  return parseInt(sha(`reserva-v1|${id}`).slice(0, 2), 16) < 77;
}

/** Deterministic order for picking: by hash of a seed and a key. */
const orden = <T>(xs: T[], clave: (x: T) => string, semilla: string) =>
  [...xs].sort((a, b) => sha(semilla + clave(a)).localeCompare(sha(semilla + clave(b))));

/** Spanish number: comma for decimals, dot for thousands. */
export function num(v: number, dec: number): string {
  const [ent, frac] = Math.abs(v).toFixed(dec).split(".");
  const miles = ent!.replace(/\B(?=(\d{3})+(?!\d))/g, ".");
  return (v < 0 ? "-" : "") + miles + (frac ? "," + frac : "");
}

// ---------------------------------------------------------------- downloads

interface Descarga {
  nombre: string;
  url: string;
  sha256: string;
  bytes: number;
}
const descargas: Descarga[] = [];
const descartes: string[] = [];
let sinRed = false;

async function bajar(nombre: string, url: string): Promise<string> {
  const ruta = join(CRUDO, nombre);
  let texto: string;
  if (existsSync(ruta)) texto = readFileSync(ruta, "utf8");
  else {
    if (sinRed) throw new Error(`falta ${nombre} en la caché y se pidió --sin-red`);
    let res: Response | undefined;
    // A busy server (5xx) gets three more tries, spaced out.
    for (let intento = 0; intento < 4; intento++) {
      if (intento) await new Promise((r) => setTimeout(r, 20_000 * intento));
      try {
        res = await fetch(url, { headers: { "User-Agent": AGENTE, Accept: "application/json, */*" }, signal: AbortSignal.timeout(180_000) });
      } catch (err) {
        if (intento === 3) throw err;
        continue;
      }
      if (res.status < 500) break;
    }
    if (!res!.ok) throw new Error(`${res!.status} en ${new URL(url).host}`);
    texto = await res!.text();
    writeFileSync(ruta, texto);
  }
  descargas.push({ nombre, url, sha256: sha(texto), bytes: Buffer.byteLength(texto) });
  return texto;
}

// ---------------------------------------------------------------- rows

type Base = Omit<Fila, "reserva" | "id"> & { idBase: string };
const filas: Base[] = [];
const usadas = new Set<string>();

function anadir(f: Base, ...hechos: string[]): boolean {
  if (hechos.some((h) => usadas.has(h))) return false;
  hechos.forEach((h) => usadas.add(h));
  filas.push(f);
  return true;
}

// ---------------------------------------------------------------- statistics (Eurostat, INE)

interface Serie {
  geo: string;
  valores: Map<number, number>;
}

interface Indicador {
  fuente: "Eurostat" | "el INE";
  codigo: string;
  /** With its article: «la tasa de paro». */
  nombre: string;
  femenino: boolean;
  tema: string;
  dec: number;
  /** The bare figure: «6,5 %», «82,3 años». */
  cifra: (v: number) => string;
  tipo: Tipo;
  enlace: string;
  licencia: string;
  /** Altering a figure this close to zero says nothing clear. */
  minimoAlterable?: number;
  sinComparar?: boolean;
}

const UE27: Record<string, [string, string]> = {
  AT: ["Austria", "en Austria"], BE: ["Bélgica", "en Bélgica"], BG: ["Bulgaria", "en Bulgaria"], CY: ["Chipre", "en Chipre"],
  CZ: ["Chequia", "en Chequia"], DE: ["Alemania", "en Alemania"], DK: ["Dinamarca", "en Dinamarca"], EE: ["Estonia", "en Estonia"],
  EL: ["Grecia", "en Grecia"], ES: ["España", "en España"], FI: ["Finlandia", "en Finlandia"], FR: ["Francia", "en Francia"],
  HR: ["Croacia", "en Croacia"], HU: ["Hungría", "en Hungría"], IE: ["Irlanda", "en Irlanda"], IT: ["Italia", "en Italia"],
  LT: ["Lituania", "en Lituania"], LU: ["Luxemburgo", "en Luxemburgo"], LV: ["Letonia", "en Letonia"], MT: ["Malta", "en Malta"],
  NL: ["los Países Bajos", "en los Países Bajos"], PL: ["Polonia", "en Polonia"], PT: ["Portugal", "en Portugal"],
  RO: ["Rumanía", "en Rumanía"], SE: ["Suecia", "en Suecia"], SI: ["Eslovenia", "en Eslovenia"], SK: ["Eslovaquia", "en Eslovaquia"],
};

const CCAA: [RegExp, string, string][] = [
  [/Andaluc/, "Andalucía", "en Andalucía"], [/Arag/, "Aragón", "en Aragón"], [/Asturias/, "Asturias", "en Asturias"],
  [/Balears/, "las Islas Baleares", "en las Islas Baleares"], [/Canarias/, "Canarias", "en Canarias"], [/Cantabria/, "Cantabria", "en Cantabria"],
  [/Castilla y Le/, "Castilla y León", "en Castilla y León"], [/Castilla.{0,4}La Mancha/, "Castilla-La Mancha", "en Castilla-La Mancha"],
  [/Catalu/, "Cataluña", "en Cataluña"], [/Valencia/, "la Comunidad Valenciana", "en la Comunidad Valenciana"],
  [/Extremadura/, "Extremadura", "en Extremadura"], [/Galicia/, "Galicia", "en Galicia"], [/Madrid/, "la Comunidad de Madrid", "en la Comunidad de Madrid"],
  [/Murcia/, "la Región de Murcia", "en la Región de Murcia"], [/Navarra/, "Navarra", "en Navarra"], [/Pa[ií]s Vasco/, "el País Vasco", "en el País Vasco"],
  [/Rioja/, "La Rioja", "en La Rioja"],
];

const LIC_EUROSTAT = "CC BY 4.0 (aviso de copyright de Eurostat: reutilización libre citando la fuente)";
const LIC_INE = "Aviso legal del INE: reutilización comercial o no, citando «Elaboración propia con datos extraídos del sitio web del INE: www.ine.es» y la fecha de actualización";
const pctCifra = (dec: number) => (v: number) => `${num(v, dec)} %`;

function eurostat(codigo: string, nombre: string, femenino: boolean, tema: string, dec: number, cifra: (v: number) => string, tipo: Tipo, extra: Partial<Indicador> = {}): Indicador {
  return {
    fuente: "Eurostat", codigo, nombre, femenino, tema, dec, cifra, tipo,
    enlace: `https://ec.europa.eu/eurostat/databrowser/view/${codigo.split("?")[0]}/default/table`, licencia: LIC_EUROSTAT, ...extra,
  };
}

const EUROSTAT: Indicador[] = [
  eurostat("une_rt_a?age=Y15-74&sex=T&unit=PC_ACT", "la tasa de paro", true, "empleo", 1, pctCifra(1), "porcentaje"),
  eurostat("une_rt_a?age=Y15-24&sex=T&unit=PC_ACT", "la tasa de paro de las personas de 15 a 24 años", true, "empleo", 1, pctCifra(1), "porcentaje"),
  eurostat("lfsi_emp_a?indic_em=EMP_LFS&sex=T&age=Y20-64&unit=PC_POP", "la tasa de empleo de las personas de 20 a 64 años", true, "empleo", 1, pctCifra(1), "porcentaje"),
  eurostat("demo_mlexpec?sex=T&age=Y_LT1&unit=YR", "la esperanza de vida al nacer", true, "salud", 1, (v) => `${num(v, 1)} años`, "cifra"),
  eurostat("prc_hicp_aind?coicop=CP00&unit=RCH_A_AVG", "la inflación media anual medida por el IPCA", true, "economía", 1, pctCifra(1), "porcentaje", { minimoAlterable: 2 }),
  eurostat("gov_10dd_edpt1?na_item=GD&sector=S13&unit=PC_GDP", "la deuda pública", true, "economía", 1, (v) => `${num(v, 1)} % del PIB`, "porcentaje"),
  eurostat("nama_10_pc?na_item=B1GQ&unit=CP_EUR_HAB", "el PIB por habitante a precios corrientes", false, "economía", 0, (v) => `${num(v, 0)} euros`, "cifra"),
  eurostat("demo_find?indic_de=TOTFERRT", "la tasa de fecundidad", true, "demografía", 2, (v) => `${num(v, 2)} hijos por mujer`, "cifra"),
  eurostat("edat_lfse_14?sex=T&wstatus=POP&unit=PC", "la tasa de abandono temprano de la educación y la formación", true, "educación", 1, pctCifra(1), "porcentaje", { minimoAlterable: 4 }),
  eurostat("demo_gind?indic_de=JAN", "la población a 1 de enero", true, "demografía", 0, (v) => `${num(v / 1e6, 2)} millones de habitantes`, "cifra"),
  eurostat("demo_gind?indic_de=GBIRTHRT", "la tasa bruta de natalidad", true, "demografía", 1, (v) => `${num(v, 1)} nacimientos por cada mil habitantes`, "cifra"),
  eurostat("nrg_ind_ren?nrg_bal=REN&unit=PC", "la cuota de renovables en el consumo final bruto de energía", true, "energía", 1, pctCifra(1), "porcentaje", { minimoAlterable: 4 }),
  eurostat("env_wasmun?wst_oper=GEN&unit=KG_HAB", "la generación de residuos municipales por habitante", true, "medio ambiente", 0, (v) => `${num(v, 0)} kilos`, "cifra"),
];

const INE: Indicador[] = [
  ["1432", "la tasa bruta de natalidad", "nacimientos", "demografía"],
  ["1445", "la tasa bruta de mortalidad", "defunciones", "salud"],
  ["25204", "la tasa bruta de divorcios", "divorcios", "sociedad"],
].map(([t, nombre, que, tema]) => ({
  fuente: "el INE" as const, codigo: t!, nombre: nombre!, femenino: true, tema: tema!, dec: 2,
  cifra: (v: number) => `${num(v, 2)} ${que} por cada mil habitantes`, tipo: "cifra" as Tipo,
  enlace: `https://www.ine.es/jaxiT3/Tabla.htm?t=${t}`, licencia: LIC_INE, sinComparar: true,
}));

/** JSON-stat 2.0 from the Eurostat API, one series per EU country. Discards the indicator if a filter left two values. */
function leerEurostat(texto: string): Serie[] {
  const d = JSON.parse(texto) as {
    id: string[]; size: number[]; value: Record<string, number>;
    dimension: Record<string, { category: { index: Record<string, number> } }>;
  };
  d.id.forEach((dim, i) => {
    if (dim !== "geo" && dim !== "time" && d.size[i] !== 1) throw new Error(`la dimensión ${dim} tiene ${d.size[i]} valores`);
  });
  const gi = d.id.indexOf("geo");
  const ti = d.id.indexOf("time");
  const geos = d.dimension.geo!.category.index;
  const anos = d.dimension.time!.category.index;
  const paso = (k: number) => d.size.slice(k + 1).reduce((a, b) => a * b, 1);
  const series: Serie[] = [];
  for (const [geo, g] of Object.entries(geos)) {
    if (!UE27[geo]) continue;
    const valores = new Map<number, number>();
    for (const [ano, t] of Object.entries(anos)) {
      const v = d.value[String(g * paso(gi) + t * paso(ti))];
      if (typeof v === "number") valores.set(Number(ano), v);
    }
    series.push({ geo, valores });
  }
  return series;
}

function leerIne(texto: string): Serie[] {
  const d = JSON.parse(texto) as { Nombre: string; Data: { Anyo: number; Valor: number | null; Secreto?: boolean }[] }[];
  const series: Serie[] = [];
  for (const s of d) {
    const geo = CCAA.find(([re]) => re.test(s.Nombre));
    if (!geo || /extranjer|español/i.test(s.Nombre)) continue;
    if (series.some((x) => x.geo === geo[1])) continue;
    series.push({ geo: geo[1], valores: new Map(s.Data.filter((x) => typeof x.Valor === "number" && !x.Secreto).map((x) => [x.Anyo, x.Valor!])) });
  }
  return series;
}

/** The latest year that most places have. */
function ultimoAno(series: Serie[], minimo: number): number | undefined {
  const cuenta = new Map<number, number>();
  for (const s of series) for (const a of s.valores.keys()) cuenta.set(a, (cuenta.get(a) ?? 0) + 1);
  return [...cuenta].filter(([, n]) => n >= minimo).map(([a]) => a).sort((a, b) => b - a)[0];
}

/** Rows of one indicator: each place and year is one fact and appears in one row only. */
function filasDeIndicador(ind: Indicador, series: Serie[], hoy: string): number {
  const ue = ind.fuente === "Eurostat";
  const nombreGeo = (g: string) => (ue ? UE27[g]![0] : CCAA.find((c) => c[1] === g)![1]);
  const enGeo = (g: string) => (ue ? UE27[g]![1] : CCAA.find((c) => c[1] === g)![2]);
  const t = ultimoAno(series, ue ? 24 : 15);
  if (!t) {
    descartes.push(`${ind.fuente} ${ind.codigo}: no hay un año con datos de casi todos los territorios`);
    return 0;
  }
  const t0 = t - 10;
  const enT = series.filter((s) => s.valores.has(t));
  const clave = (g: string, a: number) => `${ind.fuente}|${ind.codigo}|${g}|${a}`;
  const base = (texto: string, respuesta: Label, tipo: Tipo, grupo: Grupo, ano: number | string, hechos: string[]): Base => ({
    idBase: `${grupo}|${hechos.join("+")}|${tipo}`, texto, respuesta, tipo, tema: ind.tema, grupo,
    origen: ind.fuente === "Eurostat" ? `Eurostat (${ind.codigo.split("?")[0]})` : `INE (tabla ${ind.codigo})`,
    enlace: ind.enlace, licencia: ind.licencia, fecha_dato: String(ano), clave: hechos.join("+") + `|${tipo}`, hoy,
  });
  const fuente = ind.fuente === "Eurostat" ? "Eurostat" : "el INE";
  const nivel = (g: string, a: number, v: number) => `Según ${fuente}, en ${a} ${ind.nombre} ${enGeo(g)} fue de ${ind.cifra(v)}.`;
  const alterable = (v: number) => Math.abs(v) >= (ind.minimoAlterable ?? 0.5);
  // A factor between 1.5 and 1.9, or its inverse: far more than the 25 % that makes a figure false.
  const factor = (k: string) => {
    const f = 1.5 + (parseInt(sha(k).slice(0, 4), 16) / 0xffff) * 0.4;
    return parseInt(sha(k).slice(4, 5), 16) % 2 ? f : 1 / f;
  };
  const geos = orden(enT, (s) => s.geo, ind.codigo).map((s) => s.geo);
  const valor = (g: string, a: number) => series.find((s) => s.geo === g)!.valores.get(a);
  let n = 0;
  const intento = (hechos: string[], f: () => Base | undefined) => {
    if (hechos.some((h) => usadas.has(h))) return false;
    const fila = f();
    if (fila && anadir(fila, ...hechos)) n++;
    return !!fila;
  };
  const cola = [...geos];
  const tomar = (cuantos: number, f: (g: string) => Base | undefined) => {
    let hechos = 0;
    for (let i = 0; i < cola.length && hechos < cuantos; ) {
      const g = cola[i]!;
      if (intento([clave(g, t)], () => f(g))) {
        hechos++;
        cola.splice(i, 1);
      } else i++;
    }
  };
  // True figures.
  tomar(2, (g) => base(nivel(g, t, valor(g, t)!), "respaldado", ind.tipo, "oficial", t, [clave(g, t)]));
  // Changed figures: false.
  tomar(2, (g) => {
    const v = valor(g, t)!;
    if (!alterable(v)) return undefined;
    return base(nivel(g, t, Number((v * factor(clave(g, t))).toFixed(ind.dec))), "contradicho", ind.tipo, "alterada", t, [clave(g, t)]);
  });
  // A figure a little off (8–15 %): the core holds, a detail fails.
  tomar(1, (g) => {
    const v = valor(g, t)!;
    if (!alterable(v)) return undefined;
    const f = 1 + 0.08 + (parseInt(sha("matiz" + g).slice(0, 2), 16) / 255) * 0.07;
    const w = Number((v * (parseInt(sha("signo" + g).slice(0, 1), 16) % 2 ? f : 2 - f)).toFixed(ind.dec));
    return base(nivel(g, t, w), "en_parte", "matiz", "alterada", t, [clave(g, t)]);
  });
  if (!ind.sinComparar) {
    // A change with its starting year.
    const cambio = (g: string) => {
      const v0 = valor(g, t0);
      const v = valor(g, t)!;
      if (v0 === undefined || Math.abs(v - v0) / Math.max(Math.abs(v0), 1e-9) < 0.3 || !alterable(v0)) return undefined;
      return { v0, v };
    };
    const frase = (g: string, a: number, b: number) =>
      `Según ${fuente}, ${ind.nombre} ${enGeo(g)} pasó de ${ind.cifra(a)} en ${t0} a ${ind.cifra(b)} en ${t}.`;
    for (const [grupo, respuesta] of [["oficial", "respaldado"], ["alterada", "contradicho"]] as const) {
      for (const g of [...cola]) {
        const c = cambio(g);
        if (!c || !intento([clave(g, t), clave(g, t0)], () =>
          base(grupo === "oficial" ? frase(g, c.v0, c.v) : frase(g, c.v, c.v0), respuesta, "comparacion", grupo, `${t0}–${t}`, [clave(g, t), clave(g, t0)]))) continue;
        cola.splice(cola.indexOf(g), 1);
        break;
      }
    }
    // An outdated figure presented as the latest: the old value differs 10–25 % from the latest.
    for (const g of [...cola]) {
      const a = t - 5;
      const v0 = valor(g, a);
      const v = valor(g, t)!;
      if (v0 === undefined || !alterable(v)) continue;
      const d = Math.abs(v - v0) / Math.abs(v);
      if (d < 0.1 || d > 0.25) continue;
      const texto = `Según el último dato anual de ${fuente}, ${ind.nombre} ${enGeo(g)} es de ${ind.cifra(v0)}.`;
      if (intento([clave(g, t), clave(g, a)], () => base(texto, "en_parte", "desfasada", "alterada", `${a} (último: ${t})`, [clave(g, t), clave(g, a)]))) {
        cola.splice(cola.indexOf(g), 1);
        break;
      }
    }
  }
  // Ranking: the highest of all places, with a clear lead; and a false one, from the middle of the table.
  const tabla = [...enT].map((s) => ({ g: s.geo, v: s.valores.get(t)! })).sort((a, b) => b.v - a.v);
  const ambito = ue ? "el país de la Unión Europea" : "la comunidad autónoma";
  const mas = `más ${ind.femenino ? "alta" : "alto"}`;
  const sinArticulo = ind.nombre.replace(/^(la|el) /, "");
  const top = tabla[0]!;
  const lider = (g: string) => `Según ${fuente}, en ${t} ${ambito} con ${sinArticulo} ${mas} fue ${nombreGeo(g)}.`;
  const todos = ue ? enT.length === 27 : enT.length >= 17;
  if (todos && tabla.length > 2 && (top.v - tabla[1]!.v) / Math.abs(top.v) > 0.03) {
    intento([clave(top.g, t)], () => base(lider(top.g), "respaldado", "clasificacion", "oficial", t, [clave(top.g, t)]));
    const medio = tabla.slice(Math.floor(tabla.length / 3), Math.ceil((2 * tabla.length) / 3)).find((x) => !usadas.has(clave(x.g, t)));
    if (medio) intento([clave(medio.g, t)], () => base(lider(medio.g), "contradicho", "clasificacion", "alterada", t, [clave(medio.g, t)]));
  }
  // No answer yet: a year that has not ended or has no data published.
  if (parseInt(sha(ind.codigo).slice(0, 1), 16) % 2 === 0) {
    tomar(1, (g) => base(nivel(g, t + 4, valor(g, t)!), "sin_datos", "sin_respuesta", "alterada", t + 4, [clave(g, t)]));
  }
  return n;
}

async function estadisticas(hoy: string): Promise<void> {
  for (const ind of EUROSTAT) {
    const [dataset, filtros] = ind.codigo.split("?");
    const url = `https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/${dataset}?format=JSON&lang=EN&sinceTimePeriod=2010&${filtros}`;
    try {
      filasDeIndicador(ind, leerEurostat(await bajar(`eurostat-${sha(url).slice(0, 10)}.json`, url)), hoy);
    } catch (err) {
      descartes.push(`Eurostat ${ind.codigo}: ${String((err as Error).message ?? err).slice(0, 120)}`);
    }
  }
  for (const ind of INE) {
    const url = `https://servicios.ine.es/wstempus/js/ES/DATOS_TABLA/${ind.codigo}?nult=12`;
    try {
      filasDeIndicador(ind, leerIne(await bajar(`ine-${ind.codigo}.json`, url)), hoy);
    } catch (err) {
      descartes.push(`INE tabla ${ind.codigo}: ${String((err as Error).message ?? err).slice(0, 120)}`);
    }
  }
}

// ---------------------------------------------------------------- Wikidata (CC0)

interface Hecho {
  item: string;
  texto: string;
  /** The same sentence with the value of another item, which is false. */
  falso?: string;
  tipo: Tipo;
  tema: string;
  fecha: string;
}

type Fila_ = Record<string, { value: string }>;

const CONSULTAS: { nombre: string; sparql: string; hechos: (r: Fila_[]) => Hecho[] }[] = [
  {
    nombre: "elementos",
    sparql: `SELECT ?item ?l ?z WHERE { ?item wdt:P31 wd:Q11344; wdt:P1086 ?z; rdfs:label ?l. FILTER(lang(?l)="es") FILTER(?z <= 92) }`,
    hechos: (rs) => rs.map((r, i) => {
      const otro = rs[(i + 7) % rs.length]!;
      return { item: r.item!.value, texto: `El número atómico del ${r.l!.value.toLowerCase()} es ${r.z!.value}.`, falso: `El número atómico del ${r.l!.value.toLowerCase()} es ${otro.z!.value}.`, tipo: "cifra", tema: "ciencia", fecha: "estable" };
    }),
  },
  {
    nombre: "capitales",
    sparql: `SELECT ?item ?l ?cl ?sl WHERE { { SELECT ?item (COUNT(DISTINCT ?c) AS ?n) (SAMPLE(?c) AS ?cap) WHERE { ?item wdt:P31 wd:Q3624078; wdt:P36 ?c. FILTER NOT EXISTS { ?item wdt:P576 ?fin } } GROUP BY ?item } FILTER(?n = 1) ?item rdfs:label ?l; wikibase:sitelinks ?sl. ?cap rdfs:label ?cl. FILTER(lang(?l)="es") FILTER(lang(?cl)="es") } ORDER BY DESC(?sl) LIMIT 120`,
    hechos: (rs) => rs.map((r, i) => {
      const otro = rs[(i + 11) % rs.length]!;
      return { item: r.item!.value, texto: `La capital de ${r.l!.value} es ${r.cl!.value}.`, falso: `La capital de ${r.l!.value} es ${otro.cl!.value}.`, tipo: "hecho", tema: "geografía", fecha: "estable" };
    }),
  },
  {
    nombre: "montañas",
    sparql: `SELECT ?item ?l ?h WHERE { { SELECT ?item (COUNT(?x) AS ?n) (SAMPLE(?x) AS ?h) WHERE { ?item wdt:P31 wd:Q8502; wikibase:sitelinks ?sl; p:P2044/psn:P2044/wikibase:quantityAmount ?x. FILTER(?sl > 45) } GROUP BY ?item } FILTER(?n = 1) ?item rdfs:label ?l. FILTER(lang(?l)="es") }`,
    hechos: (rs) => rs.map((r) => {
      const h = Math.round(Number(r.h!.value));
      const f = parseInt(sha(r.item!.value).slice(0, 1), 16) % 2 ? 1.45 : 0.62;
      return { item: r.item!.value, texto: `El ${r.l!.value} tiene una altitud de unos ${num(h, 0)} metros.`, falso: `El ${r.l!.value} tiene una altitud de unos ${num(Math.round(h * f), 0)} metros.`, tipo: "cifra", tema: "geografía", fecha: "estable" };
    }),
  },
  {
    nombre: "obras",
    sparql: `SELECT ?item ?l ?al (MIN(YEAR(?d)) AS ?y) (COUNT(DISTINCT YEAR(?d)) AS ?ny) WHERE { ?item wdt:P31 wd:Q7725634; wdt:P50 ?a; wdt:P577 ?d; wikibase:sitelinks ?sl. FILTER(?sl > 60) ?item rdfs:label ?l. ?a rdfs:label ?al. FILTER(lang(?l)="es") FILTER(lang(?al)="es") } GROUP BY ?item ?l ?al HAVING(COUNT(DISTINCT ?a) = 1)`,
    hechos: (rs) => rs.filter((r) => r.ny!.value === "1").map((r) => {
      const y = Number(r.y!.value);
      const d = 8 + (parseInt(sha(r.item!.value).slice(0, 2), 16) % 15);
      return { item: r.item!.value, texto: `«${r.l!.value}», de ${r.al!.value}, se publicó por primera vez en ${y}.`, falso: `«${r.l!.value}», de ${r.al!.value}, se publicó por primera vez en ${y + (y + d > 2025 ? -d : d)}.`, tipo: "hecho", tema: "cultura", fecha: String(y) };
    }),
  },
  {
    nombre: "pinturas",
    sparql: `SELECT ?item ?l ?al WHERE { { SELECT ?item (COUNT(DISTINCT ?a) AS ?n) (SAMPLE(?a) AS ?au) WHERE { ?item wdt:P31 wd:Q3305213; wdt:P170 ?a; wikibase:sitelinks ?sl. FILTER(?sl > 30) } GROUP BY ?item } FILTER(?n = 1) ?item rdfs:label ?l. ?au rdfs:label ?al. FILTER(lang(?l)="es") FILTER(lang(?al)="es") }`,
    hechos: (rs) => rs.map((r, i) => {
      let otro = rs[(i + 13) % rs.length]!;
      for (let k = 14; otro.al!.value === r.al!.value && k < 40; k++) otro = rs[(i + k) % rs.length]!;
      return { item: r.item!.value, texto: `El cuadro «${r.l!.value}» es obra de ${r.al!.value}.`, falso: otro.al!.value === r.al!.value ? undefined : `El cuadro «${r.l!.value}» es obra de ${otro.al!.value}.`, tipo: "hecho", tema: "cultura", fecha: "estable" };
    }),
  },
  {
    nombre: "juegos",
    sparql: `SELECT ?item ?y ?cl WHERE { ?item wdt:P31 wd:Q159821; wdt:P585 ?d; wdt:P276 ?c. ?c wdt:P31/wdt:P279* wd:Q515; rdfs:label ?cl. FILTER(lang(?cl)="es") BIND(YEAR(?d) AS ?y) FILTER(?y < 2025) }`,
    hechos: (rs) => {
      const unicos = [...new Map(rs.map((r) => [r.item!.value, r])).values()].filter((r) => rs.filter((x) => x.item!.value === r.item!.value).length === 1);
      return unicos.map((r, i) => {
        const otro = unicos[(i + 5) % unicos.length]!;
        return { item: r.item!.value, texto: `Los Juegos Olímpicos de verano de ${r.y!.value} se celebraron en ${r.cl!.value}.`, falso: otro.cl!.value === r.cl!.value ? undefined : `Los Juegos Olímpicos de verano de ${r.y!.value} se celebraron en ${otro.cl!.value}.`, tipo: "hecho", tema: "historia", fecha: r.y!.value };
      });
    },
  },
];

async function wikidata(hoy: string): Promise<void> {
  for (const c of CONSULTAS) {
    const url = `https://query.wikidata.org/sparql?format=json&query=${encodeURIComponent(c.sparql)}`;
    try {
      const json = JSON.parse(await bajar(`wikidata-${c.nombre}.json`, url)) as { results: { bindings: Fila_[] } };
      const rs = json.results.bindings.filter((r) => !/^Q\d+$/.test(r.l?.value ?? "x"));
      rs.sort((a, b) => a.item!.value.localeCompare(b.item!.value));
      const hechos = orden(c.hechos(rs).filter((h) => !/[A-Z]\d{3,}/.test(h.texto)), (h) => h.item, c.nombre);
      let verdad = 0;
      let mentira = 0;
      for (const h of hechos) {
        const clave = `wikidata|${c.nombre}|${h.item}`;
        if (usadas.has(clave)) continue;
        const qid = h.item.split("/").pop()!;
        const fila = (texto: string, respuesta: Label, grupo: Grupo): Base => ({
          idBase: `${grupo}|${clave}`, texto, respuesta, tipo: h.tipo, tema: h.tema, grupo, origen: `Wikidata (${c.nombre})`,
          enlace: `https://www.wikidata.org/wiki/${qid}`, licencia: "CC0 1.0 (Wikidata)", fecha_dato: h.fecha, clave, hoy,
        });
        if (verdad < 7 && anadir(fila(h.texto, "respaldado", "oficial"), clave)) verdad++;
        else if (mentira < 6 && h.falso && anadir(fila(h.falso, "contradicho", "alterada"), clave)) mentira++;
        if (verdad >= 7 && mentira >= 6) break;
      }
    } catch (err) {
      descartes.push(`Wikidata ${c.nombre}: ${String((err as Error).message ?? err).slice(0, 120)}`);
    }
  }
}

// ---------------------------------------------------------------- reviewed claims (ClaimReview, debate)

/** Rating names of the fact-checkers kept, mapped to the product's labels. Anything else is left out. */
const NOTAS: Record<string, Label> = {
  falso: "contradicho", verdadero: "respaldado", verdad: "respaldado", cierto: "respaldado", real: "respaldado",
  "engañoso": "en_parte", "engañosa": "en_parte", "verdad a medias": "en_parte", "media verdad": "en_parte",
  "falta contexto": "en_parte", "fuera de contexto": "en_parte", impreciso: "en_parte", "no hay evidencias": "sin_datos", "sin evidencia": "sin_datos",
};

const TEMAS: [RegExp, string][] = [
  [/paro|emple|trabaj|salari|sueldo|contrat|desemple|autónom|jornada laboral|accidentes laborales/i, "empleo"],
  [/covid|vacun|salud|sanidad|hospital|médic|enfermed|ivermect|cáncer|virus|contagi|mascarilla|medicamento|geriatra|sobredosis/i, "salud"],
  [/inmigra|migrant|frontera|refugiad|asilo|muro|deport|expulsi/i, "inmigración"],
  [/crimen|delit|homicid|violen|policí|cárcel|prisi|armas|tiroteo|robad|privad.s de libertad|fugas|ejército|militar|otan|ataque/i, "seguridad"],
  [/emisiones|carbono|glaciar|deforest|incendi|basura|recicl|hídric|clima|pingüino|turbinas|descompon/i, "medio ambiente"],
  [/pobreza|pobre|hambre|comida|dependencia|cuidad|mujeres|natalidad|familias|adultos mayores|ahorro previsional|cotizantes|pensi/i, "sociedad"],
  [/vot|elecci|boletas|campaña|partido|congreso|senado|parlament|gobierno|president|alcald|ley\b|indulto|demandas|administraci|embajador|dominion|smartmatic|candidat|estado de/i, "política"],
  [/impuest|déficit|deuda|pib|econom|crecimiento|inflaci|precio|millones|presupuest|empresa|comercial|bono|cheques|licitaci|fondo/i, "economía"],
  [/educa|escuel|alumn|profesor|universi|estudi|inasistencia/i, "educación"],
  [/vivienda|alquiler|casero/i, "vivienda"],
];

export function temaDe(texto: string): string {
  return TEMAS.find(([re]) => re.test(texto))?.[1] ?? "otros";
}

export function tipoDe(texto: string): Tipo {
  if (/^[«"“]|dijo|afirmó|aseguró/.test(texto)) return "cita";
  if (/%|por ciento/.test(texto)) return "porcentaje";
  if (/\b(el|la|los|las) (que )?(más|menos|mayor|menor|peor|mejor|único|única|primer|primera)\b|\b(el|la|los|las) [\p{L} ]{1,40} que (más|menos)\b/iu.test(texto)) return "clasificacion";
  if (/\b(más|menos) .{1,40}\bque\b|\bfrente a\b|\bdesde\b.*\b(hasta|a)\b|\bdoble\b|\bmitad\b/i.test(texto)) return "comparacion";
  if (/\d/.test(texto)) return "cifra";
  return "hecho";
}

interface Revisada {
  idBase: string;
  texto: string;
  respuesta: Label;
  origen: string;
  enlace: string;
  fecha: string;
  licencia: string;
}

/** Same fact said twice (two outlets, two links): same normalized text, or nearly the same words and the same figures. */
export function mismoHecho(a: string, b: string): boolean {
  if (normalize(a) === normalize(b)) return true;
  const na = numbersIn(a).sort().join("|");
  const nb = numbersIn(b).sort().join("|");
  return na === nb && jaccard(contentTokens(a), contentTokens(b)) >= 0.6;
}

/** Keeps one row per fact. Reviews of one fact with different ratings disagree: the fact is left out. */
export function unirRevisadas(xs: Revisada[]): { quedan: Revisada[]; repetidas: number; enConflicto: number } {
  const grupos: Revisada[][] = [];
  for (const x of xs) {
    const g = grupos.find((g) => g.some((y) => mismoHecho(x.texto, y.texto)));
    if (g) g.push(x);
    else grupos.push([x]);
  }
  let repetidas = 0;
  let enConflicto = 0;
  const quedan: Revisada[] = [];
  for (const g of grupos) {
    if (new Set(g.map((x) => x.respuesta)).size > 1) {
      enConflicto += g.length;
      continue;
    }
    repetidas += g.length - 1;
    quedan.push(g[0]!);
  }
  return { quedan, repetidas, enConflicto };
}

const cuentasReales: Record<string, number> = {};

async function claimReview(): Promise<Revisada[]> {
  const seleccion = JSON.parse(readFileSync(join(SALIDA, "seleccion-claimreview.json"), "utf8")) as { ids: string[] };
  const quiero = new Set(seleccion.ids);
  const url = "https://storage.googleapis.com/datacommons-feeds/factcheck/latest/data.json";
  let feed: { dataFeedElement: { item?: Record<string, unknown>[] }[] };
  try {
    feed = JSON.parse(await bajar("claimreview-data.json", url));
  } catch (err) {
    descartes.push(`ClaimReview (Data Commons): ${String((err as Error).message ?? err).slice(0, 120)}`);
    return [];
  }
  const out: Revisada[] = [];
  const vistos = new Set<string>();
  for (const e of feed.dataFeedElement) {
    for (const it of e.item ?? []) {
      if (it["@type"] !== "ClaimReview") continue;
      const enlace = String(it.url ?? "");
      const texto = String(it.claimReviewed ?? "").replace(/\s+/g, " ").trim();
      const id = sha(`${enlace}|${texto}`).slice(0, 6);
      if (!quiero.has(id) || vistos.has(id)) continue;
      vistos.add(id);
      const nota = String((it.reviewRating as { alternateName?: string } | undefined)?.alternateName ?? "").trim().toLowerCase();
      const respuesta = NOTAS[nota];
      // The feed's author field is sometimes a person or a URL; the link's domain names the outlet reliably.
      const medio = new URL(enlace).host.replace(/^www\./, "");
      if (!respuesta) {
        cuentasReales["nota no reconocida"] = (cuentasReales["nota no reconocida"] ?? 0) + 1;
        continue;
      }
      out.push({
        idBase: `cr|${id}`, texto, respuesta, origen: `${medio} (ClaimReview, volcado de Data Commons)`, enlace,
        fecha: String(it.datePublished ?? ""), licencia: "Compilación del volcado bajo CC BY 4.0 (Data Commons); el texto de cada verificación es de su medio, así que solo va en la copia local",
      });
    }
  }
  cuentasReales["seleccionadas a mano"] = quiero.size;
  cuentasReales["encontradas en el volcado"] = vistos.size;
  return out;
}

const DEBATE_NOTA: Record<string, Label> = { contradicho: "contradicho", respaldado: "respaldado", impreciso: "en_parte", sin_datos: "sin_datos" };

function debate(carpeta: string | undefined): Revisada[] {
  if (!carpeta) {
    descartes.push("Referencias del debate a cuatro: no se indicó la carpeta (--debate)");
    return [];
  }
  const out: Revisada[] = [];
  for (const f of ["referencia-eldiario-elfolio.jsonl", "referencia-maldita-verificat.jsonl"]) {
    const ruta = join(carpeta, f);
    if (!existsSync(ruta)) {
      descartes.push(`Referencias del debate: falta ${f}`);
      continue;
    }
    for (const l of readFileSync(ruta, "utf8").split(/\r?\n/).filter((x) => x.trim())) {
      const r = JSON.parse(l) as { src: string; quote: string | null; verdict_norm: string };
      // Without the literal sentence the verdict cannot be tied to what was said.
      if (!r.quote || !DEBATE_NOTA[r.verdict_norm]) continue;
      out.push({
        idBase: `debate|${sha(normalize(r.quote)).slice(0, 10)}`, texto: r.quote, respuesta: DEBATE_NOTA[r.verdict_norm]!,
        origen: `Debate a cuatro de EL PAÍS (26-11-2026), revisado por ${r.src}`, enlace: `local:debate4/${f}`, fecha: "2026-11-26",
        licencia: "Referencia de medios ya usada en el banco del proyecto; ni la frase ni la conversación se copian al repositorio",
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------- main

export function finalizar(bases: Base[]): Fila[] {
  const ids = new Set<string>();
  return bases.map(({ idBase, ...f }) => {
    const pre = f.grupo === "real" ? "re" : f.grupo === "oficial" ? "of" : "al";
    let id = `${pre}-${sha(idBase).slice(0, 10)}`;
    while (ids.has(id)) id += "x";
    ids.add(id);
    return { id, ...f, reserva: enReserva(id) };
  });
}

async function main(argv: string[]): Promise<void> {
  sinRed = argv.includes("--sin-red");
  const opt = (n: string) => (argv.includes(n) ? argv[argv.indexOf(n) + 1] : undefined);
  mkdirSync(CRUDO, { recursive: true });
  const hoy = opt("--hoy") ?? new Date().toISOString().slice(0, 10);

  const revisadas = [...(await claimReview()), ...debate(opt("--debate"))];
  const { quedan, repetidas, enConflicto } = unirRevisadas(revisadas);
  cuentasReales["misma afirmación repetida"] = repetidas;
  cuentasReales["referencias en conflicto, descartadas"] = enConflicto;
  for (const r of quedan) {
    anadir({
      idBase: r.idBase, texto: r.texto, respuesta: r.respuesta, tipo: tipoDe(r.texto), tema: temaDe(r.texto), origen: r.origen,
      enlace: r.enlace, licencia: r.licencia, fecha_dato: r.fecha, grupo: "real", clave: `real|${normalize(r.texto)}`, hoy: r.fecha,
    }, `real|${normalize(r.texto)}`);
  }
  await estadisticas(hoy);
  await wikidata(hoy);

  const todas = finalizar(filas);
  // Repeated sentences anywhere, whatever the group: the same words are one fact.
  const textos = new Map<string, string>();
  for (const f of todas) {
    const k = normalize(f.texto!);
    if (textos.has(k)) throw new Error(`frase repetida: ${f.id} y ${textos.get(k)}`);
    textos.set(k, f.id);
  }
  writeFileSync(join(LOCAL, "conjunto-local.jsonl"), todas.map((f) => JSON.stringify(f)).join("\n") + "\n");
  const publicas = todas.map((f) =>
    f.grupo === "real" ? { ...f, texto: null, texto_sha: sha(f.texto!) } : f);
  writeFileSync(join(SALIDA, "conjunto.jsonl"), publicas.map((f) => JSON.stringify(f)).join("\n") + "\n");

  const cuenta = (k: keyof Fila) => todas.reduce<Record<string, number>>((m, f) => ((m[String(f[k])] = (m[String(f[k])] ?? 0) + 1), m), {});
  const resumen = {
    generado: hoy,
    filas: todas.length,
    reserva: todas.filter((f) => f.reserva).length,
    porGrupo: cuenta("grupo"),
    porRespuesta: cuenta("respuesta"),
    porTipo: cuenta("tipo"),
    porTema: cuenta("tema"),
    reales: cuentasReales,
    descartes,
    descargas: descargas.map(({ url, ...d }) => ({ ...d, url: url.length > 300 ? url.slice(0, 300) + "…" : url })),
  };
  writeFileSync(join(SALIDA, "fuentes.json"), JSON.stringify(resumen, null, 1) + "\n");
  console.log(JSON.stringify({ ...resumen, descargas: descargas.length }, null, 1));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await main(process.argv.slice(2));
}
