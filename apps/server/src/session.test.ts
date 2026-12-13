import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claim, ServerMsg } from "@fcl/shared";
import type { DetectedClaim, DetectInput } from "./detector.ts";
import { Session } from "./session.ts";
import type { VerifyOutcome } from "./verify/index.ts";

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1));
};

function harness(answers: DetectedClaim[][]) {
  const inputs: DetectInput[] = [];
  const claims = new Map<string, Claim>();
  let verified = 0;
  const session = new Session(
    (msg: ServerMsg) => {
      if (msg.type === "claim") claims.set(msg.claim.id, msg.claim);
    },
    {
      detect: async (input) => {
        inputs.push(input);
        return answers.shift() ?? [];
      },
      verify: async (): Promise<VerifyOutcome> => {
        verified++;
        return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
      },
    },
  );
  session.handle({ type: "hello", mode: "auto" });
  return { session, inputs, claims, verified: () => verified };
}

test("a repetition in other words goes on the same card and is not checked again", async () => {
  const h = harness([
    [{ quote: "soy el presidente que más veces ha ido a Ceuta", claim: "Sánchez es el presidente que más veces ha visitado Ceuta", score: 0.9, kind: "cifra" }],
    [{ quote: "no ha habido presidente que haya estado más veces en Ceuta que yo", claim: "Ningún presidente ha visitado Ceuta más veces que Sánchez", score: 0.9, kind: "cifra", repeatOf: 1 }],
  ]);
  h.session.handle({ type: "text_input", seq: 1, text: "Soy el presidente que más veces ha ido a Ceuta." });
  await settle();
  h.session.handle({ type: "text_input", seq: 2, text: "No ha habido presidente que haya estado más veces en Ceuta que yo." });
  await settle();
  assert.deepEqual(h.inputs[1]?.checkedClaims, ["Sánchez es el presidente que más veces ha visitado Ceuta"]);
  assert.equal(h.verified(), 1);
  const [card] = [...h.claims.values()];
  assert.equal(h.claims.size, 1);
  assert.equal(card?.repeats?.length, 1);
  assert.equal(card?.label, "respaldado");
  h.session.close();
});

test("a re-scan of the same words is not a repetition", async () => {
  const claim = { quote: "aumentamos la acogida a más de 7000 plazas", claim: "El Gobierno aumentó la acogida temporal a más de 7.000 plazas", score: 0.9, kind: "cifra" as const };
  const h = harness([[claim], [{ ...claim, quote: "aumentamos la capacidad de acogida temporal a más de 7000 plazas", repeatOf: 1 }]]);
  h.session.handle({ type: "text_input", seq: 1, text: "Aumentamos la acogida a más de 7000 plazas." });
  await settle();
  h.session.handle({ type: "text_input", seq: 2, text: "Aumentamos la capacidad de acogida temporal a más de 7000 plazas." });
  await settle();
  assert.equal([...h.claims.values()][0]?.repeats, undefined);
  assert.equal(h.verified(), 1);
  h.session.close();
});

test("a final transcript only sends the detector what the interim text had not reached", async () => {
  const h = harness([]);
  const scanned = "Primera frase con un dato del paro. Segunda frase con otro dato del IPC.";
  h.session.handle({ type: "transcript", kind: "interim", seq: 1, text: `${scanned} Y sigue hablando sin parar` });
  await settle();
  assert.equal(h.inputs[0]?.fresh, scanned);
  h.session.handle({ type: "transcript", kind: "final", seq: 2, text: `${scanned} Y sigue hablando sin parar. Tercera frase nueva con la cifra del PIB.` });
  await settle();
  assert.equal(h.inputs[1]?.fresh, "Y sigue hablando sin parar. Tercera frase nueva con la cifra del PIB.");
  assert.ok(h.inputs[1]?.context.includes("Segunda frase con otro dato del IPC."));
  h.session.close();
});

test("an exhausted Gemini balance is reported once, not as a rate limit", async () => {
  const notices: string[] = [];
  const session = new Session(
    (msg: ServerMsg) => {
      if (msg.type === "notice") notices.push(msg.text);
    },
    {
      detect: async () => {
        throw new Error('{"error":{"code":402,"message":"Your prepayment credits are depleted.","status":"RESOURCE_EXHAUSTED"}}');
      },
      verify: async (): Promise<VerifyOutcome> => ({ label: "sin_datos", summary: "", sources: [], verifier: "google" }),
    },
  );
  session.handle({ type: "hello", mode: "auto" });
  session.handle({ type: "text_input", seq: 1, text: "El paro bajó al 10 % en 2026." });
  await settle();
  assert.equal(notices.length, 1);
  assert.match(notices[0]!, /saldo/);
  session.close();
});

