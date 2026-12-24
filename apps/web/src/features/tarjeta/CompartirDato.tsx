import { useEffect, useId, useMemo, useRef, useState } from "react";
import { LABEL_TEXT, type Claim } from "@fcl/shared";
import { FORMATOS, type Formato } from "./composicion";
import { AVISO_NOMBRE, contenidoDe, enPalabras, nombraAAlguien, porQueNo, textoConEnlaces, type Contenido } from "./contenido";
import { dibujaTarjeta, esperaLetra } from "./dibujo";
import "./tarjeta.css";

interface Props {
  claim: Claim;
  /** Nombres de los participantes del contexto previo. Solo sirven para avisar: no salen en la imagen. */
  names?: readonly string[];
}

/** El botón y su cuadro. No enseña nada si el veredicto no es firme. */
export function CompartirDato({ claim, names = [] }: Props) {
  const [abierto, setAbierto] = useState(false);
  if (porQueNo(claim) && !abierto) return null;
  return (
    <>
      <button type="button" className="tar-boton tar-abrir" aria-label={`Compartir este dato: ${claim.claim}`} onClick={() => setAbierto(true)}>
        Compartir este dato
      </button>
      {abierto ? <Cuadro claim={claim} names={names} onClose={() => setAbierto(false)} /> : null}
    </>
  );
}

function Cuadro({ claim, names, onClose }: Required<Props> & { onClose: () => void }) {
  const cuadro = useRef<HTMLDialogElement>(null);
  const titulo = useId();
  useEffect(() => {
    if (!cuadro.current?.open) cuadro.current?.showModal();
  }, []);
  // Puede cambiar con el cuadro abierto: llega la segunda comprobación, o alguien profundiza.
  const contenido = contenidoDe(claim);
  return (
    <dialog ref={cuadro} className="tar-cuadro" aria-labelledby={titulo} onClose={onClose}>
      <div className="tar-cabecera">
        <h2 id={titulo}>Compartir este dato</h2>
        <button type="button" className="tar-cerrar" onClick={() => cuadro.current?.close()}>
          Cerrar
        </button>
      </div>
      {contenido ? (
        <Tarjeta contenido={contenido} texto={textoConEnlaces(claim) ?? ""} avisa={nombraAAlguien(claim, names)} />
      ) : (
        <p role="status">El veredicto ya no es firme, así que este dato no se puede compartir por ahora.</p>
      )}
    </dialog>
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

function Tarjeta({ contenido, texto, avisa }: { contenido: Contenido; texto: string; avisa: boolean }) {
  const lienzo = useRef<HTMLCanvasElement>(null);
  const aviso = useId();
  const grupo = useId();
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
      await esperaLetra(el, c);
      if (!vigente) return;
      const hecha = dibujaTarjeta(el, c, formato);
      if (!hecha) return setImagen({ estado: "no_cabe" });
      // El archivo se prepara antes de pulsar: el menú de compartir solo se abre justo después de una pulsación.
      const blob = await new Promise<Blob | null>((listo) => el.toBlob(listo, "image/png"));
      if (!vigente) return;
      if (!blob) return setImagen({ estado: "fallo" });
      const nombre = `de-hecho-${LABEL_TEXT[c.label].toLowerCase()}-${formato}.png`;
      setImagen({ estado: "lista", archivo: new File([blob], nombre, { type: "image/png" }), recortada: hecha.recortada });
    };
    prepara().catch(() => vigente && setImagen({ estado: "fallo" }));
    return () => {
      vigente = false;
    };
  }, [clave, formato]);

  // En un móvil la respuesta puede quedar por debajo de lo que se ve.
  useEffect(() => {
    if (mensaje) respuesta.current?.scrollIntoView({ block: "nearest" });
  }, [mensaje, aMano]);

  const archivo = imagen.estado === "lista" ? imagen.archivo : undefined;
  const sinImagen = imagen.estado === "no_cabe" || imagen.estado === "fallo";

  const compartir = async () => {
    if (!archivo) return;
    setMensaje("");
    try {
      await navigator.share({ files: [archivo] });
      setMensaje("Imagen entregada a la aplicación que has elegido.");
    } catch (e) {
      // Cerrar el menú sin elegir no es un error.
      if ((e as Error).name !== "AbortError") setMensaje("No se ha podido compartir. Descarga la imagen y envíala tú.");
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
    setMensaje("Imagen enviada a tus descargas.");
  };
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(texto);
      setAMano(false);
      setMensaje("Texto copiado, con los enlaces.");
    } catch {
      setAMano(true);
      setMensaje("El navegador no deja copiar: selecciónalo tú.");
    }
  };

  const { ancho, alto } = FORMATOS[formato];
  return (
    <div className="tar-cuerpo">
      <div className="tar-vista">
        <canvas
          ref={lienzo}
          width={ancho}
          height={alto}
          hidden={sinImagen}
          role="img"
          aria-label={`Vista previa de la imagen. ${imagen.estado === "lista" && imagen.recortada ? enPalabras({ frase: contenido.frase, label: contenido.label }) : enPalabras(contenido)}`}
        />
        {imagen.estado === "no_cabe" ? <p>La frase es demasiado larga para una imagen. Puedes copiar el texto.</p> : null}
        {imagen.estado === "fallo" ? <p>No se ha podido hacer la imagen. Puedes copiar el texto.</p> : null}
      </div>
      <div className="tar-mandos">
        <fieldset className="tar-formato">
          <legend>Formato</legend>
          <div>
            {(Object.keys(FORMATOS) as Formato[]).map((f) => (
              <label key={f}>
                <input type="radio" name={grupo} value={f} checked={f === formato} onChange={() => setFormato(f)} />
                {FORMATOS[f].nombre}
              </label>
            ))}
          </div>
        </fieldset>
        {imagen.estado === "lista" && imagen.recortada ? <p>El texto es largo: la imagen lleva solo la frase y el veredicto.</p> : null}
        {avisa ? (
          <p className="tar-aviso" id={aviso}>
            {AVISO_NOMBRE}
          </p>
        ) : null}
        <div className="tar-acciones">
          {comparte ? (
            <button type="button" className="tar-boton tar-principal" disabled={!archivo} aria-describedby={avisa ? aviso : undefined} onClick={() => void compartir()}>
              Compartir
            </button>
          ) : null}
          <button type="button" className={`tar-boton ${comparte ? "" : "tar-principal"}`} disabled={!archivo} aria-describedby={avisa ? aviso : undefined} onClick={descargar}>
            Descargar
          </button>
          <button type="button" className="tar-boton" aria-describedby={avisa ? aviso : undefined} onClick={() => void copiar()}>
            Copiar texto con enlaces
          </button>
        </div>
        <div ref={respuesta}>
          <p className="tar-mensaje" role="status">
            {mensaje}
          </p>
          {aMano ? <textarea className="tar-texto" readOnly rows={5} value={texto} aria-label="Texto con enlaces" onFocus={(e) => e.currentTarget.select()} /> : null}
        </div>
        <p className="tar-nota">La imagen se hace en este dispositivo. No sale de aquí hasta que tú la compartas.</p>
      </div>
    </div>
  );
}
