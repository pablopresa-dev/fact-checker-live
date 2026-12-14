import { randomUUID } from "node:crypto";
import type { Claim, ClientMsg, Mode, ServerMsg } from "@fcl/shared";
import { config, publicConfig } from "./config.ts";
import { detectClaims, stripInjectedDate, type DetectedClaim, type DetectInput } from "./detector.ts";
import { errorMessage, isOutOfCredit, OUT_OF_CREDIT_TEXT } from "./gemini.ts";
import {
  completedInterimText,
  conflictingDetails,
  correctedQuote,
  couldBeSameClaim,
  coveringClaim,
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
  /** Server time the segment arrived. */
  at: number;
  /** Characters at the start of the text already scanned as interim text: context now, not new text. */
  scanned: number;
}

interface DetectMeta {
  trigger: Claim["trigger"];
  segSeq: number;
  speculative: boolean;
  queueMs: number;
  detectMs: number;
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
  private interim: { text: string; seq: number; at: number } | undefined;
  private interimTimer: NodeJS.Timeout | undefined;
  private lastScannedSeq = -1;
  private lastSpeculativeText = "";
  /** Interim text being scanned right now, if any. */
  private speculativeInFlight = "";
  private detecting = false;
  private detectAgain = false;
  private detectorCooldownUntil = 0;
  private outOfCreditNoticed = false;
  private detectTimeouts = 0;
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
    const found = await this.deps.detect({ ...input, today }, signal);
    const heard = [input.context, input.fresh, input.following].filter(Boolean).join(" ");
    return found.map((d) => {
      const claim = stripInjectedDate(d.claim, `${heard} ${d.quote}`, today);
      return claim === d.claim ? d : { ...d, claim };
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
        if (msg.kind === "final") this.onFinal(msg.seq, msg.text);
        else this.onInterim(msg.seq, msg.text);
        return;
      case "text_input":
        this.onFinal(msg.seq, msg.text);
        return;
      case "check_recent":
        void this.checkRecent(msg.windowMs);
        return;
      case "check_claim":
        this.checkClaim(msg.claimId);
        return;
      case "reset":
        this.segments = [];
        this.interim = undefined;
        this.claims.clear();
        this.verifyBacklog = [];
        this.lastScannedSeq = -1;
        return;
    }
  }

  close(): void {
    this.closed = true;
    clearTimeout(this.interimTimer);
    clearTimeout(this.backlogTimer);
    this.abort.abort();
  }

  // ---------------------------------------------------------------- transcript

