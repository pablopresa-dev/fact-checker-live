import assert from "node:assert/strict";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import type { Label } from "@fcl/shared";
import { answer, fakeNetwork, geminiBody, json, withConfig } from "../../verify/fakes.ts";
import { verify } from "../../verify/index.ts";
import { enReserva, mismoHecho, num, sha, tipoDe, unirRevisadas } from "./conjunto.ts";
import { ejecutar, filasLocales } from "./ejecutar.ts";
import { emparejar, parecido, pistaRespaldo } from "./grabado.ts";
import { firmesNecesarios, juzgar, medir, MINIMO_FIRMES, wilson } from "./medir.ts";
import type { Fila, Modo, Resultado } from "./tipos.ts";

let n = 0;
function fila(respuesta: Label, extra: Partial<Fila> = {}): Fila {
  n++;
  return {
    id: `f${n}`, texto: `Afirmación de prueba número ${n}.`, respuesta, tipo: "cifra", tema: "economía", origen: "prueba", enlace: "",
    licencia: "", fecha_dato: "2024", grupo: "oficial", reserva: false, clave: `k${n}`, hoy: "2026-12-19", ...extra,
  };
}
const res = (f: Fila, veredicto: Label | null, modo: Modo = "real"): Resultado => ({ id: f.id, veredicto, modo });

test("Wilson interval matches the textbook values", () => {
  const w = wilson(95, 100);
  assert.ok(Math.abs(w.bajo - 0.8883) < 0.001 && Math.abs(w.alto - 0.9785) < 0.001, JSON.stringify(w));
  assert.equal(wilson(0, 0).bajo, 0);
});

test("firm verdicts needed: none can prove 95 % at or below 95 %, more needed the closer it is", () => {
  assert.equal(firmesNecesarios(0.95), undefined);
  assert.equal(firmesNecesarios(0.9), undefined);
  const a = firmesNecesarios(0.99)!;
  const b = firmesNecesarios(0.97)!;
  assert.ok(a >= MINIMO_FIRMES && b > a, `${a} ${b}`);
  assert.ok(wilson(Math.floor(0.97 * b), b).bajo > 0.95);
});

test("a simulation never proves the goal, however good; recorded passes neither", () => {
  const filas = Array.from({ length: 400 }, () => fila("respaldado"));
  const todo = (modo: Modo) => medir(filas, filas.map((f) => res(f, "respaldado", modo))).objetivo.veredicto;
  assert.equal(todo("simulado"), "no demostrado");
  assert.equal(todo("grabado"), "no demostrado");
  assert.equal(todo("real"), "cumplido");
  const mezcla = filas.map((f, i) => res(f, "respaldado", i === 0 ? "simulado" : "real"));
  assert.equal(medir(filas, mezcla).objetivo.veredicto, "no demostrado");
  // Too few firm verdicts, even all right.
  assert.equal(juzgar({ ...medir(filas.slice(0, 50), filas.slice(0, 50).map((f) => res(f, "respaldado"))).total }, ["real"]).veredicto, "no demostrado");
});

test("counts: repeated results once, rows without a result stay, errors and abstentions apart", () => {
  const v = fila("respaldado");
  const f = fila("contradicho");
  const f2 = fila("contradicho");
  const d = fila("en_parte");
  const s = fila("sin_datos", { tipo: "sin_respuesta" });
  const falta = fila("respaldado");
  const inf = medir([v, f, f2, d, s, falta], [
    res(v, "contradicho"), res(v, "respaldado"), res(f, "contradicho"), res(f2, "respaldado"), res(d, "respaldado"), res(s, null),
    { id: "otro", veredicto: "respaldado", modo: "real" },
  ]);
  const t = inf.total;
  assert.equal(inf.repetidos, 1);
  assert.equal(inf.desconocidos, 1);
  assert.equal(t.filas, 6);
  assert.equal(t.sinResultado, 1);
  assert.equal(t.errores, 1);
  assert.equal(t.firmes, 4);
  assert.equal(t.aciertosFirmes, 1);
  assert.equal(t.verdaderasDadasPorFalsas, 1);
  assert.equal(t.falsasDetectadas, 1);
  assert.equal(t.falsasDadasPorVerdaderas, 1);
  // Without the debatable row, three firm verdicts are left.
  assert.equal(t.firmesSinDebatible, 3);
  assert.equal(inf.porTipo.sin_respuesta!.errores, 1);
});

