import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Claim, ServerMsg, Speaker } from "@fcl/shared";
import { config } from "./config.ts";
import { detectClaims, type DetectedClaim } from "./detector.ts";
import { gemini } from "./gemini.ts";
import { alwaysWorthChecking } from "./housekeeping.ts";
import { Session } from "./session.ts";

// Simulated model answers only: any real request fails the test instead of reaching the network.
globalThis.fetch = (() => Promise.reject(new Error("sin red en las pruebas"))) as typeof fetch;
config.apiKey ||= "clave-de-prueba";

type Row = Record<string, unknown> & { claim: string };
interface Request { contents: string; config: { systemInstruction: string; responseSchema: unknown } }

/** The model answers every request with these claims, in either of the two answer formats. */
function model(t: TestContext, ...rows: Row[]) {
  const requests: Request[] = [];
  t.mock.method(gemini().models, "generateContent", async (params: unknown) => {
    requests.push(params as Request);
    const claims = rows.map((r) => ({ quote: r.claim, repite: 0, gate: "falsable", score: 0.9, kind: "hecho", ...r }));
    return { text: JSON.stringify({ claims, frases: [{ n: 1, tipo: "hecho", afirmaciones: claims }] }) };
  });
  return requests;
}

/** Reads one sentence with the real detector, over the simulated answer. */
async function read(t: TestContext, row: Row, speaker?: Speaker): Promise<DetectedClaim> {
  model(t, row);
  const [d] = await detectClaims({ context: "", fresh: row.claim, ...(speaker && { speaker }) });
  t.mock.restoreAll();
  assert.ok(d, row.claim);
  return d;
}

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1));
};

