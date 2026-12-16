import { randomUUID } from "node:crypto";
import type { Claim, ClaimHold, ClientMsg, Mode, ServerMsg, SessionBrief, Speaker } from "@fcl/shared";
import { cleanBrief, guessedParticipant } from "./brief.ts";
import { config, publicConfig } from "./config.ts";
import { detectClaims, stripInjectedDate, type DetectedClaim, type DetectInput } from "./detector.ts";
import { ECHO_WINDOW_MS, EchoFilter, sameEchoedClaim, without, type Range } from "./echo.ts";
import { errorMessage, isOutOfCredit, OUT_OF_CREDIT_TEXT } from "./gemini.ts";
import {
  completedInterimText,
  conflictingDetails,
  correctedQuote,
  couldBeSameClaim,
  coveringClaim,
  isNearRepeat,
  isSameClaim,
  normalize,
  oppositeQuotes,
  sameUtterance,
  scannedPrefixEnd,
  textAroundQuote,
} from "./text.ts";
import { verify } from "./verify/index.ts";

interface Segment {
  seq: number;
  text: string;
  /** Missing in in-person mode. */
  speaker?: Speaker;
  /** Sentences of "yo" that are the call heard by the microphone: nobody said them, so nothing reads them. */
  echo: Range[];
  /** Server time the segment arrived. */
  at: number;
  /** Characters at the start of the text already scanned as interim text: context now, not new text. */
  scanned: number;
}

/**
 * One transcription: the only one of in-person mode (no speaker), or one of the two of call mode. What is being said,
 * and how far it has been read, belongs to each; claims, budgets and limits belong to the session.
 */
interface Track {
  readonly speaker?: Speaker;
  interim?: { text: string; seq: number; at: number };
  interimTimer?: NodeJS.Timeout;
  lastScannedSeq: number;
  lastSpeculativeText: string;
  lastSpeculativeAt: number;
  /** Interim text being scanned right now, if any. */
  speculativeInFlight: string;
  /** Asked for the detector and not read yet. */
  wanted: boolean;
  /** Order of its last detector call, so that neither speaker keeps the detector from the other. */
  lastTurn: number;
  timeouts: number;
}

/** What a track has for the detector. */
interface Work {
  track: Track;
  fresh: Segment[];
  interim?: { text: string; seq: number; at: number };
  scannedUpTo: number;
  freshText: string;
  alreadyScanned: string;
  interimPrefix: string;
}

interface DetectMeta {
  speaker?: Speaker;
  trigger: Claim["trigger"];
  segSeq: number;
  speculative: boolean;
  queueMs: number;
  detectMs: number;
}

const SPEAKER_NAME: Record<Speaker, string> = { yo: "YO", llamada: "LLAMADA" };

/** A line of a call with who says it; the plain text in in-person mode. */
function speakerLine(speaker: Speaker | undefined, text: string): string {
  return speaker && text ? `${SPEAKER_NAME[speaker]}: ${text}` : text;
}

/** What the session calls out to. Replaced in tests and offline replays. */
export interface SessionDeps {
  detect: typeof detectClaims;
  verify: typeof verify;
}

export interface SessionOptions {
  /**
   * The day the conversation took place (YYYY-MM-DD), for the detector and the verifier. Offline replays pass the
   * broadcast date; a live session leaves it out and uses the current date at each call.
   */
  today?: string;
}

const DEDUPE_WINDOW_MS = 15 * 60_000;
const MAX_PARALLEL_VERIFY = 5;
/** Most checks the budget can save up. Never below the per-minute rate. */
const verifyCapacity = () => Math.max(config.verifyBurst, config.maxVerifyPerMin);
/** A model call that never answers must not stall the session: detection waits for one call at a time. */
const DETECT_TIMEOUT_MS = 30_000;
const VERIFY_TIMEOUT_MS = 45_000;
const MAX_SEGMENTS = 400;
/** Claims listed to the detector so it can say which one a sentence repeats. */
const LISTED_CLAIMS = 25;
const MAX_REPEATS = 5;
/** An idea in other words is the same card only this soon after it was last said. */
const NEAR_REPEAT_MS = 30_000;

const HOLD_NOTE: Record<ClaimHold, string> = {
  obviedad: "Parece algo que nadie pone en duda: no se comprueba sola. Pulsa Comprobar si quieres verificarla.",
  biografia: "Parece un dato biográfico de relleno: no se comprueba sola. Pulsa Comprobar si quieres verificarla.",
  identidad: "No está claro de quién se habla, y sin eso no se puede comprobar bien. Pulsa Comprobar si quieres intentarlo.",
};

class Timeout extends Error {
  override name = "TimeoutError";
}

