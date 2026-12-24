import assert from "node:assert/strict";
import { test } from "node:test";
import { renderToStaticMarkup } from "react-dom/server";
import type { Claim, CommonGround, UiLocale } from "@fcl/shared";
import { LocaleProvider } from "../lib/i18n";
import { canDeepenClaim } from "./model";
import { Summary } from "./Summary";
import { EntryMore, Fact } from "./Verdict";

const noop = () => {};
const claim: Claim = {
  id: "a", claim: "Subió un 10 %.", quote: "Subió un 10 %.", score: 1, kind: "hecho", status: "done",
  label: "en_parte", sources: [], trigger: "auto", surface: false, segSeq: 1, speculative: false, timings: {}, createdAt: 0,
};

function render(locale: UiLocale, claims: Claim[], ground?: CommonGround) {
  return renderToStaticMarkup(
    <LocaleProvider locale={locale}>
      <Summary
        claims={claims}
        fc={{
          canDeepen: (c) => c.id !== "lost" && canDeepenClaim(c), deepen: assert.fail,
          canCheck: () => false, check: assert.fail, server: "open", span: undefined, wrapUp: noop,
          ground: { buscando: false, ground, firma: undefined, error: undefined },
        }}
        place="persona"
        personas={{ nombres: [], who: {}, asignar: noop, anadir: () => undefined, limpiar: noop }}
        guardado={{ estado: "nada", frases: 0, siempre: false, guardar: noop, rechazar: noop, quitar: noop, noGuardarSiempre: noop }}
        onBack={noop} onNew={noop} onNumbers={noop}
      />
    </LocaleProvider>,
  );
}

const entriesOf = (html: string) => html.split('<details class="details">').slice(1).map((s) => s.split("</details>")[0]!);
const links = (html: string) => html.match(/perplexity\.ai\/search/g)?.length ?? 0;

test("cada dato comprobado tiene exactamente un enlace a Perplexity, con o sin pregunta y profundizado o no", () => {
  for (const locale of ["es", "en"] as const) {
    const html = render(locale, [
      claim,
      { ...claim, id: "b", question: "¿Cuándo?" },
      { ...claim, id: "c", deep: { status: "running" } },
      { ...claim, id: "d", deep: { status: "done" } },
      { ...claim, id: "lost" },
    ]);
    assert.deepEqual(entriesOf(html).map(links), [1, 1, 1, 1, 1]);
    assert.equal(links(html), 5);
    assert.match(html, locale === "en" ? />Ask Perplexity<\/a>/ : />Preguntar en Perplexity<\/a>/);
  }
});

test("si la comprobación falla queda el enlace a Perplexity; mientras se comprueba, no", () => {
  for (const [status, expected] of [["error", 1], ["checking", 0]] as const)
    for (const question of [undefined, "¿Cuándo?"]) {
      const c: Claim = { ...claim, status, label: undefined, question };
      const props = { claim: c, all: [c], canCheck: status === "error", onCheck: noop, canDeepen: false, onDeepen: noop };
      for (const html of [
        renderToStaticMarkup(<Fact {...props} />),
        renderToStaticMarkup(<EntryMore {...props} open={false} onOpen={noop} />),
      ]) {
        assert.equal(links(html), expected);
        assert.equal(html.includes(">Reintentar</button><a "), status === "error");
      }
    }
});

test("la tarjeta grande también tiene un solo enlace, aunque no haya nada más que hacer con el dato", () => {
  for (const question of [undefined, "¿Cuándo?"]) {
    const c: Claim = { ...claim, question };
    assert.equal(links(renderToStaticMarkup(<Fact claim={c} all={[c]} canCheck={false} onCheck={noop} canDeepen={false} onDeepen={noop} />)), 1);
  }
});

test("el punto de encuentro se comparte con un solo botón y la pregunta va sola", () => {
  const ground: CommonGround = { headline: "Subió.", agreed: [], sides: [], open: [], question: "¿Y ahora qué?" };
  const en = render("en", [claim], ground);
  assert.doesNotMatch(en, /Copy question|Copy all/);
  assert.equal(en.match(/>Share<\/button>/g)?.length, 1);
  assert.match(en, /¿Y ahora qué\?<\/p><\/section>/);
  const es = render("es", [claim], ground);
  assert.doesNotMatch(es, /Copiar la pregunta|Copiar todo/);
  assert.equal(es.match(/>Compartir<\/button>/g)?.length, 1);
});

test("el resumen ofrece Profundizar en cada detalle elegible, con o sin pregunta", () => {
  for (const locale of ["es", "en"] as const) {
    const html = render(locale, [claim, { ...claim, id: "b", question: "¿Cuándo?" }, { ...claim, id: "lost" }]);
    const entries = entriesOf(html);
    const button = locale === "en" ? ">Deep check</button>" : ">Profundizar</button>";
    assert.deepEqual(entries.map((s) => s.includes(button)), [true, true, false]);
  }
});

test("el detalle muestra el progreso y el resultado sin repetir la acción", () => {
  for (const status of ["running", "done"] as const) {
    const html = render("en", [{ ...claim, deep: { status } }]);
    assert.match(html, status === "running" ? /Reading full pages/ : /Checked in depth/);
    assert.doesNotMatch(html, />Deep check<\/button>/);
  }
});
