import { useEffect, useRef, useState, type ReactNode } from "react";
import { LABEL_TEXT, type Claim, type CommonGround, type CommonGroundSide } from "@fcl/shared";
import { factOf, labelOf, rectifiedText, whoSaid } from "../../components/model";
import { safeUrl } from "../../components/report-text";
import { SearchSuggestions } from "../../components/Sources";
import { MINIMO, conDatos, firmaDe } from "./estado";
import { AVISO, conFiguras, deDonde, palabrasDe, sinDosLados, textoPlano } from "./texto";
import "./encuentro.css";

export interface EstadoEncuentro {
  buscando: boolean;
  ground?: CommonGround;
  /** What `ground` was made from, to know whether there is anything new. */
  firma?: string;
  error?: string;
}

interface Props {
  /** Every claim of the conversation. */
  claims: Claim[];
  estado: EstadoEncuentro;
  /** There is a connection to ask through. */
  conectado: boolean;
  onBuscar: () => void;
  /** Back to the conversation, offered when there is too little to work with. */
  onVolver?: () => void;
}

function Copiar({ texto, children, hecho, clase }: { texto: string; children: ReactNode; hecho: string; clase: string }) {
  const [copiado, setCopiado] = useState<"si" | "no">();
  useEffect(() => setCopiado(undefined), [texto]);
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setCopiado("si");
    } catch {
      setCopiado("no");
    }
  };
  return (
    <span className="enc-copiar">
      <button type="button" className={clase} onClick={() => void copiar()}>
        {children}
      </button>
      <span role="status">{copiado === "si" ? hecho : copiado === "no" ? "El navegador no deja copiar. Selecciona el texto y cópialo tú." : ""}</span>
    </span>
  );
}