/** Runs a call with its own deadline on top of the session's abort signal; on timeout it rejects and aborts the call. */
async function withDeadline<T>(ms: number, outer: AbortSignal, call: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const ctl = new AbortController();
  const onAbort = () => ctl.abort(outer.reason);
  outer.addEventListener("abort", onAbort, { once: true });
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      const err = new Timeout(`sin respuesta en ${ms / 1000} s`);
      ctl.abort(err);
      reject(err);
    }, ms);
  });
  try {
    return await Promise.race([call(ctl.signal), deadline]);
  } finally {
    clearTimeout(timer);
    outer.removeEventListener("abort", onAbort);
  }
}

/**
 * One listening session (one WebSocket). Holds the transcript in memory only, schedules the detector,
 * deduplicates claims, rate-limits verifications and decides what interrupts the table.
 */
export class Session {
  private mode: Mode = "radar";
  private segments: Segment[] = [];
  private tracks = new Map<Speaker | undefined, Track>();
  private echo = new EchoFilter();
  /** What the user wrote about this conversation. Only here, and gone with a reset. */
  private brief?: SessionBrief;
  /** Claims first heard as an echo. Their words are the call's, whatever the microphone made of them. */
  private readonly echoed = new WeakSet<Claim>();
  private detecting = false;
  private detectTurn = 0;
  private detectorCooldownUntil = 0;
  private outOfCreditNoticed = false;
  private claims = new Map<string, Claim>();
  private readonly verificationContext = new WeakMap<Claim, string>();
  private sessionCapNoticed = false;
  /** Automatic-check budget: refills at maxVerifyPerMin a minute and saves up to verifyBurst for bursts. */
  private verifyTokens = verifyCapacity();
  private verifyTokensAt = Date.now();
  private verifyTotal = 0;
  private verifying = 0;
  private verifyQueue: Claim[] = [];
  private verifyBacklog: Claim[] = [];
  /** When each claim joined the backlog. Its wait counts from here, not from when it was first heard with a low score. */
  private readonly queuedAt = new WeakMap<Claim, number>();
  private backlogTimer: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly abort = new AbortController();

  constructor(
    private readonly send: (msg: ServerMsg) => void,
    private readonly deps: SessionDeps = { detect: detectClaims, verify },
    private readonly options: SessionOptions = {},
  ) {}

  /** The session's date: the one given, or today's (read at each call, so a live session can cross midnight). */
  private today(): string {
    return this.options.today ?? new Date().toISOString().slice(0, 10);
  }

  /** Calls the detector with the session's date and takes out a date the model wrote into a claim but nobody said. */
  private async detect(input: DetectInput, signal: AbortSignal): Promise<DetectedClaim[]> {
    const today = this.today();
    const { brief } = this;
    const found = await this.deps.detect({ ...input, today, ...(brief && { brief }) }, signal);
    const heard = [input.context, input.fresh, input.following].filter(Boolean).join(" ");
    return found.map((d) => {
      const claim = stripInjectedDate(d.claim, `${heard} ${d.quote}`, today);
      // Somebody introduced at the start can be named later, so the whole conversation counts as heard.
      const everything = () => [heard, d.quote, ...this.segments.map((s) => s.text)].join(" ");
      const guessed = brief && guessedParticipant(claim, everything(), brief, input.speaker);
      if (claim === d.claim && !guessed) return d;
      return { ...d, claim, ...(guessed && { hold: "identidad" as const }) };
    });
  }

  handle(msg: ClientMsg): void {
    switch (msg.type) {
      case "hello":
      case "set_mode":
        this.mode = msg.mode;
        if (msg.type === "hello") this.send({ type: "ready", config: publicConfig(), mode: this.mode });
        return;
      case "transcript":
        if (msg.kind === "final") this.onFinal(this.track(msg.speaker), msg.seq, msg.text);
        else this.onInterim(this.track(msg.speaker), msg.seq, msg.text);
        return;
      case "text_input":
        this.onFinal(this.track(undefined), msg.seq, msg.text);
        return;
      case "check_recent":
        void this.checkRecent(msg.windowMs);
        return;
      case "check_claim":
        this.checkClaim(msg.claimId);
        return;
      case "set_brief":
        this.brief = cleanBrief(msg.brief);
        this.send({ type: "brief", brief: this.brief ?? null });
        return;
      case "reset":
        this.segments = [];
        if (this.brief) this.send({ type: "brief", brief: null });
        this.brief = undefined;
        for (const t of this.tracks.values()) clearTimeout(t.interimTimer);
        // A detector call still running belongs to a track that is no longer here: its answer is dropped.
        this.tracks.clear();
        this.echo = new EchoFilter();
        this.claims.clear();
        this.verifyBacklog = [];
        return;
    }
  }

  close(): void {
    this.closed = true;
    for (const t of this.tracks.values()) clearTimeout(t.interimTimer);
    clearTimeout(this.backlogTimer);
    this.abort.abort();
  }

