import { APP_NAME } from "../name";

/** The name and its colon: two people, two dots. What goes after them is the fact. */
export function Logo() {
  return (
    <span className="logo">
      {APP_NAME}
      <svg viewBox="0 0 40 104" aria-hidden="true">
        <circle cx="20" cy="20" r="20" />
        <circle cx="20" cy="84" r="20" />
      </svg>
      <span className="sr-only">:</span>
    </span>
  );
}

/** The two dots coming together: something is being checked, and there is no result yet. */
export function Joining() {
  return (
    <span className="joining" aria-hidden="true">
      <i />
      <i />
    </span>
  );
}
