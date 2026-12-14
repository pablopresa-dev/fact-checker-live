/**
 * A hint for Gemini's automatic speech detector, never a substitute for it.
 * Feed 100 ms microphone levels. Send a single hint after an extended stretch
 * of speech followed by a real pause. Quiet rooms must not produce requests.
 */
export class SpeechPauses {
  private chunks = 0;
  private quiet = 0;
  private peak = 0;
  private voiced = 0;

  reset() {
    this.chunks = this.quiet = this.peak = this.voiced = 0;
  }

  push(rms: number): boolean {
    if (!Number.isFinite(rms) || rms < 0 || rms > 1) return false;
    this.peak = Math.max(rms, this.peak * 0.985);
    if (rms >= 0.004 && rms >= this.peak * 0.2) this.voiced++;
    if (this.voiced === 0) return false;
    this.chunks++;
    // Use a relative floor so distant speech does not count as a pause.
    const silence = Math.min(0.009, this.peak * 0.07);
    this.quiet = rms < silence ? this.quiet + 1 : 0;
    if (this.quiet !== 2) return false;
    if (this.chunks < 80 || this.voiced < 30) return false;
    this.reset();
    return true;
  }
}
