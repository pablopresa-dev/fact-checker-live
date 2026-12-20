export function Invite({ state, onEnter }: { state: "needed" | "invalid" | "checking"; onEnter: (code: string) => void }) {
  return (
    <main className="invite">
      <div className="bg-glow" aria-hidden="true" />
      <form
        onSubmit={(event) => {
          event.preventDefault();
          const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
          if (code) onEnter(code);
        }}
      >
        <h1>Acceso por invitación</h1>
        <label htmlFor="invite-code">Código de invitación</label>
        <input id="invite-code" name="code" type="password" required autoComplete="off" autoFocus aria-invalid={state === "invalid"} />
        {state === "invalid" && <p role="alert">El código no es válido. Revisa tu invitación.</p>}
        <button type="submit" disabled={state === "checking"}>
          {state === "checking" ? "Comprobando…" : "Entrar"}
        </button>
      </form>
    </main>
  );
}
