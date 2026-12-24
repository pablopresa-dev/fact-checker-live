import { useState, type ReactNode } from "react";
import type { Mode } from "@fcl/shared";
import { useLocale } from "../lib/i18n";
import { isSoundEnabled, playSoundSample, playVerdict, setSoundEnabled, unlockAudio } from "../lib/sounds";
import { Dialog } from "./Dialog";
import { LANGUAGES, languageName, modesFor, type Language } from "./model";

export interface SettingsProps {
  mode: Mode;
  onMode: (mode: Mode) => void;
  language: Language;
  onLanguage: (language: Language) => void;
}

/** Out of the way until somebody asks for it. */
export function SettingsMenu({ children }: { children: ReactNode }) {
  const locale = useLocale();
  const [open, setOpen] = useState(false);
  const label = locale === "en" ? "Settings" : "Ajustes";
  return (
    <>
      <button type="button" className="quiet" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {label}
      </button>
      {open ? (
        <Dialog title={label} onClose={() => setOpen(false)}>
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

const LANGUAGE_OPTIONS = (Object.keys(LANGUAGES) as Language[]).map((l) => [l, l] as const);

/** Turning it on gives an example, and a button lets the person hear all three tones. */
function Sound() {
  const locale = useLocale();
  const en = locale === "en";
  const [on, setOn] = useState(isSoundEnabled);
  const change = async (value: "no" | "si") => {
    const next = value === "si";
    setSoundEnabled(next);
    setOn(next);
    if (!next) return;
    await unlockAudio();
    playVerdict("respaldado");
  };
  return (
    <>
      <span className="field-label">{en ? "Sound" : "Sonido"}</span>
      <Choice
        name={en ? "Sound" : "Sonido"}
        options={en ? [["no", "Off"], ["si", "On"]] : [["no", "Apagado"], ["si", "Encendido"]]}
        value={on ? "si" : "no"}
        onChange={(v) => void change(v)}
      />
      <p className="hint">
        {en
          ? "A short tone when a card appears: down for false, up for true."
          : "Un tono corto cuando sale una tarjeta: baja si es falso y sube si es verdadero."}
      </p>
      {on ? (
        <button type="button" className="btn" onClick={() => void playSoundSample()}>
          {en ? "Hear how it sounds" : "Oír cómo suena"}
        </button>
      ) : null}
    </>
  );
}

/** `heard`: the language it is hearing, when it finds out by itself. */
export function Settings({ heard, mode, onMode, language, onLanguage }: SettingsProps & { heard?: string }) {
  const locale = useLocale();
  const en = locale === "en";
  const modes = modesFor(locale);
  const modeOptions = (Object.keys(modes) as Mode[]).map((m) => [m, modes[m].name] as const);
  return (
    <>
      <span className="field-label">{en ? "When to alert" : "Cuándo avisar"}</span>
      <Choice name={en ? "When to alert" : "Cuándo avisar"} options={modeOptions} value={mode} onChange={onMode} />
      <p className="hint two">{modes[mode].hint}</p>
      <span className="field-label">{en ? "Language" : "Idioma"}</span>
      <Choice name={en ? "Conversation language" : "Idioma de la conversación"} options={LANGUAGE_OPTIONS} value={language} onChange={onLanguage} />
      <p className="hint">
        {languageName(language, locale)}
        {language === "Auto" && heard ? (en ? `: now hearing ${heard}` : `: ahora oye ${heard}`) : ""}
      </p>
      <Sound />
    </>
  );
}
