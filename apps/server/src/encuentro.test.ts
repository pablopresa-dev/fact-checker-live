/** The browser's side of «Punto de encuentro»: which answer belongs to what, and the text that is copied. */
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claim, CommonGround } from "@fcl/shared";
import { CORTADO, VACIO, buscando, conDatos, cortar, firmaDe, pedir, recibir } from "../../web/src/features/encuentro/estado.ts";
import { AVISO, deDonde, palabrasDe, textoPlano } from "../../web/src/features/encuentro/texto.ts";
import { EJEMPLOS, afirmaciones, type Clave } from "../../web/src/features/encuentro/datos-muestra.ts";
import { cleanGround, groundInput } from "./wrap-up.ts";

const claim = (id: string, extra: Partial<Claim> = {}): Claim => ({
  id, claim: `Afirmación ${id}`, quote: `LITERAL ${id}`, score: 1, kind: "hecho", status: "done", label: "respaldado", summary: "Resumen.",
  sources: [], trigger: "auto", surface: true, segSeq: 1, speculative: false, timings: {}, createdAt: 1, ...extra,
});
const claims = [claim("a"), claim("b", { label: "contradicho" })];
const ground = (extra: Partial<CommonGround> = {}): CommonGround => ({
  headline: "Titular.", agreed: [{ text: "Claro.", claimIds: ["a"] }],
  sides: [{ name: "Tú", right: "Sí.", claimIds: ["a"] }, { name: "La llamada", loose: "No.", claimIds: ["b"] }], open: ["Abierto."], question: "¿Y ahora?", ...extra,
});
const done = (extra: object) => ({ type: "wrap_up" as const, status: "done" as const, ...extra });

test("the browser and the server count the same claims", () => {
  const all = [...claims, claim("c", { label: "sin_datos" }), claim("d", { status: "checking", label: undefined }), claim("e", { correctedBy: "a" }), claim("f", { status: "error", label: undefined })];
  assert.deepEqual(conDatos(all).map((c) => c.id), ["a", "b"]);
  assert.deepEqual(groundInput(all).claims.filter((c) => c.label !== "sin_datos").map((c) => c.id), ["a", "b"]);
  assert.equal(firmaDe(all), firmaDe([...claims].reverse()));
  assert.notEqual(firmaDe(claims), firmaDe([claims[0]!, claim("b", { label: "en_parte" })]), "«Profundizar» can change a verdict");
});

test("answers are matched in order, so topics failing is not the ground failing", () => {
  const one = pedir(VACIO, ["topics"], claims);
  const two = pedir(one.estado, ["ground", "topics"], claims);
  assert.deepEqual([one.msg, two.msg], [{ type: "wrap_up", want: ["topics"] }, { type: "wrap_up", want: ["ground"] }], "what is on its way is not asked for again");
  assert.equal(pedir(two.estado, ["ground"], claims).msg, undefined);
  let e = recibir(two.estado, { type: "wrap_up", status: "running" }, claims);
  e = recibir(e, { type: "wrap_up", status: "error", note: "Temas no." }, claims);
  assert.equal(e.error, undefined);
  assert.equal(buscando(e, "ground"), true);
  e = recibir(e, done({ ground: ground() }), claims);
  assert.equal(e.ground?.headline, "Titular.");
  assert.equal(e.firma, firmaDe(claims));
  assert.equal(buscando(e, "ground"), false);
});

test("a close that nobody asked for, or about other claims, is not shown", () => {
  assert.equal(recibir(VACIO, done({ ground: ground() }), claims), VACIO, "after a reset nothing is waiting");
  const { estado } = pedir(VACIO, ["ground"], claims);
  const e = recibir(estado, done({ ground: ground({ agreed: [{ text: "x", claimIds: ["vieja"] }] }) }), claims);
  assert.equal(e.ground, undefined);
  assert.ok(e.error);
});

