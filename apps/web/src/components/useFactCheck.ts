import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { briefVocabulary, type Claim, type ClientMsg, type Mode, type PublicConfig, type ServerMsg, type SessionBrief, type Speaker, type UiLocale } from "@fcl/shared";
import { useCierre } from "../features/encuentro/useCierre";
import { ServerLink, storedCode } from "../lib/server";
import { canDeepenClaim, isQuiet, type Notice, type ServerStatus, type TranscriptLine } from "./model";

const BUTTON_WINDOW_MS = 60_000;

/** Who said a claim and each of its repeats. */
const voicesOf = (c: Claim) => [c, ...(c.repeats ?? [])].map((x) => x.speaker ?? "");

/** Everything that arrives from our server, kept in memory only. */
export function useFactCheck(mode: Mode, locale: UiLocale = "es") {
  const [server, setServer] = useState<ServerStatus>("opening");
  const [invite, setInvite] = useState<"needed" | "invalid" | "checking">();
  const [config, setConfig] = useState<PublicConfig>();
  const [claims, setClaims] = useState<Record<string, Claim>>({});
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  /** Claims from an earlier connection: the server no longer knows them, so it cannot check them again. */
  const [lost, setLost] = useState<Set<string>>(new Set());
  const [pendingDeep, setPendingDeep] = useState<string>();
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<string>();
  /** The brief the server is using, which may be shorter than the one written. */
  const [brief, setBriefInUse] = useState<SessionBrief | null>(null);

  const link = useRef<ServerLink>(undefined);
  /** Shared by every speaker and never restarted, so a late message from an ended session is recognizable. */
  const seq = useRef(0);
  const sessionFrom = useRef(0);
  const sentAt = useRef(new Map<number, number>());
  const doneAt = useRef(new Map<string, number>());
  /** From the first text of the session to the last one. */
  const span = useRef<{ from: number; to: number }>(undefined);
  const voices = useRef(new Map<string, string[]>());
  /** Cards whose second check has already been announced as not agreeing. */
  const disagreed = useRef(new Set<string>());
  const askTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const answerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const knownIds = useRef<string[]>([]);
  knownIds.current = Object.keys(claims);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const localeRef = useRef(locale);
  localeRef.current = locale;

  const notify = useCallback((level: Notice["level"], text: string) => {
    const id = Date.now() + Math.random();
    setNotices((n) => [...n.filter((x) => x.text !== text), { id, level, text }].slice(-3));
    setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), level === "error" ? 12_000 : 8_000);
  }, []);

  const all = useMemo(() => Object.values(claims).sort((a, b) => b.createdAt - a.createdAt), [claims]);
  /** The topics and the common ground, which are only asked for at the end. */
  const { temas, encuentro, pedir, recibir, cortar, vaciar } = useCierre(all, useCallback((msg: ClientMsg) => link.current?.send(msg), []), locale);

  useEffect(() => {
    const onServer = (msg: ServerMsg) => {
      switch (msg.type) {
        case "ready":
          setInvite(undefined);
          setConfig(msg.config);
          return;
        case "claim": {
          const c = msg.claim;
          // 0 means the server had no finished sentence yet, not an old one.
          if (c.segSeq && c.segSeq <= sessionFrom.current) return;
          if (c.deep?.status === "running") setPendingDeep(undefined);
          if (c.status === "done" && !doneAt.current.has(c.id)) {
            doneAt.current.set(c.id, Date.now());
            if (c.surface && c.label !== "respaldado") navigator.vibrate?.(c.label === "contradicho" ? [80, 60, 80] : 60);
          }
          // The server may find out later that the microphone had only echoed the call, and send the claim again with
          // the right voice. That corrects the card in place: it is no reason to bring back one already dismissed.
          const before = voices.current.get(c.id);
          const now = voicesOf(c);
          voices.current.set(c.id, now);
          const onlyVoice = before?.length === now.length && before.join() !== now.join();
          if (c.surface && c.second && !disagreed.current.has(c.id)) {
            disagreed.current.add(c.id);
            navigator.vibrate?.(60);
          }
          setClaims((prev) => ({ ...prev, [c.id]: c }));
          if (c.surface && !onlyVoice) setDismissed((d) => (d.has(c.id) ? new Set([...d].filter((x) => x !== c.id)) : d));
          return;
        }
        case "focus":
          clearTimeout(askTimer.current);
          clearTimeout(answerTimer.current);
          setAsking(false);
          setAnswer(msg.message);
          answerTimer.current = setTimeout(() => setAnswer(undefined), 8_000);
          return;
        case "notice":
          notify(msg.level, msg.text);
          return;
        case "detector_state":
          setDetecting(msg.busy);
          return;
        case "brief":
          setBriefInUse(msg.brief);
          return;
        case "wrap_up":
          recibir(msg);
          return;
      }
    };
    const onStatus = (connected: boolean, resumed?: boolean) => {
      setServer(connected ? "open" : "lost");
      if (!connected) {
        setPendingDeep(undefined);
        setDetecting(false);
        setAsking(false);
        cortar();
        return;
      }
      if (resumed) return;
      // A fresh process or an expired session can no longer finish the old checks.
      const en = localeRef.current === "en";
      setClaims((prev) =>
        Object.fromEntries(
          Object.entries(prev).map(([id, c]) => [
            id,
            c.status === "checking" || c.status === "candidate"
              ? { ...c, status: "error", note: en ? "Connection dropped before this could be checked." : "Se cortó la conexión antes de comprobarlo." }
              : c.completing
                ? { ...c, completing: undefined, note: en ? "Connection dropped before the second check." : "Se cortó la conexión antes de la segunda comprobación." }
                : c.deep?.status === "running"
                  ? { ...c, deep: { status: "error", note: en ? "Connection dropped. The verdict stays." : "Se cortó la conexión. Se mantiene el veredicto." } }
                  : c,
          ]),
        ),
      );
      setLost((prev) => new Set([...prev, ...knownIds.current]));
    };
    const l = new ServerLink(
      onServer,
      () => l.send({ type: "hello", mode: modeRef.current, locale: localeRef.current }),
      onStatus,
      () => rejectInvite.current(),
      () => localeRef.current,
    );
    link.current = l;
    return () => l.close();
  }, [notify, recibir, cortar]);

  const rejectInvite = useRef(() => {});
  rejectInvite.current = () => {
    link.current?.close();
    setServer("opening");
    setInvite(storedCode() ? "invalid" : "needed");
  };

  useEffect(() => link.current?.send({ type: "set_mode", mode }), [mode]);
  useEffect(() => link.current?.send({ type: "set_locale", locale }), [locale]);

  const sendText = useCallback((msg: Extract<ClientMsg, { type: "transcript" | "text_input" }>) => {
    const now = Date.now();
    sentAt.current.set(msg.seq, now);
    span.current = { from: span.current?.from ?? now, to: now };
    link.current?.send(msg);
  }, []);

  const heard = useCallback(
    (kind: "final" | "interim", text: string, speaker?: Speaker, speechEnd?: number) => {
      const s = ++seq.current;
      const speechAgoMs = speechEnd === undefined ? undefined : Math.max(0, Math.round(Date.now() - speechEnd));
      sendText({ type: "transcript", kind, text, seq: s, ...(speaker && { speaker }), ...(speechAgoMs !== undefined && { speechAgoMs }) });
      if (kind === "final") setLines((f) => [...f, { seq: s, text, speaker }].slice(-80));
    },
    [sendText],
  );

  const typed = useCallback(
    (text: string) => {
      const s = ++seq.current;
      sendText({ type: "text_input", text, seq: s });
      setLines((f) => [...f, { seq: s, text: `⌨ ${text}` }].slice(-80));
    },
    [sendText],
  );

  const ask = useCallback(() => {
    setAsking(true);
    setAnswer(undefined);
    link.current?.send({ type: "check_recent", windowMs: BUTTON_WINDOW_MS });
    clearTimeout(askTimer.current);
    askTimer.current = setTimeout(() => setAsking(false), 15_000);
  }, []);

  const check = useCallback((claimId: string) => link.current?.send({ type: "check_claim", claimId }), []);
  // The server runs one deep check at a time. Cover the gap before it sends the running card.
  const deepBusy = pendingDeep !== undefined || all.some((c) => c.deep?.status === "running");
  const canDeepen = (c: Claim) =>
    !!config?.deep && server === "open" && !lost.has(c.id) && !deepBusy && canDeepenClaim(c);
  const deepen = (claimId: string) => {
    const c = claims[claimId];
    if (!c || !canDeepen(c)) return;
    setPendingDeep(claimId);
    link.current?.send({ type: "check_deep", claimId });
  };
  useEffect(() => {
    if (!pendingDeep) return;
    // A rate limit can return just a notice, and repeated notices are suppressed for five seconds.
    const timer = setTimeout(() => setPendingDeep(undefined), 5_000);
    return () => clearTimeout(timer);
  }, [pendingDeep]);
  const setBrief = useCallback((next: SessionBrief | null) => link.current?.send({ type: "set_brief", brief: next }), []);
  /** Off the screen, and the server stops whatever it was still checking for it. */
  const dismiss = useCallback((id: string) => {
    setDismissed((d) => new Set(d).add(id));
    link.current?.send({ type: "dismiss_claim", claimId: id });
  }, []);
  const enter = useCallback((code: string) => {
    setInvite("checking");
    link.current?.enter(code);
  }, []);

  /** Forget the session, here and on the server. */
  const reset = useCallback(() => {
    sessionFrom.current = seq.current;
    link.current?.send({ type: "reset" });
    sentAt.current.clear();
    doneAt.current.clear();
    span.current = undefined;
    voices.current.clear();
    disagreed.current.clear();
    setBriefInUse(null);
    setClaims({});
    setPendingDeep(undefined);
    setLost(new Set());
    setDismissed(new Set());
    setLines([]);
    setAnswer(undefined);
    vaciar();
  }, [vaciar]);

  const vocabulary = useMemo(() => briefVocabulary(brief), [brief]);
  /** Most recent verdict first. */
  const verdicts = useMemo(
    () =>
      all
        .filter((c) => c.status === "done")
        .sort((a, b) => (doneAt.current.get(b.id) ?? 0) - (doneAt.current.get(a.id) ?? 0)),
    [all],
  );
  const latencyOf = useCallback((c: Claim) => {
    const from = sentAt.current.get(c.segSeq);
    const to = doneAt.current.get(c.id);
    return from && to ? to - from : undefined;
  }, []);

  return {
    server, invite, config, notices, detecting, asking, answer, lines,
    all,
    verdicts,
    cards: all.filter((c) => c.surface && !dismissed.has(c.id)),
    /** What goes straight to «Antes», without having been the big card. */
    quiet: all.filter((c) => isQuiet(c) && !dismissed.has(c.id)),
    checking: all.filter((c) => c.status === "checking").length,
    canCheck: (c: Claim) =>
      server === "open" && !lost.has(c.id) && (c.status === "candidate" || c.status === "error" || c.status === "skipped"),
    canDeepen,
    topics: temas, ground: encuentro, wrapUp: pedir,
    brief, vocabulary, setBrief, span: span.current,
    latencyOf, notify, heard, typed, ask, check, deepen, dismiss, enter, reset,
    rejectInvite: useCallback(() => rejectInvite.current(), []),
  };
}

export type FactCheck = ReturnType<typeof useFactCheck>;
