import type { Source, SourceLean } from "@fcl/shared";

const LEAN_LABEL: Record<SourceLean, string> = {
  oficial: "Oficial",
  izquierda: "Izq",
  centro: "Centro",
  derecha: "Der",
  local: "Local",
  especializado: "Especializado",
  otro: "Fuente",
};

export function SpectrumBar({ sources }: { sources: Source[] }) {
  if (!sources.length) return null;
  const counts: Record<SourceLean, number> = { izquierda: 0, centro: 0, derecha: 0, oficial: 0, local: 0, especializado: 0, otro: 0 };
  for (const s of sources) counts[s.lean ?? "otro"]++;
  const leans = (Object.keys(counts) as SourceLean[]).filter((lean) => counts[lean] > 0);
  return (
    <div className="spectrum-bar" role="img" aria-label={`Tipos de fuente: ${leans.map((l) => `${LEAN_LABEL[l]} ${counts[l]}`).join(", ")}`}>
      {leans.map((lean) => (
        <div
          key={lean}
          className={`seg ${lean}`}
          style={{ width: `${(counts[lean] / sources.length) * 100}%` }}
          title={`${LEAN_LABEL[lean]}: ${counts[lean]}`}
        />
      ))}
    </div>
  );
}

export function SourcesList({ sources, name = "Fuentes" }: { sources: Source[]; name?: string }) {
  if (!sources.length) return null;
  return (
    <ul className="source-chips" aria-label={name}>
      {sources.map((s, i) => {
        const lean = s.lean ?? "otro";
        return (
          <li key={`${s.url}-${i}`}>
            <a
              className="source-chip"
              href={s.url}
              target="_blank"
              rel="noreferrer noopener"
              title={s.quote ?? `${s.title} (${LEAN_LABEL[lean]})`}
            >
              <span className={`lean-dot ${lean}`} aria-hidden="true" />
              <span className="source-domain">{s.title}</span>
              <span className={`lean-tag ${lean}`}>{s.tag ?? LEAN_LABEL[lean]}</span>
              <span className="source-arrow" aria-hidden="true">
                ↗
              </span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}
