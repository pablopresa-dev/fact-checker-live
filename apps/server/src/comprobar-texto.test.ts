import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import type { Claim, ClientMsg, ServerMsg, UiLocale } from "@fcl/shared";
import { inputIssue, lengthOf, onlyLink, sentences } from "../../web/src/features/texto/texto.ts";
import { checkText, type Connect, type Progress } from "../../web/src/features/texto/comprobacion.ts";
import { receiveShare } from "../../web/src/features/texto/compartir.ts";
import { networkNotice } from "./limits.ts";
import { Session } from "./session.ts";

test("frases en español, cifras, siglas, abreviaturas, comillas y enlaces", () => {
  const parts = [
    "La Dra. Ruiz y el Sr. Solís cobraron 1.200,50 € en EE. UU. el lunes.",
    "Llegó J. R. Pérez a las 10 a. m. con el informe de la U.E. sobre el art. 3.",
    "¿Lo dice la web https://diario.es/a.b?n=1.25&x=2?",
    "«Sí, p. ej. en la pág. 17.»",
    "Es de EE. UU.",
    "Hay que revisar www.ejemplo.es/doc.pdf.",
    "¡Vale!",
  ];
  assert.deepEqual(sentences(parts.join(" ")), parts);
  assert.deepEqual(sentences(" \nUn titular\r\nOtro sin punto\n\n Fin.  "), ["Un titular", "Otro sin punto", "Fin."]);
  assert.deepEqual(sentences("  \t\n"), []);
});

test("enlace solo, vacío y más de 2.000 caracteres no abren una conexión ni se truncan", () => {
  for (const text of ["https://ejemplo.es/ruta?a=b#c", "www.ejemplo.com", " ejemplo.es/hoy ", "«https://web.es/»."]) {
    assert.equal(onlyLink(text), true, text);
    assert.match(inputIssue(text)!, /Pega el texto/);
  }
  assert.equal(onlyLink("Según https://web.es/ son 1.000."), false);
  assert.equal(onlyLink("1.200,50"), false);
  const full = "𐐀".repeat(2_000);
  assert.equal(lengthOf(full), 2_000);
  assert.equal(inputIssue(full), undefined);
  assert.deepEqual(sentences(full), [full]);
  for (const value of ["", " \t ", full + " ", "https://web.es"]) {
    let opens = 0;
    checkText(value, (s) => assert.equal(s.phase, "failed"), () => { opens++; throw Error(); });
    assert.equal(opens, 0);
  }
});

function row(id: string, patch: Partial<Claim> = {}): Claim {
  return {
    id, claim: id, quote: id, kind: "cifra", score: 1, status: "checking", sources: [], trigger: "auto",
    surface: true, segSeq: 1, speculative: false, timings: {}, createdAt: 1, ...patch,
  };
}

function harness(t: TestContext, text = "Un dato.", rate = 6, locale?: UiLocale) {
  const sent: ClientMsg[] = [];
  let state: Progress;
  let receive!: Parameters<Connect>[0];
  let closed = false;
  const run = checkText(text, (s) => { state = s; }, (onMessage) => {
    receive = onMessage;
    return { send: (msg) => sent.push(msg), close: () => { closed = true; } };
  }, locale);
  t.after(run.cancel);
  assert.equal(sent.length, 0);
  receive({ type: "ready", mode: "auto", config: {
    maxVerifyPerMin: rate, transcribeModel: "", detectorModel: "", verifierModel: "", verifier: "auto", languageCodes: [], deep: false,
  } });
  const busy = (busy: boolean) => receive({ type: "detector_state", busy });
  const claim = (id: string, patch?: Partial<Claim>) => receive({ type: "claim", claim: row(id, patch) });
  return { ...run, sent, receive, busy, claim, state: () => state, closed: () => closed };
}

test("respeta el ritmo publicado, cuenta varias comprobaciones por frase y espera al detector", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const h = harness(t, "Uno. Dos. Tres.", 12);
  assert.deepEqual(h.sent, [{ type: "text_input", text: "Uno.", seq: 1 }]);
  h.busy(true);
  h.claim("a");
  h.claim("b");
  h.busy(false);
  t.mock.timers.tick(300);
  t.mock.timers.tick(9_699);
  assert.equal(h.sent.length, 1);
  t.mock.timers.tick(1);
  assert.deepEqual(h.sent[1], { type: "text_input", text: "Dos.", seq: 2 });
  h.busy(true);
  t.mock.timers.tick(6_000);
  assert.equal(h.sent.length, 2);
  h.claim("c", { segSeq: 2 });
  h.busy(false);
  t.mock.timers.tick(300);
  t.mock.timers.tick(1);
  assert.deepEqual(h.sent[2], { type: "text_input", text: "Tres.", seq: 3 });
  const stopped = harness(t, "Otro.", 0);
  assert.equal(stopped.sent.length, 0);
  assert.equal(stopped.state().phase, "failed");
});

