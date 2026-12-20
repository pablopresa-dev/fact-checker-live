import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claim, ServerMsg } from "@fcl/shared";
import { stripInjectedDate, type DetectedClaim, type DetectInput } from "./detector.ts";
import { config } from "./config.ts";
import { Session } from "./session.ts";
import { completedInterimText } from "./text.ts";
import type { VerifyInput } from "./verify/types.ts";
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

test("unverified candidates explain manual mode, housekeeping and medium confidence", async (t) => {
  const claim = "El teatro municipal abrió el lunes.";
  const candidate = { claim, quote: claim, kind: "hecho" as const, score: 0.4 };
  for (const [mode, detection, note] of [
    ["manual", { ...candidate, score: 0.95 }, "Modo manual: pulsa Comprobar para verificarla."],
    ["auto", { ...candidate, housekeeping: "horario" }, "Parece organización del programa; pulsa Comprobar si quieres verificarla."],
    ["radar", candidate, "Confianza media: en reserva para ahorrar cuota. Pulsa Comprobar si quieres verificarla."],
  ] as const) {
    const h = harness([[detection]]);
    t.after(() => h.session.close());
    h.session.handle({ type: "hello", mode });
    h.session.handle({ type: "text_input", seq: 1, text: claim });
    await new Promise((resolve) => setImmediate(resolve));
    const [row] = h.claims.values();
    assert.equal(row?.status, "candidate");
    assert.equal(row?.note, note);
    assert.equal(h.verified(), 0);
  }
});

test("check_claim bypasses the time window and budget, retries errors and ignores duplicate clicks", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const { maxVerifyPerMin, verifyBurst } = config;
  config.maxVerifyPerMin = config.verifyBurst = 0;
  t.after(() => { Object.assign(config, { maxVerifyPerMin, verifyBurst }); });
  const rows = new Map<string, Claim>();
  let calls = 0;
  const session = new Session((msg) => {
    if (msg.type === "claim") rows.set(msg.claim.id, msg.claim);
  }, {
    detect: async ({ fresh }) => [{ quote: fresh, claim: fresh, kind: "hecho", score: 0.9 }],
    verify: async () => {
      if (++calls === 1) throw new Error("Fallo temporal");
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "text_input", text: "El teatro municipal abrió el lunes.", seq: 1 });
  await new Promise((resolve) => setImmediate(resolve));
  const [row] = rows.values();
  assert.ok(row);
  assert.equal(row.status, "candidate");
  assert.match(row.note!, /^En cola/);
  t.mock.timers.tick(65_000);
  session.handle({ type: "check_claim", claimId: "missing" });
  assert.equal(calls, 0);
  const click = () => session.handle({ type: "check_claim", claimId: row.id });
  click();
  click();
  assert.equal(calls, 1);
  assert.equal(rows.get(row.id)?.status, "checking");
  assert.equal(rows.get(row.id)?.note, undefined);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rows.get(row.id)?.status, "error");
  click();
  assert.equal(rows.get(row.id)?.note, undefined);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(rows.get(row.id)?.status, "done");
  assert.equal(rows.get(row.id)?.trigger, "button");
  click();
  assert.equal(calls, 2);
});

