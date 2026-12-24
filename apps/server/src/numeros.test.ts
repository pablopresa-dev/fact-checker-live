import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claim, Guess, Label, Topic } from "@fcl/shared";
import { almacenEnMemoria } from "../../web/src/features/numeros/almacen.ts";
import {
  agrupar, cifra, conclusion, diaDe, filtrar, frasesDe, nombreDia, observaciones, porcentajes, pronosticos, type Cuenta,
} from "../../web/src/features/numeros/calculo.ts";
import { construirSesion, cuentan, leerSesion, leerTodo, type SavedClaim, type SavedSession } from "../../web/src/features/numeros/datos.ts";
import { sesionesDeEjemplo } from "../../web/src/features/numeros/ejemplo.ts";
import { aCsv, aJson } from "../../web/src/features/numeros/exportar.ts";

process.env.TZ = "Europe/Madrid";
const NOW = new Date(2026, 11, 24, 12, 0).getTime();

const claim = (id: string, extra: Partial<Claim> = {}): Claim => ({
  id, claim: `Afirmación ${id}`, quote: "LITERAL", score: 1, kind: "hecho", status: "done", label: "respaldado", summary: "RESUMEN",
  explanation: "EXPLICACIÓN", searchSuggestions: "SUGERENCIA", sources: [{ title: "FUENTE", url: "https://example.com" }],
  trigger: "auto", surface: true, segSeq: 1, speculative: false, timings: {}, createdAt: NOW, ...extra,
});

let n = 0;
const said = (label: Label, extra: Partial<SavedClaim> = {}): SavedClaim => ({ id: `f${++n}`, claim: `Frase ${n}`, label, at: NOW, ...extra });
const session = (claims: SavedClaim[], extra: Partial<SavedSession> = {}): SavedSession => ({
  v: 1, id: `s${++n}`, startedAt: NOW, endedAt: NOW, place: "persona", claims, ...extra,
});
const many = (topic: Topic, v: number, d: number, f: number) =>
  ([["respaldado", v], ["en_parte", d], ["contradicho", f]] as const).flatMap(([label, k]) => Array.from({ length: k }, () => said(label, { topic })));
const count = (respaldado: number, en_parte: number, contradicho: number, sin_datos = 0): Cuenta => ({
  respaldado, en_parte, contradicho, sin_datos, total: respaldado + en_parte + contradicho,
});

test("only what is listed is saved", () => {
  const s = construirSesion({
    claims: [claim("a", { speaker: "yo", note: "NOTA" })], place: "llamada", span: { from: NOW - 1000, to: NOW }, title: " Cena ",
    topics: { a: "ciencia" }, guesses: { a: "contradicho" },
  });
  assert.deepEqual(s, {
    v: 1, id: `conversacion-${NOW - 1000}`, startedAt: NOW - 1000, endedAt: NOW, place: "llamada", title: "Cena",
    claims: [{ id: "a", claim: "Afirmación a", label: "respaldado", topic: "ciencia", who: "Tú", guess: "contradicho", at: NOW }],
  });
});

test("a rectified claim gives way to the last one, repeats count once and only finished ones count", () => {
  const ids = (claims: Claim[]) => cuentan(claims).map((c) => c.id);
  assert.deepEqual(ids([claim("a", { correctedBy: "b" }), claim("b", { corrects: "a", correctedBy: "c" }), claim("c", { corrects: "b" })]), ["c"]);
  assert.deepEqual(ids([claim("a", { correctedBy: "b" }), claim("b", { corrects: "a", status: "checking" })]), []);
  assert.deepEqual(ids([claim("a", { correctedBy: "b" }), claim("b", { status: "skipped" })]), ["a"], "that correction was never said");
  assert.deepEqual(ids([claim("a", { correctedBy: "gone" })]), ["a"]);
  assert.deepEqual(ids([claim("a", { repeats: [{ quote: "x", segSeq: 2, at: NOW }, { quote: "y", segSeq: 3, at: NOW }] }), claim("a")]), ["a"]);
  assert.deepEqual(ids((["candidate", "checking", "error", "skipped"] as const).map((status) => claim(status, { status }))), []);
});

test("with nothing checked there is nothing to save", () => {
  assert.equal(construirSesion({ claims: [], place: "persona" }), undefined);
  assert.equal(construirSesion({ claims: [claim("a", { label: "sin_datos" })], place: "persona" }), undefined);
  assert.equal(construirSesion({ claims: [claim("a"), claim("b", { label: "sin_datos" })], place: "persona" })?.claims.length, 2);
});

test("nobody is guessed: in person only by hand, in a call not when in doubt", () => {
  const who = (extra: Partial<Claim>, place: "persona" | "llamada", byHand?: string) =>
    construirSesion({ claims: [claim("a", extra)], place, who: { a: byHand } })?.claims[0]?.who;
  assert.equal(who({ speaker: "yo" }, "persona"), undefined);
  assert.equal(who({}, "persona", " Ana "), "Ana");
  assert.equal(who({ speaker: "llamada" }, "llamada"), "La llamada");
  assert.equal(who({ speaker: "yo", attribution: "dudosa" }, "llamada"), undefined);
  assert.equal(who({ speaker: "yo", attribution: "dudosa" }, "llamada", "La llamada"), "La llamada");
});

