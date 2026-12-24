import { useCallback, useMemo, useRef, useState } from "react";
import { BRIEF_LIMITS, type Claim } from "@fcl/shared";
import { SPEAKER_NAME, type Place } from "../../components/model";
import "./numeros.css";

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

const same = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "accent" }) === 0;

/** The names of a conversation, in memory only. `previos`: those of the brief. */
export function usePersonas(previos: readonly string[] = []): Personas {
  const [added, setAdded] = useState<string[]>([]);
  const [who, setWho] = useState<Personas["who"]>({});
  const known = previos.join("\n");
  const nombres = useMemo(() => {
    const all = [...known.split("\n"), ...added].map((n) => n.trim()).filter(Boolean);
    return all.filter((n, i) => all.findIndex((x) => same(x, n)) === i);
  }, [known, added]);

  const asignar = useCallback((claimId: string, nombre: string | undefined) => setWho((w) => ({ ...w, [claimId]: nombre })), []);
  const anadir = useCallback(
    (nombre: string) => {
      const clean = nombre.replace(/\s+/g, " ").trim().slice(0, BRIEF_LIMITS.name);
      if (!clean) return undefined;
      const there = [...nombres, ...Object.values(SPEAKER_NAME)].find((n) => same(n, clean));
      if (!there) setAdded((a) => [...a, clean]);
      return there ?? clean;
    },
    [nombres],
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
  const [writing, setWriting] = useState(false);
  const [name, setName] = useState("");
  const add = useRef<HTMLButtonElement>(null);

  const call = place === "llamada";
  if (call && claim.speaker && claim.attribution !== "dudosa") return null;

  const chosen = personas.who[claim.id];
  const names = [...(call ? Object.values(SPEAKER_NAME) : []), ...personas.nombres];
  // A name taken off the brief afterwards is still the one assigned here.
  if (chosen && !names.includes(chosen)) names.push(chosen);

  const close = () => {
    setWriting(false);
    setName("");
    requestAnimationFrame(() => add.current?.focus());
  };

  return (
    <div className="num-quien" role="group" aria-label={`Quién dijo: ${claim.claim}`}>
      {names.length ? <span className="num-quien-t">Quién lo dijo</span> : null}
      {names.map((n) => (
        <button
          key={n}
          type="button"
          className="num-nombre"
          aria-pressed={n === chosen}
          title={n === chosen ? `Quitar a ${n}` : undefined}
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
            aria-label="Nombre"
            placeholder="Nombre"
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
          <button type="submit" className="num-nombre">
            {name.trim() ? "Añadir" : "Cancelar"}
          </button>
        </form>
      ) : (
        <button ref={add} type="button" className="num-nombre num-anadir" onClick={() => setWriting(true)}>
          Añadir nombre
        </button>
      )}
      <span className="num-sr" role="status">
        {chosen ? `Lo dijo ${chosen}.` : ""}
      </span>
    </div>
  );
}