test("a repetition in other words goes on the same card and is not checked again", async () => {
  const h = harness([
    [{ quote: "soy el presidente que más veces ha ido a Ceuta", claim: "Sánchez es el presidente que más veces ha visitado Ceuta", score: 0.9, kind: "cifra" }],
    [{ quote: "no ha habido presidente que haya estado más veces en Ceuta que yo", claim: "Ningún presidente ha visitado Ceuta más veces que Sánchez", score: 0.9, kind: "cifra", repeatOf: 1 }],
  ]);
  // The name the rewrite uses must have been heard.
  h.session.handle({ type: "text_input", seq: 1, text: "Yo, Sánchez, soy el presidente que más veces ha ido a Ceuta." });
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

test("identical claims with a repeat hint expire at the 15-minute boundary", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const claim = { claim: "Hubo 46 muertos en Adamuz", quote: "Hubo 46 muertos en Adamuz", kind: "cifra" as const, score: .9 };
  const repeated = { ...claim, repeatOf: 1 };
  const h = harness([[claim], [repeated], [repeated]]);
  const send = async (seq: number) => {
    h.session.handle({ type: "text_input", seq, text: claim.quote });
    await new Promise((r) => setImmediate(r));
  };
  try {
    await send(1);
    t.mock.timers.tick(15 * 60_000 - 1);
    await send(2);
    assert.equal(h.verified(), 1);
    t.mock.timers.tick(1);
    await send(3);
    assert.equal(h.verified(), 2);
  } finally {
    h.session.close();
  }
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

test("interim punctuation needs exactly two following words", () => {
  for (const end of [".", "!", "?"]) {
    const sentence = "El IPC subió un 2.1 %" + end;
    assert.equal(completedInterimText(sentence + " El"), "");
    assert.equal(completedInterimText(sentence + " El paro"), sentence);
    assert.equal(completedInterimText(sentence + " El paro cayó. Y"), sentence);
  }
  assert.equal(completedInterimText("La deuda llegó a 6.027.000 de euros"), "");
});

test("interim scans start at 45 characters after 900 ms or after a 350 ms pause", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const h = harness([]);
  const send = (seq: number, text: string) => h.session.handle({ type: "transcript", kind: "interim", seq, text });
  try {
    const first = "a".repeat(40) + ".";
    send(1, first + " y b");
    assert.equal(h.inputs[0]?.fresh, first);
    await new Promise((r) => setImmediate(r));
    t.mock.timers.tick(899);
    const second = first + " " + "b".repeat(39) + ".";
    send(2, second + " y c");
    assert.equal(h.inputs.length, 1);
    t.mock.timers.tick(1);
    send(3, second + " y c");
    assert.equal(h.inputs.length, 2);
    await new Promise((r) => setImmediate(r));
    send(4, second + " El paro bajó un 5 por ciento. Y ahora");
    t.mock.timers.tick(349);
    assert.equal(h.inputs.length, 2);
    t.mock.timers.tick(1);
    assert.equal(h.inputs.length, 3);
  } finally {
    h.session.close();
  }
});

test("text without a whole new sentence makes no call and does not delay the next one", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1000 });
  const h = harness([]);
  const send = (seq: number, text: string) => h.session.handle({ type: "transcript", kind: "interim", seq, text });
  t.after(() => h.session.close());
  const half = "El año pasado el paro registrado en toda España ";
  send(1, half);
  t.mock.timers.tick(300);
  assert.equal(h.inputs.length, 0);
  send(2, `${half}bajó un 5 por ciento. Y ahora`);
  assert.equal(h.inputs.length, 1, "at once: the 900 ms count from the last call, and there was none");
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

test("an already scanned final does not leave the detector busy forever", async () => {
  const h = harness([]);
  try {
    const text = "La asociación cultural organizó seis actividades abiertas al público este mes.";
    h.session.handle({ type: "transcript", kind: "interim", seq: 1, text: text + " Y ahora te cuento más" });
    await settle();
    h.session.handle({ type: "transcript", kind: "final", seq: 2, text });
    h.session.handle({ type: "transcript", kind: "final", seq: 3, text: "El museo abrió el domingo." });
    await settle();
    assert.deepEqual(h.inputs.map(x => x.fresh), [text, "El museo abrió el domingo."]);
  } finally {
    h.session.close();
  }
});

test("a figure corrected in the final transcript must not be skipped by a matching tail", async () => {
  const h = harness([]);
  try {
    const interim = "El museo contó 250 visitantes en la exposición de fotografía del pasado mes de septiembre.";
    const final = interim.replace("250", "520");
    h.session.handle({ type: "transcript", kind: "interim", seq: 1, text: interim + " Y después de eso" });
    await settle();
    h.session.handle({ type: "transcript", kind: "final", seq: 2, text: final });
    await settle();
    assert.deepEqual(h.inputs.map(x => x.fresh), [interim, final]);
  } finally {
    h.session.close();
  }
});

test("a corrected final retires just the provisional verdict that changed", async () => {
  const original = "El museo recibió 250 visitantes en la exposición de fotografía del pasado septiembre.";
  const final = original.replace("250", "520");
  const other = "El ayuntamiento abrió la biblioteca en enero.";
  const candidate = (quote: string) => ({ quote, claim: quote, kind: "cifra" as const, score: .95 });
  const h = harness([[candidate(original), candidate(other)], [candidate(final), candidate(other)]]);
  try {
    h.session.handle({ type: "transcript", kind: "interim", seq: 1, text: original + " " + other + " Y ahora te cuento más" });
    await settle();
    assert.equal([...h.claims.values()].filter(c => c.surface).length, 2);
    h.session.handle({ type: "transcript", kind: "final", seq: 2, text: final + " " + other });
    await settle();
    const cards = [...h.claims.values()];
    const old = cards.find(c => c.quote === original);
    assert.equal(old?.status, "skipped");
    assert.equal(old?.label, undefined);
    assert.equal(old?.surface, false);
    assert.deepEqual(cards.filter(c => c.surface).map(c => c.quote).sort(), [other, final].sort());
    assert.equal(h.verified(), 3);
    h.session.handle({ type: "check_claim", claimId: old!.id });
    assert.equal(h.claims.get(old!.id)?.status, "checking");
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(h.claims.get(old!.id)?.status, "done");
    assert.equal(h.verified(), 4);
  } finally {
    h.session.close();
  }
});

test("a detector still processing an interim cannot publish it over a corrected final", async () => {
  const original = "El museo recibió 250 visitantes en la exposición de fotografía del pasado septiembre.";
  const final = original.replace("250", "520");
  const candidate = (quote: string) => ({ quote, claim: quote, kind: "cifra" as const, score: .95 });
  const h = harness([[candidate(original)], [candidate(final)]]);
  try {
    h.session.handle({ type: "transcript", kind: "interim", seq: 1, text: original + " Y ahora te cuento más" });
    h.session.handle({ type: "transcript", kind: "final", seq: 2, text: final });
    await settle();
    assert.deepEqual([...h.claims.values()].map(c => c.quote), [final]);
    assert.equal(h.verified(), 1);
  } finally {
    h.session.close();
  }
});

test("a verifier finishing after a correction cannot revive the superseded card", async () => {
  const original = "El museo recibió 250 visitantes en la exposición de fotografía del pasado septiembre.";
  const final = original.replace("250", "520");
  const cards = new Map<string, Claim>();
  let resolveFirst!: (outcome: VerifyOutcome) => void;
  const answer: VerifyOutcome = { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
  const session = new Session((msg) => { if (msg.type === "claim") cards.set(msg.claim.id, msg.claim); }, {
    detect: async ({ fresh }) => [{ claim: fresh, quote: fresh, kind: "cifra", score: .95 }],
    verify: async ({ quote }) => quote === original ? new Promise<VerifyOutcome>(r => { resolveFirst = r; }) : answer,
  });
  try {
    session.handle({ type: "hello", mode: "auto" });
    session.handle({ type: "transcript", kind: "interim", seq: 1, text: original + " Y ahora te cuento más" });
    await settle();
    session.handle({ type: "transcript", kind: "final", seq: 2, text: final });
    await settle();
    resolveFirst(answer);
    await settle();
    const current = [...cards.values()];
    assert.deepEqual(current.filter(c => c.surface).map(c => c.quote), [final]);
    assert.equal(current.find(c => c.quote === original)?.status, "skipped");
  } finally {
    session.close();
  }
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

test("five checks run in parallel and a sixth waits for a free slot", async () => {
  const pending: (() => void)[] = [];
  const session = new Session(() => {}, {
    detect: async () => Array.from({ length: 6 }, (_, i) => {
      const claim = `Hubo ${40 + i} visitantes.`;
      return { claim, quote: claim, kind: "cifra", score: .95 };
    }),
    verify: async () => {
      await new Promise<void>((resolve) => pending.push(resolve));
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  try {
    session.handle({ type: "text_input", seq: 1, text: Array.from({ length: 6 }, (_, i) => `Hubo ${40 + i} visitantes.`).join(" ") });
    await new Promise((r) => setImmediate(r));
    assert.equal(pending.length, 5);
    pending.shift()!();
    await new Promise((r) => setImmediate(r));
    assert.equal(pending.length, 5);
  } finally {
    session.close();
    for (const finish of pending) finish();
  }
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
  session.handle({ type: "text_input", seq: 1, text: burst.map((b) => b.claim).join(". ") });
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

test("a sentence that only combines figures already heard goes on the earlier card and is not paid for again", async () => {
  const said = (claim: string) => ({ quote: claim, claim, score: 0.9, kind: "cifra" as const });
  const h = harness([
    [said("Comprar es un 76% más caro."), said("Alquilar es un 45% más caro.")],
    [said("Comprar es un 76% más caro y alquilar es un 45% más caro que antes.")],
  ]);
  try {
    h.session.handle({ type: "text_input", seq: 1, text: "Comprar es un 76% más caro. Alquilar es un 45% más caro." });
    await settle();
    h.session.handle({ type: "text_input", seq: 2, text: "Comprar es un 76% más caro y alquilar es un 45% más caro que antes." });
    await settle();
    assert.equal(h.verified(), 2);
    assert.equal(h.claims.size, 2);
  } finally {
    h.session.close();
  }
});

test("reaching the session limit of automatic checks is said once, and the button still checks", async () => {
  const before = config.maxVerifyPerSession;
  config.maxVerifyPerSession = 1;
  const notices: string[] = [];
  let checked = 0;
  const topics = ["paro", "IPC", "deuda"];
  const session = new Session((msg) => { if (msg.type === "notice") notices.push(msg.text); }, {
    detect: async ({ fresh }) => topics.filter((t) => fresh.includes(t))
      .map((t, i) => ({ quote: `dato del ${t}`, claim: `El ${t} cambió un ${11 + i}% en 2025`, score: 0.9, kind: "cifra" as const })),
    verify: async (): Promise<VerifyOutcome> => {
      checked++;
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  try {
    session.handle({ type: "hello", mode: "auto" });
    session.handle({ type: "text_input", seq: 1, text: "Un dato del paro, un 11 % en 2025, otro del IPC, un 12 %, y otro de la deuda, un 13 %." });
    await settle();
    assert.equal(checked, 1);
    assert.equal(notices.filter((n) => /Límite de 1 comprobaciones/.test(n)).length, 1);
    session.handle({ type: "check_recent", windowMs: 60_000 });
    await settle();
    assert.equal(checked, 3);
  } finally {
    config.maxVerifyPerSession = before;
    session.close();
  }
});

/** A session whose detector and verifier calls are recorded, for a given broadcast date or none. */
function dated(answers: DetectedClaim[][], today?: string) {
  const detected: DetectInput[] = [];
  const verified: VerifyInput[] = [];
  const claims = new Map<string, Claim>();
  const session = new Session(
    (msg: ServerMsg) => {
      if (msg.type === "claim") claims.set(msg.claim.id, msg.claim);
    },
    {
      detect: async (input) => {
        detected.push(input);
        return answers.shift() ?? [];
      },
      verify: async (input): Promise<VerifyOutcome> => {
        verified.push(input);
        return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
      },
    },
    today ? { today } : undefined,
  );
  session.handle({ type: "hello", mode: "auto" });
  return { session, detected, verified, claims };
}

test("a session given a broadcast date passes it to the detector and the verifier, on every path", async () => {
  const h = dated([[{ quote: "el paro bajó al 10 %", claim: "El paro bajó al 10 %", score: 0.9, kind: "cifra" }]], "2025-11-05");
  h.session.handle({ type: "text_input", seq: 1, text: "El paro bajó al 10 % este año." });
  await settle();
  assert.equal(h.detected[0]?.today, "2025-11-05");
  assert.equal(h.verified[0]?.today, "2025-11-05");
  // The button with nothing detected asks the detector again: same date.
  h.session.handle({ type: "reset" });
  h.session.handle({ type: "text_input", seq: 2, text: "Y la inflación está en el 3 %." });
  await settle();
  h.session.handle({ type: "check_recent", windowMs: 60_000 });
  await settle();
  assert.ok(h.detected.length >= 3);
  assert.ok(h.detected.every((d) => d.today === "2025-11-05"));
  h.session.close();
});

test("a live session without a date uses the current day", async () => {
  const h = dated([[{ quote: "el paro bajó al 10 %", claim: "El paro bajó al 10 %", score: 0.9, kind: "cifra" }]]);
  h.session.handle({ type: "text_input", seq: 1, text: "El paro bajó al 10 % este año." });
  await settle();
  const now = new Date().toISOString().slice(0, 10);
  assert.equal(h.detected[0]?.today, now);
  assert.equal(h.verified[0]?.today, now);
  h.session.close();
});

test("a clock date the detector wrote into a claim is taken out, and the claim is not checked twice", async () => {
  const quote = "desde hoy el gobierno puede subir el salario mínimo por decreto";
  const h = dated([
    [{ quote, claim: "Desde la fecha de hoy, 14 de diciembre de 2026, el Gobierno puede subir el salario mínimo por decreto", score: 0.9, kind: "ley" }],
    [{ quote: "el gobierno ya puede subir por decreto el salario mínimo", claim: "Desde hoy el Gobierno puede subir el salario mínimo por decreto", score: 0.9, kind: "ley" }],
  ], "2026-12-14");
  h.session.handle({ type: "text_input", seq: 1, text: "Desde hoy el Gobierno puede subir el salario mínimo por decreto." });
  await settle();
  h.session.handle({ type: "text_input", seq: 2, text: "O sea que el Gobierno ya puede subir por decreto el salario mínimo." });
  await settle();
  const cards = [...h.claims.values()];
  assert.equal(cards.length, 1);
  assert.equal(cards[0]?.claim, "Desde hoy, el Gobierno puede subir el salario mínimo por decreto");
  assert.equal(h.verified.length, 1);
  assert.doesNotMatch(h.verified[0]?.claim ?? "", /14 de diciembre|2026/);
  h.session.close();
});

test("a date somebody did say stays in the claim", async () => {
  const claim = "La ley de vivienda entra en vigor el 14 de diciembre de 2026";
  const h = dated([[{ quote: "la ley entra en vigor el 14 de diciembre", claim, score: 0.9, kind: "ley" }]], "2026-12-14");
  h.session.handle({ type: "text_input", seq: 1, text: "La ley entra en vigor el 14 de diciembre." });
  await settle();
  assert.equal([...h.claims.values()][0]?.claim, claim);
  assert.equal(h.verified[0]?.claim, claim);
  h.session.close();
});

test("only today's date, unsaid in the quote and its context, is stripped from a claim", () => {
  const today = "2026-12-14";
  const heard = "el paro bajó al 10 % según la última EPA";
  assert.equal(stripInjectedDate("A fecha de 14 de diciembre de 2026, el paro está en el 10 %", heard, today), "El paro está en el 10 %");
  assert.equal(stripInjectedDate("El paro está en el 10 % (14/12/2026)", heard, today), "El paro está en el 10 %");
  assert.equal(stripInjectedDate("El paro está en el 10 % a día 14 de diciembre de 2026.", heard, today), "El paro está en el 10 %.");
  assert.equal(stripInjectedDate("Hoy, 14 de diciembre de 2026, el paro está en el 10 %", heard, today), "Hoy, el paro está en el 10 %");
  assert.equal(stripInjectedDate("El paro está en el 10 % a 2026-12-14", heard, today), "El paro está en el 10 %");
  // Another day, a day that was said (in figures or in words), or a malformed date leave the claim as it is.
  assert.equal(stripInjectedDate("El 13 de diciembre de 2026 el paro estaba en el 10 %", heard, today), "El 13 de diciembre de 2026 el paro estaba en el 10 %");
  assert.equal(stripInjectedDate("El paro bajó el 4 de diciembre de 2026", heard, today), "El paro bajó el 4 de diciembre de 2026");
  assert.equal(stripInjectedDate("El 14 de diciembre de 2026 se votó la ley", "el catorce de diciembre se votó la ley", today), "El 14 de diciembre de 2026 se votó la ley");
  assert.equal(stripInjectedDate("El 14 de diciembre de 2026 se votó la ley", "el 14/12 se votó", today), "El 14 de diciembre de 2026 se votó la ley");
  assert.equal(stripInjectedDate("A 14 de diciembre de 2026 el paro está en el 10 %", heard, "14-12-2026"), "A 14 de diciembre de 2026 el paro está en el 10 %");
});
