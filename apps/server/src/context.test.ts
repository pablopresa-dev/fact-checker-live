import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { Claim, ServerMsg, Speaker } from "@fcl/shared";
import { groundClaim } from "./brief.ts";
import { config } from "./config.ts";
import { DETECTOR_SYSTEM, detectClaims, type DetectedClaim, type DetectInput } from "./detector.ts";
import { EchoFilter } from "./echo.ts";
import { gemini } from "./gemini.ts";
import { soundsIronic } from "./housekeeping.ts";
import { Session } from "./session.ts";
import { changesOneFact, correctionMarker, normalize, openReference, spokenNumbers, statesWithdrawn } from "./text.ts";
import type { VerifyOutcome } from "./verify/index.ts";

// Simulated model answers only: any real request fails the test instead of reaching the network.
globalThis.fetch = (() => Promise.reject(new Error("sin red en las pruebas"))) as typeof fetch;
config.apiKey ||= "clave-de-prueba";

const TODAY = "2026-12-16";
const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1));
};

// ---------------------------------------------------------------- pure helpers

test("a figure counts as said in words, digits or both", () => {
  for (const [text, expected] of [
    ["mil ciento ochenta y cuatro euros", [1184]],
    ["1.184 euros", [1184]],
    ["tres millones y medio", [3500000]],
    ["6 millones 27.000 personas", [6027000]],
    ["dos mil diecinueve", [2019]],
    ["ciento doce mil millones", [112000000000]],
    ["de 4.000 a 12.000", [4000, 12000]],
  ] as const) assert.deepEqual(spokenNumbers(text), expected, text);
});

test("a reference left open is recognized, a resolved or self-contained one is not", () => {
  for (const claim of ["Esa ley se aprobó en 2010.", "El PP votó en contra de esa norma.", "Eso subió un 10 %.",
    "Allí el paro es del 20 %.", "El alquiler cuesta el doble.", "En aquel año cerraron tres fábricas."]) {
    assert.ok(openReference(claim), claim);
  }
  for (const claim of ["La ley de costas se aprobó en 1988 y esa ley sigue en vigor.", "Esa ley de amnistía se aprobó en 2024.",
    "Este año el paro bajó.", "En Portugal la luz cuesta la mitad que en España.", "La deuda es el doble que en 2010.",
    "El paro bajó un 10 %."]) {
    assert.ok(!openReference(claim), claim);
  }
});

test("a rewrite may only use figures, dates and names that were heard or are in the brief", () => {
  const ground = (claim: string, heard: string, brief?: Parameters<typeof groundClaim>[3]) =>
    groundClaim(claim, heard, heard, brief, TODAY);
  // Resolved with what was said.
  assert.deepEqual(ground("La ley de costas se aprobó en 1988.", "la ley de costas. esa ley se aprobó en mil novecientos ochenta y ocho"),
    { claim: "La ley de costas se aprobó en 1988." });
  assert.deepEqual(ground("El paro bajó en 2025.", "el paro bajó el año pasado"), { claim: "El paro bajó en 2025." });
  assert.deepEqual(ground("Existe una ley de 1978.", "existe una ley del 78"), { claim: "Existe una ley de 1978." });
  assert.deepEqual(ground("La gasolina está a 1,60 euros.", "la gasolina está a uno sesenta"), { claim: "La gasolina está a 1,60 euros." });
  assert.deepEqual(ground("El INE dice que el paro es del 10 %.", "lo dice el Instituto Nacional de Estadística, el paro es del diez por ciento"),
    { claim: "El INE dice que el paro es del 10 %." });
  // The brief can name somebody; the conversation never said the name.
  assert.deepEqual(ground("Marta Gil cerró dos hospitales.", "cerró dos hospitales", { participants: [{ name: "Marta Gil" }] }),
    { claim: "Marta Gil cerró dos hospitales." });
  // Brought from nowhere.
  assert.equal(ground("La ley se aprobó en 2024.", "esa ley se aprobó").invented, "figure");
  assert.equal(ground("El alquiler subió de 500 a 1.000 euros.", "el alquiler costaba quinientos y ahora el doble").invented, "figure");
  assert.equal(ground("La reforma se aprobó en marzo.", "la reforma se aprobó").invented, "figure");
  assert.equal(ground("Irene Montero votó a favor.", "votó a favor").invented, "name");
  assert.equal(ground("Alemania tiene menos paro.", "tiene menos paro").invented, "name");
  // A longer form of a name that was heard would be a guess: it is cut back.
  assert.deepEqual(ground("Irene Montero votó a favor.", "Montero votó a favor"), { claim: "Montero votó a favor." });
  // «Aquí» is Spain, the setting of every conversation; «allí» is not.
  assert.equal(ground("El paro en España bajó.", "aquí el paro bajó").invented, undefined);
  assert.equal(ground("El paro en España bajó.", "allí el paro bajó").invented, "name");
});

