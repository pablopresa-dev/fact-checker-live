import { useEffect, useState, type ReactNode } from "react";
import { useLocale } from "../lib/i18n";

interface Props {
  text: string;
  children: ReactNode;
  /** What to say once it is copied. */
  done: string;
  className?: string;
  label?: string;
}

/** A button that copies, and says whether it could. */
export function Copy({ text, children, done, className = "btn", label }: Props) {
  const en = useLocale() === "en";
  const [copied, setCopied] = useState<"yes" | "failed">();
  useEffect(() => setCopied(undefined), [text]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };
  return (
    <div className="row">
      <button type="button" className={className} onClick={() => void copy()} aria-label={label}>
        {children}
      </button>
      <span role="status">
        {copied === "yes" ? done : copied === "failed" ? (en ? "The browser won't let us copy: select it yourself." : "El navegador no deja copiar: selecciónalo tú.") : ""}
      </span>
    </div>
  );
}
