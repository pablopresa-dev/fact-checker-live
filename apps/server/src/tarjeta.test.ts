import { test } from "node:test";
import assert from "node:assert/strict";
import type { Claim } from "@fcl/shared";
import { closed, factOf } from "../../web/src/components/model.ts";
import { FORMATOS, componer, enLineas, type Composicion, type Formato, type Medir } from "../../web/src/features/tarjeta/composicion.ts";
import { DATO_EN_LA_IMAGEN, PIE, contenidoDe, enPalabras, nombraAAlguien, porQueNo, textoConEnlaces, type Contenido } from "../../web/src/features/tarjeta/contenido.ts";

const claim = (extra: Partial<Claim> = {}): Claim => ({
  id: "a", claim: "Solo usamos el 10 % del cerebro.", quote: "LITERAL OÍDO", score: 1, kind: "hecho", status: "done", label: "contradicho",
  summary: "Usamos casi todo el cerebro.", sources: [{ title: "Scientific American", url: "https://example.com/a" }],
  trigger: "auto", surface: true, segSeq: 1, speculative: false, timings: {}, createdAt: 0, ...extra,
});

/** Una letra de mentira, algo más ancha que la de verdad. */
const medir: Medir = (texto, _peso, cuerpo) => [...texto].length * cuerpo * 0.56;
const FORMATO = Object.keys(FORMATOS) as Formato[];
const textos = (c: Composicion) => c.trazos.flatMap((t) => (t.t === "texto" ? [t.texto] : []));

test("el contenido de la tarjeta, por veredicto", () => {
  for (const [label, palabra] of [["contradicho", "falso."], ["en_parte", "debatible."], ["respaldado", "verdadero."]] as const) {
    const c = contenidoDe(claim({ label }), true)!;
    assert.deepEqual(c, { frase: "Solo usamos el 10 % del cerebro.", label, dato: "Usamos casi todo el cerebro.", fuente: "Fuente: Scientific American" });
    assert.equal(enPalabras(c), `Solo usamos el 10 % del cerebro.\nDe hecho: ${palabra}\nUsamos casi todo el cerebro.\nFuente: Scientific American\n${PIE}`);
    for (const f of FORMATO) assert.ok(textos(componer(c, f, medir)!).includes(palabra));
  }
});

test("todas las frases se pintan cerradas, y el dato no cambia", () => {
  for (const [dicha, pintada] of [
    ["España tiene más de 48 millones de habitantes", "España tiene más de 48 millones de habitantes."],
    ["La siesta fue inventada por los romanos.", "La siesta fue inventada por los romanos."],
    ["Vive en EE. UU.", "Vive en EE. UU."],
    ["¿Llueve más en Londres?", "¿Llueve más en Londres?"],
    ["Dijo «basta» ", "Dijo «basta»."],
    ["Sube un 10 %,", "Sube un 10 %."],
    ["", ""],
  ] as const) assert.equal(closed(dicha), pintada);
  const c = claim({ claim: "La siesta es romana" });
  assert.equal(contenidoDe(c)!.frase, "La siesta es romana.");
  assert.ok(textoConEnlaces(c)!.startsWith("La siesta es romana.\n"));
  assert.equal(c.claim, "La siesta es romana");
});

test("el dato se cierra igual en pantalla, en la tarjeta y en el texto compartido", () => {
  for (const final of ["", ".", "?", "!", "…"]) {
    const summary = `La muralla no se distingue${final} `;
    const c = claim({ summary });
    const expected = `La muralla no se distingue${final || "."}`;
    assert.equal(factOf(c), expected);
    assert.equal(contenidoDe(c, true)!.dato, expected);
    assert.equal(textoConEnlaces(c, true)!.split("\n")[2], expected);
    assert.equal(c.summary, summary);
  }
});

test("lo que se comparte no lleva el dato: quedan la frase, el veredicto y la fuente", () => {
  assert.equal(DATO_EN_LA_IMAGEN, false);
  assert.equal(textoConEnlaces(claim()), `Solo usamos el 10 % del cerebro.\nDe hecho: falso.\n\nFuente:\nScientific American: https://example.com/a\n\n${PIE}`);
  const c = contenidoDe(claim())!;
  assert.deepEqual(Object.keys(c), ["frase", "label", "fuente"]);
  for (const f of FORMATO) {
    const hecha = componer(c, f, medir)!;
    assert.equal(hecha.recortada, false);
    assert.doesNotMatch(textos(hecha).join(" "), /casi todo/);
    assert.match(textos(hecha).join(" "), /Scientific/);
  }
});

