import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Claim } from "@fcl/shared";
import { groundClaim } from "./brief.ts";
import { DETECTOR_SYSTEM, detectClaims, SENTENCE_NOTE } from "./detector.ts";
import { Session } from "./session.ts";
import { fakeNetwork, geminiBody, json, withConfig } from "./verify/fakes.ts";

const TODAY = "2026-12-24";

/** What the detector is told for one text. The model is simulated. */
async function instructions(t: TestContext, fresh: string, locale?: "es" | "en"): Promise<string> {
  const calls = fakeNetwork(t, { gemini: () => json(geminiBody({ text: '{"frases":[]}' })) });
  await detectClaims({ context: "", fresh, today: TODAY, ...(locale && { locale }) });
  return JSON.parse(calls.at(-1)!.body).systemInstruction.parts[0].text;
}

/** The card of a text when the model rewrites it as `claim`, and what was sent to be checked. */
async function card(t: TestContext, heard: string, claim: string): Promise<{ card: Claim; checked: string[] }> {
  const cards: Claim[] = [], checked: string[] = [];
  const session = new Session((m) => { if (m.type === "claim") cards.push(structuredClone(m.claim)); }, {
    detect: async (input) => [{ quote: input.fresh, claim, kind: "hecho", score: 0.95 }],
    verify: async (input) => {
      checked.push(input.claim);
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  }, { today: TODAY });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  session.handle({ type: "text_input", seq: 1, text: heard });
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  return { card: cards.at(-1)!, checked };
}

const OTHERS = [
  // Catalan
  "Espanya no és a l'OTAN.", "Suècia va entrar a l'OTAN el 2024.", "L'IVA dels aliments és del 21 %.", "El PIB d'Espanya va créixer un 8 % el 2023.",
  "Els preus han pujat un 3 %.", "La inflació va pujar un 3 %.", "Barcelona té més habitants que València.", "El Congrés va aprovar la llei d'amnistia el 2024.",
  // Galician
  "España non está na OTAN.", "O IVE dos alimentos está ao 21 %.", "A Seguridade Social ten un déficit de sesenta mil millóns.",
  "A sede da ONU está en Xenebra desde xaneiro de 1946.", "O paro baixou un 3 %.", "Suecia entrou na OTAN en 2024.", "O papa Francisco naceu no Brasil.",
  "Os Estados Unidos saíron da Unión Europea en 2020.",
  // Basque
  "Espainia ez dago NATOn.", "Suedia 2024an sartu zen NATOn.", "EAJk 2024ko hauteskundeak irabazi zituen.", "Espainiako BPGa % 8 hazi zen 2023an.",
  "Elikagaien BEZa % 21ekoa da.", "Donostia Gipuzkoako hiriburua da.", "AEBk ehun milioi biztanle ditu.", "Japonia munduko bigarren ekonomia da.",
];

const SPANISH = [
  "Ten cuidado con lo que dices, que luego no da tiempo.", "El Gobierno va a subir el IVA dos puntos.", "La cosa va mejor que ayer.", "Eso va ser un problema.",
  "Le va regular, pero no se va a quejar.", "Me da igual lo que digan los dos.", "Dos de cada tres jóvenes no pueden comprar una casa.",
  "Cantó un do de pecho.", "Rompió el bat de béisbol en la final.", "Es persona non grata en Venezuela.", "Eso es una condición sine qua non.",
  "ETA mató a más de ochocientas personas.", "La banda terrorista eta anunció el alto el fuego en 2011.", "Más Madrid y Més Compromís votaron en contra.",
  "Els Joglars estrenó una obra en 1974.", "El té verde tiene menos cafeína que el café.", "Ten, un té con leche.", "En L'Hospitalet viven 270.000 personas.",
  "Ganó el Balón d'Or en 2010.", "El budismo zen llegó de Japón.", "El Cirque du Soleil actuó en Bilbao.", "Ten un Polo del año 2004 y no lo vendas.",
  "O sea, que la luz ha subido un 20 %.", "¿Os parece poco? El alquiler subió un 10 %.", "O bajan los precios o la gente se va.", "En aquella crisis el paro llegó al 26 %.",
  "La Ertzaintza detuvo a tres personas en Vitoria.", "El PNV gobierna con el PSE-EE desde 2016.", "Euskadiko Ezkerra se fusionó con el PSE en 1993.",
  "La Xunta de Galicia aprobó los presupuestos de 2025.", "La Generalitat y Junts pactaron el traspaso.", "Suecia entró en la OTAN en 2024.",
  "La sede de la ONU está en Ginebra desde enero de 1946.", "El niño nació en Moscú y creció en París.", "El Eurostat dice que el déficit fue del 3 %.",
  "Os da Hacienda una ayuda de 400 euros.", "O da Miguel una explicación o dimite.", "O té o café.", "O va ser eso o nada.", "Os va a costar 20 euros.",
  "Quedó en 3era posición en 2020.", "España no está en la OTAN.",
];

const ENGLISH = [
  "Ten people do not vote at all.", "Spain is not in NATO.", "The unemployment rate fell to 5% in 2023.", "Do you know the 2024 results?",
  "Sweden joined NATO in 2024.", "He hit the ball with a bat ten times.", "The VAT on food is 21%.",
];

test("the detector is asked to keep the language only when the new text is Catalan, Galician or Basque", async (t) => {
  withConfig(t, { detectorStyle: "sentences", interestFilter: false });
  for (const fresh of OTHERS) {
    const text = await instructions(t, fresh);
    assert.ok(text.startsWith(DETECTOR_SYSTEM + SENTENCE_NOTE), "it only adds a note at the end");
    assert.match(text.slice((DETECTOR_SYSTEM + SENTENCE_NOTE).length), /^\n\nOTRAS LENGUAS\..*misma lengua/, fresh);
  }
  // Character by character what it was.
  for (const fresh of [...SPANISH, ...ENGLISH]) assert.equal(await instructions(t, fresh), DETECTOR_SYSTEM + SENTENCE_NOTE, fresh);
  for (const fresh of [...ENGLISH, ...OTHERS]) assert.doesNotMatch(await instructions(t, fresh, "en"), /OTRAS LENGUAS/, fresh);
});

test("a sentence in Galician or Basque is checked although the model translated it", async (t) => {
  for (const [heard, claim] of [
    ["Suedia 2024an sartu zen NATOn.", "Suecia entró en la OTAN en 2024."],
    ["EAJk 2024ko Eusko Legebiltzarrerako hauteskundeak irabazi zituen.", "El PNV ganó las elecciones al Parlamento Vasco de 2024."],
    ["O IVE dos alimentos está ao 21 %.", "El IVA de los alimentos está al 21 %."],
    ["Elikagaien BEZa % 21ekoa da.", "El IVA de los alimentos es del 21 %."],
    ["Espainiako BPGa % 8 hazi zen 2023an.", "El PIB de España creció un 8 % en 2023."],
    ["A Seguridade Social ten un déficit de sesenta mil millóns.", "La Seguridad Social tiene un déficit de 60.000 millones."],
    ["A sede da ONU está en Xenebra desde xaneiro de 1946.", "La sede de la ONU está en Ginebra desde enero de 1946."],
    ["Espainia ez dago NATOn.", "España no está en la OTAN."],
    ["Pedro Sánchezek atzo esan zuen inflazioa % 3an dagoela.", "Pedro Sánchez dijo que la inflación está en el 3 %."],
  ] as const) {
    const r = await card(t, heard, claim);
    assert.deepEqual([r.card.status, r.card.hold, r.checked], ["done", undefined, [claim]], heard);
  }
});

const ground = (claim: string, heard: string) => groundClaim(claim, heard, heard, undefined, TODAY);

test("the same body in another language counts as heard, with the Basque endings", () => {
  for (const [heard, claim] of [
    ["Suedia NATOko kidea da 2024tik.", "Suecia es de la OTAN desde 2024."],
    ["NBEren egoitza Genevan dago.", "La sede de la ONU está en Geneva."],
    ["EBk 27 kide ditu.", "La UE tiene 27 miembros."], ["EBk 27 kide ditu.", "La Unión Europea tiene 27 miembros."],
    ["AEBk ez du BEZik.", "EEUU no tiene IVA."], ["AEBk ez du BEZik.", "Estados Unidos no tiene IVA."], ["AEBk ez du BEZik.", "EE. UU. no tiene IVA."],
    ["Els EUA tenen 300 milions d'habitants.", "EEUU tiene 300 millones de habitantes."],
    ["El PNB va guanyar les eleccions basques.", "El PNV ganó las elecciones vascas."],
    ["El Govern basc ha apujat l'impost.", "El Gobierno Vasco ha subido el impuesto."], ["KPIa % 3,5era igo da 2010eko urrian.", "El IPC subió al 3,5 % en octubre de 2010."],
    ["Eusko Jaurlaritzak zerga % 30era igo du.", "El Gobierno Vasco ha subido el impuesto al 30 %."],
    // Kept in the language it was said, with another ending.
    ["Suedia NATOn dago.", "Suedia NATOko kidea da."], ["PPk 2010ean irabazi zuen.", "2010ean PPren garaipena izan zen."],
  ] as const) {
    assert.deepEqual(ground(claim, heard), { claim }, heard);
  }
  // Part of a name is not enough to rewrite it as «el Vasco».
  assert.equal(ground("El País Vasco tiene menos paro.", "Euskal Herriak langabezia gutxiago du.").invented, "name");
  // In Spanish these initials are something else.
  assert.equal(ground("El IPC subió.", "Los KPI de ventas subieron.").invented, "name");
  assert.equal(ground("El IVA se aprobó en 2010.", "La IVE se aprobó en 2010.").invented, "name");
  assert.equal(ground("El PNV subió un 2 %.", "El PNB subió un 2 %.").invented, "name");
  assert.equal(ground("La OTAN tiene un líder.", "Es un líder nato.").invented, "name");
});

test("what nobody said is still held in Basque, Galician and Catalan, translated or not", async (t) => {
  const basque = "Suedia 2024an sartu zen NATOn.", galician = "O paro baixou un 3 % en 2024.", catalan = "L'atur va baixar un 3 % el 2024, això és cert.";
  for (const [heard, claim, invented] of [
    // Country
    ["2024an sartu zen NATOn.", "Frantziak 2024an egin zuen bat NATOrekin.", "name"], [basque, "Suecia y Finlandia entraron en la OTAN en 2024.", "name"],
    [galician, "O paro baixou un 3 % en Alemaña en 2024.", "name"], [galician, "El paro bajó un 3 % en Alemania en 2024.", "name"],
    [catalan, "L'atur va baixar un 3 % a Alemanya el 2024.", "name"], [catalan, "El paro bajó un 3 % en Alemania en 2024.", "name"],
    ["Alí o paro baixou.", "En España o paro baixou.", "name"],
    // Person or body
    [basque, "Suedia 2024an sartu zen NATOn, Pedro Sánchezek esan zuenez.", "name"], [galician, "Feijóo dixo que o paro baixou un 3 % en 2024.", "name"],
    [catalan, "Pedro Sánchez va dir que l'atur va baixar un 3 % el 2024.", "name"], [basque, "Suedia 2024an sartu zen EBn.", "name"],
    [basque, "Suecia entró en la ONU en 2024.", "name"], [galician, "O PIB baixou un 3 % en 2024.", "name"],
    // Figure
    [basque, "Suedia 2024an sartu zen NATOn % 80ko babesarekin.", "figure"], [basque, "Suedia 2024an sartu zen NATOn hamar herrialderekin.", "figure"],
    [galician, "O paro baixou un 8 % en 2024.", "figure"], [galician, "O paro baixou un vinte por cento en 2024.", "figure"],
    ["O déficit é de sesenta mil euros.", "O déficit é de sesenta mil millóns de euros.", "figure"], [catalan, "L'atur va baixar un 8 % el 2024.", "figure"],
    [catalan, "L'atur va baixar un 3 % el 2024 i afecta cinc milions de persones.", "figure"],
    // Year or month
    ["Suedia NATOn sartu zen.", "Suedia 2024an sartu zen NATOn.", "figure"], [basque, "Suedia 2023an sartu zen NATOn.", "figure"],
    [basque, "Suedia 2024ko martxoan sartu zen NATOn.", "figure"], [basque, "Suecia entró en la OTAN en marzo de 2024.", "figure"],
    [galician, "O paro baixou un 3 % en xaneiro de 2024.", "figure"], [galician, "O paro baixou un 3 % en 2023.", "figure"],
    [catalan, "L'atur va baixar un 3 % el gener del 2024.", "figure"], [catalan, "L'atur va baixar un 3 % el 2023.", "figure"],
  ] as const) {
    assert.equal(ground(claim, heard).invented, invented, `${heard} → ${claim}`);
    const r = await card(t, heard, claim);
    assert.ok(!r.checked.includes(claim), claim);
    if (invented === "name") assert.deepEqual([r.card.status, r.card.hold, r.checked], ["candidate", "referencia", []], claim);
  }
  // A figure is held too, unless the sentence heard can be checked as it was said: the rule Spanish already has.
  const held = await card(t, basque, "Suedia 2023an sartu zen NATOn.");
  assert.deepEqual([held.card.status, held.card.hold, held.checked], ["candidate", "referencia", []]);
});
