import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claim } from "@fcl/shared";
import { rectifiedText, whoSaid } from "../../web/src/components/model.ts";
import { claimWarnings, durationText, personalData, renderReport, reportName, safeUrl, splitClaims, type ReportChoice, type ReportFormat } from "../../web/src/components/report-text.ts";

const FORMATS: ReportFormat[] = ["html", "md", "txt"];
const DATE = new Date(2026, 11, 16, 10, 30).getTime();

const claim = (id: string, extra: Partial<Claim> = {}): Claim => ({
  id, claim: `Afirmación ${id}`, quote: `literal ${id}`, score: 1, kind: "hecho", status: "done", label: "respaldado", summary: `Resumen ${id}`,
  sources: [], trigger: "auto", surface: true, segSeq: 1, speculative: false, timings: {}, createdAt: DATE, ...extra,
});

const choice = (picked: string[], extra: Partial<ReportChoice> = {}): ReportChoice => ({
  title: "", notes: "", picked: new Set(picked), voices: false, heard: false, date: DATE, ...extra,
});

test("what is left out leaves no trace in any format", () => {
  const claims = [
    claim("a", { speaker: "yo", correctedBy: "b", searchSuggestions: "<div>SUGERENCIA</div>", note: "NOTA INTERNA", explanation: "EXPLICACIÓN" }),
    claim("b", { claim: "SECRETO", quote: "SECRETO", summary: "SECRETO", corrects: "a", sources: [{ title: "SECRETO", url: "https://secreto.example.com" }] }),
    claim("c", { claim: "SECRETO", corrects: "b" }),
    claim("d", { corrects: "c" }),
  ];
  for (const f of FORMATS) {
    const out = renderReport(f, claims, choice(["a", "d"]));
    assert.match(out, /Afirmación a/);
    assert.doesNotMatch(out, /secreto/i, f);
    assert.match(out, /Corregido después\./, "that it was rectified is about the claim itself");
    assert.doesNotMatch(out, /Corrige lo dicho antes/, "it would give away the one left out");
    assert.doesNotMatch(out, /SUGERENCIA|NOTA INTERNA|EXPLICACIÓN/);
    assert.doesNotMatch(out, /literal a|literal d|Quién lo dijo/, "neither words nor voices unless asked");
  }
  assert.doesNotMatch(renderReport("html", claims, choice(["a"])), /<!--|data-|<script/);
  const all = renderReport("txt", claims, choice(["a", "b"], { voices: true, heard: true }));
  assert.match(all, /Quién lo dijo: Tú/);
  assert.match(all, /«literal a»/);
  assert.match(all, /Corregido después: SECRETO/);
  assert.match(all, /Corrige lo dicho antes\./);
});

test("it has the verdict, the sources, the disagreement and the pending ones with their question", () => {
  const claims = [
    claim("a", {
      label: "contradicho", summary: "Son tres.",
      sources: [{ title: "Página", url: "https://example.com/a", quote: "Son tres", stance: "contradice" }, { title: "Otra", url: "https://example.com/b", quote: "Eran tres" }],
      second: { label: "respaldado", summary: "Son cuatro.", sources: [{ title: "Segunda", url: "https://example.com/c" }] },
    }),
    claim("b", { label: "sin_datos", summary: undefined, question: "¿Cuándo fue?" }),
    claim("c", { status: "candidate", label: undefined, question: "¿Qué ley?" }),
    claim("d", { status: "error", label: undefined, note: "clave interna" }),
    claim("e", { status: "skipped" }),
  ];
  const out = renderReport("txt", claims, choice(["a", "b", "c", "d", "e"], { span: { from: DATE, to: DATE + 83 * 60_000 }, notes: "Una\n\nDos" }));
  for (const text of [
    "Informe de la conversación", "16 de diciembre de 2026", "Duración aproximada: 1 h 23 min", "Recuento: 1 falso, 1 sin datos, 2 sin comprobar.",
    "automáticos y pueden fallar", "Falso: Afirmación a", "Fuentes:\n- Página: https://example.com/a\n- Otra: https://example.com/b",
    "Una segunda comprobación no coincide: Verdadero.\nFuentes de la segunda comprobación:\n- Segunda: https://example.com/c",
    "Sin datos: Afirmación b.\nComprobación: No hay fuentes suficientes", "PENDIENTES", "Para aclararlo: ¿Cuándo fue?", "Para aclararlo: ¿Qué ley?",
    "No se pudo comprobar: Afirmación d", "NOTAS\nUna\nDos",
  ]) assert.ok(out.includes(text), text);
  assert.doesNotMatch(out, /Afirmación e|clave interna/);
  const { checked, pending } = splitClaims(claims);
  assert.deepEqual([checked, pending].map((l) => l.map((c) => c.id)), [["a"], ["b", "c", "d"]]);
});