test("ni quién lo dijo, ni la frase literal, ni nada interno", () => {
  const c = claim({
    speaker: "yo", attribution: "dudosa", explanation: "EXPLICACIÓN", note: "NOTA", consensus: "CONSENSO", searchSuggestions: "<b>SUGERENCIA</b>",
    sources: [{ title: "Página", url: "https://example.com/a", quote: "PASAJE" }], repeats: [{ quote: "REPETIDO", segSeq: 2, at: 1, speaker: "llamada" }],
  });
  for (const texto of [enPalabras(contenidoDe(c, true)!), textoConEnlaces(c, true)!]) {
    assert.doesNotMatch(texto, /LITERAL|EXPLICACIÓN|NOTA|CONSENSO|SUGERENCIA|PASAJE|REPETIDO|\bTú\b|llamada/);
  }
});

test("solo se comparte un veredicto firme", () => {
  const otra = { label: "respaldado", summary: "Otra cosa.", sources: [] } as const;
  const casos: [Partial<Claim>, ReturnType<typeof porQueNo>][] = [
    [{ status: "candidate", label: undefined }, "pendiente"],
    [{ status: "checking", label: undefined }, "pendiente"],
    [{ status: "error" }, "pendiente"],
    [{ status: "skipped" }, "pendiente"],
    [{ label: undefined }, "sin_datos"],
    [{ label: "sin_datos" }, "sin_datos"],
    [{ second: { ...otra, sources: [] } }, "no_coincide"],
    [{ completing: true }, "en_marcha"],
    [{ deep: { status: "running" } }, "en_marcha"],
    [{ sources: [] }, "sin_fuente"],
    [{ sources: [{ title: "Mala", url: "javascript:alert(1)" }] }, "sin_fuente"],
    [{ deep: { status: "done" } }, undefined],
    [{}, undefined],
  ];
  for (const [extra, motivo] of casos) {
    const c = claim(extra);
    assert.equal(porQueNo(c), motivo, JSON.stringify(extra));
    assert.equal(!contenidoDe(c), !!motivo);
    assert.equal(!textoConEnlaces(c), !!motivo);
  }
});

test("solo salen enlaces http y https, y la fuente que se nombra es de las que se pueden abrir", () => {
  const c = claim({
    sources: [
      { title: "Trampa", url: "javascript:alert(1)" }, { title: "Otra trampa", url: "https://google.com@evil.example" },
      { title: "INE", url: "https://ine.es/dato" }, { title: "\u202e ", url: "https://example.org/x" },
    ],
  });
  assert.equal(contenidoDe(c)!.fuente, "Fuente: INE y 1 más");
  const texto = textoConEnlaces(c)!;
  assert.match(texto, /Fuentes:\nINE: https:\/\/ine\.es\/dato\nexample\.org: https:\/\/example\.org\/x\n/);
  assert.doesNotMatch(texto, /trampa|javascript|evil|\u202e/i);
});

test("avisa con los nombres del contexto previo, y solo con esos", () => {
  const nombra = (frase: string, names: string[], extra: Partial<Claim> = {}) => nombraAAlguien(claim({ claim: frase, ...extra }), names);
  assert.ok(nombra("Pedro Sánchez subió los impuestos.", ["Pedro Sánchez"]));
  assert.ok(nombra("Sanchez subió los impuestos.", ["Pedro Sánchez"]), "por una parte y sin tilde");
  const enElDato = claim({ claim: "Subió los impuestos.", summary: "Fue Christine Lagarde." });
  assert.ok(nombraAAlguien(enElDato, ["Lagarde"], true), "también en el dato");
  assert.ok(!nombraAAlguien(enElDato, ["Lagarde"]), "salvo que el dato no se comparta");
  assert.ok(nombra("Subió.", ["Lagarde"], { sources: [{ title: "Web de Lagarde", url: "https://example.com" }] }), "y en las fuentes");
  assert.ok(nombra("Lo dijo Li en 2020.", ["Li"]));
  assert.ok(!nombra("Lo liaron en 2020.", ["Li"]), "palabras enteras");
  assert.ok(!nombra("La capital del Perú es Lima.", ["María del Mar"]), "«del» no señala a nadie");
  assert.ok(!nombra("Pedro Sánchez subió los impuestos.", []), "no adivina");
  assert.ok(!nombra("Subió los impuestos.", ["", " - "]));
});

