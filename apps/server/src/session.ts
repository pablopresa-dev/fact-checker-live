import { type Budget, dailyNotice, SearchLimit, searchBudget } from "./limits.ts";
import { randomUUID } from "node:crypto";
import type { Claim, ClaimHold, ClientMsg, Label, Mode, ServerMsg, SessionBrief, Speaker, StageTimings, UiLocale, VerdictLane } from "@fcl/shared";
import { cleanBrief, groundClaim, guessedParticipant } from "./brief.ts";
import { config, publicConfig } from "./config.ts";
import { Timeout, withDeadline } from "./deadline.ts";
import { detectClaims, stripInjectedDate, type DetectedClaim, type DetectInput } from "./detector.ts";
import { ECHO_WINDOW_MS, EchoFilter, sameEchoedClaim, without, type Range } from "./echo.ts";
import { errorMessage, logFailure, isOutOfCredit, OUT_OF_CREDIT_EN, OUT_OF_CREDIT_TEXT } from "./gemini.ts";
import {
  addsTopic,
  changesOneFact,
  completedInterimText,
  conflictingDetails,
  contentTokens,
  correctionMarker,
  correctedQuote,
  couldBeSameClaim,
  coveringClaim,
  isNearRepeat,
  isSameClaim,
  normalize,
  openReference,
  oppositeQuotes,
  ruleAndCase,
  sameUtterance,
  scannedPrefixEnd,
  separateTopics,
  statesWithdrawn,
  textAroundQuote,
} from "./text.ts";
import { preferDeep, suggestQuestion, verify, verifyDeep, type VerifyOutcome } from "./verify/index.ts";
import { WrapUp, type WrapUpDeps } from "./wrap-up.ts";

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
  /** The last texts received, to know when a sentence was first complete. Only for measuring. */
  arrivals: Arrival[];
}

interface Arrival {
  text: string;
  at: number;
  /** When the speech of this text ended, if the browser knew it. */
  speechEnd?: number;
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
  /** When the detector call that found it started. Missing when a button started it. */
  detectedFrom?: number;
  track?: Track;
  /** Cards of the claims already taken from the same reading. */
  siblings?: Set<Claim>;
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
  verifyDeep?: typeof verifyDeep;
  wrapUp?: WrapUpDeps;
}

/** How long each stage of a checked card took. No text: it can be logged. */
export interface ClaimTimes extends StageTimings {
  id: string;
  status: "done" | "error";
  label?: Label;
  trigger: Claim["trigger"];
  speculative: boolean;
  /** Whether both lanes reached the same verdict. Missing when only one reached any. */
  agreed?: boolean;
}

export interface SessionOptions {
  budget?: Budget;
  /**
   * The day the conversation took place (YYYY-MM-DD), for the detector and the verifier. Offline replays pass the
   * broadcast date; a live session leaves it out and uses the current date at each call.
   */
  today?: string;
  /** Told once per check, when every lane has ended. */
  onTimes?: (times: ClaimTimes) => void;
}

const DEDUPE_WINDOW_MS = 15 * 60_000;
const MAX_PARALLEL_VERIFY = 5;
/** Most checks the budget can save up. Never below the per-minute rate. */
const verifyCapacity = () => Math.max(config.verifyBurst, config.maxVerifyPerMin);
/** A model call that never answers must not stall the session: detection waits for one call at a time. */
const DETECT_TIMEOUT_MS = 30_000;
const VERIFY_TIMEOUT_MS = 45_000;
/** On top of the deep check's own deadline, for a call that does not obey it. */
const DEEP_MARGIN_MS = 2_000;
const MAX_SEGMENTS = 400;
const MAX_ARRIVALS = 60;
/** A browser clock reading older than this says nothing about the sentence that just arrived. */
const MAX_SPEECH_AGO_MS = 60_000;
/** Claims listed to the detector so it can say which one a sentence repeats. */
const LISTED_CLAIMS = 25;
const MAX_REPEATS = 5;
/** An idea in other words is the same card only this soon after it was last said. */
const NEAR_REPEAT_MS = 30_000;
/** A correction takes back only what was said this soon before. */
const CORRECTION_MS = 60_000;
const WITHDRAWN_EN = "The speaker corrected this right away. We’re checking the correction. Select Check to verify this version too.";
const WITHDRAWN_NOTE = "Quien lo dijo lo rectificó enseguida: se comprueba el dato corregido. Pulsa Comprobar si quieres verificar este también.";

