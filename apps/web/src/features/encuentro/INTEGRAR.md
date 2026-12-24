# Conectar el «Punto de encuentro»

Muestra: `npm run dev -w apps/web` y abre `/encuentro.html`. Acepta `?ejemplo=luz|alemania|rojo&modo=persona|llamada&estado=antes|buscando|hecho|nuevas|sinlados|pocos|error|sinred`. No entra en el build.

## Qué se importa

```ts
import { useCierre } from "../features/encuentro/useCierre";
import { PuntoDeEncuentro } from "../features/encuentro/PuntoDeEncuentro";
```

`useCierre` lleva todo el mensaje `wrap_up`, también los temas. Úsalo **una sola vez**: el servidor responde en orden y dos copias se confundirían.

## En `useFactCheck.ts`

```ts
const cierre = useCierre(useMemo(() => Object.values(claims), [claims]), (m) => link.current?.send(m));
```

El efecto que crea la conexión solo se ejecuta una vez. Las funciones del hook no cambian entre renders, así que se pueden usar dentro:

- en `onServer`: `case "wrap_up": cierre.recibir(msg); return;`
- en `onStatus`, al perder la conexión: `cierre.cortar();`
- en `reset`: `cierre.vaciar();`
- en lo que devuelve: `cierre`

## En el resumen

```tsx
<PuntoDeEncuentro
  claims={fc.all}
  estado={fc.cierre.encuentro}
  conectado={fc.server === "open"}
  onBuscar={() => fc.cierre.pedir("ground")}
  onVolver={onBack}
/>
```

Va debajo del recuento de veredictos y encima de la lista de afirmaciones. Ocupa el ancho que le den. `onVolver` es opcional y solo sale con pocos datos.

| Propiedad | Qué es |
| --- | --- |
| `claims` | Todas las afirmaciones de la conversación, sin filtrar |
| `estado` | `encuentro` de `useCierre` |
| `conectado` | Si hay conexión con el servidor. Sin ella, el botón se apaga y se explica |
| `onBuscar` | Pide el punto de encuentro |
| `onVolver` | Vuelve a la conversación |

Si no hay dos posturas enfrentadas, `ground.sides` llega vacío y esa sección no sale.

Para los temas: `cierre.pedir("topics")` y leer `cierre.temas` (`Record<claimId, Topic> | undefined`). `pedir("topics", "ground")` pide las dos cosas de una vez. Si los temas fallan, `temas` se queda como estaba.

## Estilo

El CSS usa `--fondo --hondo --caliente --papel --tinta --suave --raya --marca --no --medio --si`. Tienen que existir en la página y no se definen aquí. La letra se hereda.

## Textos que dejan de ser verdad

Al pulsar el botón va a Gemini algo que antes no se enviaba junto: las afirmaciones comprobadas, su veredicto y su resumen, quién las dijo (solo en llamada y si está claro) y los nombres y papeles del contexto previo. Los temas envían solo el texto de las afirmaciones, y también se piden: el servidor nunca los busca por su cuenta. El README ya lo dice.

- `Brief.tsx`: «Se envía a Google junto con la conversación» sigue siendo verdad, pero ahora los nombres y papeles también se usan al cerrar la conversación.
- `Home.tsx`: avisa de que el audio se envía a Google. Sigue siendo verdad.

«No se guarda en ningún sitio» sigue siendo verdad: el resultado vive en memoria y se borra al empezar otra conversación.

## Producción

- Sin variables, claves ni migraciones nuevas. Usa `GEMINI_API_KEY`, `DETECTOR_MODEL` y `VERIFIER_MODEL`.
- El servidor va antes que la web o a la vez: uno anterior no contesta a `wrap_up` y la pantalla se quedaría en «Buscando…».
- Con `VERIFIER` distinto de Google, el punto de encuentro sigue usando el modelo de Gemini de `VERIFIER_MODEL`.
