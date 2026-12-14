import { test } from "node:test";
import assert from "node:assert/strict";
import type { GenerateContentResponse } from "@google/genai";
import { finishVerdict, groundingSources } from "./google.ts";

function evidence(indices: number[]) {
  const groundingChunks = [
    { web: { title: "Sin citar", uri: "https://example.org/otra" } },
    { web: { title: "Informe", uri: "https://example.org/informe" } },
    { web: { title: "Inválido", uri: "data:text/plain,abc" } },
    { web: { title: "Sin dominio", uri: "https://" } },
  ];
  const groundingSupports = indices.length ? [{ groundingChunkIndices: indices }] : [];
  return groundingSources({
    candidates: [{ groundingMetadata: { groundingSupports, groundingChunks } }],
  } as GenerateContentResponse);
}

const answer = "ALCANCE: coincide\nNUCLEO: cierto\nDETALLES: exactos\nVEREDICTO: verdadero\nRESUMEN: Coincide.";

test("search results without an actual citation do not justify a verdict", () => {
  for (const indices of [[], [2, 3, 99]]) {
    const result = finishVerdict(answer, evidence(indices), "google");
    assert.equal(result.label, "sin_datos");
    assert.deepEqual(result.sources, []);
  }
});

test("only distinct cited web sources are presented, without filling remaining slots from search", () => {
  const result = finishVerdict(answer, evidence([1, 1, 2, 3]), "google");
  assert.equal(result.label, "respaldado");
  assert.deepEqual(
    result.sources.map((source) => source.url),
    ["https://example.org/informe"],
  );
});
