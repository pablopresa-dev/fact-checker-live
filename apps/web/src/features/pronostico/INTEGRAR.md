# «¿Tú qué dirías?»

```tsx
import { Pronostico } from "../features/pronostico/Pronostico";
import { usePronosticos } from "../features/pronostico/usePronosticos";

const { pronosticos, decir, vaciar } = usePronosticos(); // una vez, donde vive la sesión
<Pronostico key={c.id} claim={c} guess={pronosticos[c.id]} onGuess={(g) => decir(c, g)} />
```

- **Dónde:** debajo del veredicto, o de «Comprobando…», en la ficha principal. El mismo elemento tiene que seguir montado cuando llega el veredicto: si se cambia una ficha por otra, la línea sale igual, pero el hueco no se conserva.
- **`vaciar()`:** junto a `fc.reset()`. Sin eso, lo dicho pasa a la sesión siguiente.
- **Altura:** mide 86 px desde que aparece hasta que se desmonta, también si nadie contesta. Así no se mueve nada al llegar el veredicto. Si la ficha pasa de «Sin comprobar» a «Comprobando…» sin cambiar de sitio, reserva esos 86 px: el componente no puede hacerlo antes de aparecer.
- El componente no sabe quién contesta y no lo dice. Nada se guarda ni se envía.
- `Guess` está en `logica.ts`. Cuando exista en `@fcl/shared`, se importa de ahí y se borra esta.
- Necesita las variables de color de la maqueta en `:root` y hereda la letra.

No deja de ser verdad ningún texto actual.

Muestra: `npm run dev -w apps/web` y abrir `/pronostico.html`. No entra en la versión publicada.
