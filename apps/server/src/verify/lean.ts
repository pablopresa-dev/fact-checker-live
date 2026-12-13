import type { Source, SourceLean } from "@fcl/shared";

export interface SourceClassification {
  lean: SourceLean;
  tag: string;
}

const OFFICIAL_EXACT = new Set([
  "ine.es",
  "boe.es",
  "bde.es",
  "sepe.es",
  "seg-social.es",
  "congreso.es",
  "senado.es",
  "poderjudicial.es",
  "lamoncloa.gob.es",
  "interior.gob.es",
  "hacienda.gob.es",
  "mites.gob.es",
  "sanidad.gob.es",
  "inclusion.gob.es",
  "ec.europa.eu",
  "europa.eu",
  "ecb.europa.eu",
  "who.int",
  "imf.org",
  "worldbank.org",
  "oecd.org",
  "un.org",
  "acnur.org",
  "unhcr.org",
  "cis.es",
  "aemet.es",
  "dgt.es",
  "cnmc.es",
  "airef.es",
]);

const LEFT_DOMAINS = new Set([
  "elpais.com",
  "eldiario.es",
  "publico.es",
  "cadenaser.com",
  "infolibre.es",
  "lasexta.com",
  "elplural.com",
  "huffingtonpost.es",
  "ctxt.es",
  "elsaltodiario.com",
  "diariosabemos.com",
  "alternativaseconomicas.coop",
  "elperiodico.com",
  "epe.es",
  "naiz.eus",
  "berria.eus",
  "ara.cat",
  "theguardian.com",
  "nytimes.com",
]);

const CENTER_DOMAINS = new Set([
  "rtve.es",
  "efe.com",
  "verifica.efe.com",
  "europapress.es",
  "reuters.com",
  "apnews.com",
  "bbc.com",
  "bbc.co.uk",
  "maldita.es",
  "newtral.es",
  "verificat.cat",
  "chequeado.com",
  "factcheck.org",
  "politifact.com",
  "snopes.com",
  "fullfact.org",
  "lavanguardia.com",
  "20minutos.es",
  "eleconomista.es",
  "expansion.com",
  "cincodias.elpais.com",
  "elconfidencial.com",
  "elindependiente.com",
  "lavozdegalicia.es",
  "heraldo.es",
  "levante-emv.com",
  "farodevigo.es",
  "lne.es",
  "laopiniondemurcia.es",
  "diariodemallorca.es",
  "diariodesevilla.es",
  "diariodecadiz.es",
  "malagahoy.es",
  "diariodeleon.es",
  "deia.eus",
  "noticiasdenavarra.com",
  "bloomberg.com",
  "ft.com",
  "wikipedia.org",
  "es.wikipedia.org",
  "en.wikipedia.org",
]);

// Vocento regional press + conservative national press
const VOCENTO_DOMAINS = new Set([
  "laverdad.es",
  "elcorreo.com",
  "diariovasco.com",
  "ideal.es",
  "diariosur.es",
  "hoy.es",
  "lasprovincias.es",
  "elnortedecastilla.es",
  "elcomercio.es",
  "eldiariomontanes.es",
  "larioja.com",
  "burgosconecta.es",
  "leonoticias.com",
  "salamancahoy.es",
]);

const RIGHT_DOMAINS = new Set([
  "elmundo.es",
  "abc.es",
  "larazon.es",
  "eldebate.com",
  "okdiario.com",
  "vozpopuli.com",
  "elespanol.com",
  "theobjective.com",
  "libertaddigital.com",
  "cope.es",
  "ondacero.es",
  "antena3.com",
  "esdiario.com",
  "gaceta.es",
  "diariodenavarra.es",
  "wsj.com",
  "foxnews.com",
]);

const SPECIALIZED_MAP: { set: Set<string>; tag: string }[] = [
  { set: new Set(["marca.com", "as.com", "mundodeportivo.com", "sport.es", "relevo.com", "superdeporte.es"]), tag: "Deportes" },
  { set: new Set(["neocine.es", "filmaffinity.com", "imdb.com", "sensacine.com", "espinof.com", "fotogramas.es", "rottentomatoes.com"]), tag: "Cine / Cultura" },
  { set: new Set(["xataka.com", "genbeta.com", "applesfera.com", "hipertextual.com", "theverge.com", "techcrunch.com"]), tag: "Tecnología" },
  { set: new Set(["nature.com", "science.org", "thelancet.com", "nejm.org", "pubmed.ncbi.nlm.nih.gov", "agenciasinc.es", "csic.es"]), tag: "Ciencia" },
  { set: new Set(["statista.com", "datosmacro.expansion.com", "epdata.es", "ourworldindata.org", "funcas.es", "fedea.net"]), tag: "Datos" },
];

function normalizeHost(raw: string): string {
  let host = raw.trim().toLowerCase();
  try {
    if (host.startsWith("http://") || host.startsWith("https://")) {
      host = new URL(host).hostname.toLowerCase();
    }
  } catch {
    /* keep raw */
  }
  return host.replace(/^www\./, "");
}

