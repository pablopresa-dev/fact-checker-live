import assert from "node:assert/strict";
import { test } from "node:test";
import type { Claim } from "@fcl/shared";
import { Session } from "./session.ts";
import { conflictingDetails, correctedQuote, couldBeSameClaim, coveringClaim, figures, isSameClaim, numbersIn } from "./text.ts";

const changes = [
  ["El puerto recibió 17 barcos en 2025", "El puerto recibió 19 barcos en 2025"],
  ["El banco publicó el informe en enero", "El banco no publicó el informe en enero"],
  ["El banco publicó el informe en enero", "El banco publicó el informe en marzo"],
  ["El desempleo subió un 4% en 2025", "El desempleo bajó un 4% en 2025"],
  ["El paro en Francia alcanzó el 8% en 2024", "El paro en Italia alcanzó el 8% en 2024"],
  ["El precio del billete pasó de 7 a 9 euros", "El precio del billete pasó de 9 a 7 euros"],
] as const;

test("a shared topic or year cannot override contradictory details, even with a repeat hint", () => {
  for (const [a, b] of changes) {
    assert.equal(couldBeSameClaim(a, b), false, b);
    assert.equal(isSameClaim(a, b), false, b);
  }
});

test("equivalent units, tag questions and reordered dates can still refer to the same fact", () => {
  assert.ok(couldBeSameClaim("En 2025 el PIB subió un 3,5 %", "El PIB subió un 3.5% en 2025, ¿no?"));
  assert.ok(isSameClaim("El PIB subió al 3,5 %", "El PIB subió al 3.5 %, ¿no?"));
});

test("a date, a thousands separator and a negation outside the quote do not retract a correct card", () => {
  assert.equal(
    correctedQuote("Hablamos del 30 31 de de julio.", "Tras 14 años de espera, hablamos del 30 y 31 de julio."),
    false,
  );
  assert.equal(correctedQuote("El aforo llegó a 7000 plazas.", "El aforo llegó a 7,000 plazas."), false);
  assert.equal(
    correctedQuote(
      "La deuda crece en todo el mundo.",
      "La deuda crece en en todo el mundo de una forma que no se entiende.",
    ),
    false,
  );
  assert.equal(
    correctedQuote("El museo recibió visitantes en enero.", "El museo no recibió visitantes en enero."),
    true,
  );
});

test("a number heard as a word and then in digits, or a shortened name, is the same fact", () => {
  const quote = "En sus últimos cuatro años de mandato en Galicia hizo solo 16 viviendas protegidas.";
  assert.equal(correctedQuote(quote, "En sus últimos 4 años de mandato en Galicia hizo solo 16 viviendas protegidas."), false);
  assert.equal(conflictingDetails("Quedan dos minutos para la señora Abascal", "Quedan 2 minutos para la señora Abascal"), false);
  assert.equal(conflictingDetails("Treinta y cinco viviendas", "35 viviendas"), false);
  assert.equal(conflictingDetails("Lo dijo Mari Carmen Pérez", "Lo dijo María Carmen Pérez"), false);
  assert.equal(conflictingDetails("Lo dijo Carmen Pérez", "Lo dijo Carmen Gómez"), true);
  assert.equal(correctedQuote("Los impuestos los ha subido.", "Los impuestos no ha subido."), true);
});

test("figures keep their unit and leave out years, periods, labels and small bare numbers", () => {
  assert.deepEqual(figures("Comprar es un 76% más caro y alquilar un 45 por ciento"), ["76%", "45%"]);
  assert.deepEqual(figures("Hay 3 millones y medio de autónomos y 3 millones de parados"), ["3.5 millones", "3 millones"]);
  assert.deepEqual(figures("En 2024, durante ocho años, el artículo 47 y Antena 3 dieron 2 avisos"), []);
  assert.deepEqual(figures("Se han terminado 726.000 viviendas"), ["726000"]);
});

