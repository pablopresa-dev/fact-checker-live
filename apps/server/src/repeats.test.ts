import assert from "node:assert/strict";
import { test } from "node:test";
import type { Claim } from "@fcl/shared";
import { Session } from "./session.ts";
import { correctedQuote, couldBeSameClaim, isSameClaim } from "./text.ts";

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
