# Integrar «En números»

Muestra sin servidor ni micrófono: `npm run dev -w apps/web` y abrir `/numeros.html` (`?ver=numeros`, `vacio` o `final`).
Solo existe en desarrollo: el build no la publica. Usa `packages/shared/src/cierre.ts`, igual en el otro hilo.

## En `App.tsx`

```tsx
import { EnNumeros } from "./features/numeros/EnNumeros";
import { usePersonas } from "./features/numeros/QuienLoDijo";
import { useGuardado } from "./features/numeros/useGuardado";

const personas = usePersonas(fc.brief?.participants?.map((p) => p.name));
const guardado = useGuardado({ claims: fc.all, place, span: fc.span, topics, guesses, who: personas.who, title: fc.brief?.topic });
```

- Los dos ganchos van en `App`, antes de cualquier `return`, no en el resumen: con «Guardar siempre» guardan también mientras
  se escucha, y así no se pierde nada si se cierra la página.
- `topics`, `guesses` y `title` son opcionales. Pásalos con identidad estable (estado o `useMemo`), no como `{}` nuevo en cada pintado.
- Pantalla: `if (screen === "numeros") return <EnNumeros onBack={() => setScreen("home")} />`. Hace falta un botón
  «En números» en la portada. Ocupa la pantalla entera, con su `<main>` y su `<h1>`: no la metas dentro de otra.
- En «Nueva sesión» (`onNew`), junto a `fc.reset()`: `personas.limpiar()`.

## En el resumen

- `<GuardarResultados guardado={guardado} onVer={() => setScreen("numeros")} />`, después de los recuentos. No pinta nada si no hay
  ningún dato con veredicto. Si vienes del resumen, que `onBack` vuelva a él.
- `<QuienLoDijo claim={c} place={place} personas={personas} />`, debajo de cada afirmación (resumen e historial). En llamada solo
  aparece si la voz es dudosa.

## Textos que dejan de ser verdad

| Dónde | Dice hoy | Debe decir |
| --- | --- | --- |
| `components/Summary.tsx`, bajo los botones | «No se guarda en ningún sitio: se borra al empezar otra sesión o cerrar la página.» | `fraseGuardado(guardado)`, que cambia según el ajuste y lo que se haya respondido |
| `components/Brief.tsx`, al pie de la ficha | «No se guarda: se borra al empezar otra sesión o cerrar la página.» | «Si guardas los resultados, el tema y los nombres que asignes quedan en este dispositivo. Lo demás se borra al empezar otra sesión o cerrar la página.» |
| Maqueta V6, cabecera del historial | «No se guarda: se borra al cerrar la página.» | `fraseGuardado(guardado)` |
| `App.tsx`, comentario de `useChoice` | «Nothing that was said is ever stored.» | Salvo los resultados, con permiso |
| `README.md`, privacidad | «No se guarda nada en disco.» y «La ficha de la conversación tampoco se guarda en disco» | Con permiso se guardan en el navegador fecha, lugar, título, afirmaciones redactadas, veredicto, tema, nombre y pronóstico. Nunca audio, transcripción, citas, explicaciones ni fuentes |

`components/Report.tsx` («no se guarda solo») habla del archivo del informe y sigue siendo verdad.

## Decisiones

- IndexedDB `en-numeros`, almacén `conversaciones`. El ajuste, en `localStorage`: `guardarResultados`. Por defecto, nada.
- El id de la conversación sale de la hora de su primera frase (`span.from`): guardar otra vez la sustituye.
- Una frase rectificada no cuenta, aunque la que la corrige aún no tenga veredicto. Una repetida cuenta una vez, para quien la dijo primero.
- Borrar una conversación abierta en «En números» impide que «Guardar siempre» la vuelva a guardar en esa sesión.
- Una versión desconocida no se lee ni se borra: se avisa, y «Borrar todo» la quita. Al cambiar el formato, sube `VERSION` y
  convierte la anterior en `leerSesion`.
- El segmento «Debatible» es ocre claro con borde ocre: el ocre y el rojo de la paleta, juntos y rellenos, no se distinguen bien.
- El CSV usa `;` y marca UTF-8, para que Excel en español lo abra en columnas.
- El CSS solo usa las variables de la V6 (`--fondo`, `--papel`, `--si`…). Con el `styles.css` actual no existen: hacen falta las de la V6.