test("a second search that fails, or is cut, keeps what there was", () => {
  const first = recibir(pedir(VACIO, ["ground"], claims).estado, done({ ground: ground() }), claims);
  const again = pedir(first, ["ground"], claims).estado;
  const failed = recibir(again, { type: "wrap_up", status: "error", note: "Nota." }, claims);
  assert.deepEqual([failed.ground?.headline, failed.error], ["Titular.", "Nota."]);
  const half = recibir(again, done({ topics: { a: "salud" }, note: "Solo temas." }), claims);
  assert.deepEqual([half.ground?.headline, half.error, half.temas], ["Titular.", "Solo temas.", { a: "salud" }]);
  assert.deepEqual([cortar(again).error, cortar(again).pedidos], [CORTADO, []]);
  assert.equal(cortar(first), first);
});

test("the copied text has everything on the screen and nothing literal", () => {
  const text = textoPlano(ground());
  for (const part of ["Titular.", "Lo que queda claro\n- Claro.", "Tú\nAcertabas: Sí.", "La llamada\nNo acertaba: No.", "Lo que no resuelven los datos\n- Abierto.", "¿Y ahora?", AVISO]) {
    assert.ok(text.includes(part), part);
  }
  assert.doesNotMatch(text, /LITERAL|undefined/);
  const bare = textoPlano(ground({ agreed: [], sides: [], open: [] }));
  assert.doesNotMatch(bare, /queda claro|acertaba|no resuelven|undefined/, "a section with nothing in it is left out");
});

test("la pantalla y Copiar todo distinguen un fallo completo de un acierto parcial", () => {
  for (const [name, total, parcial] of [["Tú", "No acertabas", "Te sobraba"], ["La llamada", "No acertaba", "Le sobraba"]] as const) {
    const side = { name, loose: "El dato dice lo contrario.", claimIds: ["b"] };
    assert.equal(palabrasDe(side).loose, total);
    assert.ok(textoPlano(ground({ sides: [side] })).includes(`${total}: ${side.loose}`));
    const mixed = { ...side, right: "En una parte.", loose: "La cantidad era menor." };
    assert.equal(palabrasDe(mixed).loose, parcial);
    assert.ok(textoPlano(ground({ sides: [mixed] })).includes(`${parcial}: ${mixed.loose}`));
  }
});

test("nobody is told what they did in the wrong person", () => {
  assert.equal(palabrasDe({ name: "La luz es cara", claimIds: ["a"] }).right, "Acertaba");
  assert.deepEqual(deDonde(["b", "no", "a"], claims).map((c) => c.id), ["b", "a"]);
});

test("the closes of the sample page are ones the server would let through whole", () => {
  for (const clave of Object.keys(EJEMPLOS) as Clave[]) for (const lugar of ["persona", "llamada"] as const) {
    const expected: CommonGround = EJEMPLOS[clave][lugar];
    const input = groundInput(afirmaciones(clave, lugar));
    const short = (ids: string[]) => ids.map((id) => `a${input.claims.findIndex((c) => c.id === id) + 1}`);
    const labels = (ids: string[], wrong: boolean) => ids.filter((id) => {
      const { label } = input.claims.find((c) => c.id === id)!;
      return label === "en_parte" || (label === "contradicho") === wrong;
    });
    const sides = Object.fromEntries(expected.sides.map((s, i) => [lugar === "persona" ? ["una", "otra"][i] : s.name === "Tú" ? "yo" : "llamada", {
      grupo: short(s.claimIds),
      acierta: { texto: s.right ?? "", afirmaciones: s.right ? short(labels(s.claimIds, false)) : [] },
      sobra: { texto: s.loose ?? "", afirmaciones: s.loose ? short(labels(s.claimIds, true)) : [] },
    }]));
    const [a, b] = expected.sides.map((s) => short(s.claimIds)[0]);
    const raw = {
      opuestas: [{ a, b }], ...sides,
      claro: expected.agreed.map((x) => ({ texto: x.text, afirmaciones: short(x.claimIds) })),
      abierto: expected.open, titulares: [expected.headline], preguntas: [expected.question],
    };
    const got = cleanGround(raw, input)!;
    const byName = (g: CommonGround) => ({ ...g, sides: [...g.sides].sort((x, y) => x.name.localeCompare(y.name)) });
    assert.deepEqual(byName(got), byName(expected), `${clave} ${lugar}`);
  }
});
