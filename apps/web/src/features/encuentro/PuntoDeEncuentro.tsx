import { useEffect, useRef, useState } from "react";
import { LABEL_TEXT, type Claim, type CommonGround, type CommonGroundSide } from "@fcl/shared";
import { Copy } from "../../components/Copy";
import { Joining } from "../../components/Logo";
import { factOf, rectifiedText, whoSaid } from "../../components/model";
import { SearchSuggestions, SourcesList } from "../../components/Sources";
import { Cite, VerdictWord, toneOf } from "../../components/Verdict";
import { MINIMO, conDatos, firmaDe } from "./estado";
import { AVISO, conFiguras, deDonde, palabrasDe, sinDosLados, textoPlano } from "./texto";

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
  /** Its button is the main one of the screen. */
  principal?: boolean;
  onBuscar: () => void;
}

/** The claims a point comes from. Google's suggestions go next to its results, untouched. */
function Afirmaciones({ ids, claims, de }: { ids: string[]; claims: Claim[]; de: string }) {
  const [abierto, setAbierto] = useState(false);
  const lista = deDonde(ids, claims);
  if (!lista.length) return null;
  return (
    <details className="details" onToggle={(e) => setAbierto(e.currentTarget.open)}>
      <summary>
        {lista.length === 1 ? "Ver la afirmación" : `Ver las ${lista.length} afirmaciones`}
        <span className="sr-only"> de: {de}</span>
      </summary>
      {abierto ? (
        <ul className="ground-from">
          {lista.map((c) => (
            <li key={c.id} className={toneOf(c)}>
              {whoSaid(c) ? <p className="who">{whoSaid(c)}</p> : null}
              <Cite claim={c} />
              <VerdictWord claim={c} />
              {factOf(c) ? <p>{factOf(c)}</p> : null}
              {c.second ? (
                <p>
                  Una segunda comprobación no coincide: {LABEL_TEXT[c.second.label]}. {c.second.summary}
                </p>
              ) : null}
              {c.correctedBy ? <p>{rectifiedText(c, claims)}</p> : null}
              <SourcesList sources={[...c.sources, ...(c.second?.sources ?? [])]} />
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
        <section className="ground-clear">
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
      <section>
        <h3>En qué acertaba cada parte</h3>
        {nota ? <p className="hint">{nota}</p> : null}
        {g.sides.length ? (
          <ul className="ground-sides" data-sides={g.sides.length}>
            {g.sides.map((s) => (
              <Lado key={s.name} side={s} claims={claims} />
            ))}
          </ul>
        ) : null}
      </section>
      {g.open.length ? (
        <section className="ground-open">
          <h3>Lo que no resuelven los datos</h3>
          <ul>
            {g.open.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="ground-ask">
        <h3>Para seguir hablando</h3>
        <p>{g.question}</p>
        <Copy text={g.question} done="Pregunta copiada.">
          Copiar la pregunta
        </Copy>
      </section>
    </>
  );
}

/** What the checked facts let everybody share, for the summary of the conversation. */
export function PuntoDeEncuentro({ claims, estado, conectado, principal = true, onBuscar }: Props) {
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

  const boton = (texto: string, clase = principal ? "main" : "btn") => (
    <button type="button" className={clase} onClick={buscar} disabled={!conectado}>
      {texto}
    </button>
  );
  const sinRed = conectado ? null : <p className="hint">Ahora no hay conexión con el servidor. Podrás buscarlo cuando vuelva.</p>;

  return (
    <section className="ground" aria-labelledby="ground" aria-busy={buscando}>
      <h2 id="ground">Punto de encuentro</h2>
      <div ref={cuerpo}>
        {buscando ? (
          <p className="watching" role="status" tabIndex={-1} data-foco>
            <Joining />
            Buscando en qué podéis coincidir…
          </p>
        ) : ground ? (
          <>
            <p className="ground-headline" tabIndex={-1} data-foco>
              {conFiguras(ground).headline}
            </p>
            {error ? (
              <p className="warns" role="alert">
                {error} Se mantiene lo que ya había.
              </p>
            ) : null}
            <Hecho ground={conFiguras(ground)} claims={claims} />
            <div className="row">
              <Copy text={textoPlano(ground)} done="Copiado.">
                Copiar todo
              </Copy>
              {nuevo ? boton("Volver a buscar", "btn") : null}
              {nuevo ? <p className="hint">Hay comprobaciones nuevas desde esta búsqueda.</p> : null}
              {nuevo ? sinRed : null}
            </div>
            <p className="hint">{AVISO}</p>
          </>
        ) : pocos ? (
          <div className="ground-before">
            <p className="ground-lemma">Todavía hay pocos datos para buscarlo.</p>
            <p className="hint">
              Hacen falta al menos dos afirmaciones comprobadas con datos y {hay ? "de momento hay una" : "de momento no hay ninguna"}. Sigue la
              conversación o comprueba alguna de las que están pendientes.
            </p>
          </div>
        ) : error ? (
          <div className="ground-before">
            <p className="ground-lemma" tabIndex={-1} data-foco>
              No se ha podido buscar.
            </p>
            <p className="warns" role="alert">
              {error}
            </p>
            {boton("Volver a intentarlo")}
            {sinRed}
          </div>
        ) : (
          <div className="ground-before">
            <p className="ground-lemma">Reúne en qué acertaba cada parte, qué queda claro y con qué pregunta seguir.</p>
            {boton("Buscar el punto de encuentro")}
            {sinRed}
            <p className="hint">{AVISO}</p>
          </div>
        )}
      </div>
    </section>
  );
}