test("spoken, mixed and grouped numbers agree without losing scale or short decimals", () => {
  for (const [amount, forms] of [
    ["6027000", ["6 millones 27.000", "6 millones 27 mil", "seis millones veintisiete mil", "6.027.000", "6027000"]],
    ["5000000000", ["5.000 millones", "5000 millones", "cinco mil millones"]],
    ["2000000", ["dos millones", "2 millones", "2.000.000"]],
    ["1027000", ["un millón 27 mil", "1.027.000"]],
  ] as const) {
    for (const form of forms) {
      assert.deepEqual(numbersIn(form), [amount], form);
      assert.equal(conflictingDetails("Hubo " + form + " visitas", "Hubo " + amount + " visitas"), false, form);
    }
  }
  assert.deepEqual(numbersIn("2,1 y 3,5 y 4,2 %"), ["2.1", "3.5", "4.2"]);
  assert.deepEqual(figures("Subió el 4,2 %"), ["4.2%"]);
  assert.deepEqual(numbersIn("3,5 millones en 2025"), ["3500000", "2025"]);
  assert.deepEqual(numbersIn("tres millones y medio"), ["3500000"]);
  assert.deepEqual(numbersIn("6 millones, 27 mil"), ["6000000", "27000"]);
  assert.ok(conflictingDetails("2,1", "21"));
  assert.ok(conflictingDetails("6 millones 27 mil", "6.270.000"));
  assert.ok(conflictingDetails("5.000 millones", "5.000"));
});

test("a claim that only restates figures already heard repeats them; a new figure or subject does not", () => {
  const earlier = [
    { claim: "Comprar es un 76% más caro.", quote: "comprar es un 76 % más caro" },
    { claim: "Alquilar es un 45% más caro.", quote: "alquilar es un 45 % más caro" },
    { claim: "Hay 3 millones de personas empleadas más que en 2018.", quote: "tres millones de empleados más" },
    { claim: "El paro bajó un 4% en Barcelona.", quote: "el paro bajó un 4 %" },
  ];
  const combined = "Comprar es un 76% más caro y alquilar es un 45% más caro.";
  assert.equal(coveringClaim(combined, combined, earlier), earlier[0]);
  assert.equal(coveringClaim("Comprar es un 76% más caro y el agua un 12% más.", "x", earlier), undefined, "12 % is new");
  assert.equal(coveringClaim("Hay 3 millones y medio de autónomos en España.", "x", earlier), undefined);
  assert.equal(coveringClaim("El paro subió un 4% en Barcelona.", "el paro subió un 4 %", earlier), undefined, "direction flipped");
  assert.equal(coveringClaim("Barcelona ha doblado su parque de vivienda.", "x", earlier), undefined, "no figure");
});

test("a spoken denial is not attached to an affirmative card even if its paraphrase drops the negation", async () => {
  const calls: string[] = [];
  const cards = new Map<string, Claim>();
  const session = new Session(
    (msg) => {
      if (msg.type === "claim") cards.set(msg.claim.id, msg.claim);
    },
    {
      detect: async ({ fresh }) => [
        {
          quote: fresh,
          claim: "La delegación viajó a Madrid",
          kind: "hecho",
          score: 0.92,
          repeatOf: calls.length ? 1 : undefined,
        },
      ],
      verify: async ({ quote }) => {
        calls.push(quote);
        return { verifier: "google", label: "sin_datos", sources: [], summary: "" };
      },
    },
  );
  try {
    for (const [seq, text] of ["Os fuisteis a Madrid.", "Yo no me fui a Madrid."].entries()) {
      session.handle({ type: "text_input", seq, text });
      await new Promise((resolve) => setImmediate(resolve));
    }
    assert.equal(calls.length, 2);
    assert.equal(cards.size, 2);
    assert.ok([...cards.values()].every((card) => !card.repeats?.length));
  } finally {
    session.close();
  }
});
