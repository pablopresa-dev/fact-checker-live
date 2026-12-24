import { createContext, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { Claim } from "@fcl/shared";
import { Dialog } from "../../components/Dialog";
import { Choice } from "../../components/Settings";
import { labelText, useLocale } from "../../lib/i18n";
import { FORMATOS, formatoNombre, type Formato } from "./composicion";
import { avisoNombreDe, contenidoDe, enPalabras, nombraAAlguien, porQueNo, textoConEnlaces, type Contenido } from "./contenido";
import { dibujaTarjeta, esperaLetra } from "./dibujo";

const Abrir = createContext<((claim: Claim) => void) | undefined>(undefined);

interface Props {
  /** Todas las afirmaciones: el veredicto puede cambiar con el cuadro abierto. */
  claims: Claim[];
  /** Nombres de los participantes de la ficha. Solo sirven para avisar: no salen en la imagen. */
  names?: readonly string[];
  children: ReactNode;
}

/** El cuadro, uno para toda la aplicación: así no se cierra cuando otra afirmación ocupa el sitio de la que se comparte. */
export function Compartir({ claims, names = [], children }: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const [abierta, setAbierta] = useState<Claim>();
  const claim = abierta && (claims.find((c) => c.id === abierta.id) ?? abierta);
  const contenido = claim && contenidoDe(claim, undefined, locale);
  return (
    <Abrir value={setAbierta}>
      {children}
      {claim ? (
        <Dialog title={en ? "Share this fact" : "Compartir este dato"} className="share" onClose={() => setAbierta(undefined)}>
          {contenido ? (
            <Tarjeta contenido={contenido} texto={textoConEnlaces(claim, undefined, locale) ?? ""} avisa={nombraAAlguien(claim, names)} />
          ) : (
            <p role="status">
              {en
                ? "The verdict is no longer final, so this fact can't be shared right now."
                : "El veredicto ya no es firme, así que este dato no se puede compartir por ahora."}
            </p>
          )}
        </Dialog>
      ) : null}
    </Abrir>
  );
}

/** No enseña nada si el veredicto no es firme. */
export function BotonCompartir({ claim }: { claim: Claim }) {
  const en = useLocale() === "en";
  const abrir = useContext(Abrir);
  if (!abrir || porQueNo(claim)) return null;
  return (
    <button
      type="button"
      className="quiet"
      aria-haspopup="dialog"
      aria-label={en ? `Share: ${claim.claim}` : `Compartir: ${claim.claim}`}
      onClick={() => abrir(claim)}
    >
      {en ? "Share" : "Compartir"}
    </button>
  );
}

type Imagen = { estado: "preparando" | "no_cabe" | "fallo" } | { estado: "lista"; archivo: File; recortada: boolean };

/** Si este navegador deja mandar una imagen a otra aplicación. Se pregunta con una de mentira, que no se envía. */
function admiteArchivos(): boolean {
  try {
    return !!navigator.share && !!navigator.canShare?.({ files: [new File(["x"], "x.png", { type: "image/png" })] });
  } catch {
    return false;
  }
}

const FORMATO_KEYS = Object.keys(FORMATOS) as Formato[];

function Tarjeta({ contenido, texto, avisa }: { contenido: Contenido; texto: string; avisa: boolean }) {
  const locale = useLocale();
  const en = locale === "en";
  const lienzo = useRef<HTMLCanvasElement>(null);
  const [formato, setFormato] = useState<Formato>("vertical");
  const [imagen, setImagen] = useState<Imagen>({ estado: "preparando" });
  const [mensaje, setMensaje] = useState("");
  const [aMano, setAMano] = useState(false);
  const respuesta = useRef<HTMLDivElement>(null);
  const comparte = useMemo(admiteArchivos, []);
  // La afirmación llega como un objeto nuevo en cada mensaje: solo se vuelve a dibujar si cambia lo que se ve.
  const clave = JSON.stringify(contenido);

  useEffect(() => {
    let vigente = true;
    const c = JSON.parse(clave) as Contenido;
    setImagen({ estado: "preparando" });
    setMensaje("");
    const prepara = async () => {
      const el = lienzo.current!;
      await esperaLetra(el, c, locale);
      if (!vigente) return;
      const hecha = dibujaTarjeta(el, c, formato, locale);
      if (!hecha) return setImagen({ estado: "no_cabe" });
      // El archivo se prepara antes de pulsar: el menú de compartir solo se abre justo después de una pulsación.
      const blob = await new Promise<Blob | null>((listo) => el.toBlob(listo, "image/png"));
      if (!vigente) return;
      if (!blob) return setImagen({ estado: "fallo" });
      const formatSlug = en ? (formato === "vertical" ? "portrait" : "square") : formato;
      const nombre = `de-hecho-${labelText(c.label, locale).toLowerCase()}-${formatSlug}.png`;
      setImagen({ estado: "lista", archivo: new File([blob], nombre, { type: "image/png" }), recortada: hecha.recortada });
    };
    prepara().catch(() => vigente && setImagen({ estado: "fallo" }));
    return () => {
      vigente = false;
    };
  }, [clave, formato, locale, en]);

  // En un móvil la respuesta puede quedar por debajo de lo que se ve.
  useEffect(() => {
    if (mensaje) respuesta.current?.scrollIntoView({ block: "nearest" });
  }, [mensaje, aMano]);

  const archivo = imagen.estado === "lista" ? imagen.archivo : undefined;
  const recortada = imagen.estado === "lista" && imagen.recortada;
  const sinImagen = imagen.estado === "no_cabe" || imagen.estado === "fallo";

  const compartir = async () => {
    if (!archivo) return;
    setMensaje("");
    try {
      await navigator.share({ files: [archivo] });
      setMensaje(en ? "Image sent to the app you chose." : "Imagen entregada a la aplicación que has elegido.");
    } catch (e) {
      // Cerrar el menú sin elegir no es un error.
      if ((e as Error).name !== "AbortError") {
        setMensaje(
          en
            ? "Couldn't share. Download the image and send it yourself."
            : "No se ha podido compartir. Descarga la imagen y envíala tú.",
        );
      }
    }
  };
  const descargar = () => {
    if (!archivo) return;
    const url = URL.createObjectURL(archivo);
    const enlace = document.createElement("a");
    enlace.href = url;
    enlace.download = archivo.name;
    enlace.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    setMensaje(en ? "Image saved to your downloads." : "Imagen enviada a tus descargas.");
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setAMano(false);
      setMensaje(en ? "Text copied, with links." : "Texto copiado, con los enlaces.");
    } catch {
      setAMano(true);
      setMensaje(en ? "The browser won't let us copy: select it yourself." : "El navegador no deja copiar: selecciónalo tú.");
    }
  };

  const opciones = FORMATO_KEYS.map((f) => [f, formatoNombre(f, locale)] as const);
  const { ancho, alto } = FORMATOS[formato];
  return (
    <div className="share-in">
      <div className="share-view">
        <canvas
          ref={lienzo}
          width={ancho}
          height={alto}
          hidden={sinImagen}
          role="img"
          aria-label={`${en ? "Image preview." : "Vista previa de la imagen."} ${enPalabras(recortada ? { frase: contenido.frase, label: contenido.label } : contenido, locale)}`}
        />
        {imagen.estado === "no_cabe" ? (
          <p>
            {en
              ? "The claim is too long for an image. You can copy the text."
              : "La frase es demasiado larga para una imagen. Puedes copiar el texto."}
          </p>
        ) : null}
        {imagen.estado === "fallo" ? (
          <p>
            {en
              ? "Couldn't create the image. You can copy the text."
              : "No se ha podido hacer la imagen. Puedes copiar el texto."}
          </p>
        ) : null}
      </div>
      <div className="share-side">
        <Choice name={en ? "Format" : "Formato"} options={opciones} value={formato} onChange={setFormato} />
        {recortada ? (
          <p>
            {en
              ? "The text is long: the image shows only the claim and the verdict."
              : "El texto es largo: la imagen lleva solo la frase y el veredicto."}
          </p>
        ) : null}
        {avisa ? <p className="share-warn">{avisoNombreDe(locale)}</p> : null}
        {comparte ? (
          <button type="button" className="main" disabled={!archivo} onClick={() => void compartir()}>
            {en ? "Share" : "Compartir"}
          </button>
        ) : null}
        <button type="button" className={comparte ? "btn" : "main"} disabled={!archivo} onClick={descargar}>
          {en ? "Download" : "Descargar"}
        </button>
        <button type="button" className="btn" onClick={() => void copiar()}>
          {en ? "Copy text with links" : "Copiar texto con enlaces"}
        </button>
        <div ref={respuesta}>
          <p className="share-said" role="status">
            {mensaje}
          </p>
          {aMano ? (
            <textarea
              readOnly
              rows={5}
              value={texto}
              aria-label={en ? "Text with links" : "Texto con enlaces"}
              onFocus={(e) => e.currentTarget.select()}
            />
          ) : null}
        </div>
        <p className="hint">
          {en
            ? "The image is made on this device. It doesn't leave until you share it."
            : "La imagen se hace en este dispositivo. No sale de aquí hasta que tú la compartas."}
        </p>
      </div>
    </div>
  );
}