/** What was said, as a claim of its own: the rewrite brought something nobody said. */
function literal(quote: string): string {
  const q = quote.trim().replace(/^[\s,.;:…¿¡«"]+/, "");
  return q.charAt(0).toLocaleUpperCase("es") + q.slice(1);
}

/** Whether the words heard can be checked without the rewrite: a subject in front, enough words, nothing left open. */
function standsAlone(quote: string, locale: UiLocale): boolean {
  const q = literal(quote);
  if (locale === "en") return contentTokens(q).size >= 3 && !/^(?:that|this|they|it|he|she)\b/i.test(q);
  return contentTokens(q).size >= 3 && !openReference(q)
    && /^(?:(?:El|La|Los|Las|Hay)\s|\p{Lu}\p{L}+\s+\p{Ll})/u.test(q) && !/^(?:Un|Una|El|La|Los|Las)\s+\d/.test(q);
}

/** Everything a verdict leaves on a claim. */
const NO_VERDICT = {
  label: undefined, summary: undefined, explanation: undefined, consensus: undefined, verifier: undefined, sources: [],
  from: undefined, related: undefined, doubtful: undefined, completing: undefined, second: undefined,
  unconfirmed: undefined, deep: undefined, passageGap: undefined, searchSuggestions: undefined, question: undefined,
} satisfies Partial<Claim>;

const HOLD_EN: Record<ClaimHold, string> = {
  obviedad: "This seems to be common knowledge. Select Check to verify it.",
  biografia: "This sounds like background information. Select Check to verify it.",
  identidad: "It’s unclear who this is about. Select Check to try anyway.",
  ironia: "This sounds like a joke, sarcasm or exaggeration. Select Check to verify it.",
  referencia: "It’s unclear what this refers to. Select Check to try anyway.",
};

const HOLD_NOTE: Record<ClaimHold, string> = {
  obviedad: "Parece algo que nadie pone en duda: no se comprueba sola. Pulsa Comprobar si quieres verificarla.",
  biografia: "Parece un dato biográfico de relleno: no se comprueba sola. Pulsa Comprobar si quieres verificarla.",
  identidad: "No está claro de quién se habla, y sin eso no se puede comprobar bien. Pulsa Comprobar si quieres intentarlo.",
  ironia: "Suena a ironía, broma o exageración: no se comprueba sola. Pulsa Comprobar si quieres verificarla.",
  referencia: "No está claro a qué se refiere, y sin eso no se puede comprobar bien. Pulsa Comprobar si quieres intentarlo.",
};

/** The lane a first verdict came from. */
function laneOf({ from }: VerifyOutcome): VerdictLane {
  return from === "fast" || from === "cache" || from === "factcheck" ? from : "usual";
}

/**
 * One listening session (one WebSocket). Holds the transcript in memory only, schedules the detector,
 * deduplicates claims, rate-limits verifications and decides what interrupts the table.
 */
export class Session {
  locale: UiLocale = "es";
  private text(es: string, en: string): string {
    return this.locale === "en" ? en : es;
  }

  private mode: Mode = "radar";
  private segments: Segment[] = [];
  private tracks = new Map<Speaker | undefined, Track>();
  private echo = new EchoFilter();
  /** What the user wrote about this conversation. Only here, and gone with a reset. */
  private brief?: SessionBrief;
  /** Claims first heard as an echo. Their words are the call's, whatever the microphone made of them. */
  private readonly echoed = new WeakSet<Claim>();
  private detecting = false;
  private pendingRecent?: number;
  private deepRunning = false;
  private lastLimit?: { text: string; at: number };

  private limited(text: string): void {
    const now = Date.now();
    if (this.lastLimit?.text === text && now - this.lastLimit.at < 5000) return;
    this.lastLimit = { text, at: now };
    this.send({ type: "notice", level: "warn", text });
  }
  private detectTurn = 0;
  private detectorCooldownUntil = 0;
  private cooldownTimer?: NodeJS.Timeout;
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
  /** Checks in progress: aborting one stops both lanes, or the deep check. */
  private readonly checks = new Map<Claim, AbortController>();
  /** Cards taken off the screen. They come back only if the claim is said again or somebody asks. */
  private readonly dismissed = new WeakSet<Claim>();
  /** When the claim could be checked: when it was detected, or when somebody asked. */
  private readonly readyAt = new WeakMap<Claim, number>();
  /** When the text of the claim's sentence arrived. Missing once a person asks for the check later. */
  private readonly heardAt = new WeakMap<Claim, number>();
  /** When the sentence ended in the audio, by the browser's estimate. Missing like heardAt, or when it is not known. */
  private readonly speechEndAt = new WeakMap<Claim, number>();
  /** Held as irony or a joke and then checked because somebody asked: no question is suggested about them. */
  private readonly jokes = new WeakSet<Claim>();
  private backlogTimer: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly abort = new AbortController();
  private readonly wrapUp: WrapUp;

  constructor(
    private readonly send: (msg: ServerMsg) => void,
    private readonly deps: SessionDeps = { detect: detectClaims, verify },
    private readonly options: SessionOptions = {},
  ) {
    this.wrapUp = new WrapUp(send, () => ({ claims: [...this.claims.values()], brief: this.brief, locale: this.locale }), deps.wrapUp,
      () => this.options.budget?.reserve("detect", true, this.locale));
  }

  /** The session's date: the one given, or today's (read at each call, so a live session can cross midnight). */
  private today(): string {
    return this.options.today ?? new Date().toISOString().slice(0, 10);
  }

  /** Calls the detector with the session's date and takes out a date the model wrote into a claim but nobody said. */
  private async detect(input: DetectInput, signal: AbortSignal): Promise<DetectedClaim[]> {
    const today = this.today();
    const { brief, locale } = this;
    const denied = this.options.budget?.reserve("detect", !!input.forced, this.locale);
    if (denied) {
      this.limited(denied);
      throw new SearchLimit(denied);
    }
    const found = await this.deps.detect({
      ...input, today, ...(locale === "en" && { locale }), ...(brief && { brief }),
      // Several large but individually valid messages may arrive while the detector is busy.
      context: input.context.slice(-12000), fresh: input.fresh.slice(-24000),
    }, signal);
    const heard = [input.context, input.fresh, input.following].filter(Boolean).join(" ");
    return found.map((d) => {
      const claim = stripInjectedDate(d.claim, `${heard} ${d.quote}`, today);
      // Somebody introduced at the start can be named later, so the whole conversation counts as heard.
      const everything = () => [heard, d.quote, ...this.segments.map((s) => s.text)].join(" ");
      const guessed = brief && guessedParticipant(claim, everything(), brief, input.speaker);
      // Only what this reading had: the conversation before, the new text and the brief. The quote is the model's.
      const grounded = groundClaim(claim, d.quote, heard, brief, today, locale);
      if (grounded.invented) {
        // The rewrite resolved something with data nobody gave: keep what was said, and wait if that is not enough.
        const alone = grounded.invented === "figure" && standsAlone(d.quote, locale);
        const hold = guessed ? "identidad" as const : alone ? d.hold : "referencia" as const;
        return { ...d, claim: literal(d.quote), ...(hold && { hold }) };
      }
      if (grounded.claim === d.claim && !guessed) return d;
      return { ...d, claim: grounded.claim, ...(guessed && { hold: "identidad" as const }) };
    });
  }

  handle(msg: ClientMsg): void {
    switch (msg.type) {
      case "set_locale":
        this.locale = msg.locale;
        return;
      case "hello":
      case "set_mode":
        if (msg.type === "hello") this.locale = msg.locale ?? "es";
        this.mode = msg.mode;
        if (msg.type === "hello") this.send({ type: "ready", config: publicConfig(), mode: this.mode });
        return;
      case "transcript":
        this.noteArrival(this.track(msg.speaker), msg.text, msg.speechAgoMs);
        if (msg.kind === "final") this.onFinal(this.track(msg.speaker), msg.seq, msg.text);
        else this.onInterim(this.track(msg.speaker), msg.seq, msg.text);
        return;
      case "text_input":
        this.noteArrival(this.track(undefined), msg.text);
        this.onFinal(this.track(undefined), msg.seq, msg.text);
        return;
      case "check_recent":
        this.pendingRecent = msg.windowMs;
        if (!this.detecting) this.nextDetection();
        return;
      case "check_claim":
        this.checkClaim(msg.claimId);
        return;
      case "check_deep":
        void this.checkDeep(msg.claimId);
        return;
      case "dismiss_claim":
        this.dismiss(msg.claimId);
        return;
      case "set_brief":
        this.brief = cleanBrief(msg.brief);
        this.send({ type: "brief", brief: this.brief ?? null });
        return;
      case "wrap_up":
        this.wrapUp.request(msg.want);
        return;
      case "reset":
        this.wrapUp.reset();
        this.pendingRecent = undefined;
        this.segments = [];
        if (this.brief) this.send({ type: "brief", brief: null });
        this.brief = undefined;
        for (const t of this.tracks.values()) clearTimeout(t.interimTimer);
        // A detector call still running belongs to a track that is no longer here: its answer is dropped.
        this.tracks.clear();
        this.echo = new EchoFilter();
        this.claims.clear();
        this.verifyBacklog = [];
        this.verifyQueue = [];
        for (const ctl of this.checks.values()) ctl.abort();
        return;
    }
  }

  /** Replace cards by id after a short outage, including any checks that ended during it. */
  refresh(changed: (id: string) => boolean): void {
    this.send({ type: "detector_state", busy: this.detecting });
    for (const claim of this.claims.values()) if (changed(claim.id)) this.emit(claim);
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.cooldownTimer);
    for (const t of this.tracks.values()) clearTimeout(t.interimTimer);
    clearTimeout(this.backlogTimer);
    this.abort.abort();
    this.wrapUp.close();
    for (const ctl of this.checks.values()) ctl.abort();
  }

  // ---------------------------------------------------------------- transcript

  private track(from: Speaker | undefined): Track {
    // The value comes from the network: anything else is the in-person mode.
    const speaker = from === "yo" || from === "llamada" ? from : undefined;
    let track = this.tracks.get(speaker);
    if (!track) {
      track = { speaker, lastScannedSeq: -1, lastSpeculativeText: "", lastSpeculativeAt: 0, speculativeInFlight: "",
        wanted: false, lastTurn: 0, timeouts: 0, arrivals: [] };
      this.tracks.set(speaker, track);
    }
    return track;
  }

  private noteArrival(track: Track, text: string, speechAgoMs?: number): void {
    const now = Date.now();
    const known = typeof speechAgoMs === "number" && speechAgoMs >= 0 && speechAgoMs <= MAX_SPEECH_AGO_MS;
    track.arrivals.push({ text, at: now, ...(known && { speechEnd: now - speechAgoMs }) });
    if (track.arrivals.length > MAX_ARRIVALS) track.arrivals.shift();
  }

  /** When the whole sentence was first in the text, and when it was said if that text ended with it. */
  private arrivalOf(track: Track, quote: string): { at: number; speechEnd?: number } | undefined {
    const words = normalize(quote);
    if (!words) return undefined;
    for (const a of track.arrivals) {
      const text = normalize(a.text);
      if (text.includes(words)) return { at: a.at, ...(text.endsWith(words) && { speechEnd: a.speechEnd }) };
    }
    return undefined;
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
      this.checks.get(c)?.abort();
      this.unlink(c);
      const skipped: Claim = { ...c, ...NO_VERDICT, status: "skipped", surface: false, corrects: undefined, correctedBy: undefined,
        note: this.text("La transcripción definitiva corrigió esta frase.", "The final transcript corrected this sentence.") };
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
    // Without a new whole sentence no call is made: that must not use up the 900 ms of the next one.
    const readable = completedInterimText(clean);
    const unread = !!readable && readable !== track.lastSpeculativeText;

    if (delta >= 45 && unread && now - track.lastSpeculativeAt >= 900) {
      track.lastSpeculativeAt = now;
      this.requestDetect(track);
      return;
    }

    const pauseMs = Math.min(config.interimStableMs, 350);
    track.interimTimer = setTimeout(() => {
      if (!track.interim || track.interim.text !== clean) return;
      if (delta < 25) return;
      if (unread) track.lastSpeculativeAt = Date.now();
      this.requestDetect(track);
    }, pauseMs);
  }

  /** Keeps what each side of a call is saying, and gives back to the call what the microphone only echoed. */
  private hear(track: Track, kind: "final" | "interim", text: string): void {
    if (!track.speaker) return;
    this.echo.hear(track.speaker, kind, text);
    const since = Date.now() - ECHO_WINDOW_MS;
    // Either side's text can arrive first: whose voice a recent claim of "yo" is may only now become unclear, or clear.
    for (const c of this.activeClaims()) {
      if (c.speaker !== "yo" || c.createdAt < since) continue;
      const doubt = this.echo.isUnsure(c.quote) ? "dudosa" as const : undefined;
      if (c.attribution === doubt) continue;
      c.attribution = doubt;
      this.emit(c);
    }
    if (track.speaker !== "llamada") return;
    const echoed = (x: { quote: string; speaker?: Speaker }, at: number) =>
      x.speaker === "yo" && at >= since && this.echo.isEcho(x.quote, true);
    for (const c of this.activeClaims()) {
      const own = echoed(c, c.createdAt);
      if (own) {
        c.speaker = "llamada";
        // Given to the call only because a few words were identical: either voice could have said them.
        c.attribution = this.echo.isEcho(c.quote) ? undefined : "dudosa";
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
      this.cooldownTimer = setTimeout(() => {
        this.detecting = false;
        void this.runDetect();
      }, wait);
      return;
    }

    const work = this.nextWork();
    if (!work) {
      if (this.pendingRecent !== undefined) this.nextDetection();
      return;
    }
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
      // A fact taken back in this same text («eran cinco mil, perdón, tres mil») is kept but not checked on its own.
      const withdrawn = this.withdrawnIn(found, freshText);
      found.sort((a, b) => Number(withdrawn.has(b)) - Number(withdrawn.has(a)));
      const siblings = new Set<Claim>();
      for (const d of found) {
        if (arrived && interim && normalize(interim.text).includes(normalize(d.quote)) && correctedQuote(d.quote, arrived.text)) {
          arrived.scanned = 0;
          continue;
        }
        const meta: DetectMeta = { speaker, trigger: "auto", segSeq, speculative, queueMs: t0 - triggerAt, detectMs,
          detectedFrom: t0, track, siblings };
        const repeated = d.repeatOf ? listed[d.repeatOf - 1] : undefined;
        const evidenceContext = textAroundQuote(transcript, d.quote, context.slice(-300).length);
        const claim = this.addClaim(d, meta, evidenceContext, repeated, withdrawn.has(d));
        if (claim) siblings.add(claim);
        if (claim) this.linkCorrection(claim, d, correctionMarker(freshText, d.quote), d.corrects ? listed[d.corrects - 1] : undefined);
      }
    } catch (err) {
      if (this.closed) return;
      // A final that arrived meanwhile took this interim text as scanned; it was not, so read the final whole.
      for (const s of this.segments) if (s.speaker === speaker && (finalsBefore === undefined || s.seq > finalsBefore)) s.scanned = 0;
      const msg = errorMessage(err);
      if (!(err instanceof SearchLimit)) logFailure("detect", err);
      if (err instanceof SearchLimit) {
        track.lastScannedSeq = scannedUpTo;
      } else if (err instanceof Timeout) {
        // The call never answered. Try the same text once more, then move on so the session keeps listening.
        if (++track.timeouts === 1) track.wanted = true;
        else {
          track.timeouts = 0;
          track.lastScannedSeq = scannedUpTo;
          this.send({ type: "notice", level: "warn", text: this.text("El detector no respondió a tiempo; sigo con lo siguiente.", "Detection timed out. Moving on to the next part.") });
        }
      } else if (isOutOfCredit(msg)) {
        // Not a rate limit: nothing works until the balance is topped up. Say so once and retry rarely.
        this.detectorCooldownUntil = Date.now() + 60_000;
        if (!this.outOfCreditNoticed) this.send({ type: "notice", level: "error", text: this.text(OUT_OF_CREDIT_TEXT, OUT_OF_CREDIT_EN) });
        this.outOfCreditNoticed = true;
      } else if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        this.detectorCooldownUntil = Date.now() + 15_000;
        this.send({ type: "notice", level: "warn", text: this.text("Hay muchas peticiones. Volveré a intentarlo en 15 segundos.", "Too many requests. I’ll try again in 15 seconds.") });
      } else {
        track.lastScannedSeq = scannedUpTo; // don't retry the same text forever
        this.send({ type: "notice", level: "error", text: this.text("No he podido revisar esta parte de la conversación. Sigo con la siguiente.", "I couldn’t check this part of the conversation. I’ll move on to the next one.") });
      }
    } finally {
      this.detecting = false;
      track.speculativeInFlight = "";
      this.send({ type: "detector_state", busy: false });
    }
    this.nextDetection();
  }

  /** Coalesce repeated clicks. Read the cards produced by the current scan before paying for another. */
  private nextDetection(): void {
    if (this.closed) return;
    if (this.pendingRecent !== undefined) {
      const windowMs = this.pendingRecent;
      this.pendingRecent = undefined;
      this.detecting = true;
      void this.checkRecent(windowMs).finally(() => {
        this.detecting = false;
        this.nextDetection();
      });
    } else if ([...this.tracks.values()].some(t => t.wanted)) void this.runDetect();
  }

  private activeClaims(): Claim[] {
    return [...this.claims.values()].filter((c) => c.status !== "skipped");
  }

  /** Creates (or ignores, if duplicate) a claim and verifies it when the mode allows. */
  private addClaim(d: DetectedClaim, meta: DetectMeta, evidenceContext: string, hint?: Claim, withdrawn = false): Claim | undefined {
    if (d.score < config.buttonThreshold) return undefined;

    const now = Date.now();
    const echoed = meta.speaker === "yo" && this.echo.isEcho(d.quote, true);
    const speaker = echoed ? "llamada" : meta.speaker;
    const quote = normalize(d.quote);
    const claimText = normalize(d.claim);
    const recent = this.activeClaims().filter((c) => now - c.createdAt < DEDUPE_WINDOW_MS);
    // Across readings a title can turn into a name, so require stronger evidence of a group.
    const apart = (c: Claim) => ruleAndCase(c.claim, d.claim, !meta.siblings?.has(c));
    const matches = (c: Claim) => {
      if (normalize(c.claim) === claimText) return !oppositeQuotes(c.quote, d.quote);
      if (conflictingDetails(c.quote, d.quote)) return false;
      // Both transcriptions of one sound must not make two claims.
      if (c.speaker === speaker && (echoed || this.echoed.has(c)) && sameEchoedClaim(c, d)) return true;
      // The same words read twice may reword one fact. In one reading, or with two matters in those words
      // («bajó el paro y la inflación lo mismo»), they hold two.
      const sameQuote = quote.length >= 24 && quote === normalize(c.quote) && !meta.siblings?.has(c)
        && !separateTopics(c.claim, d.claim, d.quote);
      if (!sameQuote && addsTopic(c.claim, d.claim)) return false;
      if (c !== hint && apart(c)) return false;
      const compare = c === hint ? couldBeSameClaim : isSameClaim;
      if (compare(c.claim, d.claim, sameQuote)) return true;
      const lastSaid = c.repeats?.at(-1)?.at ?? c.createdAt;
      return now - lastSaid <= NEAR_REPEAT_MS && isNearRepeat(c.claim, d.claim);
    };
    const dup = hint && recent.includes(hint) && matches(hint) ? hint : recent.find(matches);
    // An identical rewrite rejected for an opposite quote cannot qualify as a partial match.
    const covering = dup ?? (meta.trigger === "button" ? undefined :
      coveringClaim(d.claim, d.quote, recent.filter((c) => normalize(c.claim) !== claimText && !apart(c))));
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
      ...(this.unsureVoice(meta.speaker, echoed, d.quote) && { attribution: "dudosa" as const }),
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
    const arrival = meta.track && this.arrivalOf(meta.track, d.quote);
    if (arrival && meta.detectedFrom !== undefined) {
      claim.timings.settleMs = Math.max(0, meta.detectedFrom - arrival.at);
      if (arrival.speechEnd !== undefined) {
        claim.timings.transcribeMs = Math.round(arrival.at - arrival.speechEnd);
        this.speechEndAt.set(claim, arrival.speechEnd);
      }
      this.heardAt.set(claim, arrival.at);
    }
    this.readyAt.set(claim, now);
    this.claims.set(claim.id, claim);
    if (echoed) this.echoed.add(claim);
    this.verificationContext.set(claim, evidenceContext);

    if (!withdrawn && this.shouldVerify(d, meta.trigger)) this.enqueueVerify(claim);
    else {
      if (d.hold) claim.hold = d.hold;
      if (withdrawn) claim.note = this.text(WITHDRAWN_NOTE, WITHDRAWN_EN);
      claim.note ??= this.mode === "manual"
        ? this.text("Modo manual: pulsa Comprobar para verificarla.", "Manual mode. Select Check to verify this claim.")
        : d.hold ? this.text(HOLD_NOTE[d.hold], HOLD_EN[d.hold])
        : d.housekeeping
          ? this.text("Parece organización del programa; pulsa Comprobar si quieres verificarla.", "This sounds like show logistics. Select Check to verify it.")
          : this.text("Confianza media: en reserva para ahorrar cuota. Pulsa Comprobar si quieres verificarla.", "Medium confidence. Select Check to verify this claim.");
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
    if (this.dismissed.has(claim)) {
      // Reading the same words again is no reason to bring the card back; saying it again is.
      if (!isNew && meta.trigger !== "button") return;
      this.dismissed.delete(claim);
      claim.surface = this.surfaceWhenDone(claim);
      this.readyAt.set(claim, Date.now());
    }
    const waiting = this.verifyBacklog.includes(claim);
    // Reading again what was rectified is no reason to check it; saying it again is.
    const takenBack = !!claim.correctedBy && !isNew && meta.trigger !== "button";
    if (claim.status === "candidate" && !takenBack && (!waiting || meta.trigger === "button") && this.shouldVerify(d, meta.trigger)) {
      claim.trigger = meta.trigger;
      claim.score = Math.max(claim.score, d.score);
      this.enqueueVerify(claim);
    } else if (isNew) this.emit(claim);
  }

  // ---------------------------------------------------------------- verification

  private enqueueVerify(claim: Claim): void {
    if (claim.hold === "ironia") this.jokes.add(claim);
    claim.hold = undefined;
    if (claim.trigger === "button") {
      // Manual checks have their own allowance and share the same worker slots.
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
      claim.note = this.text("En cola: esperando turno de comprobación.", "In queue. Waiting to check this claim.");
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
      c.note = this.text("Sin comprobar: llegó tarde por el límite de comprobaciones por minuto. Pulsa el botón para comprobarla.", "Skipped because of the per-minute limit. Select Check to try again.");
      this.emit(c);
    }
    this.verifyBacklog = this.verifyBacklog
      .filter((c) => !stale.includes(c) && c.status === "candidate")
      .sort((a, b) => Number(b.kind === "cifra") - Number(a.kind === "cifra") || b.score - a.score || a.createdAt - b.createdAt);
    while (this.verifyBacklog.length && this.verifyTokens >= 1) {
      const next = this.verifyBacklog.shift()!;
      if (this.verifyTotal >= config.maxVerifyPerSession) {
        next.note = this.text("Sin comprobar: límite de comprobaciones de la sesión. Pulsa el botón para comprobarla.", "Automatic check limit reached for this session. Select Check to verify this claim.");
        this.emit(next);
        if (!this.sessionCapNoticed) {
          // Otherwise the session just goes quiet and looks broken.
          this.sessionCapNoticed = true;
          this.send({ type: "notice", level: "warn", text: this.text(`Límite de ${config.maxVerifyPerSession} comprobaciones automáticas de esta sesión alcanzado. Sigo detectando; el botón sigue comprobando.`, `You’ve reached the limit of ${config.maxVerifyPerSession} automatic checks. I’ll keep detecting claims. Select Check to verify one.`) });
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

  /** The refillable allowance is for automatic checks only. */
  private startVerify(claim: Claim): void {
    const denied = this.options.budget?.reserve("verify", claim.trigger === "button", this.locale);
    if (denied) {
      claim.note = denied;
      this.emit(claim);
      this.limited(denied);
      return;
    }
    if (claim.trigger === "auto") {
      this.refillVerifyTokens(Date.now());
      this.verifyTokens -= 1;
      this.verifyTotal++;
    }
    Object.assign(claim, NO_VERDICT);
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
      let held = true;
      const release = () => {
        if (!held) return;
        held = false;
        this.verifying--;
        this.pumpVerify();
      };
      void this.runVerify(claim, release).finally(release);
    }
  }

  /** Live sessions count a slot until both lanes finish. */
  private async runVerify(claim: Claim, release: () => void): Promise<void> {
    const ctl = this.beginCheck(claim);
    const { timings } = claim;
    const t0 = Date.now();
    timings.waitMs = Math.max(0, t0 - (this.readyAt.get(claim) ?? t0));
    const stale = () => this.closed || ctl.signal.aborted || this.claims.get(claim.id) !== claim;
    const firstVerdict = (lane?: VerdictLane) => {
      const now = Date.now();
      if (lane) timings.lane = lane;
      timings.verifyMs = now - t0;
      const heard = this.heardAt.get(claim);
      if (heard !== undefined) timings.totalMs = now - heard;
    };
    const show = (r: VerifyOutcome) => {
      const { label, summary, explanation, consensus, sources, verifier, note, from, related, doubtful, second, unconfirmed, passageGap, searchSuggestions } = r;
      Object.assign(claim, { label, summary, explanation, consensus, sources, verifier, note, from, related, doubtful, second, unconfirmed, passageGap, searchSuggestions });
      claim.status = "done";
      claim.question = this.questionFor(claim);
      const spoken = this.speechEndAt.get(claim);
      // Each caller sends the card right after this.
      if (spoken !== undefined && sources.length) timings.speechToCardMs ??= Math.round(Date.now() - spoken);
      if (r.switchedReason && !switched) this.send({ type: "notice", level: "warn", text: r.switchedReason });
      switched ||= !!r.switchedReason;
    };
    const onFirst = (r: VerifyOutcome) => {
      if (stale()) return;
      show(r);
      claim.completing = true;
      firstVerdict(laneOf(r));
      claim.surface = this.surfaceWhenDone(claim);
      this.emit(claim);
      if (r.from !== "fast" && !this.options.budget) release();
    };
    let switched = false;
    let agreed: boolean | undefined;
    try {
      const input = this.verifyInput(claim);
      const run = () => withDeadline(VERIFY_TIMEOUT_MS, ctl.signal, (signal) => this.deps.verify(input, signal, { onFirst }));
      const budget = this.options.budget;
      const r = await (budget ? searchBudget.run(() => {
        if (budget.net.service.take("search")) return true;
        this.limited(dailyNotice(this.locale));
        return false;
      }, run) : run());
      if (stale()) return;
      if (!claim.completing) firstVerdict(laneOf(r));
      show(r);
      agreed = r.agreed;
    } catch (err) {
      if (stale()) return;
      // With the usual check's verdict on the card, the fast lane failing changes nothing.
      if (claim.completing) claim.unconfirmed = claim.from === "fast" ? "failed" : undefined;
      else {
        firstVerdict();
        claim.status = "error";
        if (!(err instanceof SearchLimit)) logFailure("verify", err);
        claim.note = err instanceof SearchLimit ? this.text(err.message, dailyNotice("en")) : err instanceof Timeout
          ? this.text("La comprobación no respondió a tiempo. Pulsa el botón para reintentarla.", "The check timed out. Select Check to try again.")
          : this.text("No he podido comprobarlo. Vuelve a intentarlo más tarde.", "Could not check this claim. Please try again later.");
      }
    } finally {
      if (this.checks.get(claim) === ctl) this.checks.delete(claim);
    }
    if (claim.completing) timings.completeMs = Date.now() - t0;
    claim.completing = undefined;
    claim.surface = this.surfaceWhenDone(claim);
    this.emit(claim);
    this.options.onTimes?.({
      id: claim.id, status: claim.status === "error" ? "error" : "done", label: claim.label, trigger: claim.trigger,
      speculative: claim.speculative, ...timings, ...(agreed !== undefined && { agreed }),
    });
  }

  private questionFor(claim: Claim): string | undefined {
    return this.jokes.has(claim) ? undefined : suggestQuestion(claim, this.locale);
  }

  private beginCheck(claim: Claim): AbortController {
    const ctl = new AbortController();
    this.checks.set(claim, ctl);
    if (this.closed) ctl.abort();
    return ctl;
  }

  private verifyInput(claim: Claim) {
    return { ...(this.locale === "en" && { locale: this.locale }), claim: claim.claim, quote: claim.quote, context: this.verificationContext.get(claim), today: this.today(), ...(claim.about && { about: claim.about }) };
  }

  /**
   * «Profundizar»: only when a person asks. It spends nothing from the automatic budget, and whatever goes wrong the
   * card keeps the verdict it had.
   */
  private async checkDeep(claimId: string): Promise<void> {
    const claim = this.claims.get(claimId);
    if (!claim || !publicConfig().deep || claim.status !== "done" || claim.completing || this.checks.has(claim)) return;
    if (claim.deep?.status === "done") return;
    if (this.deepRunning || this.verifying >= MAX_PARALLEL_VERIFY) {
      this.limited(this.text("Hay otra comprobación en marcha. Espera a que termine y vuelve a intentarlo.", "Another check is in progress. Wait for it to finish and try again."));
      return;
    }
    const denied = this.options.budget?.reserve("deep", true, this.locale);
    if (denied) return this.limited(denied);
    this.deepRunning = true;
    this.verifying++;
    const ctl = this.beginCheck(claim);
    const release = () => {
      this.deepRunning = false;
      this.verifying--;
      this.pumpVerify();
    };
    ctl.signal.addEventListener("abort", release, { once: true });
    const stale = () => this.closed || ctl.signal.aborted || this.claims.get(claim.id) !== claim;
    this.dismissed.delete(claim);
    claim.deep = { status: "running" };
    this.emit(claim);
    try {
      const run = this.deps.verifyDeep ?? verifyDeep;
      const deep = await withDeadline(config.deepTimeoutMs + DEEP_MARGIN_MS, ctl.signal, (signal) => run(this.verifyInput(claim), signal));
      if (stale()) return;
      const first = { label: claim.label ?? "sin_datos", summary: claim.summary ?? "", sources: claim.sources, verifier: claim.verifier ?? "google" };
      if (preferDeep(first, deep) === deep) {
        const before = [first.label, ...(claim.second ? [claim.second.label] : [])];
        const { label, summary, explanation, consensus, sources, verifier, doubtful, note, passageGap, searchSuggestions } = deep;
        Object.assign(claim, { label, summary, explanation, consensus, sources, verifier, doubtful, note, passageGap, searchSuggestions, from: "deep", second: undefined, unconfirmed: undefined });
        claim.question = this.questionFor(claim);
        claim.deep = { status: "done", before };
      } else {
        claim.deep = {
          status: "kept",
          note: deep.pagesRead
            ? this.text("Se han leído páginas completas, pero no aclaran el dato. Se mantiene el veredicto.", "The full pages didn’t settle the question. The verdict stands.")
            : this.text("No se pudo leer ninguna página completa sobre este dato. Se mantiene el veredicto.", "No full pages could be read. The verdict stands."),
        };
      }
    } catch (err) {
      if (stale()) return;
      const msg = errorMessage(err);
      logFailure("deep", err);
      const why = isOutOfCredit(msg) ? this.text(OUT_OF_CREDIT_TEXT, OUT_OF_CREDIT_EN)
        : err instanceof Timeout || /no terminó a tiempo/.test(msg) ? this.text("Profundizar ha tardado demasiado.", "The deep check timed out.")
        : this.text("No se pudo profundizar.", "The deep check failed.");
      claim.deep = { status: "error", note: `${why} ${this.text("Se mantiene el veredicto.", "The verdict stands.")}` };
    } finally {
      if (this.checks.get(claim) === ctl) this.checks.delete(claim);
      if (!ctl.signal.aborted) release();
    }
    claim.surface = true;
    this.emit(claim);
  }

  /** The card was taken off the screen: stops what is still being checked for it, and keeps the verdict it had. */
  private dismiss(claimId: string): void {
    const claim = this.claims.get(claimId);
    if (!claim) return;
    this.dismissed.add(claim);
    this.checks.get(claim)?.abort();
    this.checks.delete(claim);
    this.verifyQueue = this.verifyQueue.filter((c) => c !== claim);
    claim.surface = false;
    if (claim.status === "checking") {
      claim.status = "candidate";
      claim.note = this.text("Quitaste la tarjeta antes de terminar. Pulsa Comprobar si quieres verificarla.", "You dismissed this card before the check finished. Select Check to try again.");
    }
    if (claim.completing) {
      claim.completing = undefined;
      claim.note = this.text("Quitaste la tarjeta antes de la segunda comprobación.", "You dismissed this card before the second check finished.");
    }
    if (claim.deep?.status === "running") claim.deep = undefined;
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
    // radar: only what the sources contradict or qualify, and only with sources. One of the two checks is enough.
    return [claim.label, claim.second?.label].some((l) => l === "contradicho" || l === "en_parte");
  }

  // ---------------------------------------------------------------- button

  private checkClaim(claimId: string): void {
    const claim = this.claims.get(claimId);
    if (!claim || claim.status === "checking" || claim.status === "done") return;
    claim.trigger = "button";
    claim.note = undefined;
    this.askedFor(claim);
    this.enqueueVerify(claim);
  }

  /** A person wants it now: its wait starts here, and the time since it was said measures nothing. */
  private askedFor(claim: Claim): void {
    this.dismissed.delete(claim);
    this.readyAt.set(claim, Date.now());
    this.heardAt.delete(claim);
    this.speechEndAt.delete(claim);
    delete claim.timings.totalMs;
    delete claim.timings.speechToCardMs;
  }

  private async checkRecent(windowMs: number): Promise<void> {
    const now = Date.now();
    // What its speaker took back is not what anybody doubts: the corrected card is.
    const recent = this.activeClaims().filter((c) => now - c.createdAt <= windowMs && !(c.correctedBy && c.status === "candidate"));
    if (recent.length) {
      for (const c of recent) {
        c.trigger = "button";
        if (c.status === "candidate" || c.status === "skipped" || c.status === "error") {
          this.askedFor(c);
          this.enqueueVerify(c);
        } else {
          this.dismissed.delete(c);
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
      this.send({ type: "focus", claimIds: [], message: this.text("No he oído nada en el último minuto.", "I haven’t heard anything in the last minute.") });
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
      if (this.closed || said.some(({ track }) => this.tracks.get(track.speaker) !== track)) return;
      const made = found
        .flat()
        .filter(({ d, text }) => !this.withdrawnIn(found.flat().filter((x) => x.text === text).map((x) => x.d), text).has(d))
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
        message: made.length ? undefined : this.text("En el último minuto solo he oído opiniones, nada que se pueda comprobar.", "I only heard opinions in the last minute. There was nothing to check."),
      });
    } catch (err) {
      if (this.closed) return;
      if (err instanceof SearchLimit) this.send({ type: "focus", claimIds: [], message: err.message });
      else {
        logFailure("recent", err);
        this.send({ type: "notice", level: "error", text: this.text("No he podido revisar el último minuto.", "I couldn’t check the last minute.") });
      }
    }
  }

  // ---------------------------------------------------------------- corrections and voices

  /** In call mode, whether a claim of "yo" may be the other side's voice: the echo filter cannot tell. */
  private unsureVoice(speaker: Speaker | undefined, echoed: boolean, quote: string): boolean {
    if (speaker !== "yo") return false;
    return echoed ? !this.echo.isEcho(quote) : this.echo.isUnsure(quote);
  }

  /** Claims of one reading that the same text takes back, by a correction marker or by stating the withdrawn figure. */
  private withdrawnIn(found: DetectedClaim[], fresh: string): Set<DetectedClaim> {
    const out = new Set<DetectedClaim>();
    const at = (d: DetectedClaim) => normalize(fresh).indexOf(normalize(d.quote));
    for (const d of found) {
      if (statesWithdrawn(d.claim, d.quote)) out.add(d);
      if (correctionMarker(fresh, d.quote) !== "explicit") continue;
      for (const e of found) {
        if (e !== d && at(e) >= 0 && at(e) < at(d) && changesOneFact(e.claim, d.claim)) out.add(e);
      }
    }
    return out;
  }

  /**
   * Links a claim to the earlier one it corrects. Only the same voice corrects itself: in a call one side contradicting
   * the other is a disagreement. A bare «no, en 2019» could be an answer, so it counts only for "yo", the one voice the
   * app knows is a single person, when the detector also read it as a correction and nobody else spoke in between.
   */
  private linkCorrection(claim: Claim, d: DetectedClaim, marker: "explicit" | "weak" | undefined, hint?: Claim): void {
    if (!marker || claim.corrects || claim.correctedBy || claim.status === "skipped" || claim.attribution) return;
    const weak = marker === "weak";
    if (weak && (claim.speaker !== "yo" || !hint)) return;
    const now = Date.now();
    const fits = (c: Claim) => c !== claim && c.speaker === claim.speaker && !c.correctedBy && !c.corrects && !c.attribution
      && c.status !== "skipped" && c.createdAt <= claim.createdAt
      && now - (c.repeats?.at(-1)?.at ?? c.createdAt) <= CORRECTION_MS
      && changesOneFact(c.claim, claim.claim, c === hint)
      && !(weak && this.otherSideSince(c));
    const earlier = hint && fits(hint) ? hint : weak ? undefined : this.activeClaims().filter(fits).at(-1);
    if (earlier) this.supersede(earlier, claim);
  }

  /** Whether the call said anything after `c` was said: then «no, …» may be the answer to it. */
  private otherSideSince(c: Claim): boolean {
    const after = c.repeats?.at(-1)?.segSeq ?? c.segSeq;
    const other = this.tracks.get("llamada");
    return this.segments.some((s) => s.speaker === "llamada" && s.seq > after) || (!!other?.interim && other.interim.seq > after);
  }

  /**
   * `old` was rectified by `by`. What was said stays on its card. A check nobody asked for that can stop cleanly does:
   * waiting for the budget or a free slot, or with no verdict yet. A verdict already given stays, marked as rectified.
   */
  private supersede(old: Claim, by: Claim): void {
    old.correctedBy = by.id;
    by.corrects = old.id;
    if (old.trigger === "auto" && (old.status === "candidate" || (old.status === "checking" && !old.completing))) {
      this.verifyBacklog = this.verifyBacklog.filter((c) => c !== old);
      const queued = this.verifyQueue.includes(old);
      if (queued) {
        // Not started: its search was not spent.
        this.verifyQueue = this.verifyQueue.filter((c) => c !== old);
        this.verifyTokens = Math.min(verifyCapacity(), this.verifyTokens + 1);
        this.verifyTotal--;
      }
      this.checks.get(old)?.abort();
      this.checks.delete(old);
      Object.assign(old, NO_VERDICT, { status: "candidate", surface: false, hold: undefined, note: this.text(WITHDRAWN_NOTE, WITHDRAWN_EN) });
    }
    this.emit(old);
    this.emit(by);
  }

  /** A card withdrawn by the final transcript corrects nothing, and nothing corrects it any more. */
  private unlink(c: Claim): void {
    for (const id of [c.corrects, c.correctedBy]) {
      const other = id ? this.claims.get(id) : undefined;
      if (!other) continue;
      if (other.correctedBy === c.id) {
        other.correctedBy = undefined;
        if (other.note === WITHDRAWN_NOTE || other.note === WITHDRAWN_EN) other.note = this.text("La rectificación no se confirmó en la transcripción definitiva. Pulsa Comprobar si quieres verificarla.", "The final transcript didn’t confirm the correction. Select Check to verify this claim.");
      }
      if (other.corrects === c.id) other.corrects = undefined;
      this.emit(other);
    }
  }

  private emit(claim: Claim): void {
    if (!this.closed) this.send({ type: "claim", claim: { ...claim, timings: { ...claim.timings } } });
  }
}