test("irony waits only when the words show it, and a figure said in earnest is never hidden", () => {
  const ironic = (fresh: string, quote: string, model = true, claim = quote) => soundsIronic(claim, quote, fresh, model);
  assert.ok(ironic("Ya, y mi tío es astronauta, pues el tranvía llega a todos los barrios.", "el tranvía llega a todos los barrios"));
  assert.ok(ironic("Claro, Correos reparte en domingo y yo soy el rey de Francia.", "Correos reparte en domingo"));
  assert.ok(ironic("Sí, claro, y aquí nadie paga impuestos.", "aquí nadie paga impuestos"));
  // A private count nobody means: even if the model does not say so.
  assert.ok(ironic("Os lo he repetido mil veces.", "os lo he repetido mil veces", false));
  // Negative cases.
  assert.ok(!ironic("Sí, claro, y el paro bajó un 10 % en mayo.", "el paro bajó un 10 % en mayo"), "agreeing, with a figure");
  assert.ok(!ironic("El tranvía llega a todos los barrios.", "El tranvía llega a todos los barrios"), "the model alone is not enough");
  assert.ok(!ironic("Correos reparte en domingo. Sí, claro, y yo soy el rey de Francia.", "Correos reparte en domingo"),
    "the mockery is another sentence: in person it may be somebody else answering");
  assert.ok(!ironic("El Senado lo ha votado mil veces.", "El Senado lo ha votado mil veces", false), "a public fact, exaggerated");
  assert.ok(!ironic("No es broma, han cerrado tres colegios.", "han cerrado tres colegios"));
  assert.ok(!ironic("Correos reparte en domingo y yo soy el rey de Francia.", "Correos reparte en domingo", false), "nor the words alone");
});

test("only one's own explicit words take something back, and only about the same matter", () => {
  assert.equal(correctionMarker("Perdón, eran tres mil.", "eran tres mil"), "explicit");
  assert.equal(correctionMarker("Fueron cinco, quiero decir, seis.", "seis"), "explicit");
  assert.equal(correctionMarker("Fue en 2018. Digo, en 2019.", "en 2019"), "explicit");
  assert.equal(correctionMarker("No, en 2019.", "en 2019"), "weak");
  for (const [fresh, quote] of [
    ["El Rey pidió perdón en 2012.", "El Rey pidió perdón en 2012"],
    ["Perdón, pero eran tres mil.", "eran tres mil"],
    ["Perdona, eran tres mil.", "eran tres mil"],
    ["Si no me equivoco, fue en 2019.", "fue en 2019"],
    ["Perdón, ¿me pasas el agua? El PIB creció un 3 %.", "El PIB creció un 3 %"],
    ["Yo digo que en 2019 fue peor.", "en 2019 fue peor"],
  ]) assert.notEqual(correctionMarker(fresh!, quote!), "explicit", fresh);

  assert.ok(changesOneFact("Fueron cinco mil personas a la manifestación.", "Fueron tres mil personas a la manifestación."));
  assert.ok(changesOneFact("El paro está en el 10 %.", "El paro está en el 12 %."));
  assert.ok(changesOneFact("El PP votó en contra de la reforma laboral.", "El PSOE votó en contra de la reforma laboral."));
  assert.ok(!changesOneFact("El paro está en el 10 %.", "La inflación está en el 3 %."), "two figures of two matters");
  assert.ok(!changesOneFact("El paro de Francia es del 7 %.", "El paro de Italia es del 6 %."), "another country and another figure");
  assert.ok(!changesOneFact("El paro está en el 10 %.", "El paro está en el 10 %."), "the same fact is a repetition");

  assert.ok(statesWithdrawn("El paro bajó un 10 %.", "bajó un 10, perdón, un 12 por ciento"));
  assert.ok(!statesWithdrawn("El paro bajó un 12 %.", "bajó un 10, perdón, un 12 por ciento"));
});

