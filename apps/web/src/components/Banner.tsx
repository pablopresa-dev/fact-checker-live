import type { ReactNode } from "react";
import type { Notice } from "./model";

interface Props {
  level?: Notice["level"];
  role?: "alert" | "status";
  children: ReactNode;
  /** What to do about it. */
  action?: { label: string; run: () => void };
}

/** Something the person has to know. It never uses the color of a verdict. */
export function Banner({ level = "warn", role, children, action }: Props) {
  return (
    <div className={`banner ${level}`} role={role}>
      <p>{children}</p>
      {action ? (
        <button type="button" className="btn" onClick={action.run}>
          {action.label}
        </button>
      ) : null}
    </div>
  );
}
