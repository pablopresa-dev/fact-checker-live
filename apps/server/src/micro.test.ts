import { test } from "node:test";
import assert from "node:assert/strict";
import { explain } from "../../web/src/components/useListening.ts";
import type { MicBrowser } from "../../web/src/lib/mic.ts";

const OTHER_BROWSER = {
  es: "Este navegador no deja usar el micrófono. Abre dehecho.vercel.app en Safari o Chrome.",
  en: "This browser doesn't allow the microphone. Open dehecho.vercel.app in Safari or Chrome.",
};
const ICON = {
  es: "El navegador no tiene permiso para usar el micrófono. Actívalo en el icono junto a la dirección y vuelve a intentarlo.",
  en: "The browser doesn't have permission to use the microphone. Allow it from the icon next to the address bar and try again.",
};
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)";
const ANDROID = "Mozilla/5.0 (Linux; Android 16; Pixel 9";
const CHROME = "AppleWebKit/537.36 (KHTML, like Gecko)";
const SAFARI_IPHONE = `${IPHONE} Version/18.6 Mobile/15E148 Safari/604.1`;
const mediaDevices = { getUserMedia() {} };

function check(name: string, browser: MicBrowser, expected: Record<"es" | "en", string>, note = browser.userAgent) {
  for (const locale of ["es", "en"] as const) {
    assert.equal(explain(new DOMException("", name), "mic", locale, browser), expected[locale], `${locale} ${note}`);
  }
}

test("sin getUserMedia manda a otro navegador, también en uno normal", () => {
  for (const devices of [undefined, {}]) {
    const browser = { userAgent: SAFARI_IPHONE, mediaDevices: devices };
    for (const locale of ["es", "en"] as const) {
      assert.equal(explain(new TypeError("undefined"), "mic", locale, browser), OTHER_BROWSER[locale]);
    }
  }
});

test("permiso denegado dentro de otra app: manda a otro navegador", () => {
  for (const userAgent of [
    `${ANDROID} Build/BP2A; wv) ${CHROME} Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36`,
    `${IPHONE} Mobile/15E148`,
    `${SAFARI_IPHONE} Twitter for iPhone/11.40`,
    `${ANDROID}) ${CHROME} Chrome/143.0.0.0 Mobile Safari/537.36 TwitterAndroid`,
    `${SAFARI_IPHONE} Instagram 410.0.0.0 (iPhone17,1; iOS 18_6; es_ES)`,
    `${SAFARI_IPHONE} [FBAN/FBIOS;FBDV/iPhone17,1]`,
    `${ANDROID}) ${CHROME} Chrome/143.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/540.0.0.0;]`,
  ]) check("NotAllowedError", { userAgent, mediaDevices }, OTHER_BROWSER);
});

test("permiso denegado en un navegador normal o en la app instalada: el icono junto a la dirección", () => {
  const windows = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${CHROME} Chrome/143.0.0.0 Safari/537.36`;
  for (const userAgent of [
    SAFARI_IPHONE,
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Safari/605.1.15",
    `${ANDROID}) ${CHROME} Chrome/143.0.0.0 Mobile Safari/537.36`, // Brave sends the same one.
    `${IPHONE} CriOS/143.0.0.0 Mobile/15E148 Safari/604.1`,
    windows,
    `${windows} Edg/143.0.0.0`,
    `${ANDROID}) ${CHROME} SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36`,
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0",
    "Mozilla/5.0 (Android 16; Mobile; rv:146.0) Gecko/146.0 Firefox/146.0",
    `${IPHONE} FxiOS/146.0 Mobile/15E148 Safari/605.1.15`,
  ]) check("NotAllowedError", { userAgent, mediaDevices }, ICON);
  check("NotAllowedError", { userAgent: `${IPHONE} Mobile/15E148`, mediaDevices, standalone: true }, ICON, "app instalada");
});

test("los demás errores no cambian, ni siquiera dentro de otra app", () => {
  for (const userAgent of [SAFARI_IPHONE, `${IPHONE} Mobile/15E148`]) {
    const browser = { userAgent, mediaDevices };
    check("NotFoundError", browser, {
      es: "No encuentro ningún micrófono. Conecta uno y vuelve a intentarlo.",
      en: "No microphone found. Connect one and try again.",
    });
    check("NotReadableError", browser, {
      es: "Otra aplicación está usando el micrófono. Ciérrala o elige otro micrófono y vuelve a intentarlo.",
      en: "Another app is using the microphone. Close it or choose another microphone and try again.",
    });
    check("AbortError", browser, {
      es: "No se pudo abrir el micrófono. Vuelve a intentarlo.",
      en: "Couldn't open the microphone. Try again.",
    });
  }
});
