import { useState } from "react";
import type { PublicConfig } from "@fcl/shared";
import { Dialog } from "./Dialog";

type Verifier = PublicConfig["verifier"] | undefined;

/** Where the facts are looked for, with the engine the server uses. The usual one goes to Wikipedia when Google fails. */
const searchedIn = (verifier: Verifier) =>
  verifier === "google" ? "en Google" : verifier === "wikipedia" ? "en Wikipedia" : !verifier || verifier === "auto" ? "en Google o Wikipedia" : "en internet";

/** Before listening, next to the button and without opening anything. It has to be what the code does. */
export function ListenNotice({ id, verifier }: { id: string; verifier: Verifier }) {
  const [open, setOpen] = useState(false);
  const where = searchedIn(verifier);
  return (
    <div className="listen-notice">
      <p id={id}>
        El audio se envía a Google para transcribirlo y los datos se buscan {where}. Pide permiso a quienes hablen.{" "}
        <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          Más detalles
        </button>
      </p>
      {open ? (
        <Dialog title="Qué pasa con lo que se oye" className="wide" onClose={() => setOpen(false)}>
          <ul className="facts">
            <li>
              <strong>El audio va a Google</strong> Tu navegador se lo envía mientras escuchas, para convertirlo en texto. Con la pausa deja
              de enviarse. No pasa por nuestro servidor y no lo guardamos.
            </li>
            <li>
              <strong>El texto pasa por nuestro servidor</strong> Se lo envía a Google para encontrar los datos que se pueden comprobar, y los
              busca {where}. Lo borra cuando empiezas otra conversación o cierras la página.
            </li>
            <li>
              <strong>En este dispositivo solo queda lo que tú guardes</strong> De la conversación, los datos con su veredicto y los
              nombres o temas que lleven. Nunca el audio ni la transcripción.
            </li>
            <li>
              <strong>Pide permiso antes de empezar</strong> Quienes hablen tienen que saberlo y estar de acuerdo.
            </li>
          </ul>
        </Dialog>
      ) : null}
    </div>
  );
}
