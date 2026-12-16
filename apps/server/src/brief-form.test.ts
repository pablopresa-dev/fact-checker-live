import { test } from "node:test";
import assert from "node:assert/strict";
import { BRIEF_LIMITS } from "@fcl/shared";
import { briefFrom, briefSummary, draftOf, vocabularyTerms } from "../../web/src/components/brief-text.ts";
import { SpeechEnd } from "../../web/src/lib/pauses.ts";
import { cleanBrief } from "./brief.ts";

test("the form sends only what was filled in, and nothing at all when it is empty", () => {
  assert.equal(briefFrom("  ", [{ id: 0, name: " ", role: "ministra" }], " , ;\n", true), null);
  assert.deepEqual(briefFrom(" Pensiones ", [{ id: 0, name: " Marta Gil ", role: " ministra ", speaker: "yo", added: true }, { id: 1, name: "" }], "AIReF, Escrivá\nAIReF", true), {
    topic: "Pensiones",
    participants: [{ name: "Marta Gil", role: "ministra", speaker: "yo" }],
    vocabulary: ["AIReF", "Escrivá"],
  });
  assert.deepEqual(briefFrom("", [{ id: 0, name: "Ana", speaker: "llamada" }], "", false), { participants: [{ name: "Ana" }] }, "in person there are no sides");
});

test("a brief within the form's limits comes back from the server as it was sent, ready to edit again", () => {
  const people = Array.from({ length: 15 }, (_, id) => ({ id, name: `Persona ${id}`.padEnd(BRIEF_LIMITS.name, "x"), role: "r".repeat(BRIEF_LIMITS.role) }));
  const words = Array.from({ length: 45 }, (_, i) => `término ${i}`).join(", ");
  const sent = briefFrom("t".repeat(BRIEF_LIMITS.topic), people, words, true)!;
  assert.equal(sent.participants!.length, BRIEF_LIMITS.participants);
  assert.equal(sent.vocabulary!.length, BRIEF_LIMITS.vocabulary);
  const kept = cleanBrief(sent)!;
  assert.deepEqual(kept, sent);
  assert.deepEqual(briefFrom(kept.topic!, draftOf(kept), kept.vocabulary!.join(", "), true), kept);
  assert.match(briefSummary(kept), /12 participantes · 40 términos$/);
  assert.equal(vocabularyTerms(words).length, 45);
});

test("the end of the speech is known only once there is silence", () => {
  const s = new SpeechEnd();
  assert.equal(s.at(), undefined);
  for (let i = 0; i < 10; i++) s.push(0.1, i * 100);
  assert.equal(s.at(), undefined);
  s.push(0.001, 1000);
  assert.equal(s.at(), undefined, "a gap between words");
  s.push(0.001, 1100);
  assert.equal(s.at(), 900);
  s.push(0.1, 1200);
  assert.equal(s.at(), undefined);
});