  // ---------------------------------------------------------------- transcript

  private track(from: Speaker | undefined): Track {
    // The value comes from the network: anything else is the in-person mode.
    const speaker = from === "yo" || from === "llamada" ? from : undefined;
    let track = this.tracks.get(speaker);
    if (!track) {
      track = { speaker, lastScannedSeq: -1, lastSpeculativeText: "", lastSpeculativeAt: 0, speculativeInFlight: "",
        wanted: false, lastTurn: 0, timeouts: 0 };
      this.tracks.set(speaker, track);
    }
    return track;
  }

  private lastSegment(track: Track): Segment | undefined {
    return this.segments.findLast((s) => s.speaker === track.speaker);
  }

  private onFinal(track: Track, seq: number, text: string): void {
    const clean = text.trim();
    if (!clean) return;
    this.hear(track, "final", clean);
    // A long utterance was already scanned sentence by sentence as interim text: only the rest is new.
    const scannedText = track.speculativeInFlight || track.lastSpeculativeText;
    const end = scannedText ? scannedPrefixEnd(clean, scannedText) : 0;
    // A matching tail does not mean earlier names, numbers or negations survived a revision.
    let scanned = end && !conflictingDetails(scannedText, clean.slice(0, end)) ? end : 0;
    const previous = this.lastSegment(track)?.seq ?? -1;
    for (const c of this.claims.values()) {
      if (c.speaker !== track.speaker || !c.speculative || c.segSeq <= previous || c.segSeq >= seq || !correctedQuote(c.quote, clean)) continue;
      scanned = 0;
      // Keep the withdrawn row for an explicit check, but detach any in-flight verdict.
      this.verifyBacklog = this.verifyBacklog.filter((x) => x !== c);
      this.verifyQueue = this.verifyQueue.filter((x) => x !== c);
      const skipped: Claim = { ...c, status: "skipped", surface: false, sources: [], label: undefined,
        summary: undefined, explanation: undefined, consensus: undefined, verifier: undefined,
        note: "La transcripción definitiva corrigió esta frase." };
      this.claims.set(c.id, skipped);
      this.verificationContext.set(skipped, this.verificationContext.get(c) ?? c.quote);
      this.emit(skipped);
    }
    this.segments.push({ seq, text: clean, speaker: track.speaker, echo: [], at: Date.now(), scanned });
    if (this.segments.length > MAX_SEGMENTS) this.segments.splice(0, this.segments.length - MAX_SEGMENTS);
    // The final for this utterance replaces the interim hypothesis.
    track.interim = undefined;
    track.lastSpeculativeText = "";
    clearTimeout(track.interimTimer);
    this.requestDetect(track);
  }

  /**
   * Scans interim text in real time while the speaker is still talking:
   * - Immediately every 45 new chars, throttled to 900 ms so continuous speech never starves detection.
   * - Or after a short pause (350 ms) once at least 25 new chars arrived.
   */
  private onInterim(track: Track, seq: number, text: string): void {
    const clean = text.trim();
    track.interim = clean ? { text: clean, seq, at: Date.now() } : undefined;
    clearTimeout(track.interimTimer);
    if (!clean) return;
    this.hear(track, "interim", clean);

    const delta = clean.startsWith(track.lastSpeculativeText)
      ? clean.length - track.lastSpeculativeText.length
      : clean.length;
    const now = Date.now();

    if (delta >= 45 && now - track.lastSpeculativeAt >= 900) {
      track.lastSpeculativeAt = now;
      this.requestDetect(track);
      return;
    }

    const pauseMs = Math.min(config.interimStableMs, 350);
    track.interimTimer = setTimeout(() => {
      if (!track.interim || track.interim.text !== clean) return;
      if (delta < 25) return;
      track.lastSpeculativeAt = Date.now();
      this.requestDetect(track);
    }, pauseMs);
  }

  /** Keeps what each side of a call is saying, and gives back to the call what the microphone only echoed. */
  private hear(track: Track, kind: "final" | "interim", text: string): void {
    if (!track.speaker) return;
    this.echo.hear(track.speaker, kind, text);
    if (track.speaker !== "llamada") return;
    const since = Date.now() - ECHO_WINDOW_MS;
    const echoed = (x: { quote: string; speaker?: Speaker }, at: number) =>
      x.speaker === "yo" && at >= since && this.echo.isEcho(x.quote, true);
    for (const c of this.activeClaims()) {
      const own = echoed(c, c.createdAt);
      if (own) {
        c.speaker = "llamada";
        this.echoed.add(c);
      }
      const repeats = c.repeats?.map((r) => echoed(r, r.at) ? { ...r, speaker: "llamada" as const } : r);
      const changed = repeats?.some((r, i) => r !== c.repeats![i]);
      if (changed) c.repeats = repeats;
      if (own || changed) this.emit(c);
    }
  }

