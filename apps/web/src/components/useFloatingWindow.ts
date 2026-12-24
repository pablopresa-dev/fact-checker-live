import { useCallback, useEffect, useState } from "react";
import type { UiLocale } from "@fcl/shared";
import { APP_NAME } from "../name";

/** Not in TypeScript's DOM library yet: https://developer.mozilla.org/docs/Web/API/DocumentPictureInPicture */
interface DocumentPictureInPicture {
  requestWindow(options: { width: number; height: number }): Promise<Window>;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPicture;
  }
}

const SIZE = { width: 360, height: 480 };

export const floatingSupported = "documentPictureInPicture" in window;

/** One-time copy: the floating window starts as an empty document. */
function copyStyles(to: Document) {
  for (const sheet of document.styleSheets) {
    try {
      const style = to.createElement("style");
      style.textContent = [...sheet.cssRules].map((rule) => rule.cssText).join("\n");
      to.head.append(style);
    } catch {
      // The rules of a sheet from another site cannot be read, only linked.
      if (!sheet.href) continue;
      const link = to.createElement("link");
      link.rel = "stylesheet";
      link.href = sheet.href;
      to.head.append(link);
    }
  }
}

/** A window that stays on top of the call. `open` must run straight from a click; it returns false if it cannot. */
export function useFloatingWindow(locale: UiLocale = "es") {
  const [win, setWin] = useState<Window>();

  const open = useCallback(async (): Promise<boolean> => {
    try {
      const w = await window.documentPictureInPicture?.requestWindow(SIZE);
      if (!w) return false;
      w.document.documentElement.lang = locale;
      w.document.title = APP_NAME;
      w.document.body.className = "floating";
      copyStyles(w.document);
      w.addEventListener("pagehide", () => setWin((current) => (current === w ? undefined : current)));
      setWin(w);
      return true;
    } catch {
      return false;
    }
  }, [locale]);

  useEffect(() => {
    if (win) win.document.documentElement.lang = locale;
  }, [win, locale]);

  const close = useCallback(() => win?.close(), [win]);
  useEffect(() => close, [close]);

  return { win, open, close };
}