function matchesSet(host: string, set: Set<string>): boolean {
  if (set.has(host)) return true;
  for (const d of set) {
    if (host.endsWith("." + d)) return true;
  }
  return false;
}

export function classifySource(titleOrUrl: string): SourceClassification {
  const host = normalizeHost(titleOrUrl);
  if (!host) return { lean: "otro", tag: "Fuente" };

  if (
    matchesSet(host, OFFICIAL_EXACT) ||
    host.endsWith(".gob.es") ||
    host.endsWith(".gov") ||
    host.endsWith(".gov.uk") ||
    host.endsWith(".europa.eu") ||
    host.endsWith(".edu")
  ) {
    return { lean: "oficial", tag: "Oficial" };
  }
  if (matchesSet(host, VOCENTO_DOMAINS)) return { lean: "derecha", tag: "Centro-Der · Regional" };
  if (matchesSet(host, RIGHT_DOMAINS)) return { lean: "derecha", tag: "Der" };
  if (matchesSet(host, LEFT_DOMAINS)) return { lean: "izquierda", tag: "Izq" };
  if (matchesSet(host, CENTER_DOMAINS)) {
    if (host.includes("wikipedia.org")) return { lean: "centro", tag: "Enciclopedia" };
    if (/(maldita\.es|newtral\.es|verificat\.cat|verifica\.efe\.com|chequeado\.com|factcheck\.org|politifact\.com|snopes\.com|fullfact\.org)/.test(host)) {
      return { lean: "centro", tag: "Verificador" };
    }
    return { lean: "centro", tag: "Centro" };
  }

  for (const group of SPECIALIZED_MAP) {
    if (matchesSet(host, group.set)) return { lean: "especializado", tag: group.tag };
  }

  // Domain heuristics so regional/specialized outlets never show a blank "WEB"
  if (/(cine|film|serie|cultura|musica|libro|teatro)/.test(host)) return { lean: "especializado", tag: "Cultura" };
  if (/(deporte|futbol|basket|tenis|motor|marca|gol)/.test(host)) return { lean: "especializado", tag: "Deportes" };
  if (/(salud|medic|clinic|hospital|ciencia|bio|fisi)/.test(host)) return { lean: "especializado", tag: "Salud / Ciencia" };
  if (/(econom|finanz|bolsa|banco|fiscal|emprend)/.test(host)) return { lean: "especializado", tag: "Economía" };
  if (/(tech|tecno|informatic|software|hardware|movil)/.test(host)) return { lean: "especializado", tag: "Tecnología" };
  if (/(24horas|noticias|diario|periodico|vozde|hoy|heraldo|gaceta|cronica|digital|info|prensa|tv|radio)/.test(host)) {
    return { lean: "local", tag: "Prensa local" };
  }
  if (host.endsWith(".org")) return { lean: "especializado", tag: "Organización" };

  return { lean: "otro", tag: "Fuente" };
}

export function classifySourceLean(titleOrUrl: string): SourceLean {
  return classifySource(titleOrUrl).lean;
}

export function summarizeConsensus(sources: Source[], modelContrast?: string): string | undefined {
  const leans = new Set(sources.map((s) => s.lean ?? "otro"));
  const hasOfficial = leans.has("oficial");
  const hasLeft = leans.has("izquierda");
  const hasRight = leans.has("derecha");
  if (sources.length === 1 && !hasOfficial) return "La búsqueda solo aportó una fuente enlazada.";

  const clean = modelContrast?.trim();
  if (
    clean && clean.length >= 6 && sources.length > 1
    && !/^ningun[oa]?$/i.test(clean)
    && (!/oficial|\bBOE\b|\bINE\b/i.test(clean) || hasOfficial)
    && (!/izquierda|derecha|progresista|conservador/i.test(clean) || (hasLeft && hasRight))
  ) return clean;

  const hasCenter = leans.has("centro");
  const hasLocal = leans.has("local");
  const hasSpec = leans.has("especializado");

  if (hasLeft && hasRight && hasOfficial) return "Fuentes oficiales y medios de izquierda y derecha consultados.";
  if (hasLeft && hasRight) return "Contraste transversal: fuentes de izquierda y derecha consultadas.";
  if (hasOfficial && (hasLeft || hasRight || hasCenter)) return "Dato oficial contrastado con prensa.";
  if (hasOfficial) return "Basado en fuente oficial / institucional.";
  if (hasLeft && !hasRight && !hasCenter) return "Fuentes halladas solo en medios de línea progresista.";
  if (hasRight && !hasLeft && !hasCenter) return "Fuentes halladas solo en medios de línea conservadora.";
  if (hasCenter) return "Fuentes de agencias, verificadores o prensa generalista.";
  if (hasLocal || hasSpec) return "Basado en prensa local o fuentes especializadas.";
  return undefined;
}