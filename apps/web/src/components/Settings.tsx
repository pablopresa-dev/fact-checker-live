import type { Mode } from "@fcl/shared";
import { LANGUAGES, MODES, type Language } from "./model";

export interface SettingsProps {
  mode: Mode;
  onMode: (mode: Mode) => void;
  language: Language;
  onLanguage: (language: Language) => void;
}

export function ModePicker({ mode, onMode }: Pick<SettingsProps, "mode" | "onMode">) {
  return (
    <div className="modes" role="group" aria-label="Cuándo avisar">
      {(Object.keys(MODES) as Mode[]).map((m) => (
        <button
          key={m}
          type="button"
          className={mode === m ? "active" : ""}
          aria-pressed={mode === m}
          onClick={() => onMode(m)}
          title={MODES[m].hint}
        >
          {MODES[m].name}
        </button>
      ))}
    </div>
  );
}

export function LanguagePicker({ language, onLanguage }: Pick<SettingsProps, "language" | "onLanguage">) {
  return (
    <div className="modes languages" role="group" aria-label="Idioma de la conversación">
      {(Object.keys(LANGUAGES) as Language[]).map((key) => (
        <button
          key={key}
          type="button"
          className={language === key ? "active" : ""}
          aria-pressed={language === key}
          onClick={() => onLanguage(key)}
          title={LANGUAGES[key].name}
        >
          {key}
        </button>
      ))}
    </div>
  );
}

/** The same choices with room to explain them, before starting. */
export function Settings(props: SettingsProps) {
  return (
    <div className="settings">
      <div>
        <span className="field-label">Cuándo avisar</span>
        <ModePicker {...props} />
        <p className="hint">{MODES[props.mode].hint}</p>
      </div>
      <div>
        <span className="field-label">Idioma</span>
        <LanguagePicker {...props} />
        <p className="hint">{LANGUAGES[props.language].name}</p>
      </div>
    </div>
  );
}
