import type { Guess, Label, Topic } from "@fcl/shared";
import type { Place } from "../../components/model";
import type { SavedSession } from "./datos";

/** Made-up conversations for «Ver un ejemplo» and the sample page. They are never saved. */

type Dicho = [Topic, Label, string, who?: string, guess?: Guess];

const V = "respaldado", D = "en_parte", F = "contradicho", S = "sin_datos";

const CONVERSACIONES: { title?: string; place: Place; daysAgo: number; hour: number; said: Dicho[] }[] = [
  {
    title: "Ejemplo: cena del jueves", place: "persona", daysAgo: 1, hour: 21,
    said: [
      ["historia", V, "El hombre llegó a la Luna en 1969.", "Ana", V],
      ["historia", F, "Napoleón era mucho más bajo que la media de su época.", "Luis", V],
      ["historia", F, "Colón demostró que la Tierra era redonda.", "Ana", F],
      ["historia", V, "La Constitución española se aprobó en referéndum en 1978.", "Marta"],
      ["ciencia", F, "La Muralla China se ve a simple vista desde la Luna.", "Luis", F],
      ["ciencia", V, "La luz del Sol tarda unos ocho minutos en llegar a la Tierra.", "Marta", V],
      ["ciencia", D, "El agua hierve a 100 grados.", "Ana", V],
      ["economia", D, "Con la inflación, un sueldo igual compra menos que hace cinco años.", "Luis"],
      ["economia", D, "Comprar una casa sale mejor que alquilar.", "Ana"],
      ["economia", S, "En esta calle los pisos han subido un tercio.", "Marta"],
    ],
  },
  {
    title: "Ejemplo: reunión de presupuesto", place: "llamada", daysAgo: 2, hour: 10,
    said: [
      ["economia", V, "El tipo general del IVA en España es el 21 %.", "La llamada", V],
      ["economia", D, "Subir los precios siempre reduce las ventas.", "Tú", D],
      ["economia", D, "Las empresas pequeñas crean la mayor parte del empleo.", "La llamada"],
      ["economia", F, "El Banco Central Europeo tiene su sede en Bruselas.", "La llamada", V],
      ["economia", D, "Trabajar desde casa aumenta la productividad.", "Tú"],
      ["economia", V, "Croacia usa el euro desde 2023.", "Tú"],
      ["tecnologia", V, "El primer iPhone salió en 2007.", "La llamada"],
      ["tecnologia", D, "Cerrar las aplicaciones del móvil ahorra batería."],
    ],
  },
  {
    title: "Ejemplo: sobremesa en el pueblo", place: "persona", daysAgo: 5, hour: 16,
    said: [
      ["salud", F, "Solo usamos el 10 % del cerebro."],
      ["salud", D, "Hay que beber dos litros de agua al día.", "Marta", V],
      ["salud", F, "Los antibióticos curan la gripe.", "Luis", F],
      ["salud", V, "Fumar aumenta el riesgo de cáncer de pulmón.", "Luis", V],
      ["salud", D, "Una copa de vino al día es buena para el corazón."],
      ["geografia", F, "La capital de Australia es Sídney.", "Marta"],
      ["geografia", V, "El Teide es el pico más alto de España.", "Luis"],
      ["geografia", V, "Portugal y España tienen una hora distinta en la península."],
    ],
  },
  {
    place: "persona", daysAgo: 16, hour: 19,
    said: [
      ["ciencia", V, "Los murciélagos son mamíferos.", "Ana"],
      ["ciencia", F, "Los rayos nunca caen dos veces en el mismo sitio."],
      ["ciencia", V, "Venus es el planeta más caliente del sistema solar."],
      ["historia", V, "El Muro de Berlín cayó en 1989.", "Ana"],
      ["historia", V, "La Segunda Guerra Mundial terminó en 1945."],
      ["historia", D, "La imprenta la inventó Gutenberg."],
      ["cultura", V, "Cervantes publicó la primera parte del Quijote en 1605."],
      ["deporte", V, "España ganó el Mundial de fútbol masculino de 2010.", "Ana"],
    ],
  },
  {
    title: "Ejemplo: llamada con la familia", place: "llamada", daysAgo: 48, hour: 20,
    said: [
      ["politica", V, "El Congreso de los Diputados tiene 350 escaños.", "Tú"],
      ["politica", D, "Con más participación siempre cambia el resultado.", "La llamada"],
      ["sociedad", D, "La gente lee menos que antes.", "La llamada"],
      ["sociedad", S, "En nuestro barrio hay más perros que niños.", "Tú"],
    ],
  },
];

export function sesionesDeEjemplo(now: number): SavedSession[] {
  const today = new Date(now);
  return CONVERSACIONES.map(({ title, place, daysAgo, hour, said }, i) => {
    const startedAt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - daysAgo, hour, 12).getTime();
    return {
      v: 1,
      id: `ejemplo-${i + 1}`,
      startedAt,
      endedAt: startedAt + said.length * 4 * 60_000,
      place,
      title: title ?? "Ejemplo: tarde en casa",
      claims: said.map(([topic, label, claim, who, guess], j) => ({
        id: `ejemplo-${i + 1}-${j + 1}`,
        claim,
        label,
        topic,
        ...(who && { who }),
        ...(guess && { guess }),
        at: startedAt + j * 4 * 60_000,
      })),
    };
  });
}
