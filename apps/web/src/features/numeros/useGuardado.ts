import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { alCambiarSiempre, almacenLocal, leerSiempre, ponerSiempre, type Almacen } from "./almacen";
import { construirSesion, type Conversacion } from "./datos";

export const useSiempre = () => useSyncExternalStore(alCambiarSiempre, leerSiempre);

/**
 * nada: nothing to keep yet. pregunta: waiting for an answer. guardando, guardada and error: there is permission.
 * rechazada: this conversation is not kept, by answer or because it was deleted.
 */
export type EstadoGuardado = "nada" | "pregunta" | "guardando" | "guardada" | "error" | "rechazada";

export interface Guardado {
  estado: EstadoGuardado;
  /** Claims that are, or would be, kept. */
  frases: number;
  siempre: boolean;
  guardar: (siempre: boolean) => void;
  rechazar: () => void;
  quitar: () => void;
  noGuardarSiempre: () => void;
}

/**
 * Saves the conversation in this device, only with permission: for this one, or «Guardar siempre». While there is
 * permission it follows the changes, always over the same record.
 */
export function useGuardado(conversacion: Conversacion, almacen: Almacen = almacenLocal): Guardado {
  const { claims, place, span, topics, guesses, who, title } = conversacion;
  const from = span?.from;
  const to = span?.to;
  const session = useMemo(
    () => construirSesion({ claims, place, topics, guesses, who, title, ...(from !== undefined && to !== undefined && { span: { from, to } }) }),
    [claims, place, from, to, topics, guesses, who, title],
  );
  const id = session?.id;
  const siempre = useSiempre();
  const [answers, setAnswers] = useState<Record<string, "si" | "no">>({});
  const [result, setResult] = useState<{ id: string; estado: "guardada" | "error" }>();
  /** Conversations already looked for in the device, so as not to ask again about one that is there. */
  const [looked, setLooked] = useState<string>();
  const saved = useRef<string>(undefined);

  const answer = useCallback((which: string, what: "si" | "no") => setAnswers((a) => ({ ...a, [which]: what })), []);

  useEffect(() => {
    if (!id) return;
    let current = true;
    almacen
      .tiene(id)
      .then((there) => {
        if (current && there) setAnswers((a) => (a[id] ? a : { ...a, [id]: "si" }));
      })
      .catch(() => {}) // It will be told when somebody tries to save.
      .finally(() => current && setLooked(id));
    return () => {
      current = false;
    };
  }, [id, almacen]);

  // Deleted in «En números» while it is still open: it must not come back by itself.
  useEffect(
    () =>
      almacen.alBorrar((deleted) => {
        if (!id || (deleted && deleted !== id)) return;
        saved.current = undefined;
        answer(id, "no");
      }),
    [id, almacen, answer],
  );

  const reply = id ? answers[id] : undefined;
  const allowed = !!id && looked === id && reply !== "no" && (reply === "si" || siempre);

  const save = useCallback(() => {
    if (!session) return;
    // The end moves with every word: to the minute is enough, and it does not write all the time.
    const key = JSON.stringify({ ...session, endedAt: Math.floor(session.endedAt / 60_000) });
    if (saved.current === key) return;
    saved.current = key;
    almacen.guardar(session).then(
      () => setResult({ id: session.id, estado: "guardada" }),
      () => {
        if (saved.current === key) saved.current = undefined;
        setResult({ id: session.id, estado: "error" });
      },
    );
  }, [session, almacen]);

  useEffect(() => {
    if (allowed) save();
  }, [allowed, save]);

  const estado: EstadoGuardado =
    !id || looked !== id ? "nada" : reply === "no" ? "rechazada" : !allowed ? "pregunta" : result?.id === id ? result.estado : "guardando";

  return {
    estado,
    frases: session?.claims.length ?? 0,
    siempre,
    guardar: (always) => {
      if (!id) return;
      if (always) ponerSiempre(true);
      answer(id, "si");
      setResult(undefined);
      save();
    },
    rechazar: () => id && answer(id, "no"),
    quitar: () => {
      if (!id) return;
      almacen.borrar(id).catch(() => setResult({ id, estado: "error" }));
    },
    noGuardarSiempre: () => {
      // This one was already kept: turning the setting off is about the next ones.
      if (id && allowed) answer(id, "si");
      ponerSiempre(false);
    },
  };
}

const LO_DEMAS = "Lo demás se borra al empezar otra conversación o cerrar la página.";

/** What is kept and what is not, for every screen that says it. It has to be true with each setting and each answer. */
export function fraseGuardado({ estado, siempre }: Pick<Guardado, "estado" | "siempre">): string {
  switch (estado) {
    case "guardada":
    case "guardando":
      return `Los resultados se guardan en este dispositivo. ${LO_DEMAS}`;
    case "error":
      return "Lo que no se haya podido guardar se borra al empezar otra conversación o cerrar la página.";
    case "rechazada":
      return "No se guarda, salvo lo que tú descargues: se borra al empezar otra conversación o cerrar la página.";
    default:
      return siempre
        ? `Cuando haya algún dato comprobado, los resultados se guardarán en este dispositivo. ${LO_DEMAS}`
        : `Solo se guarda lo que tú decidas al terminar. ${LO_DEMAS}`;
  }
}
