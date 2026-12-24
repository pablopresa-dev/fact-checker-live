import { ACTS } from "./acts";

/**
 * voices: they talk, then shout. silence: they stop. joined: their two dots become the colon of the logo.
 * data: the card with the fact.
 */
export interface Scene {
  act: number;
  stage: "voices" | "silence" | "joined" | "data";
  /** How many of the four shouts have been heard. */
  shouts: number;
  /** Changes every time the stage is cleared, so that nothing of the previous act is reused. */
  run: number;
}

interface Dot {
  x: number;
  y: number;
  /** Diameter. */
  d: number;
}
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Thrown inside an act when another one starts. */
const CUT = Symbol("cut");
const OUT = "cubic-bezier(.2,.8,.2,1)";
const BOTH = "cubic-bezier(.6,0,.2,1)";
const SIDES = [0, 1] as const;

const between = (min: number, value: number, max: number) => Math.max(min, Math.min(value, max));
const isNarrow = () => window.innerWidth <= 800;
const place = (dot: Dot) => `translate(${dot.x}px, ${dot.y}px) scale(${dot.d / 100})`;
const styleOf = (b: Box) => ({ left: `${b.x}px`, top: `${b.y}px`, width: `${b.w}px`, height: `${b.h}px` });

/**
 * Plays the acts of the cover. React draws what there is in each scene, `render` changes it, and everything that moves
 * is moved from here with Web Animations, outside React.
 */
export class Show {
  private turn = 0;
  private run = 0;
  private readonly seen = new Set<number>();
  private call = false;
  private W = 0;
  private H = 0;
  private readonly at: [Dot?, Dot?] = [];

  /**
   * `stage` is where it happens. `solved`: begin with the act already finished.
   * `render` must have updated the page when it returns.
   */
  constructor(
    private readonly stage: HTMLElement,
    private readonly render: (scene: Partial<Scene>) => void,
    private act: number,
    private solved: boolean,
    private playing: boolean,
    private readonly still: boolean,
  ) {}

  start(call: boolean) {
    this.call = call;
    const turn = ++this.turn;
    void (async () => {
      let back = false;
      try {
        for (;;) {
          await this.play(back);
          if (turn !== this.turn || this.still) return;
          back = true;
          this.act = (this.act + 1) % ACTS.length;
        }
      } catch (e) {
        if (e !== CUT) throw e;
      }
    })();
  }

  stop() {
    this.turn++;
  }

  setPlaying(on: boolean) {
    if (on === this.playing) return;
    this.playing = on;
    for (const a of this.stage.getAnimations({ subtree: true })) {
      // Those that have ended are not played again.
      if (on && a.playState === "paused") a.play();
      else if (!on && a.playState === "running") a.pause();
    }
  }

  /** When the place changes, an example already seen gives way to the next one that has not been. */
  skipSeen() {
    if (!this.seen.has(this.act)) return;
    const next = ACTS.map((_, k) => (this.act + 1 + k) % ACTS.length);
    const unseen = next.find((k) => !this.seen.has(k));
    if (unseen === undefined) this.seen.clear();
    this.act = unseen ?? next[0]!;
  }

  // ---------- time ----------

