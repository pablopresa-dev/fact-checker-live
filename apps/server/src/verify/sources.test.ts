import { test } from "node:test";
import assert from "node:assert/strict";
import type { GenerateContentResponse } from "@google/genai";
import type { Source } from "@fcl/shared";
import { finishVerdict, groundingSources, selectSources, type SourceCandidate } from "./google.ts";
import { classifySource, isBlockedSource, sourceTier, summarizeConsensus } from "./lean.ts";

/** Gemini names each cited chunk by its site and links through its own redirect. */
const cand = (site: string): SourceCandidate => ({
  title: site,
  url: `https://vertexaisearch.cloud.google.com/grounding-api-redirect/${encodeURIComponent(site)}`,
});
const sites = (sources: Source[]) => sources.map((s) => s.title);

test("spam, forums and social networks are never shown, even when they are the only citation", () => {
  for (const site of [
    "hijoputismo.com",
    "forocoches.com",
    "reddit.com",
    "old.reddit.com",
    "tiktok.com",
    "instagram.com",
    "facebook.com",
    "m.facebook.com",
    "x.com",
    "twitter.com",
    "threads.net",
    "pinterest.com",
    "es.pinterest.com",
    "quora.com",
  ]) {
    assert.ok(isBlockedSource(site), site);
    assert.deepEqual(selectSources([cand(site)]), [], site);
  }
  // Look-alike hosts are not blocked.
  for (const site of ["netflix.com", "box.com", "elpais.com"]) assert.equal(isBlockedSource(site), false, site);
  assert.deepEqual(sites(selectSources([cand("forocoches.com"), cand("ine.es"), cand("x.com")])), ["ine.es"]);
  // A blocked site reported as the chunk's domain is dropped whatever its title says.
  assert.deepEqual(selectSources([{ title: "Hilo sobre el paro", url: "https://www.reddit.com/r/spain/1", domain: "reddit.com" }]), []);
  // Its real link is enough when neither title nor domain names the site.
  assert.deepEqual(selectSources([{ title: "Hilo sobre el paro", url: "https://www.forocoches.com/foro/showthread.php?t=1" }]), []);
});

test("official records and human fact-checkers come before press, and press before YouTube, AI checkers and parties", () => {
  const picked = selectSources([
    cand("youtube.com"),
    cand("facthem.es"),
    cand("pp.es"),
    cand("elpais.com"),
    cand("maldita.es"),
    cand("ine.es"),
    cand("elmundo.es"),
  ]);
  assert.deepEqual(sites(picked), ["maldita.es", "ine.es", "elpais.com", "elmundo.es"]);
  assert.deepEqual(picked.map((s) => s.tag), ["Verificador", "Oficial", "Izquierda", "Derecha"]);
});

test("every cited chunk is ranked: a fifth official source is not lost behind four earlier weak ones", () => {
  const picked = selectSources([
    cand("youtube.com"),
    cand("youtu.be"),
    cand("debatesinmentiras.com"),
    cand("psoe.es"),
    cand("boe.es"),
    cand("lavanguardia.com"),
  ]);
  assert.deepEqual(sites(picked), ["boe.es", "lavanguardia.com"]);
});

test("press is balanced by editorial line before repeating a side", () => {
  const picked = selectSources([
    cand("elpais.com"),
    cand("eldiario.es"),
    cand("publico.es"),
    cand("abc.es"),
    cand("rtve.es"),
    cand("elmundo.es"),
  ]);
  assert.deepEqual(sites(picked), ["elpais.com", "abc.es", "rtve.es", "eldiario.es"]);
  const leans = new Set(picked.map((s) => s.lean));
  assert.ok(leans.has("izquierda") && leans.has("derecha") && leans.has("centro"));

  // With only two slots left after official sources, left and right win over a second centre outlet.
  const tight = selectSources([cand("ine.es"), cand("bde.es"), cand("efe.com"), cand("europapress.es"), cand("elpais.com"), cand("abc.es")]);
  assert.deepEqual(sites(tight), ["ine.es", "bde.es", "elpais.com", "abc.es"]);
  assert.equal(summarizeConsensus(tight), "Fuentes oficiales y medios de izquierda y derecha consultados.");
});

