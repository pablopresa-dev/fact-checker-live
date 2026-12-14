import { test } from "node:test";
import assert from "node:assert/strict";
import { isEffortRejection, readChatCompletion } from "./openrouter.ts";

test("an OpenRouter answer gives clean text, one source per site and the reported cost", () => {
  const { text, sources, usage } = readChatCompletion({
    choices: [
      {
        message: {
          content: "VEREDICTO: verdadero ([ine.es](https://www.ine.es/a))",
          annotations: [
            { type: "url_citation", url_citation: { url: "https://www.ine.es/a", title: "INE" } },
            { type: "url_citation", url_citation: { url: "https://ine.es/b" } },
            { type: "url_citation", url_citation: { url: "https://elpais.com/c" } },
          ],
        },
      },
    ],
    usage: { prompt_tokens: 900, completion_tokens: 400, cost: 0.0123, server_tool_use: { web_search_requests: 1 } },
  });
  assert.equal(text, "VEREDICTO: verdadero");
  assert.deepEqual(sources.map((s) => s.title), ["ine.es", "elpais.com"]);
  assert.deepEqual(usage, { inputTokens: 900, outputTokens: 400, searches: 1, costUsd: 0.0123 });
});

test("only a 400 about the reasoning effort walks down the effort ladder", () => {
  assert.equal(isEffortRejection(400, '{"error":{"message":"Invalid reasoning effort: max"}}'), true);
  assert.equal(isEffortRejection(400, '{"error":{"message":"model not found"}}'), false);
  assert.equal(isEffortRejection(500, "reasoning failed"), false);
});
