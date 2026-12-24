import { useState } from "react";
import type { PublicConfig, UiLocale } from "@fcl/shared";
import { useLocale } from "../lib/i18n";
import { Dialog } from "./Dialog";

type Verifier = PublicConfig["verifier"] | undefined;

/** Where the facts are looked for, with the engine the server uses. The usual one goes to Wikipedia when Google fails. */
const searchedIn = (verifier: Verifier, locale: UiLocale) => {
  if (locale === "en") {
    return verifier === "google" ? "on Google" : verifier === "wikipedia" ? "on Wikipedia" : !verifier || verifier === "auto" ? "on Google or Wikipedia" : "online";
  }
  return verifier === "google" ? "en Google" : verifier === "wikipedia" ? "en Wikipedia" : !verifier || verifier === "auto" ? "en Google o Wikipedia" : "en internet";
};

/** Before listening, next to the button and without opening anything. It has to be what the code does. */
export function ListenNotice({ id, verifier }: { id: string; verifier: Verifier }) {
  const locale = useLocale();
  const en = locale === "en";
  const [open, setOpen] = useState(false);
  const where = searchedIn(verifier, locale);
  return (
    <div className="listen-notice">
      <p id={id}>
        {en
          ? `Audio is sent to Google for transcription, and claims are checked ${where}. Ask everyone speaking for permission.`
          : `El audio se envía a Google para transcribirlo y los datos se buscan ${where}. Pide permiso a quienes hablen.`}{" "}
        <button type="button" aria-haspopup="dialog" onClick={() => setOpen(true)}>
          {en ? "More details" : "Más detalles"}
        </button>
      </p>
      {open ? (
        <Dialog title={en ? "What happens to what's heard" : "Qué pasa con lo que se oye"} className="wide" onClose={() => setOpen(false)}>
          <ul className="facts">
            <li>
              <strong>{en ? "Audio goes to Google" : "El audio va a Google"}</strong>{" "}
              {en
                ? "Your browser sends it while you listen to turn speech into text. Pausing stops sending it. It doesn't go through our server and we don't store it."
                : "Tu navegador se lo envía mientras escuchas, para convertirlo en texto. Con la pausa deja de enviarse. No pasa por nuestro servidor y no lo guardamos."}
            </li>
            <li>
              <strong>{en ? "Text goes through our server" : "El texto pasa por nuestro servidor"}</strong>{" "}
              {en
                ? `It sends it to Google to spot checkable claims, and looks them up ${where}. It's deleted when you start another conversation or close the page.`
                : `Se lo envía a Google para encontrar los datos que se pueden comprobar, y los busca ${where}. Lo borra cuando empiezas otra conversación o cierras la página.`}
            </li>
            <li>
              <strong>{en ? "Only what you save stays on this device" : "En este dispositivo solo queda lo que tú guardes"}</strong>{" "}
              {en
                ? "From the conversation, only the claims with their verdict and any names or topics attached. Never the audio or the transcript."
                : "De la conversación, los datos con su veredicto y los nombres o temas que lleven. Nunca el audio ni la transcripción."}
            </li>
            <li>
              <strong>{en ? "Ask permission before starting" : "Pide permiso antes de empezar"}</strong>{" "}
              {en
                ? "Everyone speaking needs to know and agree."
                : "Quienes hablen tienen que saberlo y estar de acuerdo."}
            </li>
          </ul>
        </Dialog>
      ) : null}
    </div>
  );
}
