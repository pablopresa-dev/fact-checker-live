import assert from "node:assert/strict";
import { test } from "node:test";
import { config } from "./config.ts";
import { InvalidTokenRequest, liveConfig, tokenLanguageCodes } from "./token.ts";

test("missing language preference keeps server defaults, while [] explicitly requests auto", () => {
  const { languageCodes, customVocabulary } = config;
  try {
    config.languageCodes = ["fr-FR"];
    config.customVocabulary = ["Adamuz"];
    for (const raw of ["", "  ", "{}", '{"model":"ignored"}']) {
      assert.equal(tokenLanguageCodes(raw), undefined);
      assert.deepEqual(liveConfig(tokenLanguageCodes(raw)).inputAudioTranscription, {
        languageCodes: ["fr-FR"], customVocabulary: ["Adamuz"],
      });
    }
    for (const codes of [[], ["es-ES"], ["en-US"], ["es", "en-US"]]) {
      const parsed = tokenLanguageCodes(JSON.stringify({ languageCodes: codes }));
      assert.deepEqual(parsed, codes);
      const cfg = liveConfig(parsed).inputAudioTranscription;
      assert.deepEqual(cfg?.languageCodes, codes.length ? codes : undefined);
      assert.deepEqual(cfg?.customVocabulary, ["Adamuz"]);
    }
    assert.deepEqual(liveConfig(["es", "es"]).inputAudioTranscription?.languageCodes, ["es"]);
    assert.deepEqual(config.languageCodes, ["fr-FR"]);
  } finally {
    Object.assign(config, { languageCodes, customVocabulary });
  }
});

test("invalid token requests cannot reach token creation or silently switch to automatic detection", () => {
  for (const raw of ["{", "null", "[]", "false", '{"languageCodes":null}', '{"languageCodes":"es"}',
    '{"languageCodes":[42]}', '{"languageCodes":[["es"]]}']) {
    assert.throws(() => tokenLanguageCodes(raw), InvalidTokenRequest);
  }
  for (const codes of [["ES"], ["en-us"], ["eng"], ["es_ES"], ["es-ES "], ["es", ""], ["es", "en", "fr"]]) {
    assert.throws(() => tokenLanguageCodes(JSON.stringify({ languageCodes: codes })), InvalidTokenRequest);
    assert.throws(() => liveConfig(codes), InvalidTokenRequest);
  }
});
