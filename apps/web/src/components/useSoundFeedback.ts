import { useEffect, useState } from "react";
import type { Claim } from "@fcl/shared";
import { playVerdict, unlockAudio } from "../lib/sounds.ts";
import { isQuiet } from "./model.ts";

/** Each verdict sounds once, or never when it arrived in silence or interrupts nobody. */
export function createFeedbackTracker() {
  const completed = new Set<string>();
  let mounted = false;
  return (claims: Claim[]) => {
    for (const claim of claims) {
      if (claim.status !== "done" || completed.has(claim.id)) continue;
      completed.add(claim.id);
      if (mounted && claim.label && !isQuiet(claim)) playVerdict(claim.label);
    }
    mounted = true;
  };
}

export function useSoundFeedback(claims: Claim[]) {
  const [track] = useState(createFeedbackTracker);
  useEffect(() => track(claims), [track, claims]);
  useEffect(() => {
    // Browsers only let a page sound after a user gesture (pointer, keyboard or click). Without the setting it does nothing.
    const unlock = () => void unlockAudio();
    const events = ["pointerup", "keydown", "click"] as const;
    for (const event of events) window.addEventListener(event, unlock);
    return () => {
      for (const event of events) window.removeEventListener(event, unlock);
    };
  }, []);
}