test("cancelar a mitad detiene la cola y descarta la respuesta tardía de otra comprobación", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const old = harness(t, "Una. Otra.");
  old.busy(true);
  old.busy(false);
  t.mock.timers.tick(300);
  old.cancel();
  const current = harness(t);
  current.busy(true);
  old.claim("anterior", { status: "done", label: "respaldado" });
  old.receive({ type: "notice", level: "error", text: "Anterior" });
  t.mock.timers.tick(10_000);
  assert.equal(old.closed(), true);
  assert.equal(old.sent.length, 1);
  assert.equal(old.state().phase, "waiting");
  assert.equal(old.state().claims.length, 0);
  assert.equal(current.state().claims.length, 0);
  assert.equal(current.state().phase, "reading");
});

test("el silencio y los errores nunca se convierten en un resultado vacío", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const silent = harness(t);
  t.mock.timers.tick(35_000);
  assert.equal(silent.state().phase, "failed");
  assert.equal(silent.closed(), true);
  const failed = harness(t);
  failed.busy(true);
  failed.receive({ type: "notice", level: "warn", text: "El detector no respondió a tiempo." });
  failed.busy(false);
  assert.equal(failed.state().phase, "failed");
  const stalled = harness(t);
  stalled.busy(true);
  stalled.claim("a");
  stalled.busy(false);
  t.mock.timers.tick(300);
  t.mock.timers.tick(55_000);
  assert.equal(stalled.state().phase, "failed");
  const empty = harness(t);
  empty.busy(true);
  empty.busy(false);
  empty.busy(true); // El servidor repite una detección que agotó su plazo.
  t.mock.timers.tick(500);
  assert.equal(empty.state().phase, "reading");
  empty.busy(false);
  t.mock.timers.tick(300);
  assert.equal(empty.state().phase, "waiting");
  t.mock.timers.tick(10_000);
  empty.busy(true);
  empty.busy(false);
  t.mock.timers.tick(300);
  assert.equal(empty.state().phase, "finished");
  assert.equal(empty.state().claims.length, 0);
});

test("repasa una vez, con otro seq y al mismo ritmo, solo la frase que no dio nada", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const h = harness(t, "Uno. Dos. Tres.");
  const answer = (id?: string) => {
    h.busy(true);
    if (id) h.claim(id, { status: "done", segSeq: h.sent.length });
    h.busy(false);
    t.mock.timers.tick(300);
  };
  answer("a");
  t.mock.timers.tick(10_000);
  answer();
  assert.deepEqual([h.state().phase, h.state().again, h.state().sent], ["waiting", true, 2]);
  t.mock.timers.tick(9_699);
  assert.equal(h.sent.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual([h.state().phase, h.state().sent, h.state().total], ["reading", 2, 3]);
  answer("b");
  t.mock.timers.tick(10_000);
  assert.deepEqual([h.state().again, h.state().sent], [false, 3]);
  answer("c");
  assert.deepEqual(h.sent, ["Uno.", "Dos.", "Dos.", "Tres."].map((text, i) => ({ type: "text_input", text, seq: i + 1 })));
  assert.equal(h.state().phase, "finished");
  assert.deepEqual(h.state().empty, []);
  assert.equal(h.state().claims.length, 3);
});

test("la frase que sigue sin dar nada sale al terminar; las cortadas por límite o error, no", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const read = (h: ReturnType<typeof harness>, id?: string) => {
    h.busy(true);
    if (id) h.claim(id, { status: "done", segSeq: h.sent.length });
    h.busy(false);
    t.mock.timers.tick(300);
  };
  const h = harness(t, "Uno. Dos. Uno.");
  read(h, "a");
  t.mock.timers.tick(10_000);
  read(h);
  t.mock.timers.tick(10_000);
  assert.deepEqual(h.state().empty, []);
  read(h);
  t.mock.timers.tick(10_000);
  read(h); // Repetida: el servidor la une a la ficha de la primera.
  assert.equal(h.sent.length, 4);
  assert.deepEqual([h.state().phase, h.state().sent, h.state().empty], ["finished", 3, ["Dos."]]);

  for (const notice of [
    { type: "notice", level: "warn", text: "Se ha alcanzado el límite de hoy." },
    { type: "notice", level: "error", text: "No he podido revisar esta parte." },
  ] as const) {
    const cut = harness(t, "Uno. Dos.");
    cut.busy(true);
    cut.receive(notice);
    cut.busy(false);
    t.mock.timers.tick(20_000);
    assert.deepEqual([cut.state().phase, cut.sent.length, cut.state().empty], ["failed", 1, []]);
  }
});

