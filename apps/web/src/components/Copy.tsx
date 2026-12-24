import { useEffect, useState, type ReactNode } from "react";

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
      <span role="status">{copied === "yes" ? done : copied === "failed" ? "El navegador no deja copiar: selecciónalo tú." : ""}</span>
    </div>
  );
}
