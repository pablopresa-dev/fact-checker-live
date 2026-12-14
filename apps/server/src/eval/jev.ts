/** Benchmark only. Jev chooses a literal sentence, it never invents a stand-alone claim. */
import { config } from "../config.ts";
import { splitSentences } from "../text.ts";
import type { DetectInput } from "../detector.ts";

export const JEV = "typesafe/jev-1.14";
const FACT =
  "¿En el texto NUEVO se afirma al menos un hecho concreto contrastable en fuentes públicas, incluso si se mezcla con una opinión? Incluye citas públicas, actos de quien habla, cifras y comparaciones medibles. Excluye promesas, hipótesis, peticiones, preguntas genuinas, valoraciones, vaguedades y frases sin terminar. El contexto solo sirve para entender la frase.";
const DUP =
  "¿El único dato comprobable nuevo es una repetición de algo del HISTORIAL, aun con otras palabras? Si cambian sujeto, periodo, sentido, cantidad o negación, responde no.";

export function questions(input: DetectInput) {
  const sentences = splitSentences(input.fresh);
  const state = JSON.stringify({
    contexto: input.context,
    historial: input.checkedClaims ?? [],
    frases: sentences,
    continuacion: input.following ?? "",
  });
  const questions: Record<string, { type: "noul"; instructions: string }> = {};
  sentences.forEach((_, i) => {
    const target = "El texto NUEVO es solo frases[" + i + "] (índice desde cero). ";
    questions["dato" + i] = { type: "noul", instructions: target + FACT };
    if (input.checkedClaims?.length) questions["repite" + i] = { type: "noul", instructions: target + DUP };
  });
  return { model: JEV, state, questions };
}

interface Decision {
  model: string;
  answers: Record<string, { noul: number }>;
  usage: { cost: number; input_tokens: number };
}
export function decode(body: Decision, input: DetectInput) {
  if (!(body.model === JEV || /^typesafe\/jev-1\.14-\d{8}$/.test(body.model)))
    throw new Error("Respuesta de otro modelo");
  const score = (key: string) => {
    const p = body.answers?.[key]?.noul;
    if (p === undefined || !Number.isFinite(p) || p < 0 || p > 1) throw new Error("Respuesta incompleta de Jev");
    return p;
  };
  if (!Number.isFinite(body.usage?.cost) || body.usage.cost < 0) throw new Error("Coste ausente");
  const picks = splitSentences(input.fresh).map((quote, i) => ({
    quote,
    score: score("dato" + i),
    repeat: input.checkedClaims?.length ? score("repite" + i) : 0,
  }));
  return { picks, model: body.model, usd: body.usage.cost, tokens: body.usage.input_tokens };
}

/** Reuse the server's already-configured OpenRouter account. No fallback to another model. */
export async function jev(input: DetectInput) {
  if (!config.openrouterApiKey) throw new Error("OpenRouter no configurado en la aplicación");
  const r = await fetch("https://openrouter.ai/api/alpha/decisions", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: "Bearer " + config.openrouterApiKey,
      "Content-Type": "application/json",
      "X-Title": "fact-checker-live",
    },
    body: JSON.stringify(questions(input)),
  });
  if (!r.ok) throw new Error("OpenRouter HTTP " + r.status);
  return decode((await r.json()) as Decision, input);
}