test("local, specialized and encyclopedic sites rank after national press but before weak sources", () => {
  const picked = selectSources([
    cand("es.wikipedia.org"),
    cand("youtube.com"),
    cand("statista.com"),
    cand("elconfidencial.com"),
    cand("facthem.eu"),
  ]);
  assert.deepEqual(sites(picked), ["elconfidencial.com", "es.wikipedia.org", "statista.com"]);
  assert.equal(sourceTier(classifySource("es.wikipedia.org")), 3);
});

test("weak sources fill the card only when fewer than two solid ones were cited, and never beyond two", () => {
  // Two solid sources: no YouTube, AI checker or party at all.
  assert.deepEqual(sites(selectSources([cand("youtube.com"), cand("ine.es"), cand("verificat.cat"), cand("facthem.es")])), [
    "ine.es",
    "verificat.cat",
  ]);
  // One solid source: one weak source completes it.
  assert.deepEqual(sites(selectSources([cand("youtube.com"), cand("elpais.com"), cand("facthem.es")])), ["elpais.com", "youtube.com"]);
  // Only an official video: it still backs the claim instead of leaving it without sources.
  const alone = selectSources([cand("youtube.com")]);
  assert.deepEqual(sites(alone), ["youtube.com"]);
  assert.equal(alone[0]?.tag, "Vídeo");
  const answer = "ALCANCE: coincide\nNUCLEO: cierto\nDETALLES: exactos\nVEREDICTO: verdadero\nRESUMEN: x";
  assert.equal(finishVerdict(answer, alone, "google").label, "respaldado");
  // Only weak sources: at most two of them.
  assert.equal(selectSources([cand("youtube.com"), cand("facthem.es"), cand("pp.es"), cand("voxespana.es")]).length, 2);
  assert.equal(
    summarizeConsensus(selectSources([cand("youtube.com"), cand("facthem.es")])),
    "Solo hay vídeos, webs de partidos o resúmenes automáticos; conviene contrastarlo.",
  );
});

test("duplicates by title, link or site are shown once and at most four sources are kept", () => {
  const picked = selectSources([
    cand("ine.es"),
    cand("ine.es"),
    { title: "INE - Encuesta de Población Activa", url: "https://www.ine.es/epa" },
    cand("boe.es"),
    cand("elpais.com"),
    cand("abc.es"),
    cand("rtve.es"),
  ]);
  assert.deepEqual(sites(picked), ["ine.es", "boe.es", "elpais.com", "abc.es"]);
  assert.equal(selectSources([cand("ine.es"), cand("boe.es"), cand("bde.es")], 2).length, 2);
});

test("grounding sources rank all cited chunks and drop blocked ones", () => {
  const groundingChunks = [
    { web: { title: "youtube.com", uri: "https://vertexaisearch.cloud.google.com/r/0" } },
    { web: { title: "reddit.com", uri: "https://vertexaisearch.cloud.google.com/r/1" } },
    { web: { title: "facthem.es", uri: "https://vertexaisearch.cloud.google.com/r/2" } },
    { web: { title: "psoe.es", uri: "https://vertexaisearch.cloud.google.com/r/3" } },
    { web: { title: "ine.es", uri: "https://vertexaisearch.cloud.google.com/r/4" } },
    { web: { title: "abc.es", uri: "https://vertexaisearch.cloud.google.com/r/5" } },
    { web: { title: "sin citar", uri: "https://example.org/x" } },
  ];
  const res = {
    candidates: [{ groundingMetadata: { groundingChunks, groundingSupports: [{ groundingChunkIndices: [0, 1, 2, 3] }, { groundingChunkIndices: [4, 5] }] } }],
  } as GenerateContentResponse;
  assert.deepEqual(sites(groundingSources(res)), ["ine.es", "abc.es"]);
});

