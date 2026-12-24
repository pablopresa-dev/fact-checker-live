import { useCallback, useMemo, useRef, useState } from "react";
import { BRIEF_LIMITS, type Claim, type UiLocale } from "@fcl/shared";
import { speakerNames, type Place } from "../../components/model";
import { useLocale } from "../../lib/i18n";

export interface Personas {
  nombres: string[];
  /** Names put by hand, by claim id. */
  who: Partial<Record<string, string>>;
  asignar: (claimId: string, nombre: string | undefined) => void;
  /** Gives back the name as it is in the list: «ana» when there is already an «Ana» is the same person. */
  anadir: (nombre: string) => string | undefined;
  /** For a new conversation. */
  limpiar: () => void;
}

const same = (a: string, b: string, locale: UiLocale) => a.localeCompare(b, locale, { sensitivity: "accent" }) === 0;

/** The names of a conversation, in memory only. `previos`: those of the brief. */
export function usePersonas(previos: readonly string[] = [], locale: UiLocale = "es"): Personas {
  const [added, setAdded] = useState<string[]>([]);
  const [who, setWho] = useState<Personas["who"]>({});
  const known = previos.join("\n");
  const nombres = useMemo(() => {
    const all = [...known.split("\n"), ...added].map((n) => n.trim()).filter(Boolean);
    return all.filter((n, i) => all.findIndex((x) => same(x, n, locale)) === i);
  }, [known, added, locale]);

  const asignar = useCallback((claimId: string, nombre: string | undefined) => setWho((w) => ({ ...w, [claimId]: nombre })), []);
  const anadir = useCallback(
    (nombre: string) => {
      const clean = nombre.replace(/\s+/g, " ").trim().slice(0, BRIEF_LIMITS.name);
      if (!clean) return undefined;
      const there = [...nombres, ...Object.values(speakerNames(locale))].find((n) => same(n, clean, locale));
      if (!there) setAdded((a) => [...a, clean]);
      return there ?? clean;
    },
    [nombres, locale],
  );
  const limpiar = useCallback(() => {
    setAdded([]);
    setWho({});
  }, []);
  return useMemo(() => ({ nombres, who, asignar, anadir, limpiar }), [nombres, who, asignar, anadir, limpiar]);
}

interface Props {
  claim: Claim;
  place: Place;
  personas: Personas;
}

/** Who said it, by hand and only if somebody wants to. In a call it shows only when the voice is in doubt. */
export function QuienLoDijo({ claim, place, personas }: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const [writing, setWriting] = useState(false);
  const [name, setName] = useState("");
  const add = useRef<HTMLButtonElement>(null);

  const call = place === "llamada";
  if (call && claim.speaker && claim.attribution !== "dudosa") return null;

  const chosen = personas.who[claim.id];
  const names = [...(call ? Object.values(speakerNames(locale)) : []), ...personas.nombres];
  // A name taken off the brief afterwards is still the one assigned here.
  if (chosen && !names.includes(chosen)) names.push(chosen);

  const close = () => {
    setWriting(false);
    setName("");
    requestAnimationFrame(() => add.current?.focus());
  };

  return (
    <div className="said-by" role="group" aria-label={en ? `Who said: ${claim.claim}` : `Quién dijo: ${claim.claim}`}>
      <span className="who">{en ? "Who said it?" : "¿Quién lo ha dicho?"}</span>
      {names.map((n) => (
        <button
          key={n}
          type="button"
          className="quiet"
          aria-pressed={n === chosen}
          title={n === chosen ? (en ? `Remove ${n}` : `Quitar a ${n}`) : undefined}
          onClick={() => personas.asignar(claim.id, n === chosen ? undefined : n)}
        >
          {n}
          {n === chosen ? <span aria-hidden="true"> ✕</span> : null}
        </button>
      ))}
      {writing ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const added = personas.anadir(name);
            if (added) personas.asignar(claim.id, added);
            close();
          }}
        >
          <input
            autoFocus
            value={name}
            maxLength={BRIEF_LIMITS.name}
            aria-label={en ? "Name" : "Nombre"}
            placeholder={en ? "Name" : "Nombre"}
            autoComplete="off"
            enterKeyHint="done"
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              e.stopPropagation();
              e.preventDefault();
              close();
            }}
          />
          <button type="submit" className="quiet">
            {name.trim() ? (en ? "Add" : "Añadir") : en ? "Cancel" : "Cancelar"}
          </button>
        </form>
      ) : (
        <button ref={add} type="button" className="quiet add" onClick={() => setWriting(true)}>
          {en ? "Add name" : "Añadir nombre"}
        </button>
      )}
      <span className="sr-only" role="status">
        {chosen ? (en ? `Said by ${chosen}.` : `Lo dijo ${chosen}.`) : ""}
      </span>
    </div>
  );
}