/** Todo dentro del lienzo, sin líneas que se pisen y con letra legible. */
function revisa(hecha: Composicion, formato: Formato) {
  const { ancho, alto } = FORMATOS[formato];
  for (const t of hecha.trazos) {
    if (t.t === "caja") {
      assert.ok(t.x >= 0 && t.y >= 0 && t.x + t.ancho <= ancho && t.y + t.alto <= alto);
      continue;
    }
    const largo = t.t === "texto" ? medir(t.texto, t.peso, t.cuerpo) : 0.2 * t.cuerpo;
    assert.ok(t.x >= 60 && t.x + largo <= ancho - 60, `se sale a lo ancho: ${JSON.stringify(t)}`);
    assert.ok(t.y - t.cuerpo * 0.75 >= 50 && t.y + t.cuerpo * 0.25 <= alto - 50, `se sale a lo alto: ${JSON.stringify(t)}`);
    assert.ok(t.cuerpo >= 28, "legible");
  }
  const [, ficha] = hecha.trazos.filter((t) => t.t === "caja");
  for (const t of hecha.trazos) {
    if (t.t !== "texto") continue;
    const [arriba, abajo] = [t.y - t.cuerpo * 0.75, t.y + t.cuerpo * 0.25];
    assert.ok(abajo <= ficha!.y || arriba >= ficha!.y + (ficha as { alto: number }).alto || (arriba > ficha!.y && abajo < ficha!.y + (ficha as { alto: number }).alto), `cruza la ficha: ${t.texto}`);
    for (const u of hecha.trazos) {
      if (u === t || u.t !== "texto" || Math.abs(u.x - t.x) > 1 || u.y <= t.y) continue;
      assert.ok(u.y - u.cuerpo * 0.72 >= t.y - 1, `se pisan: ${t.texto} / ${u.texto}`);
    }
  }
}

test("con cualquier largo no se corta nada, y si no cabe quedan la frase y el veredicto", () => {
  const frase = (n: number) => `${"palabra ".repeat(n)}final.`;
  for (const f of FORMATO) {
    let cuerpoAntes = Infinity;
    for (const [enFrase, enDato] of [[1, 1], [6, 10], [14, 20], [25, 30], [30, 200], [60, 60]] as const) {
      const c: Contenido = { frase: frase(enFrase), label: "respaldado", dato: `${"dato ".repeat(enDato)}fin.`, fuente: "Fuente: Instituto Nacional de Estadística y 3 más" };
      const hecha = componer(c, f, medir)!;
      revisa(hecha, f);
      const junto = textos(hecha).join(" ");
      assert.ok(junto.replace(/\u00a0/g, " ").includes(c.frase), "la frase va entera");
      assert.equal(junto.includes(c.dato!), !hecha.recortada, "el dato va entero o no va");
      assert.equal(junto.includes("Fuente:"), !hecha.recortada);
      if (!hecha.recortada) {
        const cuerpo = hecha.trazos.find((t) => t.t === "texto")!.cuerpo as number;
        assert.ok(cuerpo <= cuerpoAntes, "a más texto, letra más pequeña");
        cuerpoAntes = cuerpo;
      }
      if (enDato === 200) assert.ok(hecha.recortada);
    }
    assert.equal(componer({ frase: frase(400), label: "contradicho" }, f, medir), undefined, "ni la frase sola cabe");
  }
});

test("las líneas caben, no pierden texto y parten lo que no tiene espacios", () => {
  const mide = (t: string) => [...t].length * 10;
  const texto = "Aquí se echan unas trescientas horas más al año que en Alemania";
  const lineas = enLineas(texto, 200, mide);
  assert.equal(lineas.join(" "), texto);
  assert.ok(lineas.every((l) => mide(l) <= 200));
  assert.ok(lineas.at(-1)!.includes(" "), "sin una palabra suelta al final");
  const larga = "x".repeat(65);
  assert.deepEqual(enLineas(larga, 200, mide).map((l) => l.length), [20, 20, 20, 5]);
  assert.ok(enLineas("Rinde un 28 % más", 100, mide).some((l) => l.includes("28\u00a0%")), "la cifra no se separa de su signo");
  assert.deepEqual(enLineas("", 200, mide), []);
});
