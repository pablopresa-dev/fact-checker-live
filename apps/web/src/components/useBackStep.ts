import { useEffect, useRef } from "react";

/** What the back button of the browser closes, the last one first. */
const steps: { back: () => void; gone: boolean }[] = [];
/** Steps back that this code asked for: they close nothing. */
let own = 0;

if (typeof window !== "undefined") {
  window.addEventListener("popstate", () => {
    if (own) {
      own--;
      return;
    }
    const top = steps.at(-1);
    if (!top) return;
    top.gone = true;
    top.back();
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
    const step = { back: () => back.current(), gone: false };
    steps.push(step);
    window.history.pushState(null, "");
    return () => {
      steps.splice(steps.indexOf(step), 1);
      if (step.gone) return;
      own++;
      window.history.back();
    };
  }, [on]);
}
