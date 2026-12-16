import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { EchoFilter, without } from "./echo.ts";

function both(t: TestContext, call: string, mine: string, gapMs = 1000): EchoFilter {
  t.mock.timers.reset();
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const echo = new EchoFilter();
  echo.hear("llamada", "final", call);
  t.mock.timers.tick(gapMs);
  echo.hear("yo", "final", mine);
  return echo;
}

const CALL = "Bueno, vamos a ver. El precio de la vivienda subió un 12 % en Valencia el año pasado. Y eso es todo.";

test("a misheard or clipped copy of the call is an echo", (t) => {
  for (const mine of [
    "El precio de la vivienda subió un 12 % en Valencia el año pasado.",
    "el precio de la vivienda subió un doce por ciento en valencia el año pasado",
    "Precio de la vivienda subió un 12% en Valencia el año",
    "El precio de la bivienda subió un 12 % en Balencia el año pasado.".replace("Balencia", "Valensia").replace("bivienda", "viviendas"),
  ]) assert.ok(both(t, CALL, mine).isEcho(mine), mine);
});

test("short, different or late words of yo are never taken for an echo", (t) => {
  for (const mine of [
    "Y eso es todo.",
    "Subió un 12 %.",
    "El precio de la vivienda subió un 21 % en Valencia el año pasado.",
    "El precio de la vivienda bajó un 12 % en Valencia el año pasado.",
    "El precio de la vivienda no subió un 12 % en Valencia el año pasado.",
    "El precio de la vivienda subió un 12 % en Sevilla el año pasado.",
    "El precio del alquiler subió un 12 % en Valencia el año pasado.",
    "El precio de la vivienda nueva subió un 12 % en Valencia el año pasado.",
    "¿Seguro que el precio de la vivienda subió un 12 % en Valencia?",
  ]) assert.equal(both(t, CALL, mine).isEcho(mine), false, mine);
  const same = "El precio de la vivienda subió un 12 % en Valencia el año pasado.";
  assert.equal(both(t, CALL, same, 20_000).isEcho(same), false);
});

test("opposites that sound alike and names in another order are different facts", (t) => {
  for (const [call, mine] of [
    ["Las importaciones de coches crecieron un 5 % en junio.", "Las exportaciones de coches crecieron un 5 % en junio."],
    ["Las ventas de coches crecieron un 5 % en junio.", "Las ventas de coches crecieron un 5 % en julio."],
    ["Madrid ganó a Barcelona en la final de la copa de ayer por la tarde.", "Barcelona ganó a Madrid en la final de la copa de ayer por la tarde."],
  ] as const) assert.equal(both(t, call, mine).isEcho(mine), false, mine);
});

test("a short quote counts as an echo only when it is identical", (t) => {
  const echo = both(t, "El paro bajó.", "El paro bajó.");
  assert.equal(echo.isEcho("El paro bajó."), false);
  assert.equal(echo.isEcho("El paro bajó.", true), true);
  assert.equal(both(t, "El paro bajó.", "El paro subió.").isEcho("El paro subió.", true), false);
});

test("words keep the time they were first heard, however late the final arrives", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const echo = new EchoFilter();
  const said = "El precio de la vivienda subió un 12 % en Valencia el año pasado.";
  echo.hear("llamada", "interim", said);
  t.mock.timers.tick(1000);
  echo.hear("yo", "final", said);
  t.mock.timers.tick(60_000);
  echo.hear("llamada", "final", `${said} Y luego habló de otras muchas cosas.`);
  assert.ok(echo.isEcho(said));
  echo.hear("yo", "final", said);
  assert.equal(echo.isEcho(said), false, "said again a minute later");
});

test("only the echoed sentences are cut, also from the middle of a text", (t) => {
  const mine = "No me lo creo. El precio de la vivienda subió un 12 % en Valencia el año pasado. El dato real es 3.5 puntos menos.";
  const ranges = both(t, CALL, mine).echoes(mine);
  assert.equal(without(mine, ranges), "No me lo creo. El dato real es 3.5 puntos menos.");
  assert.equal(without(mine, ranges, 15), "El dato real es 3.5 puntos menos.");
  assert.equal(without(mine, ranges, 0, 14), "No me lo creo.");
  assert.equal(without(" sin cambios ", []), " sin cambios ");
});
