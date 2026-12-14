import { test } from "node:test";
import assert from "node:assert/strict";
import { finishVerdict } from "./google.ts";
import { completedFromStream, readResponse, stripInlineLinks, type ResponsesBody } from "./responses.ts";

const answer = [
  "ALCANCE: coincide",
  "NUCLEO: cierto",
  "DETALLES: exactos",
  "VEREDICTO: verdadero",
  "RESUMEN: España tiene unos 3,5 millones de autónomos según la Seguridad Social ([seg-social.es](https://www.seg-social.es/a)).",
  "EXPLICACION: El RETA registra 3.509.474 afiliados en noviembre de 2026.",
  "CONTRASTE: Datos oficiales y medios coinciden.",
].join("\n");

const body: ResponsesBody = {
  output: [
    { type: "web_search_call" },
    { type: "web_search_call" },
    {
      type: "message",
      content: [
        {
          type: "output_text",
          text: answer,
          annotations: [
            { type: "url_citation", url: "https://www.seg-social.es/a", title: "Afiliación" },
            { type: "url_citation", url: "https://seg-social.es/b", title: "Otra página del mismo sitio" },
            { type: "url_citation", url: "https://www.elpais.com/economia/x", title: "El País" },
          ],
        },
      ],
    },
  ],
  usage: { input_tokens: 1200, output_tokens: 300 },
};

test("a Responses answer gives the label, one source per site and what the call spent", () => {
  const { text, sources, usage } = readResponse(body);
  assert.deepEqual(sources.map((s) => s.title), ["seg-social.es", "elpais.com"]);
  assert.deepEqual(usage, { inputTokens: 1200, outputTokens: 300, searches: 2 });
  const result = finishVerdict(text, sources, "openai");
  assert.equal(result.label, "respaldado");
  assert.equal(result.verifier, "openai");
  assert.equal(result.summary, "España tiene unos 3,5 millones de autónomos según la Seguridad Social.");
});

test("an answer without any cited or found source is no label", () => {
  const { text, sources } = readResponse({ output: [{ type: "message", content: [{ type: "output_text", text: answer }] }] });
  assert.equal(finishVerdict(text, sources, "meta").label, "sin_datos");
});

test("search results sent with the call count as sources after the cited ones", () => {
  const { sources } = readResponse({
    output: [
      { type: "web_search_call", results: [{ url: "https://www.ine.es/x", title: "INE" }] },
      { type: "message", content: [{ type: "output_text", text: answer, annotations: [{ type: "url_citation", url: "https://elmundo.es/y" }] }] },
    ],
  });
  assert.deepEqual(sources.map((s) => s.title), ["elmundo.es", "ine.es"]);
});

test("a streamed answer is read from response.completed, and a failed stream is an error", () => {
  const sse = [
    'event: response.created\ndata: {"type":"response.created"}',
    'data: {"type":"response.output_text.delta","delta":"ALC"}',
    `data: ${JSON.stringify({ type: "response.completed", response: body })}`,
    "data: [DONE]",
  ].join("\n\n");
  assert.equal(completedFromStream(sse).usage?.input_tokens, 1200);
  const failed = `data: ${JSON.stringify({ type: "response.failed", response: { error: { code: "subscription_sharing_usage_limit_exceeded", message: "limit" } } })}`;
  assert.throws(() => completedFromStream(failed), /subscription_sharing_usage_limit_exceeded/);
});

test("a streamed answer without stored output is rebuilt from the finished items", () => {
  const sse = [
    ...(body.output ?? []).map((item) => `data: ${JSON.stringify({ type: "response.output_item.done", item })}`),
    `data: ${JSON.stringify({ type: "response.completed", response: { output: [], usage: body.usage } })}`,
  ].join("\n\n");
  const { sources, usage } = readResponse(completedFromStream(sse));
  assert.deepEqual(sources.map((s) => s.title), ["seg-social.es", "elpais.com"]);
  assert.equal(usage?.searches, 2);
});

test("inline citation links are removed from the answer text", () => {
  assert.equal(stripInlineLinks("Dato del INE ([ine.es](https://ine.es), [elpais.com](https://elpais.com))."), "Dato del INE.");
  assert.equal(stripInlineLinks("Según [el INE](https://ine.es) es así."), "Según el INE es así.");
});
