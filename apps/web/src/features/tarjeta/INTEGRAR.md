# Compartir un dato

```tsx
import { CompartirDato } from "../features/tarjeta/CompartirDato";

<CompartirDato claim={c} names={fc.brief?.participants?.map((p) => p.name)} />
```

- **Dónde:** al final de la ficha de una afirmación comprobada, junto a «Profundizar». También sirve en el historial. Trae su botón y su cuadro (`<dialog>` modal).
- **`claim`:** la afirmación tal como llega. Si el veredicto no es firme, no pinta nada: no hace falta filtrar antes.
- **`names`:** los participantes del contexto previo. Solo sirven para avisar. No pases `vocabulary`: mezcla nombres con términos.
- No lo pongas dentro de una zona que se desmonte mientras está abierto, porque el cuadro se cerraría.
- El cuadro y el botón heredan la letra de la página, y la imagen usa esa misma. La V6 tiene que declararla con los pesos de 500 a 800. Necesita las variables de color de la maqueta en `:root`; los colores de la imagen son fijos.

## Lo que decide Pablo

`DATO_EN_LA_IMAGEN`, en `contenido.ts`. Está en `true`. Con `false`, la imagen lleva la frase, el veredicto y la fuente.

**No afecta a «Copiar texto con enlaces»**, que copia siempre el dato. Si las condiciones de Google también lo impiden, hay que quitarlo en `textoConEnlaces`.

## Cuándo no se ofrece

Sin veredicto, «sin datos», segunda comprobación que no coincide, segunda comprobación o «Profundizar» en marcha, y sin ninguna fuente con enlace http o https. Un veredicto con `unconfirmed` o `doubtful` sí se puede compartir: el encargo no lo excluye.

## Textos que dejan de ser verdad

- «No se guarda nada en disco» (README, Privacidad) y «No se guarda en ningún sitio» (`Summary.tsx`): siguen siendo verdad para la aplicación, pero ahora la persona puede descargar una imagen. Conviene añadir «salvo lo que tú descargues».
- El nombre está escrito en `contenido.ts` (`NOMBRE`). Si la V6 trae `name.ts`, que lo tome de ahí.

Muestra: `npm run dev -w apps/web` y abrir `/tarjeta.html`. No entra en la versión publicada. Pide la letra a Google Fonts; la aplicación no.
