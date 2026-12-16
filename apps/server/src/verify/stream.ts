import type { Source } from "@fcl/shared";
import { parseGoogleVerdict } from "./google.ts";
import { ONLY_SAID_SUMMARY, onlySaid } from "./only-said.ts";
import type { VerifyInput, VerifyPartial } from "./types.ts";

/** The five lines the label and the headline depend on, each one complete (closed by a line break). */
const HEADLINE_LINES = ["ALCANCE", "N[UÚ]CLEO", "DETALLES", "VEREDICTO", "RESUMEN"]
  .map((name) => new RegExp(String.raw`^\s*${name}\s*:[^\r\n]*\S[^\r\n]*$`, "im"));

/**
 * Follows a streamed answer and sends its headline once the label cannot change any more. Writing the line is not
 * enough: without a cited source the code turns any verdict into "sin_datos", and the API does not say when the
 * sources arrive in a stream. So a verdict waits for its first valid source, and until then only "redactando" is
 * reported. "Sin datos" needs no source and goes out as soon as it is written.
 */
export class HeadlineWatcher {
  /** The headline has been sent. */
  sent = false;
  /** The headline's text is complete, settled or not. */
  written = false;
  private started = false;

  constructor(
    private readonly onPartial: (partial: VerifyPartial) => void,
    private readonly input?: Pick<VerifyInput, "claim" | "about">,
  ) {}

  update(text: string, sources: Source[]): void {
    if (this.sent) return;
    if (!this.started && text.trim()) {
      this.started = true;
      this.onPartial({ kind: "progress", stage: "redactando" });
    }
    const closed = text.slice(0, text.lastIndexOf("\n") + 1).replace(/\*\*|__/g, "");
    if (!HEADLINE_LINES.every((line) => line.test(closed))) return;
    this.written = true;
    const parsed = parseGoogleVerdict(closed);
    // A core or a detail that could not be read might still be read from a later line, and change the label.
    if (parsed.malformed || !parsed.summary || !parsed.core || !parsed.details) return;
    if (parsed.label !== "sin_datos" && (!parsed.scopeMatches || sources.length === 0)) return;
    this.sent = true;
    // The same correction that finishVerdict will make, so the headline never shows a verdict that is later taken back.
    const said = !!this.input && onlySaid(this.input, parsed.label, parsed.summary);
    this.onPartial(said
      ? { kind: "headline", label: "sin_datos", summary: ONLY_SAID_SUMMARY }
      : { kind: "headline", label: parsed.label, summary: parsed.summary });
  }
}
