import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { groundClaim } from "./brief.ts";
import { config } from "./config.ts";
import { detectClaims, type DetectedClaim } from "./detector.ts";
import { gemini } from "./gemini.ts";
import { Session } from "./session.ts";
import { dropBareGroup, dropSharedSum, ruleAndCase } from "./text.ts";
import type { VerifyOutcome } from "./verify/index.ts";

// Simulated answers only: any real request fails the test instead of reaching the network.
globalThis.fetch = (() => Promise.reject(new Error("sin red en las pruebas"))) as typeof fetch;
config.apiKey ||= "clave-de-prueba";

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

/** Plays readings through a Session and returns the claims it checked. */
async function play(t: TestContext, readings: { said: string; claims: string[] }[]): Promise<string[]> {
  const started: string[] = [], queue = [...readings];
  const session = new Session(() => {}, {
    detect: async ({ fresh }) => (queue.shift()?.claims ?? []).map((claim): DetectedClaim => ({ claim, quote: fresh, score: 0.7, kind: "hecho" })),
    verify: async ({ claim }): Promise<VerifyOutcome> => {
      started.push(claim);
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  for (const [seq, { said }] of readings.entries()) {
    session.handle({ type: "text_input", seq, text: said });
    await settle();
  }
  return started;
}

const SAID = "Con Lula el crecimiento en Brasil fue inaudito y siempre pasa con la izquierda, como con Pedro Sánchez o con Tony Blair, que se crece más que con la derecha.";
/** The rule and each case named for it, as the detector writes them. */
const FOUND = [
  "Con Lula el crecimiento en Brasil fue inaudito.",
  "Con la izquierda se crece más que con la derecha.",
  "Con Pedro Sánchez se crece más que con la derecha.",
  "Con Tony Blair se crece más que con la derecha.",
];
const families: { said: string; claims: string[] }[] = [
  { said: SAID, claims: FOUND },
  { said: "Las plataformas han subido el precio, Netflix, Spotify, todas.", claims: [
    "Las plataformas han subido el precio.", "Netflix ha subido el precio.", "Spotify ha subido el precio."] },
  { said: "Los móviles chinos se venden más que los americanos, Xiaomi, Oppo, todos.", claims: [
    "Los móviles chinos se venden más que los americanos.", "Los móviles Xiaomi se venden más que los americanos.", "Los móviles Oppo se venden más que los americanos."] },
  { said: "En el sur de Europa se jubilan antes que en el norte, en Italia, en Grecia.", claims: [
    "En el sur de Europa se jubilan antes que en el norte.", "En Italia se jubilan antes que en el norte de Europa.", "En Grecia se jubilan antes que en el norte de Europa."] },
];

test("the rule and each named case get separate checks, together or across readings, in either order", async (t) => {
  for (const { said, claims } of families) {
    for (const order of [claims, [...claims].reverse()]) {
      assert.deepEqual(await play(t, [{ said, claims: order }]), order);
      assert.deepEqual(await play(t, order.map((c) => ({ said: c, claims: [c] }))), order);
    }
  }
});

test("reading the same sentence twice checks each fact only once", async (t) => {
  for (const family of families) assert.deepEqual(await play(t, [family, family]), family.claims);
});

/** Two readings of the same fact from real interviews. */
const reworded: [string, string][] = [
  ["El presidente del Gobierno lleva más de 8 años al frente del Gobierno de España.", "Pedro Sánchez lleva más de 8 años al frente del Gobierno de España."],
  ["Reducimos el 50% de los altos cargos.", "En la Xunta de Galicia sobre el 50% de los altos cargos."],
  ["Óscar Puente le dijo al presidente que creía que tenía que dimitir.", "Óscar Puente le dijo a Pedro Sánchez que creía que tenía que dimitir."],
  ["El Gobierno actual ha tenido 8 años para implementar las mejoras en formación y simulacros ferroviarios.", "Se ha tenido un periodo de 8 años para implementar la formación y los simulacros de los trabajadores."],
  ["Se han terminado 726.000 viviendas en los últimos 8 años.", "Se han terminado 726.000 viviendas en ocho años, el doble que durante el mandato de Mariano Rajoy."],
  ["Hubo más de 140 muertos, incluidos muchos menores, en la frontera de Ceuta.", "Hubo más de 140 muertos, muchos de ellos menores, en relación con la crisis migratoria."],
  ["Los españoles pagan más impuestos.", "En España se pagan más impuestos."],
];

test("across readings a name must replace a group in the same position", () => {
  for (const { claims: [rule, ...cases] } of families.slice(1)) {
    for (const c of cases) for (const [a, b] of [[rule!, c], [c, rule!]] as const) assert.ok(ruleAndCase(a, b, true), `${a} / ${b}`);
  }
  assert.ok(ruleAndCase("Con la izquierda se crece más.", "Se crece más con Lula.", true));
  for (const [x, y] of reworded) for (const [a, b] of [[x, y], [y, x]] as const) assert.ok(!ruleAndCase(a, b, true), `${a} / ${b}`);
  // No name in either: nothing to tell apart, not even in one reading.
  assert.ok(!ruleAndCase("El precio de la vivienda ha subido.", "La vivienda ha subido de precio."));
});

test("a title and its holder share a card only across readings", async (t) => {
  const [title, holder] = reworded[0]!;
  assert.deepEqual(await play(t, [title, holder].map((said) => ({ said, claims: [said] }))), [title]);
  assert.deepEqual(await play(t, [{ said: `${title} ${holder}`, claims: [title, holder] }]), [title, holder]);
});

// ---------------------------------------------------------------- the detector, over simulated answers

/** What detectClaims keeps of these claims, all said in one sentence. */
async function detected(t: TestContext, sentence: string, claims: string[]) {
  const requests: { config: { responseSchema: unknown } }[] = [];
  t.mock.method(gemini().models, "generateContent", async (params: unknown) => {
    requests.push(params as typeof requests[number]);
    return { text: JSON.stringify({ frases: [{ n: 1, tipo: "hecho", temas: [], afirmaciones: claims.map((claim) => ({
      quote: sentence, claim, comprueba: "hecho", sujeto: "claro", reserva: "ninguna", repite: 0, corrige: 0, gate: "falsable", score: 0.7, kind: "hecho",
    })) }] }) };
  });
  const found = await detectClaims({ context: "", fresh: sentence });
  t.mock.restoreAll();
  return { found, schema: JSON.stringify(requests[0]!.config.responseSchema) };
}

test("the detector lists who a sentence is about before its claims and keeps the rule and every case", async (t) => {
  const { found, schema } = await detected(t, SAID, FOUND);
  assert.match(schema, /"propertyOrdering":\["n","tipo","temas","afirmaciones"\]/);
  assert.deepEqual(found.map((d) => [d.claim, d.hold]), FOUND.map((c) => [c, undefined]));
});

const apart = (sentence: string, kept: string[], dropped: string[] = []) => ({ sentence, kept, dropped });

test("a group total is not attributed to each member", async (t) => {
  for (const { sentence, kept, dropped } of [
    apart("los bancos grandes, como Santander y BBVA, ganaron juntos veinte mil millones",
      ["Los bancos grandes ganaron juntos veinte mil millones"], ["Santander ganó 20.000 millones", "BBVA ganó veinte mil millones"]),
    apart("las ciudades con metro, como Bilbao o Valencia, movieron en total mil millones de viajeros",
      ["Las ciudades con metro movieron en total mil millones de viajeros"], ["Bilbao movió en total mil millones de viajeros", "Valencia movió en total mil millones de viajeros"]),
    apart("en las provincias de costa, mira Málaga, mira Alicante, se vendieron entre todas cien mil casas",
      ["En las provincias de costa se vendieron entre todas cien mil casas"], ["En Málaga se vendieron cien mil casas", "En Alicante se vendieron cien mil casas"]),
    apart("los países del euro, como Francia e Italia, suman trescientos cincuenta millones de habitantes",
      ["Los países del euro suman trescientos cincuenta millones de habitantes"], ["Francia suma trescientos cincuenta millones de habitantes", "Italia suma trescientos cincuenta millones de habitantes"]),
    // Each figure is of its own subject: everything stays.
    apart("los bancos grandes ganaron cada uno más de cinco mil millones, como Santander y BBVA",
      ["Los bancos grandes ganaron cada uno más de cinco mil millones", "Santander ganó más de cinco mil millones", "BBVA ganó más de cinco mil millones"]),
    apart("entre todas las comunidades Madrid es la que más médicos perdió, mil, y Murcia perdió mil también",
      ["Madrid perdió mil médicos", "Murcia perdió mil médicos"]),
    apart("cobran entre dos y tres mil euros en Bilbao y en Vitoria", ["En Bilbao cobran entre dos y tres mil euros", "En Vitoria cobran entre dos y tres mil euros"]),
    apart("entre los dos ganaron tres mil euros y Marta sola ganó mil", ["Entre los dos ganaron tres mil euros", "Marta ganó mil euros"]),
    apart("PP y Vox gobiernan juntos en Murcia y en Aragón", ["PP y Vox gobiernan juntos en Murcia", "PP y Vox gobiernan juntos en Aragón"]),
  ]) for (const claims of [[...kept, ...dropped], [...dropped, ...kept]]) {
    assert.deepEqual(dropSharedSum(claims.map((claim) => ({ claim })), sentence).map((d) => d.claim).sort(), [...kept].sort(), sentence);
  }
  const { found } = await detected(t, "Los bancos grandes, como Santander y BBVA, ganaron juntos veinte mil millones.",
    ["Santander ganó veinte mil millones.", "Los bancos grandes ganaron juntos veinte mil millones.", "BBVA ganó veinte mil millones."]);
  assert.deepEqual(found.map((d) => d.claim), ["Los bancos grandes ganaron juntos veinte mil millones."]);
});

test("equal coverage keeps the first total without reordering unrelated claims", () => {
  const first = { claim: "Los bancos ganaron juntos veinte millones." };
  const second = { claim: "Juntos los bancos ganaron 20 millones." };
  const other = { claim: "El empleo subió." };
  const sentence = "Los bancos ganaron juntos veinte millones y el empleo subió.";
  assert.deepEqual(dropSharedSum([first, other, second], sentence), [first, other]);
  assert.deepEqual(dropSharedSum([second, other, first], sentence), [second, other]);
});

test("a group known only by its cases gets no claim of its own", async (t) => {
  for (const { sentence, kept, dropped } of [
    apart("futbolistas como Iniesta han ganado el Mundial", ["Iniesta ha ganado el Mundial"], ["Los futbolistas han ganado el Mundial"]),
    // Do not discard a claim unless the detector also returned the named case.
    apart("futbolistas como Iniesta han ganado el Mundial y España ganó la Eurocopa",
      ["Los futbolistas han ganado el Mundial", "España ganó la Eurocopa"]),
    apart("actores españoles como Javier Bardem han ganado el Oscar", ["Javier Bardem ha ganado el Oscar"], ["Actores españoles han ganado el Oscar"]),
    apart("empresas como Nokia o como Blackberry perdieron casi todo el mercado de móviles",
      ["Nokia perdió casi todo el mercado de móviles", "Blackberry perdió casi todo el mercado de móviles"], ["Las empresas de móviles perdieron casi todo el mercado"]),
    // With an article, or as a comparison, the group is said.
    apart("los barrios del sur, como Vallecas o Usera, tienen los alquileres más baratos de Madrid",
      ["Los barrios del sur tienen los alquileres más baratos de Madrid", "Vallecas tiene los alquileres más baratos de Madrid"]),
    apart("las ciudades que cierran el centro a los coches ganan comercio, como Pontevedra o como Gante",
      ["Las ciudades que cierran el centro a los coches ganan comercio", "Pontevedra gana comercio", "Gante gana comercio"]),
    apart("en las islas el alquiler ha subido más de un diez por ciento, como en Mallorca o en Tenerife",
      ["En las islas el alquiler ha subido más de un diez por ciento", "En Mallorca el alquiler ha subido más de un diez por ciento"]),
    apart("los conservadores han durado más que los laboristas como Blair",
      ["Los conservadores han durado más que los laboristas", "Los conservadores han durado más que Blair"]),
  ]) assert.deepEqual(dropBareGroup([...dropped, ...kept].map((claim) => ({ claim })), sentence).map((d) => d.claim), kept, sentence);
  const { found } = await detected(t, "Futbolistas como Iniesta han ganado el Mundial.", ["Los futbolistas han ganado el Mundial.", "Iniesta ha ganado el Mundial."]);
  assert.deepEqual(found.map((d) => d.claim), ["Iniesta ha ganado el Mundial."]);
});

test("«con Pedro Sánchez» written as «bajo Pedro Sánchez» keeps its preposition", () => {
  const said = "con Pedro Sánchez la economía crece más que con la derecha", text = "Bajo Pedro Sánchez la economía crece más que con la derecha.";
  assert.deepEqual(groundClaim(text, said, said, undefined, "2026-12-24"), { claim: text });
});
