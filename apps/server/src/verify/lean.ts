import type { Source, SourceLean, UiLocale } from "@fcl/shared";

export interface SourceClassification {
  lean: SourceLean;
  /** Missing when nothing is known about the site: a badge that says nothing is not worth showing. */
  tag?: string;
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
  "aecid.es",
  "aecid.gob.es",
  "imserso.es",
  "comunidad.madrid",
  "xunta.gal",
  "gencat.cat",
  "juntadeandalucia.es",
  "gva.es",
  "euskadi.eus",
  "madrid.es",
  "barcelona.cat",
  "tribunalconstitucional.es",
  "tribunaldecuentas.es",
  "fiscal.es",
  "defensordelpueblo.es",
  "agenciatributaria.es",
  "mitma.gob.es",
  "transportes.gob.es",
  "educacionfpydeportes.gob.es",
  "eurostat.ec.europa.eu",
  "census.gov",
  "bls.gov",
  "cdc.gov",
  "congress.gov",
  "supremecourt.gov",
  "whitehouse.gov",
  "federalreserve.gov",
  "cbo.gov",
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
  "elnacional.cat",
  "diario-red.com",
  "lamarea.com",
  "elobrero.es",
  "msnbc.com",
  "motherjones.com",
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
  "servimedia.es",
  "telecinco.es",
  "cuatro.com",
  "mediaset.es",
  "democrata.es",
  "infobae.com",
  "niusdiario.es",
  "economiadigital.es",
  "noticiastrabajo.es",
  "valenciaplaza.com",
  "elperiodicoextremadura.com",
  "canalextremadura.es",
  "cmmedia.es",
  "diariocordoba.com",
  "directoressociales.com",
  "hayderecho.com",
  "amnesty.org",
  "es.amnesty.org",
  "npr.org",
  "pbs.org",
  "axios.com",
  "politico.com",
  "thehill.com",
  "washingtonpost.com",
  "cnn.com",
  "abcnews.go.com",
  "cbsnews.com",
  "nbcnews.com",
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
  "herqles.com",
  "nationalreview.com",
  "nypost.com",
]);

const SPECIALIZED_MAP: { set: Set<string>; tag: string }[] = [
  { set: new Set(["marca.com", "as.com", "mundodeportivo.com", "sport.es", "relevo.com", "superdeporte.es"]), tag: "Deportes" },
  { set: new Set(["neocine.es", "filmaffinity.com", "imdb.com", "sensacine.com", "espinof.com", "fotogramas.es", "rottentomatoes.com"]), tag: "Cine / Cultura" },
  { set: new Set(["xataka.com", "genbeta.com", "applesfera.com", "hipertextual.com", "theverge.com", "techcrunch.com"]), tag: "Tecnología" },
  { set: new Set(["nature.com", "science.org", "thelancet.com", "nejm.org", "pubmed.ncbi.nlm.nih.gov", "agenciasinc.es", "csic.es"]), tag: "Ciencia" },
  { set: new Set(["statista.com", "datosmacro.expansion.com", "epdata.es", "ourworldindata.org", "funcas.es", "fedea.net"]), tag: "Datos" },
];

/** Spam, forums and social networks: never shown as a source, whatever they say. */
const BLOCKED_DOMAINS = new Set([
  "hijoputismo.com",
  "forocoches.com",
  "reddit.com",
  "tiktok.com",
  "instagram.com",
  "facebook.com",
  "x.com",
  "twitter.com",
  "threads.net",
  "pinterest.com",
  "quora.com",
]);

const VIDEO_DOMAINS = new Set(["youtube.com", "youtu.be"]);

/** Automated AI "fact-checkers" and summarizers: no human editor stands behind them. */
const AI_CHECKER_DOMAINS = new Set([
  "facthem.es",
  "facthem.eu",
  "debatesinmentiras.com",
  "verdadpolitica.es",
  "datosclaros.es",
  "testpolitica.com",
  "politicaelectoral.com",
]);

/** Party websites: they speak for one side, so they are neither press nor an official record. */
const PARTY_DOMAINS = new Set(["pp.es", "psoe.es", "voxespana.es", "sumar.es", "podemos.info"]);

const HUMAN_FACT_CHECKERS =
  /(^|\.)(maldita\.es|newtral\.es|verificat\.cat|verifica\.efe\.com|chequeado\.com|factcheck\.org|politifact\.com|snopes\.com|fullfact\.org)$/;

/** Tags of the sources shown only when nothing better was cited. */
export const LOW_PRIORITY_TAGS = new Set(["Vídeo", "Verificador IA", "Partido político", "Video", "AI fact-checker", "Political party"]);