  private onFinal(seq: number, text: string): void {
    const clean = text.trim();
    if (!clean) return;
    // A long utterance was already scanned sentence by sentence as interim text: only the rest is new.
    const scannedText = this.speculativeInFlight || this.lastSpeculativeText;
    const end = scannedText ? scannedPrefixEnd(clean, scannedText) : 0;
    // A matching tail does not mean earlier names, numbers or negations survived a revision.
    let scanned = end && !conflictingDetails(scannedText, clean.slice(0, end)) ? end : 0;
    const previous = this.segments.at(-1)?.seq ?? -1;
    for (const c of this.claims.values()) {
      if (!c.speculative || c.segSeq <= previous || c.segSeq >= seq || !correctedQuote(c.quote, clean)) continue;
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
    this.segments.push({ seq, text: clean, at: Date.now(), scanned });
    if (this.segments.length > MAX_SEGMENTS) this.segments.splice(0, this.segments.length - MAX_SEGMENTS);
    // The final for this utterance replaces the interim hypothesis.
    this.interim = undefined;
    this.lastSpeculativeText = "";
    clearTimeout(this.interimTimer);
    this.requestDetect();
  }

  private lastSpeculativeAt = 0;

  /**
   * Scans interim text in real time while the speaker is still talking:
   * - Immediately every 45 new chars, throttled to 900 ms so continuous speech never starves detection.
   * - Or after a short pause (350 ms) once at least 25 new chars arrived.
   */
  private onInterim(seq: number, text: string): void {
    const clean = text.trim();
    this.interim = clean ? { text: clean, seq, at: Date.now() } : undefined;
    clearTimeout(this.interimTimer);
    if (!clean) return;

    const delta = clean.startsWith(this.lastSpeculativeText)
      ? clean.length - this.lastSpeculativeText.length
      : clean.length;
    const now = Date.now();

    if (delta >= 45 && now - this.lastSpeculativeAt >= 900) {
      this.lastSpeculativeAt = now;
      this.requestDetect();
      return;
    }

    const pauseMs = Math.min(config.interimStableMs, 350);
    this.interimTimer = setTimeout(() => {
      if (!this.interim || this.interim.text !== clean) return;
      if (delta < 25) return;
      this.lastSpeculativeAt = Date.now();
      this.requestDetect();
    }, pauseMs);
  }

  private recentText(windowMs: number, opts: { uptoSeq?: number; includeInterim?: boolean } = {}): string {
    const since = Date.now() - windowMs;
    const parts = this.segments
      .filter((s) => s.at >= since && (opts.uptoSeq === undefined || s.seq <= opts.uptoSeq))
      .map((s) => s.text);
    if (opts.includeInterim && this.interim) parts.push(this.interim.text);
    return parts.join(" ");
  }

  // ---------------------------------------------------------------- detection

  private requestDetect(): void {
    if (this.detecting) {
      this.detectAgain = true;
      return;
    }
    void this.runDetect();
  }

  private async runDetect(): Promise<void> {
    if (this.closed) return;
    const wait = this.detectorCooldownUntil - Date.now();
    if (wait > 0) {
      this.detecting = true;
      setTimeout(() => {
        this.detecting = false;
        this.requestDetect();
      }, wait);
      return;
    }

    const fresh = this.segments.filter((s) => s.seq > this.lastScannedSeq);
    const completeText = this.interim ? completedInterimText(this.interim.text) : "";
    const interim = this.interim && completeText && completeText !== this.lastSpeculativeText
      ? { ...this.interim, text: completeText }
      : undefined;
    if (fresh.length === 0 && !interim) return;

    const scannedUpTo = fresh.at(-1)?.seq ?? this.lastScannedSeq;
    // Live transcription can keep appending to one utterance for minutes.
    // Scan its new sentences and retain the preceding ones for references.
    const interimPrefix = interim?.text.startsWith(this.lastSpeculativeText) ? this.lastSpeculativeText : "";
    const freshText = [
      ...fresh.map((s) => s.text.slice(s.scanned).trim()),
      ...(interim ? [interim.text.slice(interimPrefix.length)] : []),
    ].filter(Boolean).join(" ");
    if (!freshText.trim()) {
      // Everything new had already been scanned as interim text.
      this.lastScannedSeq = scannedUpTo;
      if (interim) this.lastSpeculativeText = interim.text;
      return;
    }
    // Only mark the detector busy when a call will actually reach the finally block.
    this.detecting = true;
    this.detectAgain = false;
    this.send({ type: "detector_state", busy: true });
    const alreadyScanned = fresh.map((s) => s.text.slice(0, s.scanned)).join(" ").trim();
    const context = [
      this.recentText(config.contextMs, { uptoSeq: this.lastScannedSeq }),
      alreadyScanned.slice(-1200),
      interimPrefix.slice(-1200),
    ].filter(Boolean).join(" ");
    // Every claim kept so far, queued ones included, so a repetition is recognized instead of checked twice.
    const listed = this.activeClaims().slice(-LISTED_CLAIMS);
    const checkedClaims = listed.map((claim) => claim.claim);
    const following = interim ? this.interim?.text.slice(interim.text.length, interim.text.length + 300) : undefined;
    const triggerAt = Math.min(...fresh.map((s) => s.at), interim?.at ?? Infinity);
    const segSeq = interim?.seq ?? scannedUpTo;
    const speculative = fresh.length === 0 && !!interim;

    const t0 = Date.now();
    const finalsBefore = this.segments.at(-1)?.seq;
    this.speculativeInFlight = interim?.text ?? "";
    try {
      const found = await withDeadline(DETECT_TIMEOUT_MS, this.abort.signal, (signal) =>
        this.detect({ context, fresh: freshText, following, checkedClaims }, signal),
      );
      const detectMs = Date.now() - t0;
      this.outOfCreditNoticed = false;
      this.detectTimeouts = 0;
      this.lastScannedSeq = scannedUpTo;
      // If the utterance ended meanwhile, its final already took this text as scanned.
      if (interim && this.segments.at(-1)?.seq === finalsBefore) this.lastSpeculativeText = interim.text;
      // Comparisons get the first free slots and any remaining automatic quota.
      found.sort((a, b) => Number(b.kind === "cifra") - Number(a.kind === "cifra") || b.score - a.score);
      const transcript = [context.slice(-300), freshText, following].filter(Boolean).join(" ");
      const arrived = interim ? this.segments.find((s) => s.seq > interim.seq) : undefined;
      for (const d of found) {
        if (arrived && interim && normalize(interim.text).includes(normalize(d.quote)) && correctedQuote(d.quote, arrived.text)) {
          arrived.scanned = 0;
          continue;
        }
        const meta: DetectMeta = { trigger: "auto", segSeq, speculative, queueMs: t0 - triggerAt, detectMs };
        const repeated = d.repeatOf ? listed[d.repeatOf - 1] : undefined;
        const evidenceContext = textAroundQuote(transcript, d.quote, context.slice(-300).length);
        this.addClaim(d, meta, evidenceContext, repeated);
      }
    } catch (err) {
      if (this.closed) return;
      // A final that arrived meanwhile took this interim text as scanned; it was not, so read the final whole.
      for (const s of this.segments) if (finalsBefore === undefined || s.seq > finalsBefore) s.scanned = 0;
      const msg = errorMessage(err);
      if (err instanceof Timeout) {
        // The call never answered. Try the same text once more, then move on so the session keeps listening.
        if (++this.detectTimeouts === 1) this.detectAgain = true;
        else {
          this.detectTimeouts = 0;
          this.lastScannedSeq = scannedUpTo;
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
        this.lastScannedSeq = scannedUpTo; // don't retry the same text forever
        this.send({ type: "notice", level: "error", text: `Detector: ${msg.slice(0, 200)}` });
      }
    } finally {
      this.detecting = false;
      this.speculativeInFlight = "";
      this.send({ type: "detector_state", busy: false });
    }
    if (this.detectAgain) this.requestDetect();
  }

  private activeClaims(): Claim[] {
    return [...this.claims.values()].filter((c) => c.status !== "skipped");
  }

  /** Creates (or ignores, if duplicate) a claim and verifies it when the mode allows. */
  private addClaim(d: DetectedClaim, meta: DetectMeta, evidenceContext: string, hint?: Claim): Claim | undefined {
    if (d.score < config.buttonThreshold) return undefined;

    const now = Date.now();
    const quote = normalize(d.quote);
    const claimText = normalize(d.claim);
    const recent = this.activeClaims().filter((c) => now - c.createdAt < DEDUPE_WINDOW_MS);
    const matches = (c: Claim) => {
      if (normalize(c.claim) === claimText) return !oppositeQuotes(c.quote, d.quote);
      const sameQuote = quote.length >= 24 && quote === normalize(c.quote);
      const compare = c === hint ? couldBeSameClaim : isSameClaim;
      return compare(c.claim, d.claim, sameQuote) && !conflictingDetails(c.quote, d.quote);
    };
    const dup = hint && recent.includes(hint) && matches(hint) ? hint : recent.find(matches);
    // An identical rewrite rejected for an opposite quote cannot qualify as a partial match.
    const covering = dup ?? (meta.trigger === "button" ? undefined :
      coveringClaim(d.claim, d.quote, recent.filter((c) => normalize(c.claim) !== claimText)));
    if (covering) {
      this.noteRepeat(covering, d, meta);
      return covering;
    }

    const claim: Claim = {
      id: randomUUID(),
      claim: d.claim,
      quote: d.quote,
      score: d.score,
      kind: d.kind,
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
    this.verificationContext.set(claim, evidenceContext);

    if (this.shouldVerify(d, meta.trigger)) this.enqueueVerify(claim);
    else {
      claim.note ??= this.mode === "manual"
        ? "Modo manual: pulsa Comprobar para verificarla."
        : d.housekeeping
          ? "Parece organización del programa; pulsa Comprobar si quieres verificarla."
          : "Confianza media: en reserva para ahorrar cuota. Pulsa Comprobar si quieres verificarla.";
      this.emit(claim);
    }
    return claim;
  }

  private shouldVerify(d: DetectedClaim, trigger: Claim["trigger"]): boolean {
    if (trigger === "button") return true;
    const threshold = d.kind === "cifra" || d.kind === "ley" ? config.buttonThreshold : config.detectThreshold;
    return d.score >= threshold && this.mode !== "manual";
  }

  /**
   * The same claim was said again. A re-scan of the same words changes nothing; a later repetition in other words is
   * noted on the card, which keeps its verdict and is not checked again. A candidate that now passes is checked.
   */
  private noteRepeat(claim: Claim, d: DetectedClaim, meta: DetectMeta): void {
    const heard = [claim.quote, ...(claim.repeats ?? []).map((r) => r.quote)];
    const isNew = !heard.some((q) => sameUtterance(q, d.quote));
    if (isNew && (claim.repeats?.length ?? 0) < MAX_REPEATS) {
      claim.repeats = [...(claim.repeats ?? []), { quote: d.quote, segSeq: meta.segSeq, at: Date.now() }];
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
    const text = this.recentText(windowMs, { includeInterim: true });
    if (!text.trim()) {
      this.send({ type: "focus", claimIds: [], message: "No he oído nada en el último minuto." });
      return;
    }
    const t0 = Date.now();
    try {
      const found = await withDeadline(DETECT_TIMEOUT_MS, this.abort.signal, (signal) =>
        this.detect({ context: "", fresh: text, forced: true }, signal),
      );
      const detectMs = Date.now() - t0;
      const made = found
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .map((d) =>
          this.addClaim(d, {
            trigger: "button",
            segSeq: this.segments.at(-1)?.seq ?? 0,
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