function live(t: TestContext) {
  const cards = new Map<string, Claim>();
  const checked: string[] = [];
  const session = new Session((msg: ServerMsg) => { if (msg.type === "claim") cards.set(msg.claim.id, msg.claim); }, {
    detect: detectClaims,
    verify: async ({ claim }) => {
      checked.push(claim);
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  return { session, checked, cards: () => [...cards.values()] };
}

test("obvious facts and biographical filler wait in the history with a reason, and the button still checks them", async (t) => {
  for (const [claim, interes, reason] of [
    ["Madrid es la capital de España.", "obviedad", /nadie pone en duda/],
    ["La ministra Marta Gil es gallega.", "biografia", /biográfico/],
  ] as const) {
    // Even scored too low to be kept, a filtered claim is shown: it is held back, not lost.
    model(t, { claim, interes, score: 0.2 });
    const h = live(t);
    h.session.handle({ type: "text_input", seq: 1, text: claim });
    await settle();
    const [card] = h.cards();
    assert.deepEqual([card?.status, card?.hold], ["candidate", interes]);
    assert.match(card!.note!, reason);
    assert.match(card!.note!, /Pulsa Comprobar/);
    assert.deepEqual(h.checked, []);

    h.session.handle({ type: "check_claim", claimId: card!.id });
    await settle();
    assert.deepEqual(h.checked, [claim]);
    assert.deepEqual([h.cards()[0]!.status, h.cards()[0]!.hold], ["done", undefined]);
    t.mock.restoreAll();
  }
});

test("figures, laws, quotes, accusations and surprising facts are checked even if the model finds them dull", async (t) => {
  for (const [claim, kind] of [
    ["La ministra tiene 14 asesores.", "hecho"],
    ["El alquiler sube más que los salarios.", "cifra"],
    ["El aborto está permitido en España.", "ley"],
    ["Marta Gil pidió elecciones.", "cita"],
    ["El alcalde robó dinero del ayuntamiento.", "hecho"],
    ["El concejal está imputado.", "hecho"],
    ["La ministra copió su tesis.", "hecho"],
    ["Marta Gil es la única mujer del Gobierno.", "hecho"],
    ["Los móviles provocan tumores.", "ciencia"],
  ] as const) {
    for (const interes of ["obviedad", "biografia"]) {
      assert.equal((await read(t, { claim, kind, interes })).hold, undefined, claim);
    }
  }
  // What was said counts as much as the rewrite, which may have lost the figure.
  assert.ok(alwaysWorthChecking("La ministra tiene asesores.", "tiene catorce asesores", "hecho"));
  assert.ok(!alwaysWorthChecking("La ministra es gallega.", "es gallega", "hecho"));
});

test("only an explicit answer filters: 'comprobar', nothing or an unknown value is checked", async (t) => {
  for (const interes of ["comprobar", undefined, "aburrido"]) {
    assert.equal((await read(t, { claim: "El río nace en esta provincia.", interes })).hold, undefined);
  }
});

test("the filter can be turned off, and the button never uses it", async (t) => {
  const before = config.interestFilter;
  t.after(() => { config.interestFilter = before; });
  const row = { claim: "Madrid es la capital de España.", interes: "obviedad" };
  const requests = model(t, row);
  const hold = async (forced: boolean) => (await detectClaims({ context: "", fresh: row.claim, forced }))[0]?.hold;
  config.interestFilter = true;
  assert.equal(await hold(false), "obviedad");
  assert.equal(await hold(true), undefined);
  config.interestFilter = false;
  assert.equal(await hold(false), undefined);
  assert.deepEqual(requests.map((r) => /interes"|- interes:/.test(JSON.stringify(r.config))), [true, false, false]);
});

test("a fact loses a subject that names nobody", async (t) => {
  for (const [claim, expected, speaker] of [
    ["El hablante dice que el paro bajó un 10 %.", "El paro bajó un 10 %."],
    ["El entrevistado afirmó que la consejería cerró dos hospitales.", "La consejería cerró dos hospitales."],
    ["LLAMADA afirma que el paro bajó un 10 %.", "El paro bajó un 10 %.", "llamada"],
    ["YO dice que Teruel tiene aeropuerto.", "Teruel tiene aeropuerto.", "yo"],
  ] as [string, string, Speaker?][]) {
    const d = await read(t, { claim }, speaker);
    assert.deepEqual([d.claim, d.hold], [expected, undefined]);
  }
  const alguien = await read(t, { claim: "Alguien dijo que el paro bajó un 10 %.", comprueba: "hecho" });
  assert.deepEqual([alguien.claim, alguien.hold], ["El paro bajó un 10 %.", undefined]);
});

test("when the identity matters and is unknown, the claim waits", async (t) => {
  for (const [claim, extra, speaker] of [
    ["El hablante votó en contra de la reforma laboral.", {}],
    ["Votó en contra de la reforma laboral.", { sujeto: "desconocido" }],
    ["Yo inauguré el hospital de Lorca.", {}],
    ["LLAMADA votó en contra de la reforma laboral.", {}, "llamada"],
    ["Marta Gil respondió a YO en el Congreso.", {}, "yo"],
    // The words of "alguien" are not what the speaker asserts.
    ["Alguien dijo que el paro bajó un 10 %.", { comprueba: "dicho" }],
    ["El hablante dijo que no subiría el IVA.", { comprueba: "hecho" }],
  ] as [string, object, Speaker?][]) {
    const d = await read(t, { claim, ...extra }, speaker);
    assert.deepEqual([d.claim, d.hold], [claim, "identidad"]);
  }
});

test("a subject that only looks anonymous is checked", async (t) => {
  for (const [claim, sujeto, speaker] of [
    ["La llamada entre los dos presidentes duró una hora.", "claro", "llamada"],
    ["Los hablantes de catalán son diez millones.", "claro"],
    ["Los entrevistados por el CIS prefieren el pacto.", "claro"],
    ["Alguien que ha cotizado 37 años puede jubilarse.", "no_hace_falta"],
    ["Alguien robó el Códice Calixtino.", "no_hace_falta"],
    ["Una persona con cáncer no cobra el sueldo entero.", "claro"],
    ["El paro bajó un 10 % en mayo.", "desconocido"],
  ] as [string, string, Speaker?][]) {
    const d = await read(t, { claim, sujeto }, speaker);
    assert.deepEqual([d.claim, d.hold], [claim, undefined]);
  }
});

test("a held claim said again with its subject is checked with the wording that can be checked", async (t) => {
  const h = live(t);
  const vague = "Votó en contra de la reforma laboral.", clear = "El alcalde votó en contra de la reforma laboral.";
  model(t, { claim: vague, sujeto: "desconocido" });
  h.session.handle({ type: "text_input", seq: 1, text: vague });
  await settle();
  assert.equal(h.cards()[0]?.hold, "identidad");
  t.mock.restoreAll();
  model(t, { claim: clear, sujeto: "claro" });
  h.session.handle({ type: "text_input", seq: 2, text: clear });
  await settle();
  assert.deepEqual(h.checked, [clear]);
  assert.deepEqual(h.cards().map((c) => [c.claim, c.hold]), [[clear, undefined]]);
});

test("reported speech says whether the words or the fact are checked", async (t) => {
  const said = "Marta Gil dijo que el paro bajó un 10 %.", fact = "El paro bajó un 10 %.";
  for (const [claim, comprueba, expected, about] of [
    [said, "dicho", said, "dicho"],
    [said, "hecho", fact, "hecho"],
    ["Según Marta Gil, el paro bajó un 10 %.", "dicho", said, "dicho"],
    ["Según el INE, el paro bajó un 10 %.", "hecho", fact, "hecho"],
    ["Marta Gil criticó la reforma laboral.", "dicho", "Marta Gil criticó la reforma laboral.", "dicho"],
    // Cut out of its sentence this would claim something else, so it stays as what was said.
    ["Marta Gil dijo que no subiría el IVA.", "hecho", "Marta Gil dijo que no subiría el IVA.", "dicho"],
    // Here the source is part of the fact.
    ["Según la encuesta del CIS, gana el PP.", "hecho", "Según la encuesta del CIS, gana el PP.", undefined],
    // The saying is inside the fact, so there is nothing to take out.
    ["Hay un informe que dice que el puente es seguro.", "hecho", "Hay un informe que dice que el puente es seguro.", undefined],
    [fact, "hecho", fact, undefined],
    [fact, "dicho", fact, undefined],
  ] as const) {
    const d = await read(t, { claim, comprueba });
    assert.deepEqual([d.claim, d.about], [expected, about], `${claim} (${comprueba})`);
  }
});

test("that somebody said it and that it is true are two claims, each checked once", async (t) => {
  const quote = "Marta Gil dijo que el paro bajó un diez por ciento, y es verdad que bajó";
  model(t, { claim: "Marta Gil dijo que el paro bajó un 10 %.", comprueba: "dicho", quote },
    { claim: "El paro bajó un 10 %.", comprueba: "hecho", quote });
  const h = live(t);
  h.session.handle({ type: "text_input", seq: 1, text: quote });
  await settle();
  assert.deepEqual(h.cards().map((c) => [c.claim, c.about]), [
    ["Marta Gil dijo que el paro bajó un 10 %.", "dicho"], ["El paro bajó un 10 %.", undefined],
  ]);
  assert.equal(h.checked.length, 2);
});
