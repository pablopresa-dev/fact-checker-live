import { useEffect, useRef, useState } from "react";
import type { Claim, CommonGround, CommonGroundSide } from "@fcl/shared";
import { Copy } from "../../components/Copy";
import { Joining } from "../../components/Logo";
import { closed, factOf, rectifiedText, whoSaid } from "../../components/model";
import { SearchSuggestions, SourcesList } from "../../components/Sources";
import { Cite, VerdictWord, toneOf } from "../../components/Verdict";
import { labelText, useLocale } from "../../lib/i18n";
import { MINIMO, conDatos, firmaDe } from "./estado";
import { avisoEncuentro, conFiguras, deDonde, palabrasDe, textoPlano } from "./texto";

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
  const locale = useLocale();
  const en = locale === "en";
  const [abierto, setAbierto] = useState(false);
  const lista = deDonde(ids, claims);
  if (!lista.length) return null;
  return (
    <details className="details" onToggle={(e) => setAbierto(e.currentTarget.open)}>
      <summary>
        {en
          ? lista.length === 1
            ? "See the claim"
            : `See the ${lista.length} claims`
          : lista.length === 1
            ? "Ver la afirmación"
            : `Ver las ${lista.length} afirmaciones`}
        <span className="sr-only">{en ? ` for: ${de}` : ` de: ${de}`}</span>
      </summary>
      {abierto ? (
        <ul className="ground-from">
          {lista.map((c) => {
            const who = whoSaid(c, locale);
            const fact = factOf(c, locale);
            return (
              <li key={c.id} className={toneOf(c)}>
                {who ? <p className="who">{who}</p> : null}
                <Cite claim={c} />
                <VerdictWord claim={c} />
                {fact ? <p>{fact}</p> : null}
                {c.second ? (
                  <p>
                    {en ? "A second check disagrees: " : "Una segunda comprobación no coincide: "}
                    {labelText(c.second.label, locale)}. {closed(c.second.summary)}
                  </p>
                ) : null}
                {c.correctedBy ? <p>{rectifiedText(c, claims, locale)}</p> : null}
                <SourcesList sources={[...c.sources, ...(c.second?.sources ?? [])]} />
                {c.searchSuggestions ? <SearchSuggestions html={c.searchSuggestions} /> : null}
              </li>
            );
          })}
        </ul>
      ) : null}
    </details>
  );
}

function Lado({ side, claims }: { side: CommonGroundSide; claims: Claim[] }) {
  const locale = useLocale();
  const palabras = palabrasDe(side, locale);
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
  const en = useLocale() === "en";
  return (
    <>
      {g.agreed.length ? (
        <section className="ground-clear">
          <h3>{en ? "What's clear" : "Lo que queda claro"}</h3>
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
      {g.sides.length ? (
        <section>
          <h3>{en ? "Where each side was right" : "En qué acertaba cada parte"}</h3>
          <ul className="ground-sides" data-sides={g.sides.length}>
            {g.sides.map((s) => (
              <Lado key={s.name} side={s} claims={claims} />
            ))}
          </ul>
        </section>
      ) : null}
      {g.open.length ? (
        <section className="ground-open">
          <h3>{en ? "What the facts don't settle" : "Lo que no resuelven los datos"}</h3>
          <ul>
            {g.open.map((o) => (
              <li key={o}>{o}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <section className="ground-ask">
        <h3>{en ? "To keep talking" : "Para seguir hablando"}</h3>
        <p>{g.question}</p>
        <Copy text={g.question} done={en ? "Question copied." : "Pregunta copiada."}>
          {en ? "Copy question" : "Copiar la pregunta"}
        </Copy>
      </section>
    </>
  );
}

/** What the checked facts let everybody share, for the summary of the conversation. */
export function PuntoDeEncuentro({ claims, estado, conectado, principal = true, onBuscar }: Props) {
  const locale = useLocale();
  const en = locale === "en";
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
    const enEl = document.activeElement;
    if (enEl && enEl !== document.body && !cuerpo.current?.contains(enEl)) return;
    cuerpo.current?.querySelector<HTMLElement>("[data-foco]")?.focus({ preventScroll: true });
  }, [buscando]);

  const boton = (texto: string, clase = principal ? "main" : "btn") => (
    <button type="button" className={clase} onClick={buscar} disabled={!conectado}>
      {texto}
    </button>
  );
  const sinRed = conectado ? null : (
    <p className="hint">
      {en
        ? "No connection to the server right now. You'll be able to search when it's back."
        : "Ahora no hay conexión con el servidor. Podrás buscarlo cuando vuelva."}
    </p>
  );
  const aviso = avisoEncuentro(locale);

  return (
    <section className="ground" aria-labelledby="ground" aria-busy={buscando}>
      <h2 id="ground">{en ? "Common ground" : "Punto de encuentro"}</h2>
      <div ref={cuerpo}>
        {buscando ? (
          <p className="watching" role="status" tabIndex={-1} data-foco>
            <Joining />
            {en ? "Looking for common ground…" : "Buscando en qué podéis coincidir…"}
          </p>
        ) : ground ? (
          <>
            <p className="ground-headline" tabIndex={-1} data-foco>
              {conFiguras(ground).headline}
            </p>
            {error ? (
              <p className="warns" role="alert">
                {error} {en ? "What was already found stays." : "Se mantiene lo que ya había."}
              </p>
            ) : null}
            <Hecho ground={conFiguras(ground)} claims={claims} />
            <div className="row">
              <Copy text={textoPlano(ground, locale)} done={en ? "Copied." : "Copiado."}>
                {en ? "Copy all" : "Copiar todo"}
              </Copy>
              {nuevo ? boton(en ? "Search again" : "Volver a buscar", "btn") : null}
              {nuevo ? (
                <p className="hint">
                  {en ? "There are new checks since this search." : "Hay comprobaciones nuevas desde esta búsqueda."}
                </p>
              ) : null}
              {nuevo ? sinRed : null}
            </div>
            <p className="hint">{aviso}</p>
          </>
        ) : pocos ? (
          <div className="ground-before">
            <p className="ground-lemma">
              {en ? "Not enough data to look for it yet." : "Todavía hay pocos datos para buscarlo."}
            </p>
            <p className="hint">
              {en
                ? `At least two claims checked with data are needed, and right now there ${hay ? "is one" : "are none"}. Keep talking or check one of the pending ones.`
                : `Hacen falta al menos dos afirmaciones comprobadas con datos y ${hay ? "de momento hay una" : "de momento no hay ninguna"}. Sigue la conversación o comprueba alguna de las que están pendientes.`}
            </p>
          </div>
        ) : error ? (
          <div className="ground-before">
            <p className="ground-lemma" tabIndex={-1} data-foco>
              {en ? "Couldn't search." : "No se ha podido buscar."}
            </p>
            <p className="warns" role="alert">
              {error}
            </p>
            {boton(en ? "Try again" : "Volver a intentarlo")}
            {sinRed}
          </div>
        ) : (
          <div className="ground-before">
            <p className="ground-lemma">
              {en
                ? "Brings together where each side was right, what's clear, and a question to keep going."
                : "Reúne en qué acertaba cada parte, qué queda claro y con qué pregunta seguir."}
            </p>
            {boton(en ? "Find common ground" : "Buscar el punto de encuentro")}
            {sinRed}
            <p className="hint">{aviso}</p>
          </div>
        )}
      </div>
    </section>
  );
}