export function normalizeHost(raw: string): string {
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

const ENGLISH_TAGS: Record<string, string> = {
  "Vídeo": "Video",
  "Verificador IA": "AI fact-checker",
  "Partido político": "Political party",
  "Red social / foro": "Social media / forum",
  "Oficial": "Official",
  "Centroderecha · Regional": "Center-right · Regional",
  "Derecha": "Right",
  "Izquierda": "Left",
  "Centro": "Center",
  "Enciclopedia": "Encyclopedia",
  "Verificador": "Fact-checker",
  "Cultura": "Culture",
  "Deportes": "Sports",
  "Salud / Ciencia": "Health / Science",
  "Economía": "Economy",
  "Tecnología": "Technology",
  "Prensa local": "Local press",
  "Organización": "Organization",
  "Cine / Cultura": "Film / Culture",
  "Ciencia": "Science",
  "Datos": "Data",
};

export function isFactChecker(tag?: string): boolean {
  return tag === "Verificador" || tag === ENGLISH_TAGS.Verificador;
}

export function classifySource(titleOrUrl: string, locale: UiLocale = "es"): SourceClassification {
  const source = classify(titleOrUrl);
  if (locale === "en" && source.tag) return { ...source, tag: ENGLISH_TAGS[source.tag] };
  return source;
}

function classify(titleOrUrl: string): SourceClassification {
  const host = normalizeHost(titleOrUrl);
  if (!host) return { lean: "otro" };

  if (matchesSet(host, VIDEO_DOMAINS)) return { lean: "otro", tag: "Vídeo" };
  if (matchesSet(host, AI_CHECKER_DOMAINS)) return { lean: "otro", tag: "Verificador IA" };
  if (matchesSet(host, PARTY_DOMAINS)) return { lean: "otro", tag: "Partido político" };
  if (matchesSet(host, BLOCKED_DOMAINS)) return { lean: "otro", tag: "Red social / foro" };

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
  if (matchesSet(host, VOCENTO_DOMAINS)) return { lean: "derecha", tag: "Centroderecha · Regional" };
  if (matchesSet(host, RIGHT_DOMAINS)) return { lean: "derecha", tag: "Derecha" };
  if (matchesSet(host, LEFT_DOMAINS)) return { lean: "izquierda", tag: "Izquierda" };
  if (matchesSet(host, CENTER_DOMAINS)) {
    if (host.includes("wikipedia.org")) return { lean: "centro", tag: "Enciclopedia" };
    if (HUMAN_FACT_CHECKERS.test(host)) {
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

  return { lean: "otro" };
}

/** True for spam, forums and social networks, which are never shown as sources. */
export function isBlockedSource(host: string): boolean {
  const h = normalizeHost(host);
  return h !== "" && matchesSet(h, BLOCKED_DOMAINS);
}

/**
 * How much a source is worth showing on the card. 1: official records and human fact-checkers. 2: established press,
 * balanced by editorial line. 3: local, specialized, encyclopedias and other informative sites. 4: videos, automated AI
 * checkers and party websites, shown only when better sources are missing.
 */
export type SourceTier = 1 | 2 | 3 | 4;

export function sourceTier(cls: SourceClassification): SourceTier {
  if (cls.tag && LOW_PRIORITY_TAGS.has(cls.tag)) return 4;
  if (cls.lean === "oficial" || isFactChecker(cls.tag)) return 1;
  if ((cls.lean === "izquierda" || cls.lean === "centro" || cls.lean === "derecha") && cls.tag !== "Enciclopedia" && cls.tag !== ENGLISH_TAGS.Enciclopedia) return 2;
  return 3;
}

export function classifySourceLean(titleOrUrl: string): SourceLean {
  return classifySource(titleOrUrl).lean;
}

export function summarizeConsensus(sources: Source[], modelContrast?: string, locale: UiLocale = "es"): string | undefined {
  const en = locale === "en";
  const leans = new Set(sources.map((s) => s.lean ?? "otro"));
  const hasOfficial = leans.has("oficial");
  const hasLeft = leans.has("izquierda");
  const hasRight = leans.has("derecha");
  if (sources.length === 1 && !hasOfficial) return en ? "The search returned only one linked source." : "La búsqueda solo aportó una fuente enlazada.";

  const clean = modelContrast?.trim();
  if (
    clean && clean.length >= 6 && sources.length > 1
    && (!en || (!/^none$/i.test(clean)
      && (!/official|government/i.test(clean) || hasOfficial)
      && (!/\b(?:left|right|progressive|conservative)\b/i.test(clean) || (hasLeft && hasRight))))
    && !/^ningun[oa]?$/i.test(clean)
    && (!/oficial|\bBOE\b|\bINE\b/i.test(clean) || hasOfficial)
    && (!/izquierda|derecha|progresista|conservador/i.test(clean) || (hasLeft && hasRight))
  ) return clean;

  const hasCenter = leans.has("centro");
  const hasLocal = leans.has("local");
  const hasSpec = leans.has("especializado");

  if (hasLeft && hasRight && hasOfficial) return en ? "Official sources and outlets on the left and right were consulted." : "Fuentes oficiales y medios de izquierda y derecha consultados.";
  if (hasLeft && hasRight) return en ? "The search covered outlets on the left and right." : "Contraste transversal: fuentes de izquierda y derecha consultadas.";
  if (hasOfficial && (hasLeft || hasRight || hasCenter)) return en ? "Official figures were checked against news reports." : "Dato oficial contrastado con prensa.";
  if (hasOfficial) return en ? "Based on an official source." : "Basado en fuente oficial / institucional.";
  if (hasLeft && !hasRight && !hasCenter) return en ? "Only left-leaning outlets were found." : "Fuentes halladas solo en medios de línea progresista.";
  if (hasRight && !hasLeft && !hasCenter) return en ? "Only right-leaning outlets were found." : "Fuentes halladas solo en medios de línea conservadora.";
  if (hasCenter) return en ? "Sources include news agencies, fact-checkers or mainstream outlets." : "Fuentes de agencias, verificadores o prensa generalista.";
  if (hasLocal || hasSpec) return en ? "Based on local reporting or specialist sources." : "Basado en prensa local o fuentes especializadas.";
  if (sources.length > 0 && sources.every((s) => s.tag && LOW_PRIORITY_TAGS.has(s.tag))) {
    return en ? "Only videos, party websites or automated summaries were found. Check other sources too." : "Solo hay vídeos, webs de partidos o resúmenes automáticos; conviene contrastarlo.";
  }
  return undefined;
}