function Fuentes({ claim: c }: { claim: Claim }) {
  const sources = [...c.sources, ...(c.second?.sources ?? [])];
  if (!sources.length) return null;
  return (
    <ul className="enc-fuentes" aria-label="Fuentes">
      {sources.map((s, i) => {
        const url = safeUrl(s.url);
        return (
          <li key={`${s.url}-${i}`}>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer noopener">
                {s.title}
              </a>
            ) : (
              s.title
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The claims a point comes from. Google's suggestions go next to its results, untouched. */
function Afirmaciones({ ids, claims, de }: { ids: string[]; claims: Claim[]; de: string }) {
  const [abierto, setAbierto] = useState(false);
  const lista = deDonde(ids, claims);
  if (!lista.length) return null;
  return (
    <details className="enc-origen" onToggle={(e) => setAbierto(e.currentTarget.open)}>
      <summary>
        {lista.length === 1 ? "Ver la afirmación" : `Ver las ${lista.length} afirmaciones`}
        <span className="enc-oculto"> de: {de}</span>
      </summary>
      {abierto ? (
        <ul>
          {lista.map((c) => (
            <li key={c.id}>
              {whoSaid(c) ? <p className="enc-quien">{whoSaid(c)}</p> : null}
              <p className="enc-dicho">{c.claim}</p>
              <p className={`enc-veredicto ${labelOf(c)}`}>{LABEL_TEXT[labelOf(c)]}</p>
              {factOf(c) ? <p>{factOf(c)}</p> : null}
              {c.second ? (
                <p>
                  Una segunda comprobación no coincide: {LABEL_TEXT[c.second.label]}. {c.second.summary}
                </p>
              ) : null}
              {c.correctedBy ? <p>{rectifiedText(c, claims)}</p> : null}
              <Fuentes claim={c} />
              {c.searchSuggestions ? <SearchSuggestions html={c.searchSuggestions} /> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

function Lado({ side, claims }: { side: CommonGroundSide; claims: Claim[] }) {
  const palabras = palabrasDe(side);
  return (
    <li>
      <h4>{side.name}</h4>
      <dl>
        {side.right ? (
          <div>
            <dt>{palabras.right}</dt>
            <dd>{side.right}</dd>
          </div>
        ) : null}
        {side.loose ? (
          <div>
            <dt>{palabras.loose}</dt>
            <dd>{side.loose}</dd>
          </div>
        ) : null}
      </dl>
      <Afirmaciones ids={side.claimIds} claims={claims} de={side.name} />
    </li>
  );
}

function Hecho({ ground: g, claims }: { ground: CommonGround; claims: Claim[] }) {
  const nota = sinDosLados(g.sides);
  return (
    <>
      {g.agreed.length ? (
        <section className="enc-claro">
          <h3>Lo que queda claro</h3>
          <ul>
            {g.agreed.map((a) => (
              <li key={a.text}>
                <p>{a.text}</p>
                <Afirmaciones ids={a.claimIds} claims={claims} de={a.text} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="enc-partes">
        <h3>En qué acertaba cada parte</h3>
        {nota ? <p className="enc-suave">{nota}</p> : null}
        {g.sides.length ? (
          <ul className="enc-lados" data-lados={g.sides.length}>
            {g.sides.map((s) => (
              <Lado key={s.name} side={s} claims={claims} />
            ))}
          </ul>
        ) : null}
      </section>
      {g.open.length ? (
        <section className="enc-abierto">
          <h3>Lo que no resuelven los datos</h3>
          <ul>
            {g.open.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="enc-pregunta">
        <h3>Para seguir hablando</h3>
        <p>{g.question}</p>
        <Copiar texto={g.question} hecho="Pregunta copiada." clase="enc-boton enc-claro-boton">
          Copiar la pregunta
        </Copiar>
      </section>
    </>
  );
}

/** What the checked facts let everybody share, for the summary of the conversation. */
export function PuntoDeEncuentro({ claims, estado, conectado, onBuscar, onVolver }: Props) {
  const { buscando, ground, firma, error } = estado;
  const cuerpo = useRef<HTMLDivElement>(null);
  const pedido = useRef(false);
  const hay = conDatos(claims).length;
  const pocos = hay < MINIMO;
  const nuevo = !!ground && firma !== firmaDe(claims) && !pocos;

  const buscar = () => {
    pedido.current = true;
    onBuscar();
  };
  // The button that was pressed is gone: whoever uses the keyboard or a screen reader goes on from what replaced it.
  useEffect(() => {
    if (!pedido.current) return;
    if (!buscando) pedido.current = false;
    const en = document.activeElement;
    if (en && en !== document.body && !cuerpo.current?.contains(en)) return;
    cuerpo.current?.querySelector<HTMLElement>("[data-foco]")?.focus({ preventScroll: true });
  }, [buscando]);

  const boton = (texto: string, clase = "enc-boton") => (
    <button type="button" className={clase} onClick={buscar} disabled={!conectado}>
      {texto}
    </button>
  );
  const sinRed = conectado ? null : <p className="enc-suave">Ahora no hay conexión con el servidor. Podrás buscarlo cuando vuelva.</p>;

  return (
    <section className="enc" aria-labelledby="enc-titulo" aria-busy={buscando}>
      <h2 id="enc-titulo">Punto de encuentro</h2>
      <div ref={cuerpo}>
        {buscando ? (
          <div className="enc-buscando" role="status" tabIndex={-1} data-foco>
            <span aria-hidden="true">
              <i />
              <i />
            </span>
            <p>Buscando en qué podéis coincidir…</p>
          </div>
        ) : ground ? (
          <>
            <p className="enc-titular" tabIndex={-1} data-foco>
              {conFiguras(ground).headline}
            </p>
            {error ? (
              <p className="enc-fallo" role="alert">
                {error} Se mantiene lo que ya había.
              </p>
            ) : null}
            <Hecho ground={conFiguras(ground)} claims={claims} />
            <div className="enc-pie">
              <Copiar texto={textoPlano(ground)} hecho="Copiado." clase="enc-boton enc-suave-boton">
                Copiar todo
              </Copiar>
              {nuevo ? boton("Volver a buscar", "enc-boton enc-suave-boton") : null}
              {nuevo ? <p className="enc-suave">Hay comprobaciones nuevas desde esta búsqueda.</p> : null}
              {nuevo ? sinRed : null}
            </div>
            <p className="enc-aviso">{AVISO}</p>
          </>
        ) : pocos ? (
          <div className="enc-antes">
            <p className="enc-lema">Todavía hay pocos datos para buscarlo.</p>
            <p className="enc-suave">
              Hacen falta al menos dos afirmaciones comprobadas con datos y {hay ? "de momento hay una" : "de momento no hay ninguna"}. Sigue la
              conversación o comprueba alguna de las que están pendientes.
            </p>
            {onVolver ? (
              <button type="button" className="enc-boton" onClick={onVolver}>
                Volver a la conversación
              </button>
            ) : null}
          </div>
        ) : error ? (
          <div className="enc-antes">
            <p className="enc-lema" tabIndex={-1} data-foco>
              No se ha podido buscar.
            </p>
            <p className="enc-fallo" role="alert">
              {error}
            </p>
            {boton("Volver a intentarlo")}
            {sinRed}
          </div>
        ) : (
          <div className="enc-antes">
            <p className="enc-lema">Reúne en qué acertaba cada parte, qué queda claro y con qué pregunta seguir.</p>
            {boton("Buscar el punto de encuentro")}
            {sinRed}
            <p className="enc-aviso">{AVISO}</p>
          </div>
        )}
      </div>
    </section>
  );
}