test("saving the same conversation again replaces it", async () => {
  const store = almacenEnMemoria();
  const talk = { place: "persona" as const, span: { from: NOW, to: NOW } };
  await store.guardar(construirSesion({ ...talk, claims: [claim("a")] })!);
  await store.guardar(construirSesion({ ...talk, claims: [claim("a"), claim("b")], span: { from: NOW, to: NOW + 9 } })!);
  const { sesiones } = await store.listar();
  assert.equal(sesiones.length, 1);
  assert.equal(sesiones[0]!.claims.length, 2);
});

test("percentages are whole and add up to 100", () => {
  assert.deepEqual(porcentajes(count(1, 1, 1)), { respaldado: 34, en_parte: 33, contradicho: 33 });
  assert.deepEqual(porcentajes(count(19, 17, 12, 4)), { respaldado: 40, en_parte: 35, contradicho: 25 });
  assert.deepEqual(porcentajes(count(0, 0, 0, 3)), { respaldado: 0, en_parte: 0, contradicho: 0 });
  for (let v = 0; v <= 12; v++) for (let d = 0; d <= 12; d++) for (let f = 0; f <= 12; f++) {
    if (!(v + d + f)) continue;
    const p = porcentajes(count(v, d, f));
    assert.equal(p.respaldado + p.en_parte + p.contradicho, 100, `${v} ${d} ${f}`);
    if (!v) assert.equal(p.respaldado, 0);
  }
  assert.equal(cifra(count(1, 1, 2), "contradicho"), "2", "with fewer than five, the number");
  assert.equal(cifra(count(1, 1, 3), "contradicho"), "60 %");
  assert.equal(cifra(count(400, 1, 0), "en_parte"), "<1 %");
});

test("the conclusion agrees with 0, 1 and many", () => {
  const cases: [Cuenta, string][] = [
    [count(19, 17, 12, 4), "De 48 frases comprobadas, 19 eran verdaderas, 17 debatibles y 12 falsas."],
    [count(1, 3, 1), "De 5 frases comprobadas, 1 era verdadera, 3 debatibles y 1 falsa."],
    [count(3, 0, 2), "De 5 frases comprobadas, 3 eran verdaderas, 2 falsas y ninguna debatible."],
    [count(0, 1, 1), "De 2 frases comprobadas, 1 era debatible, 1 falsa y ninguna verdadera."],
    [count(0, 0, 4), "Las 4 frases comprobadas eran falsas."],
    [count(0, 1, 0), "La única frase comprobada era debatible."],
    [count(0, 0, 0, 1), "No hubo datos para comprobar la única frase."],
    [count(0, 0, 0, 3), "No hubo datos para comprobar ninguna de las 3 frases."],
    [count(0, 0, 0), "No hay ninguna frase comprobada."],
  ];
  for (const [c, text] of cases) assert.equal(conclusion(c), text);
});

test("days are those of the device, also when the clock changes", () => {
  assert.equal(new Date(NOW).getTimezoneOffset(), -60, "the test needs its time zone");
  const late = new Date(2026, 11, 23, 23, 59).getTime();
  const early = new Date(2026, 11, 24, 0, 1).getTime();
  assert.equal(diaDe(late), "2026-12-23");
  assert.equal(new Date(early).toISOString().slice(0, 10), "2026-12-23", "in UTC it is still the day before");
  assert.equal(diaDe(early), "2026-12-24");
  const groups = agrupar([session([said("respaldado", { at: late }), said("contradicho", { at: early })])], "dia", NOW);
  assert.deepEqual(groups.map((g) => [g.clave, g.nombre]), [["2026-12-24", "Hoy"], ["2026-12-23", "Ayer"]]);
  // The night of 25 October 2026 has 25 hours.
  const monday = new Date(2026, 9, 26, 0, 30).getTime();
  assert.equal(nombreDia(new Date(2026, 9, 25, 0, 10).getTime(), monday), "Ayer");
  const old = session([said("respaldado", { at: new Date(2026, 9, 20, 0, 0).getTime() }), said("respaldado", { at: new Date(2026, 9, 19, 23, 59).getTime() })]);
  assert.equal(frasesDe(filtrar([old], { dias: 7, lugar: null }, monday)).length, 1);
});

test("filters by date and place leave no empty conversation", () => {
  const day = (ago: number) => NOW - ago * 86_400_000;
  const all = [
    session([said("respaldado"), said("en_parte", { at: day(6) }), said("en_parte", { at: day(7) })]),
    session([said("contradicho", { at: day(20) })], { place: "llamada" }),
    session([said("contradicho", { at: day(40) })], { place: "llamada" }),
  ];
  const total = (dias: 7 | 30 | null, lugar: "persona" | "llamada" | null) => {
    const shown = filtrar(all, { dias, lugar }, NOW);
    assert.ok(shown.every((s) => s.claims.length));
    return frasesDe(shown).length;
  };
  assert.deepEqual([total(7, null), total(30, null), total(null, null), total(30, "llamada"), total(7, "llamada"), total(null, "persona")], [2, 4, 5, 1, 0, 3]);
});