test("el informe no lleva el texto de los resultados de la búsqueda en ningún formato", () => {
  const source = (title: string) => ({ title, url: "https://example.com/a", quote: "BUSCADO pasaje", stance: "contradice" as const });
  const found = {
    summary: "BUSCADO dato 612345678", explanation: "BUSCADO", consensus: "BUSCADO", searchSuggestions: "BUSCADO", sources: [source("Página")],
    second: { label: "sin_datos" as const, summary: "BUSCADO segundo", explanation: "BUSCADO", sources: [source("Segunda")] }, related: [source("Verificador")],
  };
  for (const label of ["contradicho", "en_parte", "respaldado", "sin_datos"] as const) {
    const c = claim("a", { ...found, label });
    for (const f of FORMATS) {
      const out = renderReport(f, [c], choice(["a"], { voices: true, heard: true }));
      assert.doesNotMatch(out, /BUSCADO|Dato correcto|Lo que dice la fuente/, `${f} ${label}`);
      for (const kept of ["Afirmación a", "literal a", "Página", "Segunda", "Verificador", "https://example.com/a"]) assert.ok(out.includes(kept), `${f} ${kept}`);
    }
    assert.deepEqual(claimWarnings(c, [c], { voices: false, heard: false }), [], "no avisa de lo que no entra");
  }
});

test("HTML from outside is shown as text and cannot load or run anything", () => {
  const evil = `"><img src=x onerror=alert(1)><script>alert(1)</script>' & --> `;
  const c = claim("a", { claim: evil, quote: evil, summary: evil, sources: [{ title: evil, url: `https://example.com/"><script>`, quote: evil }] });
  const out = renderReport("html", [c], choice(["a"], { title: evil, notes: evil, heard: true }));
  assert.doesNotMatch(out, /<(?:img|script|iframe|link|object|svg)/i);
  assert.equal(out.match(/<a /g)?.length, 1);
  assert.match(out, /href="https:\/\/example\.com\/%22%3E%3Cscript%3E"/);
  assert.match(out, /default-src 'none'/);
  assert.match(out, /<title>informe-2026-12-16<\/title>/, "the browser names the PDF after it");
});

test("only http and https links survive", () => {
  for (const url of ["javascript:alert(1)", " JavaScript:alert(1)", "java\nscript:alert(1)", "data:text/html,x", "file:///c:/x", "//example.com", "nada", "https://google.com@evil.example"]) {
    assert.equal(safeUrl(url), undefined, url);
    const c = claim("a", { sources: [{ title: "Título", url }] });
    for (const f of FORMATS) {
      const out = renderReport(f, [c], choice(["a"]));
      assert.match(out, /Título/);
      assert.doesNotMatch(out, /script:|data:text|file:|evil|href=|\]\(/i, `${f} ${url}`);
    }
  }
  assert.equal(safeUrl("http://example.com/a"), "http://example.com/a");
});