  private echoesIn(speaker: Speaker | undefined, text: string): Range[] {
    return speaker === "yo" ? this.echo.echoes(text) : [];
  }

  /** The call's text can arrive after the microphone's, so recent segments are looked at again before they are read. */
  private markEchoes(): void {
    const now = Date.now();
    for (const s of this.segments) {
      if (s.speaker !== "yo" || now - s.at > config.contextMs) continue;
      const found = this.echoesIn(s.speaker, s.text);
      s.echo = [...found, ...s.echo.filter((old) => !found.some((r) => r.start === old.start))].sort((a, b) => a.start - b.start);
    }
  }

  private recentText(track: Track, windowMs: number, opts: { uptoSeq?: number; includeInterim?: boolean } = {}): string {
    const since = Date.now() - windowMs;
    const parts = this.segments
      .filter((s) => s.speaker === track.speaker && s.at >= since && (opts.uptoSeq === undefined || s.seq <= opts.uptoSeq))
      .map((s) => without(s.text, s.echo));
    const interim = opts.includeInterim ? track.interim?.text : undefined;
    if (interim) parts.push(without(interim, this.echoesIn(track.speaker, interim)));
    return parts.filter(Boolean).join(" ");
  }

  /**
   * The call so far with who said what, for resolving references: everything before `uptoSeq` except the segments about
   * to be read, plus what the other side is saying right now.
   */
  private conversation(windowMs: number, track: Track, uptoSeq = Infinity, reading: Segment[] = []): string {
    const since = Date.now() - windowMs;
    const lines = this.segments
      .filter((s) => s.at >= since && s.seq < uptoSeq && !reading.includes(s))
      .map((s) => speakerLine(s.speaker, without(s.text, s.echo)));
    for (const other of this.tracks.values()) {
      if (other === track || !other.interim) continue;
      const { text } = other.interim;
      lines.push(speakerLine(other.speaker, without(text, this.echoesIn(other.speaker, text)).slice(-1200)));
    }
    return lines.filter(Boolean).join("\n");
  }

  // ---------------------------------------------------------------- detection

  private requestDetect(track: Track): void {
    track.wanted = true;
    if (!this.detecting) void this.runDetect();
  }

  /** The text of a track the detector has not read, if any. */
  private workOf(track: Track): Work | undefined {
    const fresh = this.segments.filter((s) => s.speaker === track.speaker && s.seq > track.lastScannedSeq);
    const completeText = track.interim ? completedInterimText(track.interim.text) : "";
    const interim = track.interim && completeText && completeText !== track.lastSpeculativeText
      ? { ...track.interim, text: completeText }
      : undefined;
    if (fresh.length === 0 && !interim) return undefined;

    const scannedUpTo = fresh.at(-1)?.seq ?? track.lastScannedSeq;
    // Live transcription can keep appending to one utterance for minutes.
    // Scan its new sentences and retain the preceding ones for references.
    const prefix = interim?.text.startsWith(track.lastSpeculativeText) ? track.lastSpeculativeText.length : 0;
    const echo = interim ? this.echoesIn(track.speaker, interim.text) : [];
    const freshText = [
      ...fresh.map((s) => without(s.text, s.echo, s.scanned).trim()),
      ...(interim ? [without(interim.text, echo, prefix)] : []),
    ].filter(Boolean).join(" ");
    if (!freshText.trim()) {
      // Everything new had already been scanned as interim text, or was only an echo.
      track.lastScannedSeq = scannedUpTo;
      if (interim) track.lastSpeculativeText = interim.text;
      return undefined;
    }
    return {
      track, fresh, interim, scannedUpTo, freshText,
      alreadyScanned: fresh.map((s) => without(s.text, s.echo, 0, s.scanned)).join(" ").trim(),
      interimPrefix: interim ? without(interim.text, echo, 0, prefix) : "",
    };
  }

  /** The next track to read: the one that has waited longest since its last turn. */
  private nextWork(): Work | undefined {
    this.markEchoes();
    for (const track of [...this.tracks.values()].sort((a, b) => a.lastTurn - b.lastTurn)) {
      // A final left unread by a failed call is read as soon as anybody speaks.
      if (!track.wanted && (this.lastSegment(track)?.seq ?? -1) <= track.lastScannedSeq) continue;
      track.wanted = false;
      const work = this.workOf(track);
      if (work) return work;
    }
    return undefined;
  }

