import { useEffect, useId, useMemo, useRef, useState } from "react";
import type { Claim } from "@fcl/shared";
import { quote, useLocale } from "../lib/i18n";
import { Banner } from "./Banner";
import { Copy } from "./Copy";
import { closed, plural, type Place } from "./model";
import { claimWarnings, defaultReportTitle, personalData, renderReport, reportName, splitClaims, statusText, type ReportFormat, type Span } from "./report-text";

const MIME = { html: "text/html", md: "text/markdown", txt: "text/plain" } as const;

interface Props {
  claims: Claim[];
  span?: Span;
  place: Place;
}

/** Review, preview and export. It all happens in this page, and only when somebody presses a button. */
export function Report({ claims, span, place }: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const defaultTitle = defaultReportTitle(locale);
  // A check that ends now must not change a report that is being reviewed.
  const [frozen, setFrozen] = useState(() => ({ claims, span }));
  const [title, setTitle] = useState(defaultTitle);
  const [notes, setNotes] = useState("");
  const [voices, setVoices] = useState(false);
  const [heard, setHeard] = useState(false);
  const [format, setFormat] = useState<ReportFormat>("html");
  /** Only what the person changed: by default, what has a verdict goes in and the rest does not. */
  const [changes, setChanges] = useState<Record<string, boolean>>({});
  const frame = useRef<HTMLIFrameElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => heading.current?.focus(), []);
  useEffect(() => {
    setTitle((t) => (t === defaultReportTitle("es") || t === defaultReportTitle("en") ? defaultTitle : t));
  }, [defaultTitle]);

  const formats: [ReportFormat, string][] = [
    ["html", en ? "Web page or PDF" : "Página web o PDF"],
    ["md", "Markdown"],
    ["txt", en ? "Plain text" : "Texto"],
  ];

  const { checked, pending } = useMemo(() => splitClaims(frozen.claims), [frozen]);
  const picked = useMemo(
    () => new Set([...checked.filter((c) => changes[c.id] ?? true), ...pending.filter((c) => changes[c.id] ?? false)].map((c) => c.id)),
    [checked, pending, changes],
  );
  const date = frozen.span?.from ?? Math.min(...frozen.claims.map((c) => c.createdAt));
  const output = useMemo(
    () => renderReport(format, frozen.claims, { title, notes, picked, voices, heard, date, span: frozen.span }, locale),
    [format, frozen, title, notes, picked, voices, heard, date, locale],
  );

  const stale = claims.length !== frozen.claims.length || claims.some((c, i) => c !== frozen.claims[i]);
  const warnings = useMemo(
    () => new Map(frozen.claims.map((c) => [c.id, claimWarnings(c, frozen.claims, { voices, heard }, locale)])),
    [frozen, voices, heard, locale],
  );
  const flagged = [...picked].filter((id) => warnings.get(id)?.length).length;
  const typed = personalData(`${title}\n${notes}`, locale);

  const download = () => {
    const url = URL.createObjectURL(new Blob([output], { type: `${MIME[format]};charset=utf-8` }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `${reportName(date, locale)}.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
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
        {en ? "Shareable report" : "Informe para compartir"}
      </h2>
      <p className="hint">
        {en
          ? "Choose what goes in. It's built on this device: nothing is sent, published, or saved automatically."
          : "Elige qué entra. Se prepara en este dispositivo: no se envía, no se publica y no se guarda solo."}
      </p>
      {stale ? (
        <Banner role="status" action={{ label: en ? "Update" : "Actualizar", run: () => setFrozen({ claims, span }) }}>
          {en ? "Some claims have changed since you opened the report." : "Han cambiado datos desde que abriste el informe."}
        </Banner>
      ) : null}

      <label>
        <span className="field-label">{en ? "Title" : "Título"}</span>
        <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={defaultTitle} />
      </label>
      <label>
        <span className="field-label">{en ? "Notes (optional)" : "Notas (opcional)"}</span>
        <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </label>
      {typed.length ? (
        <p className="warns">
          {en
            ? `The title or notes seem to contain ${typed.join(", ")}.`
            : `El título o las notas parecen contener ${typed.join(", ")}.`}
        </p>
      ) : null}

      <fieldset>
        <legend>{en ? "Checked claims" : "Afirmaciones comprobadas"}</legend>
        {checked.length ? group(checked) : <p className="hint">{en ? "None have a verdict." : "Ninguna tiene veredicto."}</p>}
      </fieldset>
      {pending.length ? (
        <fieldset>
          <legend>{en ? "Pending" : "Pendientes"}</legend>
          <p className="hint">
            {en
              ? "These aren't checked: it's only what the app understood. They stay out unless you check them."
              : "Esto no está comprobado: es solo lo que entendió la aplicación. No entra si no lo marcas."}
          </p>
          {group(pending)}
        </fieldset>
      ) : null}
      <fieldset>
        <legend>{en ? "From the conversation" : "De la conversación"}</legend>
        {place === "llamada" ? (
          <label className="pick">
            <input type="checkbox" checked={voices} onChange={(e) => setVoices(e.target.checked)} />
            <span>{en ? "Include who said it" : "Incluir quién lo dijo"}</span>
          </label>
        ) : null}
        <label className="pick">
          <input type="checkbox" checked={heard} onChange={(e) => setHeard(e.target.checked)} />
          <span>{en ? "Include the exact words heard" : "Incluir las frases literales que se oyeron"}</span>
        </label>
      </fieldset>
      <p className="hint">
        {en
          ? "Personal-data warnings look for emails, phone numbers, ID numbers, and IBANs. They're a help, not a guarantee: they don't catch names or addresses, and may miss things. Read through it before sharing."
          : "Los avisos de datos personales buscan correos, teléfonos, DNI e IBAN. Son una ayuda, no una garantía: no reconocen nombres ni direcciones, y se les puede escapar algo. Léelo antes de compartirlo."}
      </p>

      <fieldset>
        <legend>{en ? "Format" : "Formato"}</legend>
        <div className="formats">
          {formats.map(([key, name]) => (
            <label key={key} className="pick">
              <input type="radio" name="report-format" checked={format === key} onChange={() => setFormat(key)} />
              <span>{name}</span>
            </label>
          ))}
        </div>
      </fieldset>
      <h3>{en ? "Preview: this is exactly what you'll get" : "Vista previa: esto es exactamente lo que sale"}</h3>
      {format === "html" ? (
        // Same origin only so that this page can ask it to print. It never runs scripts.
        <iframe
          ref={frame}
          className="preview"
          title={en ? "Report preview" : "Vista previa del informe"}
          sandbox="allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox"
          srcDoc={output}
        />
      ) : (
        <pre className="preview" tabIndex={0} role="region" aria-label={en ? "Report preview" : "Vista previa del informe"}>
          {output}
        </pre>
      )}

      {flagged ? (
        <p className="warns">
          {en
            ? `${plural(flagged, "included claim has", "included claims have")} a personal-data warning.`
            : `${plural(flagged, "afirmación incluida tiene", "afirmaciones incluidas tienen")} un aviso de datos personales.`}
        </p>
      ) : null}
      <div className="actions">
        {format === "html" ? (
          <button type="button" className="main" onClick={() => frame.current?.contentWindow?.print()}>
            {en ? "Print or save as PDF" : "Imprimir o guardar en PDF"}
          </button>
        ) : (
          <Copy text={output} done={en ? "Report copied." : "Informe copiado."} className="main">
            {en ? "Copy" : "Copiar"}
          </Copy>
        )}
        <button type="button" className="btn" onClick={download}>
          {en ? `Download (.${format})` : `Descargar (.${format})`}
        </button>
      </div>
      <p className="hint">
        {en
          ? "Includes the claim, the verdict, and the sources—not the fact found, which stays in the app. Using Google search results outside this app has its own terms."
          : "Lleva la frase, el veredicto y las fuentes, no el dato encontrado: ese se queda en la aplicación. Usar los resultados de Google fuera de esta aplicación tiene sus propias condiciones."}
      </p>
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
  const locale = useLocale();
  const en = locale === "en";
  const id = useId();
  return (
    <li>
      <label className="pick">
        <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-describedby={warnings.length ? id : undefined} />
        <span>
          <b>{statusText(c, locale)}:</b> {closed(c.claim)}
          {heard ? (
            <span className="hint">
              {en ? "Heard: " : "Se ha oído: "}
              {quote(c.quote, locale)}
            </span>
          ) : null}
        </span>
      </label>
      {warnings.length ? (
        <p className="warns" id={id}>
          {en ? `Seems to contain ${warnings.join(", ")}.` : `Parece contener ${warnings.join(", ")}.`}
        </p>
      ) : null}
    </li>
  );
}
