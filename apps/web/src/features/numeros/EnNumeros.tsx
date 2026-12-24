import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import type { Guess, Label } from "@fcl/shared";
import { Logo } from "../../components/Logo";
import { GUESSES, LABEL_ICON, closed, plural, type Place } from "../../components/model";
import { useBackStep } from "../../components/useBackStep";
import { labelText, topicText, useLocale } from "../../lib/i18n";
import { almacenLocal, ponerSiempre, type Almacen } from "./almacen";
import { Barra } from "./Barra";
import {
  MINIMO, agrupar, cifra, conclusion, contar, filtrar, frasesDe, frasesTexto, lugarTexto, nombreDia, nombreSesion, observaciones,
  pronosticos, type Cuenta, type Filtro, type Frase, type Por,
} from "./calculo";
import type { SavedSession } from "./datos";
import { sesionesDeEjemplo } from "./ejemplo";
import { aCsv, aJson, nombreArchivo } from "./exportar";
import { useSiempre } from "./useGuardado";

interface Props {
  onBack: () => void;
  /** Only the preview passes another one. */
  almacen?: Almacen;
}

type Datos = { estado: "leyendo" } | { estado: "error" } | { estado: "listo"; sesiones: SavedSession[]; ilegibles: number };

/** `grupo: undefined` is the big bar. Without `veredicto`, all of them. */
interface Abierto {
  grupo?: string;
  veredicto?: Guess;
}

