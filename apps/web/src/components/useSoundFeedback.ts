import { createElement, useEffect, useState } from "react";
import type { Claim } from "@fcl/shared";
import { isSoundEnabled, playVerdict, setSoundEnabled, unlockAudio } from "../lib/sounds.ts";

/** Keep completed IDs even when a card is dismissed or sound is muted. */
export function createFeedbackTracker() {
  const completed = new Set<string>();
  let mounted = false;
  return (claims: Claim[], enabled: boolean) => {
    for (const claim of claims) {
      if (claim.status !== "done" || completed.has(claim.id)) continue;
      completed.add(claim.id);
      if (mounted && enabled && claim.label) playVerdict(claim.label);
    }
    mounted = true;
  };
}

export function useSoundFeedback(claims: Claim[], enabled: boolean) {
  const [track] = useState(createFeedbackTracker);
  useEffect(() => track(claims, enabled), [track, claims, enabled]);
}

export function SoundToggle({ onChange }: { onChange?: (enabled: boolean) => void } = {}) {
  const [enabled, setEnabled] = useState(isSoundEnabled);
  return createElement("button", {
    type: "button",
    className: "dock-btn",
    "aria-label": "Sonidos de la sesión",
    "aria-pressed": enabled,
    onClick: () => {
      setSoundEnabled(!enabled);
      setEnabled(!enabled);
      if (!enabled) void unlockAudio();
      onChange?.(!enabled);
    },
  }, enabled ? "Sonido activo" : "Sonido apagado");
}
