/** Sample page: every state with example data, without a server or a microphone. It is not part of the app. */
import { StrictMode, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import type { ClientMsg, CommonGround, ServerMsg } from "@fcl/shared";
import { EJEMPLOS, NUEVA, afirmaciones, type Clave, type Lugar } from "./datos-muestra";
import { PuntoDeEncuentro } from "./PuntoDeEncuentro";
import { useCierre } from "./useCierre";
import "./muestra.css";

const ESTADOS = {
  antes: "Antes", buscando: "Buscando", hecho: "Hecho", nuevas: "Hecho, con datos nuevos", sinlados: "Sin posturas enfrentadas", pocos: "Pocos datos",
  error: "Error", sinred: "Sin conexión",
} as const;
type Estado = keyof typeof ESTADOS;
const LUGARES: Record<Lugar, string> = { persona: "En persona", llamada: "En una llamada" };
const NOMBRES = Object.fromEntries(Object.entries(EJEMPLOS).map(([k, e]) => [k, e.nombre])) as Record<Clave, string>;

const q = new URLSearchParams(location.search);
const elige = <T extends string>(clave: string, opciones: Record<T, string>, porDefecto: T): T => {
  const v = q.get(clave);
  return v && Object.hasOwn(opciones, v) ? v as T : porDefecto;
};

function Vista({ ejemplo, lugar, estado }: { ejemplo: Clave; lugar: Lugar; estado: Estado }) {
  const [extra, setExtra] = useState(false);
  const claims = useMemo(() => {
    const todas = afirmaciones(ejemplo, lugar);
    if (estado === "pocos") return todas.slice(0, 1);
    return extra ? [...todas, NUEVA] : todas;
  }, [ejemplo, lugar, estado, extra]);

  // What the server would answer.
  const enviar = (msg: ClientMsg) => {
    if (msg.type !== "wrap_up" || estado === "buscando") return;
    const base = EJEMPLOS[ejemplo][lugar];
    const ground: CommonGround = estado === "sinlados" ? { ...base, sides: [], open: [] } : base;
    const respuesta: Extract<ServerMsg, { type: "wrap_up" }> = estado === "error"
      ? { type: "wrap_up", status: "error", note: "Ha tardado demasiado. Vuelve a intentarlo." }
      : { type: "wrap_up", status: "done", ground };
    setTimeout(() => cierre.recibir(respuesta), primera ? 0 : 1800);
  };
  const [primera, setPrimera] = useState(true);
  const cierre = useCierre(claims, enviar);

  useEffect(() => {
    if (!["antes", "pocos", "sinred"].includes(estado)) cierre.pedir("ground");
    const t = setTimeout(() => {
      setPrimera(false);
      if (estado === "nuevas") setExtra(true);
    }, 100);
    return () => clearTimeout(t);
  }, []);

  return (
    <PuntoDeEncuentro
      claims={claims}
      estado={cierre.encuentro}
      conectado={estado !== "sinred"}
      onBuscar={() => cierre.pedir("ground")}
      onVolver={() => alert("Aquí se volvería a la conversación.")}
    />
  );
}

function Elegir<T extends string>({ nombre, valor, opciones, onChange }: { nombre: string; valor: T; opciones: Record<T, string>; onChange: (v: T) => void }) {
  return (
    <label>
      {nombre}
      <select value={valor} onChange={(e) => onChange(e.target.value as T)}>
        {(Object.entries(opciones) as [T, string][]).map(([k, texto]) => (
          <option key={k} value={k}>
            {texto}
          </option>
        ))}
      </select>
    </label>
  );
}

function Muestra() {
  const [ejemplo, setEjemplo] = useState(() => elige("ejemplo", NOMBRES, "alemania"));
  const [lugar, setLugar] = useState(() => elige("modo", LUGARES, "persona"));
  const [estado, setEstado] = useState(() => elige("estado", ESTADOS, "hecho"));
  return (
    <>
      <header className="muestra-barra">
        <p>Página de muestra. Los datos son un ejemplo y no se conecta a nada.</p>
        <Elegir nombre="Ejemplo" valor={ejemplo} opciones={NOMBRES} onChange={setEjemplo} />
        <Elegir nombre="Dónde" valor={lugar} opciones={LUGARES} onChange={setLugar} />
        <Elegir nombre="Estado" valor={estado} opciones={ESTADOS} onChange={setEstado} />
      </header>
      <main>
        <Vista key={`${ejemplo}-${lugar}-${estado}`} ejemplo={ejemplo} lugar={lugar} estado={estado} />
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Muestra />
  </StrictMode>,
);
