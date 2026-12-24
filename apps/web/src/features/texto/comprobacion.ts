import type { Claim, ClientMsg, ServerMsg, UiLocale } from "@fcl/shared";
import { ServerLink, storedCode } from "../../lib/server.ts";
import { inputIssue, sentences } from "./texto.ts";

export interface Progress {
  phase: "connecting" | "reading" | "waiting" | "checking" | "finished" | "failed";
  sent: number;
  total: number;
  /** The sentence being read, or the next one, is a second reading: the first gave nothing. */
  again: boolean;
  /** Sentences that gave nothing in either reading. Only known once the text is finished. */
  empty: string[];
  claims: Claim[];
  problem?: string;
  notice?: string;
}

export type Connect = (
  receive: (msg: ServerMsg) => void,
  fail: (problem: string) => void,
) => { send: (msg: ClientMsg) => void; close: () => void };

const disconnectedOf = (locale: UiLocale) =>
  locale === "en"
    ? "No connection to the server. Check your internet connection and try again."
    : "Sin conexión con el servidor. Comprueba tu conexión a internet y vuelve a intentarlo.";
const silentOf = (locale: UiLocale) =>
  locale === "en"
    ? "The server didn't respond in time. You can try again."
    : "El servidor no ha respondido a tiempo. Puedes volver a intentarlo.";

const connectServer = (locale: UiLocale): Connect => (receive, fail) => {
  const en = locale === "en";
  const link = new ServerLink(
    receive,
    () => link.send({ type: "hello", mode: "auto", ...(locale === "en" && { locale }) }),
    (online) => {
      // ServerLink reports 4401 and schedules normal retries after onStatus.
      // Give the invitation error priority and cancel any pending reconnect.
      if (!online) queueMicrotask(() => fail(disconnectedOf(locale)));
    },
    () =>
      fail(
        storedCode()
          ? en
            ? "Your invitation has expired or the code isn't valid. Open a valid invitation to continue."
            : "Tu invitación ha caducado o el código no es válido. Abre una invitación válida para continuar."
          : en
            ? "You need an invitation to check text. Open your invitation link."
            : "Necesitas una invitación para comprobar el texto. Abre el enlace de tu invitación.",
      ),
    () => locale,
  );
  return link;
};

export function queued(claim: Claim): boolean {
  return claim.status === "candidate" && !!(claim.note?.startsWith("En cola") || claim.note?.startsWith("Queued"));
}

/** One connection per submission. Never replay a partially sent text on reconnect. */
export function checkText(text: string, update: (state: Progress) => void, connect?: Connect, locale: UiLocale = "es") {
  const en = locale === "en";
  const disconnected = disconnectedOf(locale);
  const silent = silentOf(locale);
  const openConnection = connect ?? connectServer(locale);
  const issue = inputIssue(text, undefined, locale);
  const parts = issue ? [] : sentences(text);
  const rows = new Map<string, Claim>();
  let link: ReturnType<Connect> | undefined;
  let closed = false;
  /** Sentences read or being read. */
  let sent = 0;
  /** Which sentence each message carried: `seq` is its position here plus one. */
  const messages: number[] = [];
  /** Every `seq` that gave a claim, even if it was withdrawn or joined to an earlier card. */
  const gave = new Set<number>();
  let again = false;
  let empty: string[] = [];
  let interval = 0;
  let sentAt = 0;
  let detecting = false;
  let phase: Progress["phase"] = "connecting";
  let notice: string | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;

  function show(next: Progress["phase"], problem?: string) {
    phase = next;
    update({ phase, sent, total: parts.length, again, empty, claims: [...rows.values()], problem, notice });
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

  /** The same sentence twice makes one card, so either copy counts for both. */
  function hasData(part: string) {
    return messages.some((at, i) => parts[at] === part && gave.has(i + 1));
  }

  function sendNext() {
    if (closed) return;
    if (!again) sent++;
    const part = parts[sent - 1]!;
    messages.push(sent - 1);
    sentAt = Date.now();
    show("reading");
    schedule(() => fail(silent), 35_000);
    link!.send({ type: "text_input", seq: messages.length, text: part });
  }

  function finishDetection() {
    // The detector sometimes misses a sentence. Read it once more, on its own.
    again = !again && !hasData(parts[sent - 1]!);
    if (again || sent < parts.length) {
      // A single sentence can spend several checks. Space the next one
      // accordingly, and always let the detector finish before sending it.
      const count = [...rows.values()].filter((c) => c.segSeq === messages.length && (c.status !== "candidate" || queued(c))).length;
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
    empty = [...new Set(parts)].filter((part) => !hasData(part));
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
        if (!(rate > 0)) {
          return fail(en ? "Fact-checking is disabled on the server." : "Las comprobaciones están desactivadas en el servidor.");
        }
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
        if (c.segSeq < 1 || c.segSeq > messages.length) return;
        for (const said of [c, ...(c.repeats ?? [])]) gave.add(said.segSeq);
        if (c.status === "skipped") rows.delete(c.id);
        else rows.set(c.id, c);
        if (phase === "checking" || phase === "finished") settle();
        else show(phase);
        return;
      }
      case "notice":
        if (msg.level === "error") {
          return fail(en ? "The server couldn't analyze the text. Try again." : "El servidor no ha podido analizar el texto. Vuelve a intentarlo.");
        }
        // Today's limit: nothing else is going to be checked.
        if (/límite de hoy|today's limit|daily limit/i.test(msg.text)) return fail(msg.text);
        // From a check, or with the end of the connection. Here nobody waits to try again.
        if (/límite de esta red|esta red ha alcanzado su límite|network has reached its limit/i.test(msg.text)) {
          return fail(en ? "This network has reached its limit. Try again later." : "Esta red ha alcanzado su límite. Prueba de nuevo más tarde.");
        }
        if (/muchas peticiones|too many requests/i.test(msg.text)) {
          return fail(en ? "Too many requests. Wait a few seconds and try again." : "Hay muchas peticiones. Espera unos segundos y vuelve a intentarlo.");
        }
        if (msg.level === "warn" && /detector/i.test(msg.text)) return fail(silent);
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
      link = openConnection(receive, fail);
    } catch {
      fail(disconnected);
    }
  }
  return { cancel, checkOne };
}
