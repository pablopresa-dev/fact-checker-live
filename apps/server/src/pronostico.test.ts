import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claim, Label } from "@fcl/shared";
import { conPronostico, lineaDe, sePuedeDecir, titularDe, type Pronosticos } from "../../web/src/features/pronostico/logica.ts";

const claim = (extra: Partial<Claim> = {}): Claim => ({
  id: "a", claim: "Afirmación", quote: "literal", score: 1, kind: "hecho", status: "checking", sources: [], trigger: "auto",
  surface: true, segSeq: 1, speculative: false, timings: {}, createdAt: 0, ...extra,
});
const hecho = (label: Label | undefined, extra: Partial<Claim> = {}) => claim({ status: "done", label, ...extra });

test("se dice mientras se comprueba, cambia el titular y se puede cambiar hasta que llega el veredicto", () => {
  assert.equal(titularDe(undefined), "¿Tú qué dirías?");
  assert.equal(titularDe("contradicho"), "Tú dices: falso");
  assert.equal(titularDe("en_parte"), "Tú dices: debatible");
  assert.equal(titularDe("respaldado"), "Tú dices: verdadero");

  let todos: Pronosticos = {};
  todos = conPronostico(todos, claim(), "contradicho");
  todos = conPronostico(todos, claim(), "en_parte");
  todos = conPronostico(todos, claim({ id: "b" }), "respaldado");
  assert.deepEqual(todos, { a: "en_parte", b: "respaldado" });
  assert.equal(conPronostico(todos, claim(), "en_parte"), todos, "lo mismo otra vez no cambia nada");
  assert.equal(conPronostico(todos, hecho("contradicho"), "contradicho"), todos, "ya no se puede cambiar");
});

test("si el veredicto llegó antes, no se contesta a posteriori", () => {
  const nada: Pronosticos = {};
  for (const c of [hecho("contradicho"), hecho("sin_datos"), claim({ label: "respaldado" }), claim({ status: "candidate" }), claim({ status: "error" }), claim({ status: "skipped" })]) {
    assert.equal(sePuedeDecir(c), false);
    assert.equal(conPronostico(nada, c, "contradicho"), nada);
  }
  assert.equal(lineaDe(hecho("contradicho"), undefined), undefined);
});

test("la línea encima del veredicto, con el veredicto de ahora", () => {
  assert.equal(lineaDe(claim(), "en_parte"), undefined, "nada hasta que llega");
  assert.equal(lineaDe(hecho("contradicho"), "contradicho"), "Tú dijiste: falso, y acertaste");
  assert.equal(lineaDe(hecho("contradicho"), "respaldado"), "Tú dijiste: verdadero");
  assert.equal(lineaDe(hecho("contradicho"), "en_parte"), "Tú dijiste: debatible");
  assert.equal(lineaDe(hecho("respaldado", { from: "deep" }), "respaldado"), "Tú dijiste: verdadero, y acertaste", "cambia si cambia el veredicto");
  assert.equal(lineaDe(claim({ status: "error" }), "en_parte"), undefined);
});

test("sin datos solo dice lo que dijiste, sin acierto ni reproche", () => {
  for (const label of ["sin_datos", undefined] as const) {
    assert.equal(lineaDe(hecho(label), "respaldado"), "Tú dijiste: verdadero");
  }
});