test("the echo filter says when either voice could have said it, never for different words", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const echo = new EchoFilter();
  echo.hear("llamada", "final", "el ayuntamiento cerró tres bibliotecas el verano pasado en el barrio norte");
  echo.hear("yo", "final", "el ayuntamiento cerró dos bibliotecas el verano pasado en el norte");
  assert.ok(echo.isUnsure("el ayuntamiento cerró dos bibliotecas el verano pasado en el norte"));
  echo.hear("yo", "final", "mañana tengo que llevar el coche al taller");
  assert.ok(!echo.isUnsure("mañana tengo que llevar el coche al taller"));
  // Saying the opposite is an answer, not an echo.
  echo.hear("yo", "final", "el ayuntamiento no cerró tres bibliotecas el verano pasado en el barrio norte");
  assert.ok(!echo.isUnsure("el ayuntamiento no cerró tres bibliotecas el verano pasado en el barrio norte"));
});

// ---------------------------------------------------------------- the detector, over simulated answers

type Row = Record<string, unknown> & { claim: string };

function model(t: TestContext, ...rows: Row[]) {
  const requests: { contents: string; config: { systemInstruction: string } }[] = [];
  t.mock.method(gemini().models, "generateContent", async (params: unknown) => {
    requests.push(params as typeof requests[number]);
    const claims = rows.map((r) => ({ quote: r.claim, repite: 0, gate: "falsable", score: 0.9, kind: "hecho", ...r }));
    return { text: JSON.stringify({ claims, frases: [{ n: 1, tipo: "hecho", afirmaciones: claims }] }) };
  });
  return requests;
}

test("the detector holds irony and open references, and the button never does", async (t) => {
  const fresh = "Claro, Correos reparte en domingo y yo soy el rey de Francia.";
  model(t, { claim: "Correos reparte en domingo.", quote: "Correos reparte en domingo", reserva: "ironia", gate: "no_afirma" });
  assert.equal((await detectClaims({ context: "", fresh }))[0]?.hold, "ironia");
  assert.equal((await detectClaims({ context: "", fresh, forced: true }))[0]?.hold, undefined);
  t.mock.restoreAll();

  // "Not meant" with nothing in the words: dropped if the model did not judge it falsifiable, checked if it did.
  model(t, { claim: "Correos reparte en domingo.", reserva: "ironia", gate: "no_afirma" });
  assert.deepEqual(await detectClaims({ context: "", fresh: "Correos reparte en domingo." }), []);
  t.mock.restoreAll();
  model(t, { claim: "Correos reparte en domingo.", reserva: "ironia" });
  assert.equal((await detectClaims({ context: "", fresh: "Correos reparte en domingo." }))[0]?.hold, undefined);
  t.mock.restoreAll();

  model(t, { claim: "La ley entró en vigor en marzo.", reserva: "referencia" });
  assert.equal((await detectClaims({ context: "", fresh: "La ley entró en vigor en marzo." }))[0]?.hold, "referencia");
  t.mock.restoreAll();
  model(t, { claim: "Esa ley entró en vigor en marzo.", reserva: "ninguna" });
  assert.equal((await detectClaims({ context: "", fresh: "Esa ley entró en vigor en marzo." }))[0]?.hold, "referencia");
  t.mock.restoreAll();

  model(t, { claim: "La ley entró en vigor en abril.", corrige: 1 });
  const [d] = await detectClaims({ context: "", fresh: "No, en abril.", checkedClaims: ["La ley entró en vigor en marzo."] });
  assert.equal(d?.corrects, 1);
});

test("the prompt grows a little and copies no sentence of the evaluation cases", () => {
  // The base rules were 8,239 characters at first, 9,158 with references and corrections, and about 9,400 with parallel facts.
  assert.ok(DETECTOR_SYSTEM.length < 9_500, `${DETECTOR_SYSTEM.length}`);
  const rows = readFileSync(new URL("../../../eval/detector.es.jsonl", import.meta.url), "utf8").trim().split("\n")
    .map((l) => JSON.parse(l) as { text: string; context?: string; sintetico?: boolean });
  const prompt = normalize(DETECTOR_SYSTEM);
  for (const row of rows.filter((r) => r.sintetico)) {
    const words = normalize(`${row.context ?? ""} ${row.text}`).split(" ");
    for (let i = 0; i + 5 <= words.length; i++) {
      const piece = words.slice(i, i + 5).join(" ");
      assert.ok(!prompt.includes(piece), `«${piece}» is in the prompt`);
    }
  }
});

// ---------------------------------------------------------------- simulated conversations