test("groups: topics by size, people by name and never by result", () => {
  const all = [session([
    ...many("economia", 1, 1, 0), ...many("otros", 5, 0, 0), ...many("ciencia", 3, 0, 1), said("respaldado"), said("sin_datos", { topic: "salud" }),
    said("respaldado", { who: "Marta" }), said("contradicho", { who: "Álvaro" }), said("contradicho", { who: "ana" }), said("respaldado", { who: "Ana" }),
  ])];
  assert.deepEqual(agrupar(all, "tema", NOW).map((g) => g.nombre), ["Ciencia", "Economía", "Salud", "Otros temas", "Sin tema"]);
  const people = agrupar(all, "persona", NOW);
  assert.deepEqual(people.map((g) => [g.nombre, g.frases.length]), [["Álvaro", 1], ["ana", 2], ["Marta", 1], ["Sin asignar", 13]]);
  const salud = agrupar(all, "tema", NOW).find((g) => g.clave === "salud")!;
  assert.deepEqual([salud.cuenta.total, salud.cuenta.sin_datos], [0, 1]);
  const talks = [session([said("respaldado")], { startedAt: 1 }), session([said("respaldado")], { startedAt: 2, title: "Cena", place: "llamada" })];
  assert.deepEqual(agrupar(talks, "conversacion", NOW).map((g) => g.nombre), ["Cena", "En persona"]);
  assert.deepEqual(agrupar(talks, "lugar", NOW).map((g) => g.nombre), ["En persona", "En llamada"]);
});

test("remarks need five claims per topic, something to compare with and no tie", () => {
  assert.deepEqual(observaciones([session([...many("economia", 3, 6, 1), ...many("historia", 8, 1, 0)])]), [
    "Donde más matices hubo: Economía, 6 de 10 debatibles.",
    "Donde más se acertó: Historia, 8 de 9 verdaderas.",
  ]);
  assert.deepEqual(observaciones([session([...many("economia", 0, 5, 0), ...many("historia", 4, 0, 0)])]), []);
  assert.deepEqual(observaciones([session([...many("economia", 0, 5, 0), ...many("otros", 5, 0, 0)])]), []);
  assert.deepEqual(observaciones([session([...many("economia", 4, 2, 0), ...many("historia", 8, 4, 0)])]), [], "a third is a third");
});

test("guesses count only where there was a verdict", () => {
  const guess = (label: Label, g: Guess) => said(label, { guess: g });
  assert.equal(pronosticos([session([said("respaldado")])]), undefined);
  assert.equal(
    pronosticos([session([guess("respaldado", "respaldado"), guess("en_parte", "contradicho"), guess("sin_datos", "respaldado")])]),
    "Antes de ver el dato acertaste 1 de 2.",
  );
});

test("the CSV runs nothing in a spreadsheet", () => {
  const csv = aCsv([session([
    said("contradicho", { claim: '=HYPERLINK("x")', who: "@ana", topic: "economia", guess: "respaldado" }), said("en_parte", { claim: "Una;\ndos" }), said("respaldado", { claim: " +1" }),
  ], { title: "-2" })]);
  assert.ok(csv.startsWith('\uFEFF"Conversación";'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")";"Falso";"Verdadero"\r\n`));
  for (const cell of [`"'@ana"`, `"'-2"`, `"' +1"`, '"Una;\ndos"', '"2026-12-24";"12:00";"En persona"']) assert.ok(csv.includes(cell), cell);
});

test("what another version left is neither read nor lost, and damage does not break the rest", async () => {
  const good = session([said("respaldado", { topic: "ciencia" })], { title: "Cena" });
  assert.deepEqual(leerSesion(structuredClone(good)), good);
  assert.deepEqual(leerSesion({ ...good, extra: 1, claims: [{ ...good.claims[0], quote: "LITERAL", topic: "magia", guess: "sin_datos" }, { id: "x" }, null] })?.claims,
    [{ id: good.claims[0]!.id, claim: good.claims[0]!.claim, label: "respaldado", at: NOW }]);
  const bad = [{ ...good, v: 2 }, { ...good, v: undefined }, null, "x", { v: 1 }, { ...good, place: "luna" }, { ...good, startedAt: Number.NaN }];
  assert.deepEqual(leerTodo([good, ...bad]), { sesiones: [good], ilegibles: bad.length });
  const store = almacenEnMemoria([good, { ...good, id: "futura", v: 2 } as unknown as SavedSession]);
  assert.equal((await store.listar()).ilegibles, 1);
  assert.equal(await store.tiene("futura"), true);
});

test("the JSON can be read again, and the example is labelled and is all in the past", () => {
  const example = sesionesDeEjemplo(NOW);
  assert.deepEqual(leerTodo((JSON.parse(aJson(example)) as { sesiones: unknown[] }).sesiones), { sesiones: example, ilegibles: 0 });
  assert.ok(example.every((s) => s.title?.startsWith("Ejemplo")));
  assert.ok(frasesDe(example).every(({ frase }) => frase.at < NOW));
});
