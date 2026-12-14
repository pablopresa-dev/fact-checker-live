import assert from "node:assert/strict";
import { test } from "node:test";
import { SpeechPauses } from "../../../web/src/lib/pauses.ts";
import { decode, JEV, questions } from "./jev.ts";

const input = { context: "¿Cuántas visitas hubo?", fresh: "La biblioteca recibió a mil personas en octubre." };
const body = {
  model: JEV + "-20261014",
  answers: { dato0: { noul: 0.75 } },
  usage: { cost: 0.0001, input_tokens: 20 },
};

test("Jev only selects literal sentences from the fresh utterance", () => {
  const prompt = questions(input);
  assert.equal(prompt.model, JEV);
  assert.deepEqual(Object.keys(prompt.questions), ["dato0"]);
  assert.deepEqual(JSON.parse(prompt.state).frases, [input.fresh]);
  const result = decode(body, input);
  assert.deepEqual(result.picks, [{ quote: input.fresh, score: 0.75, repeat: 0 }]);
  assert.equal(result.usd, body.usage.cost);
});

test("a benchmark rejects substitutions, malformed probabilities, missing costs and missing repeat scores", () => {
  assert.throws(() => decode({ ...body, model: JEV + "-other" }, input), /otro modelo/);
  assert.throws(() => decode({ ...body, answers: { dato0: { noul: 1.2 } } }, input), /incompleta/);
  assert.throws(() => decode({ ...body, usage: { ...body.usage, cost: NaN } }, input), /Coste/);
  const repeated = { ...input, checkedClaims: [input.fresh] };
  assert.throws(() => decode(body, repeated), /incompleta/);
  const answers = { ...body.answers, repite0: { noul: 0.91 } };
  assert.equal(decode({ ...body, answers }, repeated).picks[0]?.repeat, 0.91);
});

test("pause hints require sustained speech, fire once and ignore long silence", () => {
  const pauses = new SpeechPauses();
  const feed = (rms: number, n: number) => Array.from({ length: n }, () => pauses.push(rms)).filter(Boolean).length;
  assert.equal(feed(0, 120), 0);
  assert.equal(feed(0.1, 40), 0);
  assert.equal(feed(0, 3), 0);
  assert.equal(feed(0.1, 50), 0);
  assert.equal(feed(0, 1), 0);
  assert.equal(feed(0, 100), 1);
  assert.equal(feed(0.1, 100), 0);
  pauses.reset();
  assert.equal(feed(0, 3), 0);
});
