import { useEffect, useRef } from "react";

/** What the back button of the browser closes, the last one on top. */
const steps: (() => void)[] = [];
/** Entries of the browser's history that this code has added. */
let entries = 0;
/** A step back that this code asked for: it closes nothing. */
let leaving = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/**
 * One entry for each step, and never two orders at once: going back is not immediate, and with another entry on the way
 * it could end outside the page. When a screen replaces another there is nothing to do.
 */
function settle() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    if (leaving) return;
    if (entries > steps.length) {
      leaving = true;
      window.history.go(steps.length - entries);
      entries = steps.length;
    } else {
      for (; entries < steps.length; entries++) window.history.pushState(null, "");
    }
  });
}

if (typeof window !== "undefined") {
  // Each screen says where it goes back to: the browser would move the page on its own.
  window.history.scrollRestoration = "manual";
  window.addEventListener("popstate", () => {
    if (leaving) leaving = false;
    else if (entries) {
      entries--;
      steps.at(-1)?.();
    }
    settle();
  });
}

/**
 * While `on`, going back in the browser closes what is on top, with `onBack`, instead of leaving the page, which would
 * lose the conversation. Nothing of the conversation goes to the address or to the history.
 */
export function useBackStep(on: boolean, onBack: () => void) {
  const back = useRef(onBack);
  back.current = onBack;
  useEffect(() => {
    if (!on) return;
    const step = () => back.current();
    steps.push(step);
    settle();
    return () => {
      steps.splice(steps.indexOf(step), 1);
      settle();
    };
  }, [on]);
}