function Opciones<T>({ nombre, opciones, valor, onValor }: { nombre: string; opciones: [T, string][]; valor: T; onValor: (v: T) => void }) {
  const id = useId();
  return (
    <div className="num-campo">
      <span id={id}>{nombre}</span>
      <div className="choice wrap" role="group" aria-labelledby={id}>
        {opciones.map(([v, text]) => (
          <button key={text} type="button" aria-pressed={v === valor} onClick={() => onValor(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

/** The same figures for whoever cannot see the bars. */
function Tabla({ titulo, primera, filas }: { titulo: string; primera: string; filas: { nombre: string; cuenta: Cuenta }[] }) {
  const locale = useLocale();
  const en = locale === "en";
  return (
    <div className="sr-only">
      <table>
        <caption>{titulo}</caption>
        <thead>
          <tr>
            {[primera, en ? "Claims" : "Frases", ...GUESSES.map((v) => labelText(v, locale)), labelText("sin_datos", locale)].map((h) => (
              <th key={h} scope="col">
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {filas.map(({ nombre, cuenta }, i) => (
            <tr key={i}>
              <th scope="row">{nombre}</th>
              <td>{cuenta.total}</td>
              {GUESSES.map((v) => (
                <td key={v}>{cuenta.total >= MINIMO ? `${cuenta[v]} (${cifra(cuenta, v, locale)})` : cuenta[v]}</td>
              ))}
              <td>{cuenta.sin_datos}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const PRIMERAS = 8;

function Veredicto({ label, frases, now }: { label: Label; frases: Frase[]; now: number }) {
  const locale = useLocale();
  const en = locale === "en";
  const [all, setAll] = useState(false);
  const shown = all ? frases : frases.slice(0, PRIMERAS);
  const more = frases.length - shown.length;
  return (
    <section className={`num-grupo ${label}`}>
      <h4>
        <i aria-hidden="true">{LABEL_ICON[label]}</i> {labelText(label, locale)} <span>{frases.length}</span>
      </h4>
      <ul>
        {shown.map(({ frase, sesion }) => (
          <li key={`${sesion.id} ${frase.id}`}>
            <p>{closed(frase.claim)}</p>
            <small>
              {[frase.who, frase.topic && topicText(frase.topic, locale), nombreSesion(sesion, locale), nombreDia(frase.at, now, locale)]
                .filter(Boolean)
                .join(" · ")}
            </small>
          </li>
        ))}
      </ul>
      {more > 0 ? (
        <button type="button" className="btn" onClick={() => setAll(true)}>
          {en ? `Show ${plural(more, "more claim", "more claims")}` : `Ver ${plural(more, "frase", "frases")} más`}
        </button>
      ) : null}
    </section>
  );
}

interface DetalleProps {
  id: string;
  nombre: string;
  frases: Frase[];
  veredicto?: Guess;
  now: number;
  onTodas: () => void;
  onCerrar: () => void;
  children?: ReactNode;
}

function Detalle({ id, nombre, frases, veredicto, now, onTodas, onCerrar, children }: DetalleProps) {
  const en = useLocale() === "en";
  const labels: Label[] = veredicto ? [veredicto] : [...GUESSES, "sin_datos"];
  return (
    <div id={id} className="num-detalle" role="region" aria-label={en ? `Claims for ${nombre}` : `Frases de ${nombre}`}>
      <div className="num-veredictos">
        {labels.map((label) => {
          const own = frases.filter((f) => f.frase.label === label).sort((a, b) => b.frase.at - a.frase.at);
          return own.length ? <Veredicto key={label} label={label} frases={own} now={now} /> : null;
        })}
      </div>
      <div className="row">
        {veredicto && frases.some((f) => f.frase.label !== veredicto) ? (
          <button type="button" className="btn" onClick={onTodas}>
            {en ? "Show all verdicts" : "Ver todos los veredictos"}
          </button>
        ) : null}
        <button type="button" className="btn" onClick={onCerrar}>
          {en ? "Close" : "Cerrar"}
        </button>
        {children}
      </div>
    </div>
  );
}

/** Two steps, in place. The focus goes to the way out, not to the deletion. */
function Borrar({ boton, pregunta, onBorrar }: { boton: string; pregunta: string; onBorrar: () => void }) {
  const en = useLocale() === "en";
  const [asking, setAsking] = useState(false);
  if (!asking) {
    return (
      <button type="button" className="btn num-peligro" onClick={() => setAsking(true)}>
        {boton}
      </button>
    );
  }
  return (
    <div className="num-confirma" role="group" aria-label={pregunta}>
      <p role="alert">{pregunta}</p>
      <div className="row">
        <button type="button" className="btn num-peligro" onClick={onBorrar}>
          {en ? "Yes, delete" : "Sí, borrar"}
        </button>
        <button type="button" className="btn" autoFocus onClick={() => setAsking(false)}>
          {en ? "Cancel" : "Cancelar"}
        </button>
      </div>
    </div>
  );
}

function descargar(content: string, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function EnNumeros({ onBack, almacen = almacenLocal }: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const [datos, setDatos] = useState<Datos>({ estado: "leyendo" });
  const [ejemplo, setEjemplo] = useState<SavedSession[]>();
  const [filtro, setFiltro] = useState<Filtro>({ dias: null, lugar: null });
  const [por, setPor] = useState<Por>("tema");
  const [abierto, setAbierto] = useState<Abierto>();
  const [aviso, setAviso] = useState("");
  const [now, setNow] = useState(Date.now);
  const siempre = useSiempre();
  const title = useRef<HTMLHeadingElement>(null);
  useBackStep(true, onBack);

  const porOptions: [Por, string][] = [
    ["tema", en ? "Topic" : "Tema"],
    ["conversacion", en ? "Conversation" : "Conversación"],
    ["dia", en ? "Day" : "Día"],
    ["persona", en ? "Person" : "Persona"],
    ["lugar", en ? "Place" : "Lugar"],
  ];
  const fechaOptions: [Filtro["dias"], string][] = [
    [7, en ? "7 days" : "7 días"],
    [30, en ? "30 days" : "30 días"],
    [null, en ? "All" : "Todo"],
  ];
  const lugarOptions: [Place | null, string][] = [
    [null, en ? "All" : "Todo"],
    ["persona", lugarTexto("persona", locale)],
    ["llamada", lugarTexto("llamada", locale)],
  ];

  const leer = useCallback(async () => {
    try {
      setDatos({ estado: "listo", ...(await almacen.listar()) });
    } catch {
      setDatos({ estado: "error" });
    }
    setNow(Date.now());
  }, [almacen]);

  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
    void leer();
  }, [leer]);

  /** The example never mixes with what is saved: it is one or the other. */
  const sesiones = useMemo(() => ejemplo ?? (datos.estado === "listo" ? datos.sesiones : []), [ejemplo, datos]);
  const vistas = useMemo(() => filtrar(sesiones, filtro, now), [sesiones, filtro, now]);
  const frases = useMemo(() => frasesDe(vistas), [vistas]);
  const total = useMemo(() => contar(frases), [frases]);
  const grupos = useMemo(() => agrupar(vistas, por, now, locale), [vistas, por, now, locale]);
  const notas = useMemo(() => [...observaciones(vistas, locale), pronosticos(vistas, locale)].filter((x) => x !== undefined), [vistas, locale]);

  const cambiar = (example: SavedSession[] | undefined) => {
    setEjemplo(example);
    setFiltro({ dias: null, lugar: null });
    setPor("tema");
    setAbierto(undefined);
    setAviso("");
    title.current?.focus();
    window.scrollTo(0, 0);
  };

  /** Pressing what is open closes it. */
  const abrir = (next: Abierto) =>
    setAbierto((a) => (a && a.grupo === next.grupo && a.veredicto === next.veredicto ? undefined : next));

  const borrar = async (action: Promise<void>, done: string) => {
    try {
      await action;
      setAbierto(undefined);
      setAviso(done);
    } catch {
      setAviso(en ? "Couldn't delete. Try again." : "No se ha podido borrar. Inténtalo otra vez.");
    }
    await leer();
    title.current?.focus({ preventScroll: true });
  };

  const exportar = (ext: "csv" | "json") => {
    const name = nombreArchivo(Date.now(), ext, locale);
    descargar(ext === "csv" ? aCsv(sesiones, locale) : aJson(sesiones), name, ext === "csv" ? "text/csv;charset=utf-8" : "application/json");
    setAviso(
      en
        ? `Downloaded ${name}, with ${frasesTexto(frasesDe(sesiones).length, "en")}.`
        : `Descargado ${name}, con ${frasesTexto(frasesDe(sesiones).length, "es")}.`,
    );
  };

  const listo = ejemplo || datos.estado === "listo";
  const vacio = !sesiones.length;
  const ilegibles = !ejemplo && datos.estado === "listo" ? datos.ilegibles : 0;
  const abiertoTotal = abierto && abierto.grupo === undefined ? abierto : undefined;
  const nombrePor = porOptions.find(([key]) => key === por)![1];

  return (
    <main className="page num">
      <header className="top">
        <h1>
          <Logo />
        </h1>
        <div className="top-right">
          <button type="button" className="quiet" onClick={onBack}>
            {en ? "Back" : "Volver"}
          </button>
        </div>
      </header>
      <h2 className="num-titulo" ref={title} tabIndex={-1}>
        {en ? "In numbers" : "En números"}
      </h2>

      {ejemplo ? (
        <div className="num-ejemplo">
          <p>
            <strong>{en ? "Example." : "Ejemplo."}</strong>{" "}
            {en ? "Made-up conversations: they aren't yours and aren't saved." : "Conversaciones inventadas: no son tuyas ni se guardan."}
          </p>
          <button type="button" className="btn" onClick={() => cambiar(undefined)}>
            {en ? "Exit example" : "Salir del ejemplo"}
          </button>
        </div>
      ) : null}

      <p className="num-aviso" role="status">
        {aviso}
      </p>

      {!listo && datos.estado === "leyendo" ? <p className="num-nota">{en ? "Reading saved data…" : "Leyendo lo guardado…"}</p> : null}

      {!ejemplo && datos.estado === "error" ? (
        <section className="num-vacio">
          <h3>{en ? "Can't read saved data" : "No se puede leer lo guardado"}</h3>
          <p>
            {en
              ? "This browser doesn't allow saving or reading data here. This often happens in private windows."
              : "Este navegador no deja guardar ni leer datos aquí. Suele pasar en ventanas privadas."}
          </p>
          <div className="row">
            <button type="button" className="main" onClick={() => void leer()}>
              {en ? "Retry" : "Reintentar"}
            </button>
            <button type="button" className="btn" onClick={() => cambiar(sesionesDeEjemplo(Date.now(), locale))}>
              {en ? "See an example" : "Ver un ejemplo"}
            </button>
          </div>
        </section>
      ) : null}

      {listo && vacio ? (
        <section className="num-vacio">
          <h3>
            {en
              ? "Here you'll see how many claims were true, debatable, or false"
              : "Aquí verás cuántas frases eran verdaderas, debatibles o falsas"}
          </h3>
          <p>
            {en
              ? "By topic, conversation, day, person, and place. To get started, finish a conversation with at least one checked claim and press “Save” in the summary."
              : "Por tema, conversación, día, persona y lugar. Para empezar, termina una conversación con algún dato comprobado y pulsa «Guardar» en el resumen."}
          </p>
          <button type="button" className="main" onClick={() => cambiar(sesionesDeEjemplo(Date.now(), locale))}>
            {en ? "See an example" : "Ver un ejemplo"}
          </button>
        </section>
      ) : null}

      {listo && !vacio ? (
        <>
          <p className="num-conclusion">
            {frases.length ? conclusion(total, locale) : en ? "No claims match these filters." : "No hay frases con estos filtros."}
          </p>

          {total.total ? (
            <>
              <Barra
                nombre={en ? "Overall" : "En total"}
                cuenta={total}
                grande
                elegido={abiertoTotal?.veredicto}
                onElegir={(veredicto) => abrir({ veredicto })}
              />
              <Tabla
                titulo={en ? "All claims" : "Todas las frases"}
                primera={en ? "Group" : "Conjunto"}
                filas={[{ nombre: en ? "Overall" : "En total", cuenta: total }]}
              />
            </>
          ) : null}
          {total.total && total.sin_datos ? (
            <p className="num-nota">
              {en
                ? `And ${total.sin_datos} with not enough data, excluded from percentages.`
                : `Y ${total.sin_datos} sin datos, fuera de los porcentajes.`}
            </p>
          ) : null}
          {frases.length ? (
            <button
              type="button"
              className="btn num-todas"
              aria-expanded={!!abiertoTotal && !abiertoTotal.veredicto}
              onClick={() => abrir({})}
            >
              {abiertoTotal && !abiertoTotal.veredicto
                ? en ? "Hide claims" : "Ocultar las frases"
                : en ? "Show all claims" : "Ver todas las frases"}
            </button>
          ) : null}
          {abiertoTotal && frases.length ? (
            <Detalle
              key={abiertoTotal.veredicto ?? "todas"}
              id="num-detalle-total"
              nombre={en ? "all conversations" : "todas las conversaciones"}
              frases={frases}
              veredicto={abiertoTotal.veredicto}
              now={now}
              onTodas={() => setAbierto({})}
              onCerrar={() => setAbierto(undefined)}
            />
          ) : null}

          {notas.length ? (
            <ul className="num-notas" aria-label={en ? "Highlights" : "Observaciones"}>
              {notas.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}

          <div className="num-mandos">
            <Opciones
              nombre={en ? "Group by" : "Ver por"}
              opciones={porOptions}
              valor={por}
              onValor={(v) => {
                setPor(v);
                setAbierto(undefined);
              }}
            />
            <Opciones
              nombre={en ? "Dates" : "Fechas"}
              opciones={fechaOptions}
              valor={filtro.dias}
              onValor={(dias) => {
                setFiltro((f) => ({ ...f, dias }));
                setAbierto(undefined);
              }}
            />
            <Opciones
              nombre={en ? "Place" : "Lugar"}
              opciones={lugarOptions}
              valor={filtro.lugar}
              onValor={(lugar) => {
                setFiltro((f) => ({ ...f, lugar }));
                setAbierto(undefined);
              }}
            />
          </div>

          {por === "persona" && grupos.length ? (
            <p className="num-nota">
              {en
                ? "Counts checked claims, not people: with only a few, percentages don't say much."
                : "Cuenta frases comprobadas, no juzga a nadie: con pocas, el porcentaje dice poco."}
            </p>
          ) : null}

          {grupos.length ? (
            <>
              <ul className="num-leyenda" aria-label={en ? "Bar colors" : "Colores de las barras"}>
                {GUESSES.map((v) => (
                  <li key={v} className={v}>
                    <i aria-hidden="true">{LABEL_ICON[v]}</i> {labelText(v, locale)}
                  </li>
                ))}
                <li className="num-leyenda-n">
                  {en
                    ? `With fewer than ${MINIMO} claims, counts instead of percentages`
                    : `Con menos de ${MINIMO} frases, número en vez de porcentaje`}
                </li>
              </ul>
              <ul className="num-filas">
                {grupos.map((g, i) => {
                  const open = abierto?.grupo === g.clave ? abierto : undefined;
                  const id = `num-detalle-${i}`;
                  const whole = por === "conversacion" ? sesiones.find((s) => s.id === g.clave) : undefined;
                  return (
                    <li key={g.clave} className="num-fila">
                      <button
                        type="button"
                        className="num-nombre-fila"
                        aria-expanded={!!open}
                        aria-controls={open ? id : undefined}
                        onClick={() => setAbierto(open ? undefined : { grupo: g.clave })}
                      >
                        <strong>{g.nombre}</strong>
                        <span>
                          {g.detalle ? <span className="num-cuando">{g.detalle}</span> : null}
                          <span className="num-cuantas">
                            {frasesTexto(g.cuenta.total, locale)}
                            {g.cuenta.sin_datos
                              ? en
                                ? ` and ${g.cuenta.sin_datos} with not enough data`
                                : ` y ${g.cuenta.sin_datos} sin datos`
                              : ""}
                          </span>
                        </span>
                      </button>
                      {g.cuenta.total ? (
                        <Barra
                          nombre={g.nombre}
                          cuenta={g.cuenta}
                          elegido={open?.veredicto}
                          onElegir={(veredicto) => abrir({ grupo: g.clave, veredicto })}
                        />
                      ) : (
                        <p className="num-nota">
                          {en ? "Nothing to compare: not enough data." : "Nada que comparar: no hubo datos."}
                        </p>
                      )}
                      {open ? (
                        <Detalle
                          key={open.veredicto ?? "todas"}
                          id={id}
                          nombre={g.nombre}
                          frases={g.frases}
                          veredicto={open.veredicto}
                          now={now}
                          onTodas={() => setAbierto({ grupo: g.clave })}
                          onCerrar={() => setAbierto(undefined)}
                        >
                          {whole && !ejemplo ? (
                            <Borrar
                              boton={en ? "Delete this conversation" : "Borrar esta conversación"}
                              pregunta={
                                en
                                  ? `Delete this conversation, with ${plural(whole.claims.length, "claim", "claims")}? This can't be undone.`
                                  : `¿Borrar esta conversación, con ${plural(whole.claims.length, "frase", "frases")}? No se puede deshacer.`
                              }
                              onBorrar={() =>
                                void borrar(almacen.borrar(whole.id), en ? "Conversation deleted." : "Conversación borrada.")
                              }
                            />
                          ) : null}
                        </Detalle>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <Tabla
                titulo={en ? `Claims by ${nombrePor.toLowerCase()}` : `Frases por ${nombrePor.toLowerCase()}`}
                primera={nombrePor}
                filas={grupos.map((g) => ({ nombre: g.detalle ? `${g.nombre}, ${g.detalle}` : g.nombre, cuenta: g.cuenta }))}
              />
            </>
          ) : (
            <button type="button" className="btn" onClick={() => setFiltro({ dias: null, lugar: null })}>
              {en ? "Clear filters" : "Quitar los filtros"}
            </button>
          )}
        </>
      ) : null}

      {!ejemplo && datos.estado === "listo" && (!vacio || ilegibles || siempre) ? (
        <section className="num-gestion" aria-labelledby="num-gestion">
          <h3 id="num-gestion">{en ? "Saved data" : "Lo guardado"}</h3>
          <p>
            {en
              ? "Stored only on this device: date, place, and claims with their verdicts, plus any titles, topics, names, and guesses."
              : "Está solo en este dispositivo: fecha, lugar y afirmaciones con su veredicto y, si los hay, título, temas, nombres y pronósticos."}
          </p>
          {ilegibles ? (
            <p>
              {en
                ? `There ${ilegibles === 1 ? "is 1 conversation" : `are ${ilegibles} conversations`} from another version of the app that can't be read here. “Delete all” removes ${ilegibles === 1 ? "it" : "them"} too.`
                : `Hay ${plural(ilegibles, "conversación", "conversaciones")} de otra versión de la app que no se ${ilegibles === 1 ? "puede" : "pueden"} leer aquí. «Borrar todo» también ${ilegibles === 1 ? "la" : "las"} quita.`}
            </p>
          ) : null}
          <label className="pick">
            <input
              type="checkbox"
              checked={siempre}
              onChange={(e) => {
                ponerSiempre(e.target.checked);
                setAviso(
                  en
                    ? e.target.checked
                      ? "New conversations will be saved automatically."
                      : "You'll be asked before saving each conversation."
                    : e.target.checked
                      ? "Las próximas conversaciones se guardarán solas."
                      : "Se preguntará antes de guardar cada conversación.",
                );
              }}
            />
            {en ? "Always save new conversations" : "Guardar siempre las conversaciones nuevas"}
          </label>
          <div className="row">
            {vacio ? null : (
              <>
                <button type="button" className="btn" onClick={() => exportar("csv")}>
                  {en ? "Download CSV" : "Descargar CSV"}
                </button>
                <button type="button" className="btn" onClick={() => exportar("json")}>
                  {en ? "Download JSON" : "Descargar JSON"}
                </button>
              </>
            )}
            {vacio && !ilegibles ? null : (
              <Borrar
                boton={en ? "Delete all" : "Borrar todo"}
                pregunta={
                  en
                    ? `Delete ${sesiones.length + ilegibles === 1 ? "the saved conversation" : `all ${sesiones.length + ilegibles} saved conversations`}? This can't be undone.`
                    : `¿Borrar ${sesiones.length + ilegibles === 1 ? "la conversación guardada" : `las ${sesiones.length + ilegibles} conversaciones guardadas`}? No se puede deshacer.`
                }
                onBorrar={() => void borrar(almacen.borrarTodo(), en ? "Everything deleted." : "Todo borrado.")}
              />
            )}
          </div>
        </section>
      ) : null}
    </main>
  );
}
