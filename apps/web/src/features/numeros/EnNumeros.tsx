import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { LABEL_TEXT, TOPIC_TEXT, type Guess, type Label } from "@fcl/shared";
import { Logo } from "../../components/Logo";
import { GUESSES, LABEL_ICON, closed, plural, type Place } from "../../components/model";
import { useBackStep } from "../../components/useBackStep";
import { almacenLocal, ponerSiempre, type Almacen } from "./almacen";
import { Barra } from "./Barra";
import {
  LUGAR_TEXTO, MINIMO, agrupar, cifra, conclusion, contar, filtrar, frasesDe, frasesTexto, nombreDia, nombreSesion, observaciones,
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

const POR: [Por, string][] = [
  ["tema", "Tema"],
  ["conversacion", "Conversación"],
  ["dia", "Día"],
  ["persona", "Persona"],
  ["lugar", "Lugar"],
];
const FECHAS: [Filtro["dias"], string][] = [
  [7, "7 días"],
  [30, "30 días"],
  [null, "Todo"],
];
const LUGARES: [Place | null, string][] = [
  [null, "Todo"],
  ["persona", LUGAR_TEXTO.persona],
  ["llamada", LUGAR_TEXTO.llamada],
];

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
  return (
    <div className="sr-only">
      <table>
        <caption>{titulo}</caption>
        <thead>
          <tr>
            {[primera, "Frases", ...GUESSES.map((v) => LABEL_TEXT[v]), LABEL_TEXT.sin_datos].map((h) => (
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
                <td key={v}>{cuenta.total >= MINIMO ? `${cuenta[v]} (${cifra(cuenta, v)})` : cuenta[v]}</td>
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
  const [all, setAll] = useState(false);
  const shown = all ? frases : frases.slice(0, PRIMERAS);
  return (
    <section className={`num-grupo ${label}`}>
      <h4>
        <i aria-hidden="true">{LABEL_ICON[label]}</i> {LABEL_TEXT[label]} <span>{frases.length}</span>
      </h4>
      <ul>
        {shown.map(({ frase, sesion }) => (
          <li key={`${sesion.id} ${frase.id}`}>
            <p>{closed(frase.claim)}</p>
            <small>{[frase.who, frase.topic && TOPIC_TEXT[frase.topic], nombreSesion(sesion), nombreDia(frase.at, now)].filter(Boolean).join(" · ")}</small>
          </li>
        ))}
      </ul>
      {shown.length < frases.length ? (
        <button type="button" className="btn" onClick={() => setAll(true)}>
          Ver {plural(frases.length - shown.length, "frase", "frases")} más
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
  const labels: Label[] = veredicto ? [veredicto] : [...GUESSES, "sin_datos"];
  return (
    <div id={id} className="num-detalle" role="region" aria-label={`Frases de ${nombre}`}>
      <div className="num-veredictos">
        {labels.map((label) => {
          const own = frases.filter((f) => f.frase.label === label).sort((a, b) => b.frase.at - a.frase.at);
          return own.length ? <Veredicto key={label} label={label} frases={own} now={now} /> : null;
        })}
      </div>
      <div className="row">
        {veredicto && frases.some((f) => f.frase.label !== veredicto) ? (
          <button type="button" className="btn" onClick={onTodas}>
            Ver todos los veredictos
          </button>
        ) : null}
        <button type="button" className="btn" onClick={onCerrar}>
          Cerrar
        </button>
        {children}
      </div>
    </div>
  );
}

/** Two steps, in place. The focus goes to the way out, not to the deletion. */
function Borrar({ boton, pregunta, onBorrar }: { boton: string; pregunta: string; onBorrar: () => void }) {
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
          Sí, borrar
        </button>
        <button type="button" className="btn" autoFocus onClick={() => setAsking(false)}>
          Cancelar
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
  const grupos = useMemo(() => agrupar(vistas, por, now), [vistas, por, now]);
  const notas = useMemo(() => [...observaciones(vistas), pronosticos(vistas)].filter((x) => x !== undefined), [vistas]);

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
      setAviso("No se ha podido borrar. Inténtalo otra vez.");
    }
    await leer();
    title.current?.focus({ preventScroll: true });
  };

  const exportar = (ext: "csv" | "json") => {
    const name = nombreArchivo(Date.now(), ext);
    descargar(ext === "csv" ? aCsv(sesiones) : aJson(sesiones), name, ext === "csv" ? "text/csv;charset=utf-8" : "application/json");
    setAviso(`Descargado ${name}, con ${frasesTexto(frasesDe(sesiones).length)}.`);
  };

  const listo = ejemplo || datos.estado === "listo";
  const vacio = !sesiones.length;
  const ilegibles = !ejemplo && datos.estado === "listo" ? datos.ilegibles : 0;
  const abiertoTotal = abierto && abierto.grupo === undefined ? abierto : undefined;
  const nombrePor = POR.find(([key]) => key === por)![1];

  return (
    <main className="page num">
      <header className="top">
        <h1>
          <Logo />
        </h1>
        <div className="top-right">
          <button type="button" className="quiet" onClick={onBack}>
            Volver
          </button>
        </div>
      </header>
      <h2 className="num-titulo" ref={title} tabIndex={-1}>
        En números
      </h2>

      {ejemplo ? (
        <div className="num-ejemplo">
          <p>
            <strong>Ejemplo.</strong> Conversaciones inventadas: no son tuyas ni se guardan.
          </p>
          <button type="button" className="btn" onClick={() => cambiar(undefined)}>
            Salir del ejemplo
          </button>
        </div>
      ) : null}

      <p className="num-aviso" role="status">
        {aviso}
      </p>

      {!listo && datos.estado === "leyendo" ? <p className="num-nota">Leyendo lo guardado…</p> : null}

      {!ejemplo && datos.estado === "error" ? (
        <section className="num-vacio">
          <h3>No se puede leer lo guardado</h3>
          <p>Este navegador no deja guardar ni leer datos aquí. Suele pasar en ventanas privadas.</p>
          <div className="row">
            <button type="button" className="main" onClick={() => void leer()}>
              Reintentar
            </button>
            <button type="button" className="btn" onClick={() => cambiar(sesionesDeEjemplo(Date.now()))}>
              Ver un ejemplo
            </button>
          </div>
        </section>
      ) : null}

      {listo && vacio ? (
        <section className="num-vacio">
          <h3>Aquí verás cuántas frases eran verdaderas, debatibles o falsas</h3>
          <p>
            Por tema, conversación, día, persona y lugar. Para empezar, termina una conversación con algún dato comprobado y pulsa
            «Guardar» en el resumen.
          </p>
          <button type="button" className="main" onClick={() => cambiar(sesionesDeEjemplo(Date.now()))}>
            Ver un ejemplo
          </button>
        </section>
      ) : null}

      {listo && !vacio ? (
        <>
          <p className="num-conclusion">{frases.length ? conclusion(total) : "No hay frases con estos filtros."}</p>

          {total.total ? (
            <>
              <Barra
                nombre="En total"
                cuenta={total}
                grande
                elegido={abiertoTotal?.veredicto}
                onElegir={(veredicto) => abrir({ veredicto })}
              />
              <Tabla titulo="Todas las frases" primera="Conjunto" filas={[{ nombre: "En total", cuenta: total }]} />
            </>
          ) : null}
          {total.total && total.sin_datos ? <p className="num-nota">Y {total.sin_datos} sin datos, fuera de los porcentajes.</p> : null}
          {frases.length ? (
            <button
              type="button"
              className="btn num-todas"
              aria-expanded={!!abiertoTotal && !abiertoTotal.veredicto}
              onClick={() => abrir({})}
            >
              {abiertoTotal && !abiertoTotal.veredicto ? "Ocultar las frases" : "Ver todas las frases"}
            </button>
          ) : null}
          {abiertoTotal && frases.length ? (
            <Detalle
              key={abiertoTotal.veredicto ?? "todas"}
              id="num-detalle-total"
              nombre="todas las conversaciones"
              frases={frases}
              veredicto={abiertoTotal.veredicto}
              now={now}
              onTodas={() => setAbierto({})}
              onCerrar={() => setAbierto(undefined)}
            />
          ) : null}

          {notas.length ? (
            <ul className="num-notas" aria-label="Observaciones">
              {notas.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          ) : null}

          <div className="num-mandos">
            <Opciones
              nombre="Ver por"
              opciones={POR}
              valor={por}
              onValor={(v) => {
                setPor(v);
                setAbierto(undefined);
              }}
            />
            <Opciones
              nombre="Fechas"
              opciones={FECHAS}
              valor={filtro.dias}
              onValor={(dias) => {
                setFiltro((f) => ({ ...f, dias }));
                setAbierto(undefined);
              }}
            />
            <Opciones
              nombre="Lugar"
              opciones={LUGARES}
              valor={filtro.lugar}
              onValor={(lugar) => {
                setFiltro((f) => ({ ...f, lugar }));
                setAbierto(undefined);
              }}
            />
          </div>

          {por === "persona" && grupos.length ? (
            <p className="num-nota">Cuenta frases comprobadas, no juzga a nadie: con pocas, el porcentaje dice poco.</p>
          ) : null}

          {grupos.length ? (
            <>
              <ul className="num-leyenda" aria-label="Colores de las barras">
                {GUESSES.map((v) => (
                  <li key={v} className={v}>
                    <i aria-hidden="true">{LABEL_ICON[v]}</i> {LABEL_TEXT[v]}
                  </li>
                ))}
                <li className="num-leyenda-n">Con menos de {MINIMO} frases, número en vez de porcentaje</li>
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
                            {frasesTexto(g.cuenta.total)}
                            {g.cuenta.sin_datos ? ` y ${g.cuenta.sin_datos} sin datos` : ""}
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
                        <p className="num-nota">Nada que comparar: no hubo datos.</p>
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
                              boton="Borrar esta conversación"
                              pregunta={`¿Borrar esta conversación, con ${plural(whole.claims.length, "frase", "frases")}? No se puede deshacer.`}
                              onBorrar={() => void borrar(almacen.borrar(whole.id), "Conversación borrada.")}
                            />
                          ) : null}
                        </Detalle>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              <Tabla
                titulo={`Frases por ${nombrePor.toLowerCase()}`}
                primera={nombrePor}
                filas={grupos.map((g) => ({ nombre: g.detalle ? `${g.nombre}, ${g.detalle}` : g.nombre, cuenta: g.cuenta }))}
              />
            </>
          ) : (
            <button type="button" className="btn" onClick={() => setFiltro({ dias: null, lugar: null })}>
              Quitar los filtros
            </button>
          )}
        </>
      ) : null}

      {!ejemplo && datos.estado === "listo" && (!vacio || ilegibles || siempre) ? (
        <section className="num-gestion" aria-labelledby="num-gestion">
          <h3 id="num-gestion">Lo guardado</h3>
          <p>
            Está solo en este dispositivo: fecha, lugar y afirmaciones con su veredicto y, si los hay, título, temas, nombres y pronósticos.
          </p>
          {ilegibles ? (
            <p>
              Hay {plural(ilegibles, "conversación", "conversaciones")} de otra versión de la app que no se {ilegibles === 1 ? "puede" : "pueden"} leer
              aquí. «Borrar todo» también {ilegibles === 1 ? "la" : "las"} quita.
            </p>
          ) : null}
          <label className="pick">
            <input
              type="checkbox"
              checked={siempre}
              onChange={(e) => {
                ponerSiempre(e.target.checked);
                setAviso(e.target.checked ? "Las próximas conversaciones se guardarán solas." : "Se preguntará antes de guardar cada conversación.");
              }}
            />
            Guardar siempre las conversaciones nuevas
          </label>
          <div className="row">
            {vacio ? null : (
              <>
                <button type="button" className="btn" onClick={() => exportar("csv")}>
                  Descargar CSV
                </button>
                <button type="button" className="btn" onClick={() => exportar("json")}>
                  Descargar JSON
                </button>
              </>
            )}
            {vacio && !ilegibles ? null : (
              <Borrar
                boton="Borrar todo"
                pregunta={`¿Borrar ${sesiones.length + ilegibles === 1 ? "la conversación guardada" : `las ${sesiones.length + ilegibles} conversaciones guardadas`}? No se puede deshacer.`}
                onBorrar={() => void borrar(almacen.borrarTodo(), "Todo borrado.")}
              />
            )}
          </div>
        </section>
      ) : null}
    </main>
  );
}