for (const locale of ["es", "en"] as const) {
  test(`el tope de la red (${locale}) para, cierra la conexión y conserva las tarjetas`, (t) => {
    t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
    const h = harness(t, "Uno. Dos. Tres.", 6, locale);
    h.busy(true);
    h.claim("a", { status: "done", label: "respaldado" });
    h.busy(false);
    t.mock.timers.tick(300);
    t.mock.timers.tick(10_000);
    assert.equal(h.sent.length, 2);
    h.busy(true);
    h.receive({ type: "notice", level: "warn", text: networkNotice(locale) });
    h.busy(false);
    t.mock.timers.tick(60_000);
    assert.equal(h.state().phase, "failed");
    assert.equal(h.state().problem, networkNotice(locale));
    assert.equal(h.sent.length, 2);
    assert.equal(h.closed(), true);
    assert.deepEqual(h.state().claims.map((c) => [c.id, c.status, c.label]), [["a", "done", "respaldado"]]);
  });
}

test("una sola ficha por id, con reserva explícita y segunda comprobación", (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const h = harness(t);
  h.busy(true);
  h.claim("dato", { status: "candidate", hold: "referencia" });
  h.busy(false);
  t.mock.timers.tick(300);
  assert.equal(h.state().phase, "finished");
  h.checkOne("dato");
  h.checkOne("dato");
  assert.deepEqual(h.sent.slice(1), [{ type: "check_claim", claimId: "dato" }]);
  h.claim("dato", { status: "done", completing: true, label: "respaldado" });
  assert.equal(h.state().phase, "checking");
  h.claim("dato", { status: "done", label: "en_parte" });
  assert.equal(h.state().phase, "finished");
  assert.equal(h.state().claims.length, 1);
  assert.equal(h.state().claims[0]?.label, "en_parte");
  assert.equal(h.closed(), true);
});

test("sesión real con detector y verificador de prueba, sin micro ni transcripción", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const read: string[] = [];
  let state!: Progress;
  const run = checkText("El océano ocupa el 71 %. Es mucha agua.", (s) => { state = s; }, (receive) => {
    const session = new Session(receive, {
      detect: async ({ fresh, context }) => {
        read.push(context + "|" + fresh);
        return context ? [] : [{ claim: fresh, quote: fresh, kind: "cifra", score: 1 }];
      },
      verify: async () => ({ label: "respaldado", summary: "Ejemplo", sources: [], verifier: "google" }),
    });
    queueMicrotask(() => session.handle({ type: "hello", mode: "auto" }));
    return { send: (m) => session.handle(m), close: () => session.close() };
  });
  t.after(run.cancel);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(300);
  t.mock.timers.tick(10_000);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(300);
  t.mock.timers.tick(10_000);
  await new Promise((resolve) => setImmediate(resolve));
  t.mock.timers.tick(300);
  assert.equal(read.length, 3);
  assert.deepEqual(read.slice(0, 2), ["|El océano ocupa el 71 %.", "El océano ocupa el 71 %.|Es mucha agua."]);
  assert.match(read[2]!, /\|Es mucha agua\.$/);
  assert.deepEqual(state.empty, ["Es mucha agua."]);
  assert.equal(state.phase, "finished");
  assert.equal(state.claims[0]?.label, "respaldado");
});

