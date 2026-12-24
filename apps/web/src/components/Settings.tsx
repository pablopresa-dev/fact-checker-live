import { useState, type ReactNode } from "react";
import type { Mode } from "@fcl/shared";
import { isSoundEnabled, playVerdict, setSoundEnabled, unlockAudio } from "../lib/sounds";
import { Dialog } from "./Dialog";
import { LANGUAGES, MODES, type Language } from "./model";

export interface SettingsProps {
  mode: Mode;
  onMode: (mode: Mode) => void;
  language: Language;
  onLanguage: (language: Language) => void;
}

/** Out of the way until somebody asks for it. */
export function SettingsMenu({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        Ajustes
      </button>
      {open ? (
        <Dialog title="Ajustes" onClose={() => setOpen(false)}>
          {children}
        </Dialog>
      ) : null}
    </>
  );
}

interface ChoiceProps<T extends string> {
  name: string;
  options: readonly (readonly [T, string])[];
  value: T;
  onChange: (value: T) => void;
  className?: string;
}

/** One option among a few, all of them in sight. */
export function Choice<T extends string>({ name, options, value, onChange, className = "" }: ChoiceProps<T>) {
  return (
    <div className={`choice ${className}`} role="group" aria-label={name}>
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={key === value} onClick={() => onChange(key)}>
          {text}
        </button>
      ))}
    </div>
  );
}

const MODE_OPTIONS = (Object.keys(MODES) as Mode[]).map((m) => [m, MODES[m].name] as const);
const LANGUAGE_OPTIONS = (Object.keys(LANGUAGES) as Language[]).map((l) => [l, l] as const);

/** Turning it on gives an example, unless the microphone is open. */
function Sound() {
  const [on, setOn] = useState(isSoundEnabled);
  const change = async (value: "no" | "si") => {
    setSoundEnabled(value === "si");
    setOn(value === "si");
    if (value !== "si") return;
    await unlockAudio();
    playVerdict("respaldado");
  };
  return (
    <>
      <span className="field-label">Sonido</span>
      <Choice name="Sonido" options={[["no", "Apagado"], ["si", "Encendido"]]} value={on ? "si" : "no"} onChange={(v) => void change(v)} />
      <p className="hint">Un tono corto con cada veredicto. Calla mientras el micrófono está abierto, para no colarse en la conversación.</p>
    </>
  );
}

/** `heard`: the language it is hearing, when it finds out by itself. */
export function Settings({ heard, mode, onMode, language, onLanguage }: SettingsProps & { heard?: string }) {
  return (
    <>
      <span className="field-label">Cuándo avisar</span>
      <Choice name="Cuándo avisar" options={MODE_OPTIONS} value={mode} onChange={onMode} />
      <p className="hint two">{MODES[mode].hint}</p>
      <span className="field-label">Idioma</span>
      <Choice name="Idioma de la conversación" options={LANGUAGE_OPTIONS} value={language} onChange={onLanguage} />
      <p className="hint">
        {LANGUAGES[language].name}
        {language === "Auto" && heard ? `: ahora oye ${heard}` : ""}
      </p>
      <Sound />
    </>
  );
}