test("the set may not repeat a fact", () => {
  assert.throws(() => medir([fila("respaldado", { clave: "x" }), fila("respaldado", { clave: "x" })], []), /repite/);
});

test("reviews of the same fact are joined, and reviews that disagree are left out", () => {
  const r = (texto: string, respuesta: Label) => ({ idBase: texto, texto, respuesta, origen: "", enlace: "", fecha: "", licencia: "" });
  const { quedan, repetidas, enConflicto } = unirRevisadas([
    r("En España hay 1,8 millones de familias monoparentales y la mitad está en el umbral de la pobreza", "en_parte"),
    r("En España hay 1,8 millones de familias monoparentales que la mitad está en el umbral de la pobreza", "en_parte"),
    r("Desde el tercer trimestre de 2018 hemos creado 530.000 nuevos puestos de trabajo", "en_parte"),
    r("Desde el tercer trimestre de 2018 hemos creado 530.000 nuevos puestos de trabajo", "contradicho"),
    r("La tasa de paro en Andalucía es del 25%", "contradicho"),
  ]);
  assert.equal(quedan.length, 2);
  assert.equal(repetidas, 1);
  assert.equal(enConflicto, 2);
  assert.equal(mismoHecho("El paro fue del 10 % en 2024", "El paro fue del 12 % en 2024"), false);
});

test("helpers: Spanish numbers, fixed reserve, kinds of sentence", () => {
  assert.equal(num(48619695, 0), "48.619.695");
  assert.equal(num(-3.456, 1), "-3,5");
  assert.equal(enReserva("of-1234"), enReserva("of-1234"));
  const ids = Array.from({ length: 2000 }, (_, i) => `id${i}`);
  const share = ids.filter(enReserva).length / ids.length;
  assert.ok(share > 0.25 && share < 0.35, String(share));
  assert.equal(tipoDe("El 86% de contratos eran temporales"), "porcentaje");
  assert.equal(tipoDe("Andalucía es la Comunidad Autónoma que menos gasta en Sanidad por habitante"), "clasificacion");
});

test("recorded cards are matched to references by words and figures", () => {
  assert.ok(parecido("hemos terminado en estos ocho años 726.000 viviendas", "Se han terminado 726.000 viviendas en ocho años") >= 0.5);
  assert.equal(parecido("hemos terminado 726.000 viviendas", "Se han terminado 500.000 viviendas"), 0);
  const ref = fila("contradicho", { texto: "aumentó la oferta de alquiler en 476.000 viviendas" });
  const tarjeta = (label: Label, lean?: "oficial") => ({
    id: "c", claim: "La oferta de alquiler aumentó en 476.000 viviendas", quote: "", status: "done", label, timings: {},
    sources: [{ title: "ine.es", url: "https://ine.es/x", ...(lean && { lean }) }, { title: "elpais.com", url: "https://elpais.com/y" }],
  });
  const { resultados, enVarias, cambian } = emparejar([ref], [
    { nombre: "nueva", fecha: 2, tarjetas: [tarjeta("contradicho", "oficial")] as never },
    { nombre: "vieja", fecha: 1, tarjetas: [tarjeta("respaldado")] as never },
  ]);
  assert.equal(resultados.length, 1);
  assert.equal(resultados[0]!.pasada, "nueva");
  assert.equal(resultados[0]!.modo, "grabado");
  assert.deepEqual(resultados[0]!.respaldo, { fuentes: 2, oficiales: 1, dominios: 2 });
  assert.equal(enVarias, 1);
  assert.equal(cambian, 1);
  assert.deepEqual(pistaRespaldo([ref], resultados), { firmes: 1, aciertos: 1, conRespaldoFuerte: 1, aciertosConRespaldoFuerte: 1, soloOficial: 1, aciertosSoloOficial: 1 });
});

