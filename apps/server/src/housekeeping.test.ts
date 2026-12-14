import { test } from "node:test";
import assert from "node:assert/strict";
import { demoteHousekeeping, housekeepingKind } from "./housekeeping.ts";

// Invented programmes, people and places on purpose: the rule must not depend on any one debate.

test("introductions, broadcast details, the clock and speaking time are programme housekeeping", () => {
  const cases: [string, string, string, string?][] = [
    ["presentacion", "Marta Gil es la candidata de Unidad Vecinal.", "Marta Gil, candidata de Unidad Vecinal, muy buenas noches."],
    ["presentacion", "Luis Ferrer es el portavoz de la asociación de vecinos.", "Bienvenido, Luis Ferrer, portavoz de la asociación de vecinos."],
    ["presentacion", "Rosa Pardo es la presidenta de la cooperativa.", "Rosa Pardo, presidenta de la cooperativa"],
    ["emision", "El cara a cara está organizado por la Asociación de Prensa en colaboración con tres emisoras locales.",
      "Este cara a cara, organizado por la Asociación de Prensa en colaboración con tres emisoras locales"],
    ["emision", "La radio pública y la web del programa emiten la entrevista.", "nos siguen también por la radio pública y en la web de este programa"],
    ["emision", "El orden de las intervenciones del debate se ha decidido por sorteo.", "el orden de las intervenciones se ha decidido por sorteo"],
    ["emision", "En el plató hay dos mesas.", "en este plató, como pueden ver, hay dos mesas"],
    ["emision", "Los tres partidos participan en el debate de esta noche.", "Los tres partidos van a defender sus propuestas."],
    ["horario", "El programa empieza a las nueve.", "Son las nueve en punto y comenzamos."],
    ["tiempo", "A la candidata le quedan 30 segundos.", "le quedan treinta segundos, señora Ruiz"],
    ["tiempo", "Se le acabó el tiempo asignado al consejero.", "se le ha acabado el tiempo al consejero"],
  ];
  for (const [kind, claim, quote, sentence] of cases) assert.equal(housekeepingKind(claim, quote, sentence), kind, quote);
});

test("the quote alone can lack the reference to the programme that its sentence carries", () => {
  const quote = "las cadenas autonómicas y varias radios que están siguiendo";
  const claim = "Las cadenas autonómicas y varias radios siguen el debate.";
  assert.equal(housekeepingKind(claim, quote), undefined);
  assert.equal(housekeepingKind(claim, quote, "Saludamos a las cadenas autonómicas y varias radios que están siguiendo este debate."), "emision");
});

test("a fact said by the moderator, or mixed into the introduction, is not housekeeping", () => {
  const kept: [string, string, string?][] = [
    // The moderator gives a material fact after the greeting.
    ["El paro registrado bajó en 20.000 personas esta semana.", "Buenas noches. Esta semana el paro registrado ha bajado en 20.000 personas."],
    // An introduction with a material fact inside.
    ["Marta Gil fue condenada en 2019 por prevaricación.", "Marta Gil, candidata de Unidad Vecinal, que fue condenada en 2019 por prevaricación"],
    ["Marta Gil es la candidata de Unidad Vecinal, que ganó las últimas municipales.", "Marta Gil, candidata de Unidad Vecinal, que ganó las últimas municipales, buenas noches"],
    // A role stated in conversation, not as an introduction.
    ["Ana Ruiz es la candidata del partido verde.", "¿sabes que Ana Ruiz es la candidata del partido verde?"],
    // Organized, broadcast or drawn by lot, but not this programme.
    ["La manifestación fue organizada por los sindicatos en colaboración con las asociaciones.", "la manifestación la organizaron los sindicatos, organizada por ellos en colaboración con las asociaciones"],
    ["Un estudio organizado por la universidad en colaboración con el CSIC concluye que el consumo de azúcar ha caído.", "un estudio organizado por la universidad en colaboración con el CSIC concluye que el consumo de azúcar ha caído"],
    ["El programa de ayudas fue organizado por el ministerio en colaboración con las comunidades.", "este programa de ayudas, organizado por el ministerio en colaboración con las comunidades"],
    ["Las viviendas protegidas se adjudican por sorteo.", "las viviendas protegidas se adjudican por sorteo"],
    ["Este programa lo ven cada noche 2 millones de espectadores.", "este programa nos lo siguen cada noche 2 millones de espectadores"],
    // Times and durations that are facts about the world.
    ["El toque de queda empieza esta noche a las 22:00.", "Esta noche empieza el toque de queda a las diez"],
    ["Los trabajadores tienen 30 minutos para comer.", "los trabajadores tienen 30 minutos para comer"],
    ["Los pacientes de urgencias esperan 40 minutos para ser atendidos.", "en urgencias quedan pacientes esperando 40 minutos para ser atendidos"],
    // Something that happened in another debate.
    ["El candidato votó en contra de la ley de vivienda en el debate de investidura.", "en el debate de investidura usted votó en contra de la ley de vivienda"],
    // "siguen" and a mention of the programme elsewhere in the sentence are not enough.
    ["Los jóvenes siguen sin encontrar vivienda.", "los jóvenes siguen sin encontrar vivienda",
      "Los jóvenes siguen sin encontrar vivienda, y en este debate lo vamos a demostrar."],
    ["Las plazas de la residencia se adjudican por sorteo.", "las plazas de la residencia se adjudican por sorteo",
      "Las plazas de la residencia se adjudican por sorteo, como he dicho en este debate."],
    // A date that matters outside the programme.
    ["Las elecciones municipales se celebran dentro de tres días.", "En apenas tres días tenemos una cita con las urnas."],
  ];
  for (const [claim, quote, sentence] of kept) assert.equal(housekeepingKind(claim, quote, sentence), undefined, quote);
});

test("housekeeping stays a candidate for the button, below the automatic threshold", () => {
  const fresh = "Son las nueve en punto y comenzamos. Marta Gil, candidata de Unidad Vecinal, muy buenas noches. El paro registrado ha bajado en 20.000 personas.";
  const out = demoteHousekeeping([
    { claim: "El programa empieza a las 21:00.", quote: "Son las nueve en punto y comenzamos.", score: 0.9, kind: "cifra" },
    { claim: "Marta Gil es la candidata de Unidad Vecinal.", quote: "Marta Gil, candidata de Unidad Vecinal, muy buenas noches.", score: 0.9, kind: "hecho" },
    { claim: "El paro registrado bajó en 20.000 personas.", quote: "El paro registrado ha bajado en 20.000 personas.", score: 0.95, kind: "cifra" },
  ], fresh, { button: 0.35, detect: 0.55 });
  assert.deepEqual(out.map((d) => [d.score, d.kind, d.housekeeping]), [
    [0.35, "hecho", "horario"],
    [0.35, "hecho", "presentacion"],
    [0.95, "cifra", undefined],
  ]);
});

test("nothing is demoted when the thresholds leave no room for a candidate", () => {
  const claims = [{ claim: "Marta Gil es la candidata de Unidad Vecinal.", quote: "Marta Gil, candidata de Unidad Vecinal, muy buenas noches.", score: 0.9, kind: "hecho" }];
  assert.deepEqual(demoteHousekeeping(claims, claims[0]!.quote, { button: 0.6, detect: 0.6 }), claims);
});