/** A session whose detector answers with the facts whose quote is in the new text, and whose checks can be held. */
function conversation(t: TestContext, facts: (DetectedClaim & { onlyIf?: (input: DetectInput) => boolean })[], opts: { hold?: boolean } = {}) {
  const cards = new Map<string, Claim>();
  const started: string[] = [];
  const pending: (() => void)[] = [];
  const session = new Session((msg: ServerMsg) => {
    if (msg.type === "claim") cards.set(msg.claim.id, structuredClone(msg.claim));
  }, {
    detect: async (input) => facts.filter((f) => input.fresh.toLowerCase().includes(f.quote.toLowerCase()) && (f.onlyIf?.(input) ?? true)),
    verify: async ({ claim }): Promise<VerifyOutcome> => {
      started.push(claim);
      if (opts.hold) await new Promise<void>((r) => pending.push(r));
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  let seq = 0;
  const say = async (text: string, speaker?: Speaker) => {
    session.handle({ type: "transcript", kind: "final", text, seq: ++seq, ...(speaker && { speaker }) });
    await settle();
  };
  const card = (claim: string) => [...cards.values()].find((c) => c.claim === claim);
  return { session, say, card, started, pending, cards: () => [...cards.values()] };
}

const fact = (quote: string, claim: string, extra: Partial<DetectedClaim> = {}): DetectedClaim =>
  ({ quote, claim, score: 0.9, kind: "cifra", ...extra });

const FIVE = "Fueron cinco mil personas a la manifestación.", THREE = "Fueron tres mil personas a la manifestación.";

test("in person, an explicit correction stops the check of the wrong figure and links both cards", async (t) => {
  const h = conversation(t, [fact("fueron cinco mil personas a la manifestación", FIVE), fact("eran tres mil", THREE)], { hold: true });
  await h.say("Ayer fueron cinco mil personas a la manifestación.");
  assert.deepEqual(h.started, [FIVE]);
  await h.say("Perdón, eran tres mil.");
  const first = h.card(FIVE)!, second = h.card(THREE)!;
  assert.deepEqual([first.status, first.correctedBy, second.corrects], ["candidate", second.id, first.id]);
  assert.equal(first.quote, "fueron cinco mil personas a la manifestación", "what was said is kept");
  assert.match(first.note!, /rectificó/);
  assert.deepEqual(h.started, [FIVE, THREE]);
  // The stopped check finishing late cannot put a verdict on it.
  for (const resolve of h.pending) resolve();
  await settle();
  assert.equal(h.card(FIVE)!.label, undefined);
  assert.equal(h.card(THREE)!.label, "respaldado");
});

test("a verdict already given stays, and the card is marked as rectified", async (t) => {
  const h = conversation(t, [fact("fueron cinco mil personas a la manifestación", FIVE), fact("eran tres mil", THREE)]);
  await h.say("Fueron cinco mil personas a la manifestación.");
  await h.say("Quiero decir, eran tres mil.");
  const first = h.card(FIVE)!;
  assert.deepEqual([first.status, first.label, first.correctedBy], ["done", "respaldado", h.card(THREE)!.id]);
});

test("a figure taken back in the same breath is kept but not checked", async (t) => {
  const h = conversation(t, [fact("fueron cinco mil personas a la manifestación", FIVE), fact("tres mil", THREE)]);
  await h.say("Fueron cinco mil personas a la manifestación, mejor dicho, tres mil.");
  assert.deepEqual(h.started, [THREE]);
  assert.equal(h.card(FIVE)!.status, "candidate");
});

test("two unrelated figures are never linked, whatever words come between them", async (t) => {
  const PARO = "El paro está en el 10 %.", IPC = "La inflación está en el 3 %.";
  const h = conversation(t, [fact("el paro está en el 10 %", PARO), fact("la inflación está en el 3 %", IPC)]);
  await h.say("El paro está en el 10 %.");
  await h.say("Perdón, la inflación está en el 3 %.");
  assert.deepEqual(h.started, [PARO, IPC]);
  assert.ok(h.cards().every((c) => !c.corrects && !c.correctedBy));
});

test("in a call, the other side correcting a figure is a disagreement: both are checked, nothing is linked", async (t) => {
  const h = conversation(t, [fact("fueron cinco mil personas a la manifestación", FIVE), fact("eran tres mil", THREE)]);
  await h.say("Fueron cinco mil personas a la manifestación.", "llamada");
  await h.say("Perdón, eran tres mil.", "yo");
  assert.deepEqual(h.started, [FIVE, THREE]);
  assert.ok(h.cards().every((c) => !c.corrects && !c.correctedBy));
});

test("a bare «no, en abril» corrects only one's own words, with the detector's reading, if nobody answered in between", async (t) => {
  const MARZO = "La ley entró en vigor en marzo.", ABRIL = "La ley entró en vigor en abril.";
  const facts = [fact("la ley entró en vigor en marzo", MARZO, { kind: "ley" }), fact("en abril", ABRIL, { kind: "ley", corrects: 1 })];
  const own = conversation(t, facts);
  await own.say("La ley entró en vigor en marzo.", "yo");
  await own.say("No, en abril.", "yo");
  assert.equal(own.card(MARZO)!.correctedBy, own.card(ABRIL)!.id);

  const answer = conversation(t, facts);
  await answer.say("La ley entró en vigor en marzo.", "yo");
  await answer.say("¿Seguro que fue entonces?", "llamada");
  await answer.say("No, en abril.", "yo");
  assert.equal(answer.card(MARZO)!.correctedBy, undefined, "it may be an answer to the other side");

  const inPerson = conversation(t, facts);
  await inPerson.say("La ley entró en vigor en marzo.");
  await inPerson.say("No, en abril.");
  assert.equal(inPerson.card(MARZO)!.correctedBy, undefined, "in person there may be two voices");
  assert.deepEqual(inPerson.started, [MARZO, ABRIL]);
});

test("a rewrite that names somebody nobody mentioned waits with what was said", async (t) => {
  const h = conversation(t, [fact("votó a favor de la ley de costas", "Irene Montero votó a favor de la ley de costas.", { kind: "hecho" })]);
  await h.say("Pues votó a favor de la ley de costas.");
  const [card] = h.cards();
  assert.deepEqual([card?.claim, card?.hold, card?.status], ["Votó a favor de la ley de costas", "referencia", "candidate"]);
  assert.deepEqual(h.started, []);
});

test("«Los humanos» no introduce un nombre y «por ciento» no introduce otra cifra", async (t) => {
  const quote = "Usamos solo el 10 % del cerebro.";
  const claim = "Los humanos usan solo el 10 por ciento del cerebro.";
  const h = conversation(t, [fact(quote, claim)]);
  await h.say(quote);
  assert.deepEqual(h.started, [claim]);
  const check = (text: string) => groundClaim(text, quote, quote, undefined, TODAY).invented;
  assert.equal(check("Los humanos solo usamos el 10 % del cerebro."), undefined);
  assert.equal(check("Los humanos usan solo el 20 por ciento del cerebro."), "figure");
  assert.equal(check("Los médicos de Berlín usan solo el 10 % del cerebro."), "name");
  assert.equal(groundClaim("Los humanos tenemos 206 huesos.", "Tenemos 206 huesos.", "Tenemos 206 huesos.", undefined, TODAY).invented, undefined);
});

test("a rewrite with a figure nobody said is checked as it was said, when that stands on its own", async (t) => {
  const h = conversation(t, [fact("el hospital comarcal cerró la planta de pediatría", "El hospital comarcal cerró la planta de pediatría en 2023.", { kind: "hecho" })]);
  await h.say("El hospital comarcal cerró la planta de pediatría.");
  assert.deepEqual(h.started, ["El hospital comarcal cerró la planta de pediatría"]);
});

test("an ordinary figure that only looks like irony is checked", async (t) => {
  const h = conversation(t, [fact("el paro bajó un 10 % en mayo", "El paro bajó un 10 % en mayo.", { reserva: undefined } as Partial<DetectedClaim>)]);
  await h.say("Sí, claro, y el paro bajó un 10 % en mayo.");
  assert.deepEqual(h.started, ["El paro bajó un 10 % en mayo."]);
});

test("a voice the echo filter cannot place is marked doubtful and still checked; a clear one and in person are not", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const BIB = "El ayuntamiento cerró dos bibliotecas el verano pasado.";
  const COCHE = "El taller cobra 300 euros por la revisión.";
  const h = conversation(t, [fact("el ayuntamiento cerró dos bibliotecas el verano pasado en el norte", BIB), fact("el taller cobra 300 euros por la revisión", COCHE)]);
  const flush = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); };
  h.session.handle({ type: "transcript", kind: "final", seq: 1, speaker: "llamada", text: "el ayuntamiento cerró tres bibliotecas el verano pasado en el barrio norte" });
  h.session.handle({ type: "transcript", kind: "final", seq: 2, speaker: "yo", text: "el ayuntamiento cerró dos bibliotecas el verano pasado en el norte" });
  h.session.handle({ type: "transcript", kind: "final", seq: 3, speaker: "yo", text: "el taller cobra 300 euros por la revisión" });
  await flush();
  assert.deepEqual([h.card(BIB)?.speaker, h.card(BIB)?.attribution], ["yo", "dudosa"]);
  assert.deepEqual([h.card(COCHE)?.speaker, h.card(COCHE)?.attribution], ["yo", undefined]);
  assert.ok(h.started.includes(BIB), "the doubt does not change what is checked");
  for (const c of h.cards()) assert.ok(!/Marta|Luis|YO|LLAMADA/.test(c.claim), "no identity is given to a side");
});