test("the extended catalogue classifies official, press and partisan outlets instead of leaving them as otro", () => {
  const expect: Record<string, string> = {
    // Official
    "aecid.es": "oficial",
    "aecid.gob.es": "oficial",
    "imserso.es": "oficial",
    "comunidad.madrid": "oficial",
    "xunta.gal": "oficial",
    "gencat.cat": "oficial",
    "juntadeandalucia.es": "oficial",
    "gva.es": "oficial",
    "euskadi.eus": "oficial",
    "madrid.es": "oficial",
    "barcelona.cat": "oficial",
    "tribunalconstitucional.es": "oficial",
    "tribunaldecuentas.es": "oficial",
    "fiscal.es": "oficial",
    "defensordelpueblo.es": "oficial",
    "agenciatributaria.es": "oficial",
    "sede.agenciatributaria.gob.es": "oficial",
    "mitma.gob.es": "oficial",
    "transportes.gob.es": "oficial",
    "educacionfpydeportes.gob.es": "oficial",
    "eurostat.ec.europa.eu": "oficial",
    "census.gov": "oficial",
    "bls.gov": "oficial",
    "cdc.gov": "oficial",
    "congress.gov": "oficial",
    "supremecourt.gov": "oficial",
    "whitehouse.gov": "oficial",
    "federalreserve.gov": "oficial",
    "cbo.gov": "oficial",
    // Centre: agencies, TV, general press
    "servimedia.es": "centro",
    "telecinco.es": "centro",
    "cuatro.com": "centro",
    "mediaset.es": "centro",
    "democrata.es": "centro",
    "infobae.com": "centro",
    "niusdiario.es": "centro",
    "economiadigital.es": "centro",
    "noticiastrabajo.es": "centro",
    "valenciaplaza.com": "centro",
    "elperiodicoextremadura.com": "centro",
    "canalextremadura.es": "centro",
    "cmmedia.es": "centro",
    "diariocordoba.com": "centro",
    "directoressociales.com": "centro",
    "hayderecho.com": "centro",
    "amnesty.org": "centro",
    "es.amnesty.org": "centro",
    "npr.org": "centro",
    "pbs.org": "centro",
    "axios.com": "centro",
    "politico.com": "centro",
    "thehill.com": "centro",
    "washingtonpost.com": "centro",
    "cnn.com": "centro",
    "edition.cnn.com": "centro",
    "abcnews.go.com": "centro",
    "cbsnews.com": "centro",
    "nbcnews.com": "centro",
    // Left
    "elnacional.cat": "izquierda",
    "diario-red.com": "izquierda",
    "lamarea.com": "izquierda",
    "elobrero.es": "izquierda",
    "msnbc.com": "izquierda",
    "motherjones.com": "izquierda",
    // Right
    "herqles.com": "derecha",
    "nationalreview.com": "derecha",
    "nypost.com": "derecha",
  };
  for (const [host, lean] of Object.entries(expect)) {
    assert.equal(classifySource(host).lean, lean, host);
    assert.equal(classifySource(`https://www.${host}/noticia`).lean, lean, `${host} as a link`);
  }
});

test("weak and blocked sites get a clear tag, and fact-checkers keep theirs", () => {
  assert.deepEqual(classifySource("ejemplo-desconocido.net"), { lean: "otro" }, "nothing known, no badge");
  assert.deepEqual(classifySource("youtube.com"), { lean: "otro", tag: "Vídeo" });
  assert.deepEqual(classifySource("m.youtube.com"), { lean: "otro", tag: "Vídeo" });
  for (const host of ["facthem.es", "facthem.eu", "debatesinmentiras.com", "verdadpolitica.es", "datosclaros.es", "testpolitica.com", "politicaelectoral.com"]) {
    assert.deepEqual(classifySource(host), { lean: "otro", tag: "Verificador IA" }, host);
    assert.equal(sourceTier(classifySource(host)), 4, host);
  }
  for (const host of ["pp.es", "psoe.es", "voxespana.es", "sumar.es", "podemos.info"]) {
    assert.deepEqual(classifySource(host), { lean: "otro", tag: "Partido político" }, host);
    assert.equal(sourceTier(classifySource(host)), 4, host);
  }
  for (const host of ["maldita.es", "newtral.es", "verificat.cat", "verifica.efe.com", "chequeado.com", "factcheck.org", "politifact.com", "snopes.com", "fullfact.org"]) {
    assert.equal(classifySource(host).tag, "Verificador", host);
    assert.equal(sourceTier(classifySource(host)), 1, host);
  }
  assert.equal(classifySource("efe.com").tag, "Centro", "the agency itself is press, not a fact-checker");
  assert.equal(sourceTier(classifySource("efe.com")), 2);
  assert.equal(sourceTier(classifySource("ine.es")), 1);
  assert.equal(sourceTier(classifySource("diariodeburgos.es")), 3, "local press");
});
