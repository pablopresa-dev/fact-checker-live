import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Claim } from "@fcl/shared";
import { plural, type Place } from "./model";
import { DEFAULT_TITLE, claimWarnings, personalData, renderReport, reportName, splitClaims, statusText, type ReportFormat, type Span } from "./report-text";

const FORMATS: [ReportFormat, string][] = [
  ["html", "Página web o PDF"],
  ["md", "Markdown"],
  ["txt", "Texto"],
];

const MIME = { html: "text/html", md: "text/markdown", txt: "text/plain" } as const;

interface Props {
  claims: Claim[];
  span?: Span;
  place: Place;
}

/** Review, preview and export. It all happens in this page, and only when somebody presses a button. */
export function Report({ claims, span, place }: Props) {
  // A check that ends now must not change a report that is being reviewed.
  const [frozen, setFrozen] = useState(() => ({ claims, span }));
  const [title, setTitle] = useState(DEFAULT_TITLE);
  const [notes, setNotes] = useState("");
  const [voices, setVoices] = useState(false);
  const [heard, setHeard] = useState(false);
  const [format, setFormat] = useState<ReportFormat>("html");
  /** Only what the person changed: by default, what has a verdict goes in and the rest does not. */
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const [copied, setCopied] = useState<"yes" | "failed">();
  const frame = useRef<HTMLIFrameElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => heading.current?.focus(), []);

  const { checked, pending } = useMemo(() => splitClaims(frozen.claims), [frozen]);
  const picked = useMemo(
    () => new Set([...checked.filter((c) => changes[c.id] ?? true), ...pending.filter((c) => changes[c.id] ?? false)].map((c) => c.id)),
    [checked, pending, changes],
  );
  const date = frozen.span?.from ?? Math.min(...frozen.claims.map((c) => c.createdAt));
  const output = useMemo(
    () => renderReport(format, frozen.claims, { title, notes, picked, voices, heard, date, span: frozen.span }),
    [format, frozen, title, notes, picked, voices, heard, date],
  );
  useEffect(() => setCopied(undefined), [output]);

  const stale = claims.length !== frozen.claims.length || claims.some((c, i) => c !== frozen.claims[i]);
  const warnings = useMemo(
    () => new Map(frozen.claims.map((c) => [c.id, claimWarnings(c, frozen.claims, { voices, heard })])),
    [frozen, voices, heard],
  );
  const flagged = [...picked].filter((id) => warnings.get(id)?.length).length;
  const typed = personalData(`${title}\n${notes}`);

  const download = () => {
    const url = URL.createObjectURL(new Blob([output], { type: `${MIME[format]};charset=utf-8` }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${reportName(date)}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(output);
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };

  const group = (list: Claim[]) => (
    <ul className="pick-list">
      {list.map((c) => (
        <Pick
          key={c.id}
          claim={c}
          heard={heard}
          warnings={warnings.get(c.id) ?? []}
          checked={picked.has(c.id)}
          onChange={(on) => setChanges((prev) => ({ ...prev, [c.id]: on }))}
        />
      ))}
    </ul>
  );

  return (
    <section className="report" aria-labelledby="report-title">
      <h2 id="report-title" ref={heading} tabIndex={-1}>
        Informe para compartir
      </h2>
      <p className="hint">Elige qué entra. Se prepara en este dispositivo: no se envía, no se publica y no se guarda solo.</p>
      {stale ? (
        <div className="banner warn" role="status">
          <p>Han cambiado datos desde que abriste el informe.</p>
          <button type="button" onClick={() => setFrozen({ claims, span })}>
            Actualizar
          </button>
        </div>
      ) : null}

      <label className="report-field">
        <span className="field-label">Título</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={DEFAULT_TITLE} />
      </label>
      <label className="report-field">
        <span className="field-label">Notas (opcional)</span>
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {typed.length ? <p className="pii">El título o las notas parecen contener {typed.join(", ")}.</p> : null}

      <fieldset>
        <legend>Afirmaciones comprobadas</legend>
        {checked.length ? group(checked) : <p className="hint">Ninguna tiene veredicto.</p>}
      </fieldset>
      {pending.length ? (
        <fieldset>
          <legend>Pendientes</legend>
          <p className="hint">Esto no está comprobado: es solo lo que entendió la aplicación. No entra si no lo marcas.</p>
          {group(pending)}
        </fieldset>
      ) : null}
      <fieldset>
        <legend>De la conversación</legend>
        {place === "llamada" ? (
          <label className="pick">
            <input type="checkbox" checked={voices} onChange={(e) => setVoices(e.target.checked)} />
            <span>Incluir quién lo dijo</span>
          </label>
        ) : null}
        <label className="pick">
          <input type="checkbox" checked={heard} onChange={(e) => setHeard(e.target.checked)} />
          <span>Incluir las frases literales que se oyeron</span>
        </label>
      </fieldset>
      <p className="small">
        Los avisos de datos personales buscan correos, teléfonos, DNI e IBAN. Son una ayuda, no una garantía: no reconocen nombres ni
        direcciones, y se les puede escapar algo. Léelo antes de compartirlo.
      </p>

      <fieldset>
        <legend>Formato</legend>
        <div className="formats">
          {FORMATS.map(([key, name]) => (
            <label key={key} className="pick">
              <input type="radio" name="report-format" checked={format === key} onChange={() => setFormat(key)} />
              <span>{name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <h3>Vista previa: esto es exactamente lo que sale</h3>
      {format === "html" ? (
        // Same origin only so that this page can ask it to print. It never runs scripts.
        <iframe
          ref={frame}
          className="report-preview"
          title="Vista previa del informe"
          sandbox="allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox"
          srcDoc={output}
        />
      ) : (
        <pre className="report-preview" tabIndex={0} role="region" aria-label="Vista previa del informe">
          {output}
        </pre>
      )}

      {flagged ? (
        <p className="pii">{plural(flagged, "afirmación incluida tiene", "afirmaciones incluidas tienen")} un aviso de datos personales.</p>
      ) : null}
      <div className="summary-actions">
        {format === "html" ? (
          <button type="button" className="cta-start" onClick={() => frame.current?.contentWindow?.print()}>
            Imprimir o guardar en PDF
          </button>
        ) : (
          <button type="button" className="cta-start" onClick={() => void copy()}>
            Copiar
          </button>
        )}
        <button type="button" className="dock-btn" onClick={download}>
          Descargar (.{format})
        </button>
      </div>
      <p className="small" role="status">
        {copied === "yes" ? <strong>Informe copiado. </strong> : null}
        {copied === "failed" ? <strong>El navegador no deja copiar: selecciona la vista previa y cópiala tú. </strong> : null}
      </p>
      <p className="small">Usar los resultados de Google fuera de esta aplicación tiene sus propias condiciones.</p>
    </section>
  );
}

interface PickProps {
  claim: Claim;
  heard: boolean;
  warnings: string[];
  checked: boolean;
  onChange: (on: boolean) => void;
}

function Pick({ claim: c, heard, warnings, checked, onChange }: PickProps) {
  const id = useId();
  return (
    <li>
      <label className="pick">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={warnings.length ? id : undefined} />
        <span>
          <b>{statusText(c)}:</b> {c.claim}
          {heard ? <span className="small pick-heard">Se ha oído: «{c.quote}»</span> : null}
        </span>
      </label>
      {warnings.length ? (
        <p className="pii" id={id}>
          <span aria-hidden="true">⚠</span> Parece contener {warnings.join(", ")}.
        </p>
      ) : null}
    </li>
  );
}