  private async runDetect(): Promise<void> {
    if (this.closed) return;
    const wait = this.detectorCooldownUntil - Date.now();
    if (wait > 0) {
      this.detecting = true;
      setTimeout(() => {
        this.detecting = false;
        void this.runDetect();
      }, wait);
      return;
    }

    const work = this.nextWork();
    if (!work) return;
    const { track, fresh, interim, scannedUpTo, freshText, alreadyScanned, interimPrefix } = work;
    // Only mark the detector busy when a call will actually reach the finally block.
    this.detecting = true;
    track.lastTurn = ++this.detectTurn;
    this.send({ type: "detector_state", busy: true });
    const segSeq = interim?.seq ?? scannedUpTo;
    const { speaker } = track;
    const context = speaker
      ? [
          this.conversation(config.contextMs, track, segSeq, fresh),
          speakerLine(speaker, [alreadyScanned.slice(-1200), interimPrefix.slice(-1200)].filter(Boolean).join(" ")),
        ].filter(Boolean).join("\n")
      : [
          this.recentText(track, config.contextMs, { uptoSeq: track.lastScannedSeq }),
          alreadyScanned.slice(-1200),
          interimPrefix.slice(-1200),
        ].filter(Boolean).join(" ");
    // Every claim kept so far, queued ones included, so a repetition is recognized instead of checked twice.
    const listed = this.activeClaims().slice(-LISTED_CLAIMS);
    const checkedClaims = listed.map((claim) => claim.claim);
    const following = interim ? track.interim?.text.slice(interim.text.length, interim.text.length + 300) : undefined;
    const triggerAt = Math.min(...fresh.map((s) => s.at), interim?.at ?? Infinity);
    const speculative = fresh.length === 0 && !!interim;

    const t0 = Date.now();
    const finalsBefore = this.lastSegment(track)?.seq;
    track.speculativeInFlight = interim?.text ?? "";
    try {
      const found = await withDeadline(DETECT_TIMEOUT_MS, this.abort.signal, (signal) =>
        this.detect({ context, fresh: freshText, following, checkedClaims, ...(speaker && { speaker }) }, signal),
      );
      const detectMs = Date.now() - t0;
      this.outOfCreditNoticed = false;
      track.timeouts = 0;
      track.lastScannedSeq = scannedUpTo;
      // If the utterance ended meanwhile, its final already took this text as scanned.
      if (interim && this.lastSegment(track)?.seq === finalsBefore) track.lastSpeculativeText = interim.text;
      // The session was reset while the detector was reading.
      if (this.tracks.get(speaker) !== track) found.length = 0;
      // Comparisons get the first free slots and any remaining automatic quota.
      found.sort((a, b) => Number(b.kind === "cifra") - Number(a.kind === "cifra") || b.score - a.score);
      const transcript = [context.slice(-300), speakerLine(speaker, freshText), following].filter(Boolean).join(" ");
      const arrived = interim ? this.segments.find((s) => s.speaker === speaker && s.seq > interim.seq) : undefined;
      for (const d of found) {
        if (arrived && interim && normalize(interim.text).includes(normalize(d.quote)) && correctedQuote(d.quote, arrived.text)) {
          arrived.scanned = 0;
          continue;
        }
        const meta: DetectMeta = { speaker, trigger: "auto", segSeq, speculative, queueMs: t0 - triggerAt, detectMs };
        const repeated = d.repeatOf ? listed[d.repeatOf - 1] : undefined;
        const evidenceContext = textAroundQuote(transcript, d.quote, context.slice(-300).length);
        this.addClaim(d, meta, evidenceContext, repeated);
      }
    } catch (err) {
      if (this.closed) return;
      // A final that arrived meanwhile took this interim text as scanned; it was not, so read the final whole.
      for (const s of this.segments) if (s.speaker === speaker && (finalsBefore === undefined || s.seq > finalsBefore)) s.scanned = 0;
      const msg = errorMessage(err);
      if (err instanceof Timeout) {
        // The call never answered. Try the same text once more, then move on so the session keeps listening.
        if (++track.timeouts === 1) track.wanted = true;
        else {
          track.timeouts = 0;
          track.lastScannedSeq = scannedUpTo;
          this.send({ type: "notice", level: "warn", text: "El detector no respondió a tiempo; sigo con lo siguiente." });
        }
      } else if (isOutOfCredit(msg)) {
        // Not a rate limit: nothing works until the balance is topped up. Say so once and retry rarely.
        this.detectorCooldownUntil = Date.now() + 60_000;
        if (!this.outOfCreditNoticed) this.send({ type: "notice", level: "error", text: OUT_OF_CREDIT_TEXT });
        this.outOfCreditNoticed = true;
      } else if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        this.detectorCooldownUntil = Date.now() + 15_000;
        this.send({ type: "notice", level: "warn", text: "Límite de peticiones del detector alcanzado; pauso 15 s." });
      } else {
        track.lastScannedSeq = scannedUpTo; // don't retry the same text forever
        this.send({ type: "notice", level: "error", text: `Detector: ${msg.slice(0, 200)}` });
      }
    } finally {
      this.detecting = false;
      track.speculativeInFlight = "";
      this.send({ type: "detector_state", busy: false });
    }
    if ([...this.tracks.values()].some((t) => t.wanted)) void this.runDetect();
  }

  private activeClaims(): Claim[] {
    return [...this.claims.values()].filter((c) => c.status !== "skipped");
  }

  /** Creates (or ignores, if duplicate) a claim and verifies it when the mode allows. */
  private addClaim(d: DetectedClaim, meta: DetectMeta, evidenceContext: string, hint?: Claim): Claim | undefined {
    if (d.score < config.buttonThreshold) return undefined;

    const now = Date.now();
    const echoed = meta.speaker === "yo" && this.echo.isEcho(d.quote, true);
    const speaker = echoed ? "llamada" : meta.speaker;
    const quote = normalize(d.quote);
    const claimText = normalize(d.claim);
    const recent = this.activeClaims().filter((c) => now - c.createdAt < DEDUPE_WINDOW_MS);
    const matches = (c: Claim) => {
      if (normalize(c.claim) === claimText) return !oppositeQuotes(c.quote, d.quote);
      if (conflictingDetails(c.quote, d.quote)) return false;
      // Both transcriptions of one sound must not make two claims.
      if (c.speaker === speaker && (echoed || this.echoed.has(c)) && sameEchoedClaim(c, d)) return true;
      const sameQuote = quote.length >= 24 && quote === normalize(c.quote);
      const compare = c === hint ? couldBeSameClaim : isSameClaim;
      if (compare(c.claim, d.claim, sameQuote)) return true;
      const lastSaid = c.repeats?.at(-1)?.at ?? c.createdAt;
      return now - lastSaid <= NEAR_REPEAT_MS && isNearRepeat(c.claim, d.claim);
    };
    const dup = hint && recent.includes(hint) && matches(hint) ? hint : recent.find(matches);
    // An identical rewrite rejected for an opposite quote cannot qualify as a partial match.
    const covering = dup ?? (meta.trigger === "button" ? undefined :
      coveringClaim(d.claim, d.quote, recent.filter((c) => normalize(c.claim) !== claimText)));
    if (covering) {
      // The card was waiting because of its wording ("votó en contra…", nobody knew who): check the one that can be checked.
      if (covering === dup && covering.hold && this.shouldVerify(d, meta.trigger)) {
        Object.assign(covering, { claim: d.claim, quote: d.quote, kind: d.kind, about: d.about });
        this.verificationContext.set(covering, evidenceContext);
      }
      this.noteRepeat(covering, d, { ...meta, speaker });
      return covering;
    }

    const claim: Claim = {
      id: randomUUID(),
      claim: d.claim,
      quote: d.quote,
      score: d.score,
      kind: d.kind,
      ...(speaker && { speaker }),
      ...(d.about && { about: d.about }),
      status: "candidate",
      sources: [],
      trigger: meta.trigger,
      surface: false,
      segSeq: meta.segSeq,
      speculative: meta.speculative,
      timings: { queueMs: Math.max(0, meta.queueMs), detectMs: meta.detectMs },
      createdAt: now,
    };
    this.claims.set(claim.id, claim);
    if (echoed) this.echoed.add(claim);
    this.verificationContext.set(claim, evidenceContext);

    if (this.shouldVerify(d, meta.trigger)) this.enqueueVerify(claim);
    else {
      if (d.hold) claim.hold = d.hold;
      claim.note ??= this.mode === "manual"
        ? "Modo manual: pulsa Comprobar para verificarla."
        : d.hold ? HOLD_NOTE[d.hold]
        : d.housekeeping
          ? "Parece organización del programa; pulsa Comprobar si quieres verificarla."
          : "Confianza media: en reserva para ahorrar cuota. Pulsa Comprobar si quieres verificarla.";
      this.emit(claim);
    }
    return claim;
  }

  private shouldVerify(d: DetectedClaim, trigger: Claim["trigger"]): boolean {
    if (trigger === "button") return true;
    if (d.hold) return false;
    const threshold = d.kind === "cifra" || d.kind === "ley" ? config.buttonThreshold : config.detectThreshold;
    return d.score >= threshold && this.mode !== "manual";
  }

  /**
   * The same claim was said again. A re-scan of the same words changes nothing; a later repetition in other words is
   * noted on the card, which keeps its verdict and is not checked again. In a call, the other side saying it is a
   * repetition even in the same words (an echo arrives here as the call's, so it is a re-scan). A candidate that now passes is checked.
   */
  private noteRepeat(claim: Claim, d: DetectedClaim, meta: DetectMeta): void {
    const { speaker } = meta;
    const heard = [claim, ...(claim.repeats ?? [])].filter((h) => h.speaker === speaker);
    const isNew = !heard.some((h) => sameUtterance(h.quote, d.quote));
    if (isNew && (claim.repeats?.length ?? 0) < MAX_REPEATS) {
      claim.repeats = [...(claim.repeats ?? []), { quote: d.quote, segSeq: meta.segSeq, at: Date.now(), ...(speaker && { speaker }) }];
    }
    const waiting = this.verifyBacklog.includes(claim);
    if (claim.status === "candidate" && (!waiting || meta.trigger === "button") && this.shouldVerify(d, meta.trigger)) {
      claim.trigger = meta.trigger;
      claim.score = Math.max(claim.score, d.score);
      this.enqueueVerify(claim);
    } else if (isNew) this.emit(claim);
  }

  // ---------------------------------------------------------------- verification

  private enqueueVerify(claim: Claim): void {
    claim.hold = undefined;
    if (claim.trigger === "button") {
      // Someone is waiting for it: no budget applies.
      this.verifyBacklog = this.verifyBacklog.filter((c) => c !== claim);
      this.startVerify(claim);
      return;
    }
    // Automatic checks share the per-minute budget: this claim and the waiting ones compete for it, best first.
    if (!this.verifyBacklog.includes(claim)) {
      this.verifyBacklog.push(claim);
      this.queuedAt.set(claim, Date.now());
    }
    this.drainBacklog();
    if (this.verifyBacklog.includes(claim)) {
      claim.status = "candidate";
      claim.note = "En cola: esperando turno de comprobación.";
      this.emit(claim);
    }
  }

  /**
   * Starts the best waiting claims while the budget has checks left: all of them, not one per timer, so a burst
   * drains as fast as the budget allows. Claims that waited too long are dropped; the rest wait for the next check
   * to refill.
   */
  private drainBacklog(): void {
    const now = Date.now();
    this.refillVerifyTokens(now);
    const stale = this.verifyBacklog.filter((c) => now - (this.queuedAt.get(c) ?? c.createdAt) > config.verifyBacklogMs);
    for (const c of stale) {
      c.note = "Sin comprobar: llegó tarde por el límite de comprobaciones por minuto. Pulsa el botón para comprobarla.";
      this.emit(c);
    }
    this.verifyBacklog = this.verifyBacklog
      .filter((c) => !stale.includes(c) && c.status === "candidate")
      .sort((a, b) => Number(b.kind === "cifra") - Number(a.kind === "cifra") || b.score - a.score || a.createdAt - b.createdAt);
    while (this.verifyBacklog.length && this.verifyTokens >= 1) {
      const next = this.verifyBacklog.shift()!;
      if (this.verifyTotal >= config.maxVerifyPerSession) {
        next.note = "Sin comprobar: límite de comprobaciones de la sesión. Pulsa el botón para comprobarla.";
        this.emit(next);
        if (!this.sessionCapNoticed) {
          // Otherwise the session just goes quiet and looks broken.
          this.sessionCapNoticed = true;
          this.send({ type: "notice", level: "warn", text: `Límite de ${config.maxVerifyPerSession} comprobaciones automáticas de esta sesión alcanzado. Sigo detectando; el botón sigue comprobando.` });
        }
        continue;
      }
      this.startVerify(next);
    }
    this.scheduleBacklog();
  }

  /**
   * Adds the checks earned since the last refill. A quiet stretch saves up to verifyBurst checks, so the long-run
   * rate stays at maxVerifyPerMin while a burst can briefly go above it.
   */
  private refillVerifyTokens(now: number): void {
    const earned = (Math.max(0, now - this.verifyTokensAt) * config.maxVerifyPerMin) / 60_000;
    this.verifyTokens = Math.min(verifyCapacity(), this.verifyTokens + earned);
    this.verifyTokensAt = now;
  }

  /** Every check spends from the budget. A button press may overdraw it; automatic checks then wait longer. */
  private startVerify(claim: Claim): void {
    this.refillVerifyTokens(Date.now());
    this.verifyTokens -= 1;
    this.verifyTotal++;
    claim.status = "checking";
    claim.note = undefined;
    claim.surface = this.surfaceWhileChecking(claim);
    this.emit(claim);
    this.verifyQueue.push(claim);
    this.pumpVerify();
  }

  /** Wakes the backlog when the budget has refilled one check. */
  private scheduleBacklog(): void {
    if (this.backlogTimer || this.closed || !this.verifyBacklog.length || config.maxVerifyPerMin <= 0) return;
    const wait = Math.max(50, Math.ceil(((1 - this.verifyTokens) * 60_000) / config.maxVerifyPerMin) + 20);
    this.backlogTimer = setTimeout(() => {
      this.backlogTimer = undefined;
      this.drainBacklog();
    }, wait);
  }

  private pumpVerify(): void {
    while (!this.closed && this.verifying < MAX_PARALLEL_VERIFY && this.verifyQueue.length) {
      const claim = this.verifyQueue.shift()!;
      this.verifying++;
      void this.runVerify(claim).finally(() => {
        this.verifying--;
        this.pumpVerify();
      });
    }
  }

  private async runVerify(claim: Claim): Promise<void> {
    const t0 = Date.now();
    try {
      const input = { claim: claim.claim, quote: claim.quote, context: this.verificationContext.get(claim), today: this.today() };
      const r = await withDeadline(VERIFY_TIMEOUT_MS, this.abort.signal, (signal) => this.deps.verify(input, signal));
      if (this.claims.get(claim.id) !== claim) return;
      claim.status = "done";
      claim.label = r.label;
      claim.summary = r.summary;
      claim.explanation = r.explanation;
      claim.consensus = r.consensus;
      claim.sources = r.sources;
      claim.verifier = r.verifier;
      claim.note = r.note;
      if (r.switchedReason) this.send({ type: "notice", level: "warn", text: r.switchedReason });
    } catch (err) {
      if (this.closed || this.claims.get(claim.id) !== claim) return;
      claim.status = "error";
      claim.note = err instanceof Timeout
        ? "La comprobación no respondió a tiempo. Pulsa el botón para reintentarla."
        : errorMessage(err).slice(0, 200);
    }
    claim.timings.verifyMs = Date.now() - t0;
    claim.surface = this.surfaceWhenDone(claim);
    this.emit(claim);
  }

  /** The "Comprobando…" card is big only when someone is waiting for it. */
  private surfaceWhileChecking(claim: Claim): boolean {
    return claim.trigger === "button" || this.mode === "auto";
  }

  /** What deserves interrupting the table. */
  private surfaceWhenDone(claim: Claim): boolean {
    if (claim.trigger === "button") return true;
    if (claim.status !== "done") return false;
    if (this.mode === "auto") return claim.label !== "sin_datos";
    // radar: only what the sources contradict or qualify, and only with sources.
    return claim.label === "contradicho" || claim.label === "en_parte";
  }

  // ---------------------------------------------------------------- button

  private checkClaim(claimId: string): void {
    const claim = this.claims.get(claimId);
    if (!claim || claim.status === "checking" || claim.status === "done") return;
    claim.trigger = "button";
    claim.note = undefined;
    this.enqueueVerify(claim);
  }

  private async checkRecent(windowMs: number): Promise<void> {
    const now = Date.now();
    const recent = this.activeClaims().filter((c) => now - c.createdAt <= windowMs);
    if (recent.length) {
      for (const c of recent) {
        c.trigger = "button";
        if (c.status === "candidate" || c.status === "skipped" || c.status === "error") this.enqueueVerify(c);
        else {
          c.surface = true;
          this.emit(c);
        }
      }
      this.send({ type: "focus", claimIds: recent.map((c) => c.id) });
      return;
    }

    // Nothing detected in the window: ask the detector again, more permissively.
    // In a call each side is read on its own, so every claim comes out with who said it.
    this.markEchoes();
    const said = [...this.tracks.values()]
      .map((track) => ({ track, text: this.recentText(track, windowMs, { includeInterim: true }) }))
      .filter(({ text }) => text.trim());
    if (!said.length) {
      this.send({ type: "focus", claimIds: [], message: "No he oído nada en el último minuto." });
      return;
    }
    const t0 = Date.now();
    try {
      const found = await withDeadline(DETECT_TIMEOUT_MS, this.abort.signal, (signal) =>
        Promise.all(said.map(async ({ track, text }) => {
          const { speaker } = track;
          const input = speaker ? { context: this.conversation(windowMs, track), speaker } : { context: "" };
          const claims = await this.detect({ ...input, fresh: text, forced: true }, signal);
          return claims.map((d) => ({ d, track, text }));
        })),
      );
      const detectMs = Date.now() - t0;
      const made = found
        .flat()
        .sort((a, b) => b.d.score - a.d.score)
        .slice(0, 2)
        .map(({ d, track, text }) =>
          this.addClaim(d, {
            speaker: track.speaker,
            trigger: "button",
            segSeq: this.lastSegment(track)?.seq ?? 0,
            speculative: false,
            queueMs: 0,
            detectMs,
          }, textAroundQuote(text, d.quote)),
        )
        .filter((c): c is Claim => !!c);
      this.send({
        type: "focus",
        claimIds: made.map((c) => c.id),
        message: made.length ? undefined : "En el último minuto solo he oído opiniones, nada que se pueda comprobar.",
      });
    } catch (err) {
      this.send({ type: "notice", level: "error", text: `Detector: ${errorMessage(err).slice(0, 200)}` });
    }
  }

  private emit(claim: Claim): void {
    if (!this.closed) this.send({ type: "claim", claim: { ...claim, timings: { ...claim.timings } } });
  }
}
