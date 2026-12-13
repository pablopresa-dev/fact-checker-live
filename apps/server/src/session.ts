import { randomUUID } from "node:crypto";
import type { Claim, ClientMsg, Mode, ServerMsg } from "@fcl/shared";
import { config, publicConfig } from "./config.ts";
import { detectClaims, type DetectedClaim } from "./detector.ts";
import { errorMessage } from "./gemini.ts";
import { completedInterimText, isSameClaim, normalize, textAroundQuote } from "./text.ts";
import { verify } from "./verify/index.ts";

interface Segment {
  seq: number;
  text: string;
  /** Server time the segment arrived. */
  at: number;
}

const DEDUPE_WINDOW_MS = 15 * 60_000;
const MAX_PARALLEL_VERIFY = 3;
const MAX_SEGMENTS = 400;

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
  private detecting = false;
  private detectAgain = false;
  private detectorCooldownUntil = 0;
  private claims = new Map<string, Claim>();
  private readonly verificationContext = new WeakMap<Claim, string>();
  private verifyStarts: number[] = [];
  private verifyTotal = 0;
  private verifying = 0;
  private verifyQueue: Claim[] = [];
  private verifyBacklog: Claim[] = [];
  private backlogTimer: NodeJS.Timeout | undefined;
  private closed = false;
  private readonly abort = new AbortController();

  constructor(private readonly send: (msg: ServerMsg) => void) {}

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
    this.segments.push({ seq, text: clean, at: Date.now() });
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
   * - Immediately every ~55 new chars (~9-10 words), throttled to ~1.2 s so continuous speech never starves detection.
   * - Or after a short pause (450 ms) once at least ~25 new chars arrived.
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

    if (delta >= 55 && now - this.lastSpeculativeAt >= 1_200) {
      this.lastSpeculativeAt = now;
      this.requestDetect();
      return;
    }

    const pauseMs = Math.min(config.interimStableMs, 450);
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

    this.detecting = true;
    this.detectAgain = false;
    this.send({ type: "detector_state", busy: true });

    const scannedUpTo = fresh.at(-1)?.seq ?? this.lastScannedSeq;
    // Live transcription can keep appending to one utterance for minutes.
    // Scan its new sentences and retain the preceding ones for references.
    const interimPrefix = interim?.text.startsWith(this.lastSpeculativeText) ? this.lastSpeculativeText : "";
    const freshText = [...fresh.map((s) => s.text), ...(interim ? [interim.text.slice(interimPrefix.length)] : [])].join(" ");
    const context = [
      this.recentText(config.contextMs, { uptoSeq: this.lastScannedSeq }),
      interimPrefix.slice(-1200),
    ].filter(Boolean).join(" ");
    const checkedClaims = [...this.claims.values()]
      .filter((claim) => claim.status === "checking" || claim.status === "done")
      .slice(-20)
      .map((claim) => claim.claim);
    const following = interim ? this.interim?.text.slice(interim.text.length, interim.text.length + 300) : undefined;
    const triggerAt = Math.min(...fresh.map((s) => s.at), interim?.at ?? Infinity);
    const segSeq = interim?.seq ?? scannedUpTo;
    const speculative = fresh.length === 0 && !!interim;

    const t0 = Date.now();
    try {
      const found = await detectClaims({ context, fresh: freshText, following, checkedClaims }, this.abort.signal);
      const detectMs = Date.now() - t0;
      this.lastScannedSeq = scannedUpTo;
      if (interim) this.lastSpeculativeText = interim.text;
      // Comparisons get the first free slots and any remaining automatic quota.
      found.sort((a, b) => Number(b.kind === "cifra") - Number(a.kind === "cifra") || b.score - a.score);
      const transcript = [context.slice(-300), freshText, following].filter(Boolean).join(" ");
      for (const d of found) {
        const evidenceContext = textAroundQuote(transcript, d.quote, context.slice(-300).length);
        this.addClaim(d, { trigger: "auto", segSeq, speculative, queueMs: t0 - triggerAt, detectMs }, evidenceContext);
      }
    } catch (err) {
      if (this.closed) return;
      const msg = errorMessage(err);
      if (/429|RESOURCE_EXHAUSTED|quota/i.test(msg)) {
        this.detectorCooldownUntil = Date.now() + 15_000;
        this.send({ type: "notice", level: "warn", text: "Límite de peticiones del detector alcanzado; pauso 15 s." });
      } else {
        this.lastScannedSeq = scannedUpTo; // don't retry the same text forever
        this.send({ type: "notice", level: "error", text: `Detector: ${msg.slice(0, 200)}` });
      }
    } finally {
      this.detecting = false;
      this.send({ type: "detector_state", busy: false });
    }
    if (this.detectAgain) this.requestDetect();
  }

  /** Creates (or ignores, if duplicate) a claim and verifies it when the mode allows. */
  private addClaim(
    d: DetectedClaim,
    meta: { trigger: Claim["trigger"]; segSeq: number; speculative: boolean; queueMs: number; detectMs: number },
    evidenceContext: string,
  ): Claim | undefined {
    const threshold = meta.trigger === "button" || d.kind === "cifra" || d.kind === "ley"
      ? config.buttonThreshold
      : config.detectThreshold;
    if (d.score < config.buttonThreshold) return undefined;

    const now = Date.now();
    const quote = normalize(d.quote);
    const dup = [...this.claims.values()].find((c) => {
      if (now - c.createdAt >= DEDUPE_WINDOW_MS) return false;
      const sameQuote = quote.length >= 24 && quote === normalize(c.quote);
      return isSameClaim(c.claim, d.claim, sameQuote);
    });
    if (dup) {
      // Heard again: a pending candidate may now deserve a check.
      if (dup.status === "candidate" && (meta.trigger === "button" || (d.score >= threshold && this.mode !== "manual"))) {
        dup.trigger = meta.trigger;
        this.enqueueVerify(dup);
      }
      return dup;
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

    const shouldVerify = meta.trigger === "button" || (d.score >= threshold && this.mode !== "manual");
    if (shouldVerify) this.enqueueVerify(claim);
    else this.emit(claim);
    return claim;
  }

  // ---------------------------------------------------------------- verification

  private enqueueVerify(claim: Claim): void {
    const now = Date.now();
    this.verifyStarts = this.verifyStarts.filter((t) => now - t < 60_000);
    const userAsked = claim.trigger === "button";
    if (!userAsked && this.verifyTotal >= config.maxVerifyPerSession) {
      claim.status = "candidate";
      claim.note = "Sin comprobar: límite de comprobaciones de la sesión. Pulsa el botón para comprobarla.";
      this.emit(claim);
      return;
    }
    if (!userAsked && this.verifyStarts.length >= config.maxVerifyPerMin) {
      // Over the per-minute budget: wait for a slot instead of dropping the claim.
      claim.status = "candidate";
      claim.note = "En cola: esperando turno de comprobación.";
      if (!this.verifyBacklog.includes(claim)) this.verifyBacklog.push(claim);
      this.emit(claim);
      this.scheduleBacklog();
      return;
    }
    this.verifyStarts.push(now);
    this.verifyTotal++;
    claim.status = "checking";
    claim.note = undefined;
    claim.surface = this.surfaceWhileChecking(claim);
    this.emit(claim);
    this.verifyQueue.push(claim);
    this.pumpVerify();
  }

  /** Retries waiting claims when the oldest verification of the last minute ages out. Best first, stale ones dropped. */
  private scheduleBacklog(): void {
    if (this.backlogTimer || this.closed || !this.verifyBacklog.length) return;
    const now = Date.now();
    const oldest = Math.min(...this.verifyStarts);
    const wait = Number.isFinite(oldest) ? Math.max(50, oldest + 60_000 - now + 20) : 50;
    this.backlogTimer = setTimeout(() => {
      this.backlogTimer = undefined;
      const t = Date.now();
      for (const c of this.verifyBacklog.filter((c) => t - c.createdAt > config.verifyBacklogMs)) {
        c.note = "Sin comprobar: llegó tarde por el límite de comprobaciones por minuto. Pulsa el botón para comprobarla.";
        this.emit(c);
      }
      this.verifyBacklog = this.verifyBacklog
        .filter((c) => t - c.createdAt <= config.verifyBacklogMs && c.status === "candidate")
        .sort((a, b) => Number(b.kind === "cifra") - Number(a.kind === "cifra") || b.score - a.score || a.createdAt - b.createdAt);
      const next = this.verifyBacklog.shift();
      if (next) this.enqueueVerify(next);
      this.scheduleBacklog();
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
      const r = await verify({
        claim: claim.claim,
        quote: claim.quote,
        context: this.verificationContext.get(claim),
      }, this.abort.signal);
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
      if (this.closed) return;
      claim.status = "error";
      claim.note = errorMessage(err).slice(0, 200);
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

  private async checkRecent(windowMs: number): Promise<void> {
    const now = Date.now();
    const recent = [...this.claims.values()].filter((c) => now - c.createdAt <= windowMs);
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
      const found = await detectClaims({ context: "", fresh: text, forced: true }, this.abort.signal);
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
