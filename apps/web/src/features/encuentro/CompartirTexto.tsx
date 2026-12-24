import { useEffect, useRef, useState } from "react";
import { useLocale } from "../../lib/i18n";

/** Abre el menú de compartir del sistema. Donde no lo hay, copia el texto y dice qué hacer con él. */
export function CompartirTexto({ texto }: { texto: string }) {
  const en = useLocale() === "en";
  const [copiado, setCopiado] = useState<"si" | "fallo">();
  const abierto = useRef(false);
  useEffect(() => setCopiado(undefined), [texto]);

  const compartir = async () => {
    // Con el menú abierto, otra pulsación fallaría y acabaría copiando.
    if (abierto.current) return;
    abierto.current = true;
    setCopiado(undefined);
    try {
      if (navigator.share) {
        try {
          await navigator.share({ text: texto });
          return;
        } catch (e) {
          // Cerrar el menú sin elegir no es un error.
          if ((e as Error).name === "AbortError") return;
        }
      }
      try {
        await navigator.clipboard.writeText(texto);
        setCopiado("si");
      } catch {
        setCopiado("fallo");
      }
    } finally {
      abierto.current = false;
    }
  };

  return (
    <div className="row">
      <button type="button" className="btn" onClick={() => void compartir()}>
        {en ? "Share" : "Compartir"}
      </button>
      <span role="status">
        {copiado === "si"
          ? en
            ? "Copied. Paste it into your chat."
            : "Copiado. Pégalo en tu chat."
          : copiado === "fallo"
            ? en
              ? "The browser won't let us copy: select it yourself."
              : "El navegador no deja copiar: selecciónalo tú."
            : ""}
      </span>
    </div>
  );
}