  private wait(ms: number): Promise<void> {
    const turn = this.turn;
    return new Promise((done, cut) => {
      let left = ms;
      let last = performance.now();
      const tick = (now: number) => {
        if (turn !== this.turn) return cut(CUT);
        if (this.playing) left -= between(0, now - last, 100);
        last = now;
        if (left <= 0) done();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }

  private animate(element: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
    const a = element.animate(frames, { fill: "both", ...options });
    if (!this.playing) a.pause();
  }

  // ---------- what there is on the stage ----------

  private all<T extends Element = HTMLElement>(selector: string) {
    return [...this.stage.querySelectorAll<T>(selector)];
  }
  private one<T extends Element = HTMLElement>(selector: string) {
    return this.stage.querySelector<T>(selector)!;
  }
  private get voices() {
    return this.all(".voice");
  }
  private get dots() {
    return this.all(".dot");
  }

  private boxOf(element: Element): Box {
    const a = element.getBoundingClientRect();
    const b = this.stage.getBoundingClientRect();
    return { x: a.left - b.left, y: a.top - b.top, w: a.width, h: a.height };
  }

  // ---------- the two dots ----------

  private put(side: 0 | 1, dot: Dot) {
    this.at[side] = dot;
    this.dots[side]!.style.transform = place(dot);
  }

  private move(side: 0 | 1, to: Dot, duration: number) {
    const from = this.at[side] ?? to;
    this.put(side, to);
    this.animate(this.dots[side]!, [{ transform: place(from) }, { transform: place(to) }], { duration, easing: BOTH, fill: "none" });
  }

  private beat(side: 0 | 1, force: number, duration = 170) {
    const dot = this.at[side]!;
    const rest = { transform: place(dot) };
    this.animate(this.dots[side]!, [rest, { transform: place({ ...dot, d: dot.d * (1 + force) }) }, rest], {
      duration, easing: "ease-out", fill: "none",
    });
  }

  /** Next to the name of its person. */
  private home(side: 0 | 1): Dot {
    const b = this.boxOf(this.voices[side]!.querySelector(".name i")!);
    return { x: b.x + b.w / 2, y: b.y + b.h / 2, d: b.w };
  }

  private center(): [Dot, Dot] {
    const d = between(44, Math.min(this.W * 0.1, this.H * 0.2), 118);
    const gap = d * 0.8;
    return [{ x: this.W / 2, y: this.H / 2 - gap, d }, { x: this.W / 2, y: this.H / 2 + gap, d }];
  }

  // ---------- a call: each voice in its window ----------

  private windows(small: boolean): Box[] {
    const { W, H } = this;
    if (small) return this.all(".said > div").map((d) => this.boxOf(d));
    const gap = between(12, W * 0.016, 26);
    return isNarrow()
      ? [{ x: 0, y: 0, w: W, h: (H - gap) / 2 }, { x: 0, y: (H + gap) / 2, w: W, h: (H - gap) / 2 }]
      : [{ x: 0, y: 0, w: (W - gap) / 2, h: H }, { x: (W + gap) / 2, y: 0, w: (W - gap) / 2, h: H }];
  }

  private arrange(boxes: Box[]) {
    this.voices.forEach((v, k) => Object.assign(v.style, styleOf(boxes[k]!)));
  }

  /** The biggest letters with which the phrase fits in its window, counting how much it leans. */
  private fit(voice: HTMLElement, max: number): number {
    const phrase = voice.querySelector<HTMLElement>(".phrase")!;
    const css = getComputedStyle(voice);
    const width = voice.clientWidth - parseFloat(css.paddingLeft) * 2;
    const height = voice.clientHeight - parseFloat(css.paddingTop) * 2 - voice.querySelector<HTMLElement>(".name")!.offsetHeight * 1.4;
    const lean = Math.tan((this.lean() * Math.PI) / 180);
    const fits = (size: number) => {
      phrase.style.setProperty("--size", `${size}px`);
      phrase.style.maxWidth = `${width}px`;
      for (let n = 0; n < 2; n++) phrase.style.maxWidth = `${width - phrase.offsetHeight * lean}px`;
      return phrase.scrollWidth <= phrase.clientWidth + 1 && phrase.offsetHeight <= height;
    };
    let low = 16;
    let high = max;
    for (let n = 0; n < 9; n++) {
      const size = (low + high) / 2;
      if (fits(size)) low = size;
      else high = size;
    }
    fits(low);
    return low;
  }

  // ---------- the act ----------

  private lean = () => (isNarrow() || this.call ? 9 : 13);

  /** Everybody in their place, with their name in sight and nothing said. */
  private clear() {
    for (const a of this.stage.getAnimations({ subtree: true })) a.cancel();
    this.render({ act: this.act, stage: "voices", shouts: 0, run: ++this.run });
    this.W = this.stage.clientWidth;
    this.H = this.stage.clientHeight;
    for (const v of this.voices) {
      v.removeAttribute("style");
      v.querySelector(".phrase")!.removeAttribute("style");
      for (const w of v.querySelectorAll<HTMLElement>(".word")) w.style.opacity = "0";
    }
    if (this.call) {
      this.arrange(this.windows(false));
      const size = Math.min(...this.voices.map((v) => this.fit(v, 130)));
      for (const v of this.voices) v.querySelector<HTMLElement>(".phrase")!.style.setProperty("--size", `${size}px`);
    }
    for (const d of this.dots) d.style.visibility = "";
  }

  private async play(back: boolean) {
    this.clear();
    if (this.solved || this.still) {
      this.seen.add(this.act);
      this.render({ stage: "data" });
      if (this.call) this.arrange(this.windows(true));
      for (const d of this.dots) d.style.visibility = "hidden";
      if (this.still) return;
      this.center().forEach((dot, k) => this.put(k as 0 | 1, dot));
      await this.wait(1500);
      this.solved = false;
      return this.close();
    }
    for (const v of this.voices) {
      this.animate(v.querySelector(".name")!, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: back ? 240 : 0 });
    }
    for (const k of SIDES) {
      if (back && this.at[k]) this.move(k, this.home(k), 560);
      else this.put(k, this.home(k));
    }
    await this.wait(back ? 760 : 520);
    await this.speak(0);
    this.seen.add(this.act);
    await this.wait(360);
    await this.speak(1);
    await this.wait(620);
    await this.shout();
    await this.hush();
    await this.wait(640);
    this.reveal();
    await this.wait(10200);
    await this.close();
  }

  private async speak(side: 0 | 1) {
    const phrase = this.voices[side]!.querySelector<HTMLElement>(".phrase")!;
    const lean = this.lean() * (side ? -1 : 1);
    phrase.style.setProperty("--lean", `${lean * 0.5}deg`);
    for (const word of phrase.querySelectorAll<HTMLElement>(".word")) {
      word.style.opacity = "1";
      this.animate(word, [{ opacity: 0, transform: "translateY(.16em)" }, { opacity: 1, transform: "none" }], { duration: 160, easing: "ease-out" });
      this.beat(side, 0.35);
      await this.wait(112);
    }
    phrase.style.setProperty("--lean", `${lean}deg`);
  }

  private async shout() {
    for (let k = 0; k < 4; k++) {
      const side = (k % 2) as 0 | 1;
      this.render({ shouts: k + 1 });
      let shout: HTMLElement;
      if (this.call) {
        const voice = this.voices[side]!;
        shout = voice.querySelector<HTMLElement>(".phrase")!;
        const size = this.fit(voice, 420);
        shout.style.setProperty("--size", `${size * [0.66, 0.76, 0.88, 1][k]!}px`);
      } else {
        shout = this.all(".shout")[k]!;
      }
      this.animate(shout, [{ opacity: 0, scale: 0.8 }, { opacity: 1, scale: 1.04, offset: 0.7 }, { opacity: 1, scale: 1 }], {
        duration: 190, easing: "ease-out",
      });
      this.beat(side, 0.7 + k * 0.25, 240);
      await this.wait([430, 370, 310, 480][k]!);
    }
  }

  private async hush() {
    const to = this.center();
    const m = this.stage.getBoundingClientRect();
    const things = this.call ? this.voices.flatMap((v) => [...v.children]) : [...this.voices, ...this.all(".shout")];
    this.render({ stage: "silence" });
    for (const thing of things) {
      const b = thing.getBoundingClientRect();
      const dx = b.left + b.width / 2 - (m.left + m.width / 2) || 1;
      const dy = b.top + b.height / 2 - (m.top + m.height / 2) || 1;
      const push = (this.call ? 60 : Math.max(m.width, m.height) * 0.3) / Math.hypot(dx, dy);
      this.animate(thing, [{ translate: "0 0", opacity: 1 }, { translate: `${dx * push}px ${dy * push * 0.7}px`, opacity: 0 }], {
        duration: 420, easing: "cubic-bezier(.3,.4,.3,1)",
      });
    }
    for (const k of SIDES) this.move(k, to[k], 620);
    await this.wait(380);
    this.render({ stage: "joined" });
    await this.wait(240);
    for (const k of SIDES) {
      const rest = { transform: place(to[k]) };
      const closer = { transform: place({ ...to[k], y: to[k].y + (k ? -1 : 1) * to[k].d * 0.07 }) };
      this.animate(this.dots[k]!, [rest, closer, rest], { duration: 260, easing: "ease-out", fill: "none" });
    }
  }

  private reveal() {
    this.render({ stage: "data", shouts: 0 });
    const card = this.one(".answer");
    const colon = this.one<SVGElement>(".answer .logo svg");
    const c = this.boxOf(colon);
    const t = this.boxOf(card);
    const curve = "cubic-bezier(.65,0,.15,1)";
    if (this.call) {
      const small = this.windows(true);
      this.voices.forEach((v, k) => {
        const from = styleOf(this.boxOf(v));
        const to = styleOf(small[k]!);
        Object.assign(v.style, to);
        this.animate(v, [from, to], { duration: 620, easing: curve, fill: "none" });
      });
    }
    const x = this.W / 2 - t.x;
    const y = between(0, this.H / 2 - t.y, t.h);
    const radius = Math.hypot(Math.max(x, t.w - x), Math.max(y, t.h - y)) + 2;
    this.animate(card, [{ clipPath: `circle(0px at ${x}px ${y}px)` }, { clipPath: `circle(${radius}px at ${x}px ${y}px)` }], {
      duration: 640, easing: "cubic-bezier(.5,0,.2,1)",
    });

    // The dots travel to the colon of the name, and then the colon takes their place.
    colon.style.visibility = "hidden";
    const radiusOf = c.w / 2;
    this.move(0, { x: c.x + radiusOf, y: c.y + radiusOf, d: c.w }, 760);
    this.move(1, { x: c.x + radiusOf, y: c.y + c.h - radiusOf, d: c.w }, 760);
    this.wait(790).then(
      () => {
        colon.style.visibility = "";
        for (const d of this.dots) d.style.visibility = "hidden";
      },
      () => {},
    );
    this.animate(this.one(".answer .logo"), [{ opacity: 0 }, { opacity: 1 }], { duration: 280, delay: 480 });
    this.all(".said > div").forEach((d, k) =>
      this.animate(d, [{ opacity: 0, transform: `translateX(${k ? 40 : -40}px)` }, { opacity: 1, transform: "none" }], { duration: 480, delay: 260, easing: OUT }),
    );

    const rise = (words: HTMLElement[], from: number, step: number) =>
      words.forEach((w, k) =>
        this.animate(w, [{ opacity: 0, transform: "translateY(.28em)" }, { opacity: 1, transform: "none" }], { duration: 300, delay: from + k * step, easing: OUT }),
      );
    const short = this.all(".short .word");
    const rest = this.all(".rest .word");
    const second = 980 + 60 * short.length + 260;
    const third = second + rest.length * 24 + 200;
    rise(short, 980, 60);
    rise(rest, second, 24);
    this.all<SVGElement>(".chart .trace").forEach((e, k) => {
      e.style.strokeDasharray = "1";
      this.animate(e, [{ strokeDashoffset: 1 }, { strokeDashoffset: 0 }], { duration: 800, delay: third + 120 + k * 140, easing: BOTH });
    });
    this.all<SVGElement>(".chart .bar").forEach((e, k) =>
      this.animate(e, [{ transform: "scaleX(0)" }, { transform: "none" }], { duration: 620, delay: third + k * 110, easing: OUT }),
    );
    this.all<SVGElement>(".chart .appear").forEach((e, k) =>
      this.animate(e, [{ opacity: 0 }, { opacity: 1 }], { duration: 240, delay: third + 120 + k * 24 }),
    );
    this.animate(this.one(".credit"), [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: third + 500 });
  }

  private async close() {
    this.one<SVGElement>(".answer .logo svg").style.visibility = "hidden";
    for (const d of this.dots) d.style.visibility = "";
    this.animate(this.one(".solution"), [{ opacity: 1 }, { opacity: 0 }], { duration: 260 });
    if (this.call) {
      const big = this.windows(false);
      this.voices.forEach((v, k) => {
        const from = styleOf(this.boxOf(v));
        const to = styleOf(big[k]!);
        Object.assign(v.style, to);
        this.animate(v, [from, to], { duration: 520, easing: BOTH, fill: "none" });
      });
    }
    await this.wait(this.call ? 520 : 280);
  }
}
