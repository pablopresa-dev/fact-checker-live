import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Claim, ClientMsg, Mode, PublicConfig, ServerMsg, Speaker } from "@fcl/shared";
import { ServerLink, storedCode } from "../lib/server";
import type { Notice, ServerStatus, TranscriptLine } from "./model";

const BUTTON_WINDOW_MS = 60_000;

/** Who said a claim and each of its repeats. */
const voicesOf = (c: Claim) => [c, ...(c.repeats ?? [])].map((x) => x.speaker ?? "");

/** Everything that arrives from our server, kept in memory only. */
export function useFactCheck(mode: Mode) {
  const [server, setServer] = useState<ServerStatus>("opening");
  const [invite, setInvite] = useState<"needed" | "invalid" | "checking">();
  const [config, setConfig] = useState<PublicConfig>();
  const [claims, setClaims] = useState<Record<string, Claim>>({});
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  /** Claims from an earlier connection: the server no longer knows them, so it cannot check them again. */
  const [lost, setLost] = useState<Set<string>>(new Set());
  const [lines, setLines] = useState<TranscriptLine[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<string>();

  const link = useRef<ServerLink>(undefined);
  /** Shared by every speaker and never restarted, so a late message from an ended session is recognizable. */
  const seq = useRef(0);
  const sessionFrom = useRef(0);
  const sentAt = useRef(new Map<number, number>());
  const doneAt = useRef(new Map<string, number>());
  const voices = useRef(new Map<string, string[]>());
  const askTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const answerTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const knownIds = useRef<string[]>([]);
  knownIds.current = Object.keys(claims);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const notify = useCallback((level: Notice["level"], text: string) => {
    const id = Date.now() + Math.random();
    setNotices((n) => [...n.filter((x) => x.text !== text), { id, level, text }].slice(-3));
    setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), level === "error" ? 12_000 : 8_000);
  }, []);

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
      }
    };
    const onStatus = (connected: boolean) => {
      setServer(connected ? "open" : "lost");
      if (connected) return;
      // The server forgets the session with the connection: nobody will answer these any more.
      setDetecting(false);
      setAsking(false);
      setClaims((prev) =>
        Object.fromEntries(
          Object.entries(prev).map(([id, c]) => [
            id,
            c.status === "checking" || c.status === "candidate"
              ? { ...c, status: "error", note: "Se cortó la conexión antes de comprobarlo." }
              : c,
          ]),
        ),
      );
      setLost((prev) => new Set([...prev, ...knownIds.current]));
    };
    const l = new ServerLink(
      onServer,
      () => l.send({ type: "hello", mode: modeRef.current }),
      onStatus,
      () => rejectInvite.current(),
    );
    link.current = l;
    return () => l.close();
  }, [notify]);

  const rejectInvite = useRef(() => {});
  rejectInvite.current = () => {
    link.current?.close();
    setServer("opening");
    setInvite(storedCode() ? "invalid" : "needed");
  };

  useEffect(() => link.current?.send({ type: "set_mode", mode }), [mode]);

  const sendText = useCallback((msg: Extract<ClientMsg, { type: "transcript" | "text_input" }>) => {
    sentAt.current.set(msg.seq, Date.now());
    link.current?.send(msg);
  }, []);

  const heard = useCallback(
    (kind: "final" | "interim", text: string, speaker?: Speaker) => {
      const s = ++seq.current;
      sendText({ type: "transcript", kind, text, seq: s, ...(speaker && { speaker }) });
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
  const dismiss = useCallback((id: string) => setDismissed((d) => new Set(d).add(id)), []);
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
    voices.current.clear();
    setClaims({});
    setLost(new Set());
    setDismissed(new Set());
    setLines([]);
    setAnswer(undefined);
  }, []);

  const all = useMemo(() => Object.values(claims).sort((a, b) => b.createdAt - a.createdAt), [claims]);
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
    checking: all.filter((c) => c.status === "checking").length,
    canCheck: (c: Claim) =>
      server === "open" && !lost.has(c.id) && (c.status === "candidate" || c.status === "error" || c.status === "skipped"),
    latencyOf, notify, heard, typed, ask, check, dismiss, enter, reset,
    rejectInvite: useCallback(() => rejectInvite.current(), []),
  };
}

export type FactCheck = ReturnType<typeof useFactCheck>;