test("espera ready antes de enviar texto y distingue las dos invitaciones de una desconexión", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets: Socket[] = [];
  const messages: ClientMsg[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    onopen?: () => void;
    onclose?: (e: { code: number }) => void;
    constructor() { sockets.push(this); }
    send(data: string) { messages.push(JSON.parse(data)); }
    close() {}
  }
  let code = "";
  const browser = { location: new URL("https://beta.example"), localStorage: { getItem: () => code }, WebSocket: Socket };
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });

  for (const [invite, status, expected] of [
    ["", 4401, /Necesitas una invitación/], ["anterior", 4401, /caducado/], ["", 1006, /Sin conexión/],
  ] as const) {
    code = invite;
    let state!: Progress;
    const run = checkText("Privado.", (s) => { state = s; });
    const socket = sockets.at(-1)!;
    socket.onopen!();
    const [hello, ...more] = messages.splice(0) as (ClientMsg & { mode?: string; code?: string })[];
    assert.deepEqual([hello!.type, hello!.mode, hello!.code, more.length], ["hello", "auto", invite, 0]);
    socket.onclose!({ code: status });
    await Promise.resolve();
    assert.match(state.problem!, expected);
    t.mock.timers.tick(12_000);
    assert.equal(sockets.at(-1), socket, "no reinicia ni reenvía tras cortar");
    run.cancel();
  }
});

test("Compartir solo intercepta su POST, separa envíos, borra al recoger y caduca al minuto", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  const origin = "https://beta.example";
  const events = new EventTarget();
  const sw = readFileSync(new URL("../../web/public/sw.js", import.meta.url), "utf8");
  runInNewContext(sw, {
    self: { location: { origin }, addEventListener: events.addEventListener.bind(events) },
    crypto, URL, Response, Date, setTimeout, clearTimeout,
  });

  function dispatch(method: string, url: string, text: string) {
    const body = new FormData();
    body.set("text", text);
    let response: Response | undefined;
    events.dispatchEvent(Object.assign(new Event("fetch"), {
      request: new Request(url, { method, body: method === "POST" ? body : undefined }),
      waitUntil() {},
      respondWith(value: Response) { response = value; },
    }));
    return response;
  }
  function share(text: string) {
    const response = dispatch("POST", origin + "/compartir-texto", text)!;
    assert.equal(response.status, 303);
    const redirect = new URL(response.headers.get("Location")!);
    assert.equal(redirect.pathname + redirect.search, "/");
    assert.doesNotMatch(redirect.href, /privado/);
    return redirect.hash.slice("#texto=".length);
  }
  function collect(id: string) {
    return new Promise<string>((resolve) => {
      events.dispatchEvent(Object.assign(new Event("message"), {
        data: { type: "recoger-texto", id }, ports: [{ postMessage: resolve }], waitUntil() {},
      }));
    });
  }

  assert.equal(dispatch("GET", origin + "/compartir-texto", ""), undefined);
  assert.equal(dispatch("POST", origin + "/api/token", ""), undefined);
  assert.equal(dispatch("POST", "https://otra.example/compartir-texto", ""), undefined);
  const first = share("privado A");
  const second = share("privado B");
  const expired = share("privado C");
  assert.equal(await collect(second), "privado B");
  assert.equal(await collect(second), "");
  assert.equal(await collect(first), "privado A");
  t.mock.timers.tick(60_000);
  assert.equal(await collect(expired), "");
});

test("Compartir usa su propio alcance y, al actualizar, recoge el texto del registro antiguo", async (t) => {
  const origin = "https://beta.example";
  const id = "0".repeat(36);
  const worker = (text: string) => ({ postMessage: (_: unknown, [port]: MessagePort[]) => port!.postMessage(text) });
  const globals = ["navigator", "location", "history"] as const;
  const before = globals.map((name) => Object.getOwnPropertyDescriptor(globalThis, name));
  t.after(() => globals.forEach((name, i) => {
    if (before[i]) Object.defineProperty(globalThis, name, before[i]);
    else Reflect.deleteProperty(globalThis, name);
  }));
  for (const [active, controller, expected] of [
    [worker("nuevo"), worker("antiguo"), "nuevo"], [null, worker("antiguo"), "antiguo"], [null, null, ""],
  ] as const) {
    const removed: string[] = [];
    const scopes: unknown[] = [];
    const registration = (scope: string) => ({ scope: origin + scope, unregister: async () => removed.push(scope) });
    const values = {
      navigator: { serviceWorker: {
        controller,
        register: async (_: string, options: { scope: string }) => { scopes.push(options.scope); return { active }; },
        getRegistrations: async () => [registration("/compartir-texto"), registration("/"), registration("/otra/")],
      } },
      location: { origin, hash: "#texto=" + id, pathname: "/", search: "" },
      history: { state: null, replaceState() {} },
    };
    for (const name of globals) Object.defineProperty(globalThis, name, { configurable: true, value: values[name] });
    assert.equal(await new Promise<string>((resolve) => { receiveShare(resolve); }), expected);
    assert.deepEqual(scopes, ["/compartir-texto"]);
    assert.deepEqual(removed, ["/"]);
  }
});