test("a burst spends the checks saved up, then the budget refills at the per-minute rate", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const flush = async () => {
    for (let i = 0; i < 60; i++) await new Promise((r) => setImmediate(r));
  };
  const advance = async (ms: number) => {
    for (let done = 0; done < ms; done += 1_000) {
      t.mock.timers.tick(Math.min(1_000, ms - done));
      await flush();
    }
  };
  const topics = [
    "paro", "IPC", "deuda", "pensiones", "vivienda", "defensa", "sanidad", "educación", "energía", "transporte",
    "agua", "turismo", "pesca", "minería", "cultura", "deporte", "justicia", "prisiones", "aduanas", "correos",
  ];
  const burst = topics.map((topic, i) => ({
    quote: `dato sobre ${topic}`,
    claim: `El Gobierno cambió ${topic} en ${1990 + i}`,
    score: 0.8,
    kind: "hecho" as const,
  }));
  const checked: string[] = [];
  const session = new Session(() => {}, {
    detect: async () => burst,
    verify: async (input): Promise<VerifyOutcome> => {
      checked.push(input.claim);
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  session.handle({ type: "hello", mode: "auto" });
  session.handle({ type: "text_input", seq: 1, text: "Veinte datos seguidos." });
  await flush();
  // A fresh session has 12 checks saved up: the burst takes them all at once.
  assert.equal(checked.length, 12);
  await advance(10_100);
  // Then one more every 10 seconds (6 a minute), not 6 at a time.
  assert.equal(checked.length, 13);
  await advance(50_000);
  assert.equal(checked.length, 18);
  await advance(20_000);
  // All 20 are checked before the 90-second wait drops them.
  assert.equal(checked.length, 20);
  session.close();
});

test("a claim heard first with a low score and confirmed minutes later is still checked", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const flush = async () => {
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  };
  const claim = { quote: "estamos hablando del 30 y 31 de julio", claim: "La crisis fue el 30 y 31 de julio", kind: "hecho" as const };
  const h = harness([[{ ...claim, score: 0.4 }], [{ ...claim, score: 0.9 }]]);
  h.session.handle({ type: "text_input", seq: 1, text: "Estamos hablando del 30 y 31 de julio." });
  await flush();
  assert.equal(h.verified(), 0);
  // The final transcript arrives long after the interim text: the budget has room, so the wait starts now.
  t.mock.timers.tick(200_000);
  h.session.handle({ type: "text_input", seq: 2, text: "Estamos hablando del 30 y 31 de julio, ya ves." });
  await flush();
  assert.equal(h.verified(), 1);
  assert.equal(h.claims.size, 1);
  h.session.close();
});

test("a detector call that never answers is retried once, then skipped, and later text is still read", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const flush = async () => {
    for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r));
  };
  const notices: string[] = [];
  const inputs: string[] = [];
  const session = new Session(
    (msg: ServerMsg) => {
      if (msg.type === "notice") notices.push(msg.text);
    },
    {
      // The first two calls hang forever, ignoring the abort signal.
      detect: (input) => (inputs.push(input.fresh) <= 2 ? new Promise(() => {}) : Promise.resolve([])),
      verify: async (): Promise<VerifyOutcome> => ({ label: "sin_datos", summary: "", sources: [], verifier: "google" }),
    },
  );
  session.handle({ type: "hello", mode: "auto" });
  session.handle({ type: "text_input", seq: 1, text: "El paro bajó al 10 % en 2026." });
  await flush();
  assert.equal(inputs.length, 1);
  t.mock.timers.tick(30_000);
  await flush();
  assert.deepEqual(inputs, ["El paro bajó al 10 % en 2026.", "El paro bajó al 10 % en 2026."]);
  t.mock.timers.tick(30_000);
  await flush();
  assert.match(notices.join(" "), /no respondió/);
  session.handle({ type: "text_input", seq: 2, text: "La deuda pública llegó al 110 % del PIB." });
  await flush();
  assert.equal(inputs.at(-1), "La deuda pública llegó al 110 % del PIB.");
  session.close();
});

test("if the interim scan fails while its final arrives, the final is read whole", async () => {
  const inputs: DetectInput[] = [];
  let fail: (e: Error) => void = () => {};
  let calls = 0;
  const session = new Session(() => {}, {
    detect: (input) => {
      inputs.push(input);
      if (++calls === 1) return new Promise((_, reject) => (fail = reject));
      return Promise.resolve([]);
    },
    verify: async (): Promise<VerifyOutcome> => ({ label: "sin_datos", summary: "", sources: [], verifier: "google" }),
  });
  session.handle({ type: "hello", mode: "auto" });
  const scanned = "Primera frase con un dato del paro. Segunda frase con otro dato del IPC.";
  session.handle({ type: "transcript", kind: "interim", seq: 1, text: `${scanned} Y sigue hablando sin parar` });
  await settle();
  const final = `${scanned} Y sigue hablando sin parar. Tercera frase nueva con la cifra del PIB.`;
  session.handle({ type: "transcript", kind: "final", seq: 2, text: final });
  fail(new Error("fallo de red"));
  await settle();
  assert.equal(inputs.at(-1)?.fresh, final);
  session.close();
});
