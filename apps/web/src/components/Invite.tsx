import { useLocale } from "../lib/i18n";
import { Logo } from "./Logo";

export function Invite({ state, onEnter }: { state: "needed" | "invalid" | "checking"; onEnter: (code: string) => void }) {
  const en = useLocale() === "en";
  return (
    <main className="invite">
      <Logo />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
          if (code) onEnter(code);
        }}
      >
        <h2>{en ? "Access by invitation" : "Acceso por invitación"}</h2>
        <label htmlFor="invite-code">{en ? "Invitation code" : "Código de invitación"}</label>
        <input id="invite-code" name="code" type="password" required autoComplete="off" autoFocus aria-invalid={state === "invalid"} />
        {state === "invalid" && (
          <p role="alert">{en ? "The code isn't valid. Check your invitation." : "El código no es válido. Revisa tu invitación."}</p>
        )}
        <button type="submit" className="main" disabled={state === "checking"}>
          {state === "checking" ? (en ? "Checking…" : "Comprobando…") : en ? "Enter" : "Entrar"}
        </button>
      </form>
    </main>
  );
}
