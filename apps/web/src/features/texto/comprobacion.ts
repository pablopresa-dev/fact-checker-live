import type { Claim, ClientMsg, ServerMsg } from "@fcl/shared";
import { ServerLink, storedCode } from "../../lib/server.ts";
import { inputIssue, sentences } from "./texto.ts";

export interface Progress {
  phase: "connecting" | "reading" | "waiting" | "checking" | "finished" | "failed";
  sent: number;
  total: number;
  claims: Claim[];
  problem?: string;
  notice?: string;
}

export type Connect = (
  receive: (msg: ServerMsg) => void,
  fail: (problem: string) => void,
) => { send: (msg: ClientMsg) => void; close: () => void };

const disconnected = "Sin conexión con el servidor. Comprueba tu conexión a internet y vuelve a intentarlo.";
const silent = "El servidor no ha respondido a tiempo. Puedes volver a intentarlo.";

const connectServer: Connect = (receive, fail) => {
  const link = new ServerLink(
    receive,
    () => link.send({ type: "hello", mode: "auto" }),
    (online) => {
      // ServerLink reports 4401 and schedules normal retries after onStatus.
      // Give the invitation error priority and cancel any pending reconnect.
      if (!online) queueMicrotask(() => fail(disconnected));
    },
    () => fail(storedCode()
      ? "Tu invitación ha caducado o el código no es válido. Abre una invitación válida para continuar."
      : "Necesitas una invitación para comprobar el texto. Abre el enlace de tu invitación."),
  );
  return link;
};

export function queued(claim: Claim): boolean {
  return claim.status === "candidate" && !!claim.note?.startsWith("En cola");
}

/** One connection per submission. Never replay a partially sent text on reconnect. */
export function checkText(text: string, update: (state: Progress) => void, connect: Connect = connectServer) {
  const issue = inputIssue(text);
  const parts = issue ? [] : sentences(text);
  const rows = new Map<string, Claim>();
  let link: ReturnType<Connect> | undefined;
  let closed = false;
  let sent = 0;
  let interval = 0;
  let sentAt = 0;
  let detecting = false;
  let phase: Progress["phase"] = "connecting";
  let notice: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function show(next: Progress["phase"], problem?: string) {
    phase = next;
    update({ phase, sent, total: parts.length, claims: [...rows.values()], problem, notice });
  }

  function cancel() {
    closed = true;
    clearTimeout(timer);
    link?.close();
  }

  function fail(problem: string) {
    if (closed) return;
    cancel();
    show("failed", problem);
  }

  function schedule(fn: () => void, ms: number) {
    clearTimeout(timer);
    timer = setTimeout(fn, ms);
  }

  function sendNext() {
    if (closed) return;
    const part = parts[sent++]!;
    sentAt = Date.now();
    show("reading");
    schedule(() => fail(silent), 35_000);
    link!.send({ type: "text_input", seq: sent, text: part });
  }

  function finishDetection() {
    if (sent < parts.length) {
      // A single sentence can spend several checks. Space the next one
      // accordingly, and always let the detector finish before sending it.
      const count = [...rows.values()].filter((c) => c.segSeq === sent && (c.status !== "candidate" || queued(c))).length;
      const delay = Math.max(1, count) * interval - (Date.now() - sentAt);
      show("waiting");
      schedule(sendNext, Math.max(0, delay));
      return;
    }
    settle();
  }

  function settle() {
    const claims = [...rows.values()];
    if (claims.some((c) => c.status === "checking" || c.completing || queued(c))) {
      show("checking");
      schedule(() => fail(silent), 55_000);
      return;
    }
    clearTimeout(timer);
    show("finished");
    // A person may explicitly request a held claim, or retry a failed one.
    if (!claims.some((c) => c.status === "candidate" || c.status === "error")) cancel();
  }

  function receive(msg: ServerMsg) {
    if (closed) return;
    switch (msg.type) {
      case "ready": {
        if (phase !== "connecting") return;
        const rate = msg.config.maxVerifyPerMin;
        if (!(rate > 0)) return fail("Las comprobaciones están desactivadas en el servidor.");
        interval = Math.ceil(60_000 / rate);
        sendNext();
        return;
      }
      case "detector_state":
        if (phase !== "reading") return;
        if (msg.busy) {
          detecting = true;
          schedule(() => fail(silent), 35_000);
        } else if (detecting) {
          detecting = false;
          // The server sends idle then busy again on its first detector timeout.
          schedule(finishDetection, 300);
        }
        return;
      case "claim": {
        const c = msg.claim;
        if (c.segSeq < 1 || c.segSeq > sent) return;
        if (c.status === "skipped") rows.delete(c.id);
        else rows.set(c.id, c);
        if (phase === "checking" || phase === "finished") settle();
        else show(phase);
        return;
      }
      case "notice":
        if (msg.level === "error") return fail("El servidor no ha podido analizar el texto. Vuelve a intentarlo.");
        // Today's limit: nothing else is going to be checked.
        if (/límite de hoy/i.test(msg.text)) return fail(msg.text);
        // It comes with the end of the connection, and here nobody waits to try again.
        if (/límite de esta red/i.test(msg.text)) return fail("Esta red ha alcanzado su límite. Prueba de nuevo más tarde.");
        if (msg.level === "warn" && /detector/i.test(msg.text)) {
          return fail(/límite/i.test(msg.text) ? "Se ha alcanzado el límite de peticiones. Espera unos segundos y vuelve a intentarlo." : silent);
        }
        notice = msg.text;
        show(phase);
    }
  }

  function checkOne(id: string) {
    const claim = rows.get(id);
    if (closed || phase !== "finished" || !claim || !["candidate", "error"].includes(claim.status)) return;
    rows.set(id, { ...claim, status: "checking", note: undefined });
    settle();
    link!.send({ type: "check_claim", claimId: id });
  }

  if (issue) fail(issue);
  else {
    show("connecting");
    schedule(() => fail(silent), 12_000);
    try {
      link = connect(receive, fail);
    } catch {
      fail(disconnected);
    }
  }
  return { cancel, checkOne };
}
