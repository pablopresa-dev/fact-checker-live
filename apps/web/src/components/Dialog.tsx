import { useEffect, useId, useRef, type ReactNode } from "react";
import { useLocale } from "../lib/i18n";

interface Props {
  title: string;
  onClose: () => void;
  className?: string;
  /** A click outside closes it. Not for forms: what was written would be lost. */
  light?: boolean;
  /** `close` goes through the dialog itself, so that the browser returns the focus to the button that opened it. */
  children: ReactNode | ((close: () => void) => ReactNode);
}

export function Dialog({ title, onClose, className, light = true, children }: Props) {
  const en = useLocale() === "en";
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (dialog.current?.open) return;
    dialog.current?.showModal();
    // `data-first`: where the focus goes, instead of to the first button.
    dialog.current?.querySelector<HTMLElement>("[data-first]")?.focus({ preventScroll: true });
  }, []);
  const close = () => dialog.current?.close();
  return (
    <dialog
      ref={dialog}
      className={className}
      aria-labelledby={id}
      // React also tells this one when a dialog inside it closes.
      onClose={(e) => e.target === e.currentTarget && onClose()}
      onClick={(e) => light && e.target === e.currentTarget && close()}
    >
      <div className="dialog-in">
        <div className="dialog-head">
          <h2 id={id}>{title}</h2>
          <button type="button" className="quiet" onClick={close}>
            {en ? "Close" : "Cerrar"}
          </button>
        </div>
        {typeof children === "function" ? children(close) : children}
      </div>
    </dialog>
  );
}