test("local texts are used only while they match the published hash", () => {
  const p = fila("respaldado", { texto: null, texto_sha: sha("hola"), grupo: "real" });
  const { filas, cambiadas } = filasLocales([p], [{ ...p, texto: "adiós" }]);
  assert.equal(filas.length, 0);
  assert.deepEqual(cambiadas, [p.id]);
  assert.equal(filasLocales([p], [{ ...p, texto: "hola" }]).filas[0]!.texto, "hola");
});

test("the runner is dry by default and needs both caps to spend", async () => {
  const salida = join(mkdtempSync(join(tmpdir(), "fiab-")), "r.jsonl");
  const filas = [fila("respaldado"), fila("contradicho")];
  let llamadas = 0;
  const contar = async () => {
    llamadas++;
    return { label: "respaldado" as Label, sources: [] };
  };
  const logs: string[] = [];
  const seco = await ejecutar({ filas, salida, gastar: false, usdPorLlamada: 0.03, modo: "simulado", log: (s) => logs.push(s) }, contar);
  assert.equal(seco.llamadas, 0);
  assert.equal(llamadas, 0);
  assert.match(logs.join("\n"), /Por comprobar: 2 .*0\.06 \$.*Precio: 0,030 \$/s);
  await assert.rejects(ejecutar({ filas, salida, gastar: true, maxLlamadas: 5, usdPorLlamada: 0.03, modo: "simulado", log: () => {} }, contar), /max-euros/);
  assert.equal(llamadas, 0);
});

test("with a simulated network: caps stop the run, a second run resumes, and the scorer refuses to call it proven", async (t) => {
  withConfig(t, { verifyFast: false, verifyCache: false, factCheck: false });
  const calls = fakeNetwork(t, {
    gemini: () => json(geminiBody({ text: answer({ verdict: "falso", core: "falso", summary: "Eurostat da otra cifra." }), cites: ["ec.europa.eu"] })),
  });
  const salida = join(mkdtempSync(join(tmpdir(), "fiab-")), "r.jsonl");
  const filas = [
    fila("contradicho", { texto: "Según Eurostat, en 2024 la tasa de paro en Malta fue del 9,1 %." }),
    fila("contradicho", { texto: "Según Eurostat, en 2024 la tasa de paro en Chipre fue del 1,2 %." }),
    fila("contradicho", { texto: "Según Eurostat, en 2024 la tasa de paro en Letonia fue del 2,0 %." }),
  ];
  const opciones = { filas, salida, gastar: true, maxEuros: 1, usdPorLlamada: 0.03, modo: "simulado" as const, log: () => {} };
  const real = (input: { claim: string; quote: string; today: string }) => verify(input);
  const primera = await ejecutar({ ...opciones, maxLlamadas: 2 }, real);
  assert.equal(primera.parada, "tope de llamadas");
  assert.equal(primera.llamadas, 2);
  const segunda = await ejecutar({ ...opciones, maxLlamadas: 5 }, real);
  assert.equal(segunda.llamadas, 1);
  assert.ok(calls.every((c) => c.to === "gemini"));
  // The verifier saw the sentence, never the id or the answer.
  assert.ok(calls.every((c) => !filas.some((f) => c.body.includes(f.id)) && !c.body.includes("contradicho")));
  const resultados = readFileSync(salida, "utf8").trim().split("\n").map((l) => JSON.parse(l) as Resultado);
  assert.equal(resultados.length, 3);
  const inf = medir(filas, resultados);
  assert.equal(inf.total.falsasDetectadas, 3);
  assert.equal(inf.objetivo.veredicto, "no demostrado");
  // A tight euro cap stops before the next call.
  const otra = join(mkdtempSync(join(tmpdir(), "fiab-")), "r.jsonl");
  const corta = await ejecutar({ ...opciones, salida: otra, maxLlamadas: 10, maxEuros: 0.05 }, real);
  assert.equal(corta.parada, "tope de euros");
  assert.equal(corta.llamadas, 1);
});
