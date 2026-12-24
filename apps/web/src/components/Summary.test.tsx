import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Claim, UiLocale } from "@fcl/shared";
import { LocaleProvider } from "../lib/i18n";
import { canDeepenClaim } from "./model";
import { Summary } from "./Summary";

const noop = () => {};
const claim: Claim = {
  id: "a", claim: "Subió un 10 %.", quote: "Subió un 10 %.", score: 1, kind: "hecho", status: "done",
  label: "en_parte", sources: [], trigger: "auto", surface: false, segSeq: 1, speculative: false, timings: {}, createdAt: 0,
};

function render(locale: UiLocale, claims: Claim[]) {
  return renderToStaticMarkup(
    <LocaleProvider locale={locale}>
      <Summary
        claims={claims}
        fc={{
          canDeepen: (c) => c.id !== "lost" && canDeepenClaim(c), deepen: assert.fail,
          canCheck: () => false, check: assert.fail, server: "open", span: undefined, wrapUp: noop,
          ground: { buscando: false, ground: undefined, firma: undefined, error: undefined },
        }}
        place="persona"
        personas={{ nombres: [], who: {}, asignar: noop, anadir: () => undefined, limpiar: noop }}
        guardado={{ estado: "nada", frases: 0, siempre: false, guardar: noop, rechazar: noop, quitar: noop, noGuardarSiempre: noop }}
        onBack={noop} onNew={noop} onNumbers={noop}
      />
    </LocaleProvider>,
  );
}

test("el resumen ofrece Profundizar en cada detalle elegible, con o sin pregunta", () => {
  for (const locale of ["es", "en"] as const) {
    const html = render(locale, [claim, { ...claim, id: "b", question: "¿Cuándo?" }, { ...claim, id: "lost" }]);
    const entries = html.split('<details class="details">').slice(1).map((s) => s.split("</details>")[0]!);
    const button = locale === "en" ? ">Deep check</button>" : ">Profundizar</button>";
    assert.deepEqual(entries.map((s) => s.includes(button)), [true, true, false]);
    assert.match(entries[1]!, /perplexity\.ai\/search/);
  }
});

test("el detalle muestra el progreso y el resultado sin repetir la acción", () => {
  for (const status of ["running", "done"] as const) {
    const html = render("en", [{ ...claim, deep: { status } }]);
    assert.match(html, status === "running" ? /Reading full pages/ : /Checked in depth/);
    assert.doesNotMatch(html, />Deep check<\/button>/);
  }
});