test("Markdown from outside keeps its meaning as text", () => {
  const c = claim("a", {
    claim: "# x\n# título [enlace](javascript:alert(1)) ![i](https://example.com/i.png) **b** `c` <b>h</b>",
    sources: [{ title: "a](https://evil.example) [b", url: "https://example.com/a_(b)?x=<y>&lt;" }],
  });
  const out = renderReport("md", [c], choice(["a"], { title: "# Título", notes: "- uno\n===\n2. dos\n> cita\n| a |" }));
  assert.ok(out.startsWith("# \\# Título\n"));
  assert.ok(out.includes("\\# x \\# título \\[enlace\\](javascript:alert(1)) !\\[i\\](https://example.com/i.png) \\*\\*b\\*\\* \\`c\\` &lt;b&gt;h&lt;/b&gt;"));
  assert.ok(out.includes("- [a\\](https://evil.example) \\[b](<https://example.com/a_%28b%29?x=%3Cy%3E&amp;lt;>)"));
  for (const line of ["\\- uno", "\\===", "2\\. dos", "&gt; cita", "\\| a \\|"]) assert.ok(out.includes(`\n${line}\n`), line);
});

test("invisible characters cannot hide or reorder text", () => {
  const c = claim("a", { claim: "uno\u202edos\u200b\u2066tres\u{e0041}\u0000 cuatro" });
  assert.match(renderReport("txt", [c], choice(["a"])), /unodostres cuatro/);
});

test("zeros: nothing chosen, nothing said, no time", () => {
  for (const f of FORMATS) {
    const out = renderReport(f, [claim("a")], choice([]));
    assert.match(out, /ninguna afirmación incluida/);
    assert.match(out, /pueden fallar/);
    assert.doesNotMatch(out, /Afirmación a|Pendientes|PENDIENTES|undefined|NaN/);
    assert.equal(renderReport(f, [], choice([])), out, "not even that something was left out");
  }
  assert.equal(durationText({ from: 5, to: 5 }), "menos de 1 min");
  assert.equal(durationText({ from: 0, to: 3_600_000 }), "1 h");
  assert.equal(reportName(DATE), "informe-2026-12-16");
});

test("personal data is pointed out, and figures are not", () => {
  const cases: [string, string[]][] = [
    ["escribe a ana.gil@example.com", ["un correo"]],
    ["ana arroba ejemplo punto com", ["un correo"]],
    ["llama al 612 34 56 78", ["un teléfono"]],
    ["llama al 612345678.", ["un teléfono"]],
    ["llama al +34 912 345 678", ["un teléfono"]],
    ["el DNI 12345678Z", ["un DNI o NIE"]],
    ["el NIE X-1234567-L", ["un DNI o NIE"]],
    ["ES91 2100 0418 4502 0005 1332", ["un IBAN o una cuenta"]],
    ["ES9121000418450200051332", ["un IBAN o una cuenta"]],
    ["en 2023 fueron 650.000.000 euros, el 3,5 %", []],
    ["650 000 000 personas y 48.345.678 habitantes", []],
    ["la Ley 2030 de 20242025 a 2026", []],
    ["", []],
  ];
  for (const [text, expected] of cases) assert.deepEqual(personalData(text), expected, text);
  const c = claim("a", { quote: "mi número es 612345678" });
  assert.deepEqual(claimWarnings(c, [c], { voices: false, heard: false }), []);
  assert.deepEqual(claimWarnings(c, [c], { voices: false, heard: true }), ["un teléfono"], "only about what would go in");
});

test("a doubtful voice is never given to one side, and a correction names the later claim", () => {
  assert.match(whoSaid(claim("a", { speaker: "yo", attribution: "dudosa" }))!, /no está claro/);
  assert.equal(whoSaid(claim("a", { speaker: "llamada" })), "La llamada");
  assert.equal(whoSaid(claim("a")), undefined);
  const later = claim("b");
  assert.equal(rectifiedText(claim("a", { correctedBy: "b" }), [later]), "Corregido después: Afirmación b.");
  assert.equal(rectifiedText(claim("a", { correctedBy: "b" }), []), "Corregido después.");
  assert.equal(rectifiedText(later, []), undefined);
});
