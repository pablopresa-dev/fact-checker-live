# Comprobar un texto

En la portada V6, junto a las opciones para iniciar una conversación, después de validar la invitación y con el micro parado. Montar una sola vez. La entrada abre su propio cuadro y carga su CSS. Usa las variables de color y la fuente de V6.

```tsx
import { ComprobarTexto } from "./features/texto/ComprobarTexto";

<ComprobarTexto recibirCompartidos renderClaim={(claim) => <Ficha claim={claim} />} />
```

- Sustituir `Ficha` por la ficha de lectura de V6. `renderClaim(claim: Claim)` recibe cada veredicto y sus actualizaciones, incluido `completing`. Mostrar también discrepancias, fuentes y sugerencias de Google con el mismo tratamiento seguro que en la conversación. No asociar una voz, una hora de audio ni acciones del WebSocket de la conversación. El texto ajeno se muestra como texto, nunca como HTML.
- `recibirCompartidos` es opcional y activa el registro de `/sw.js` y la recogida al abrir la portada. Omitirlo si no se va a activar Compartir. La propiedad `ejemplo` es solo para [la muestra](../../../texto.html). Para verla, ejecutar `npm run dev -w apps/web` y abrir `/texto.html`. Funciona sin servidor de comprobación, claves ni micrófono. Solo reconoce las tres frases de ejemplo y simula un ritmo más rápido.

## Qué cambia en los textos

- «¿Dónde es la conversación?» y «Empezar a escuchar» solo describen la vía de voz. Para la portada completa sirve «¿Qué quieres comprobar?». Conservar el aviso de audio junto a los controles de voz.
- No decir que comprobar siempre requiere micrófono, que escribir es solo para depuración o que solo se envía la transcripción. Al pulsar «Comprobar» se envía el texto al servidor por frases y se usan los proveedores de detección y verificación de la app. No prometer lectura de enlaces ni comprobación local.
- El selector de modos de escucha no afecta a esta opción. La app no guarda el texto ni añade estos resultados al historial de la conversación. Cerrar descarta el contenido. Cancelar conserva el borrador para editarlo.

## Compartir en Android

Añadir este miembro al manifiesto de V6, con alcance que incluya la raíz y la acción. Publicar el worker y la portada que lo registra antes de ofrecer el destino. Requiere HTTPS, app instalada y worker activo. No ofrecerlo en iPhone.

```json
{
  "share_target": {
    "action": "/compartir-texto",
    "method": "POST",
    "enctype": "multipart/form-data",
    "params": { "text": "text", "url": "url" }
  }
}
```

El worker solo responde a ese POST del mismo origen. Prefiere el texto y, si solo recibe una URL, deja que el cuadro pida el contenido. Redirige con 303 a la raíz con una clave aleatoria de un solo uso en el fragmento. La portada quita la clave y solicita el texto mediante `MessageChannel`. El worker lo olvida al recogerlo o al minuto. Si el navegador lo termina antes, hay que pegar a mano. No hay caché, almacenamiento persistente, envío automático ni texto en la URL. Mantener la ruta sin registro de cuerpos de petición ni redirecciones del servidor si el worker no está activo. No registrar otro worker en el mismo alcance.

## Contrato y límites

No hacen falta cambios en el servidor. Cada intento abre un `ServerLink` independiente con la invitación existente. Tras `hello` en modo `auto` y `ready`, envía `text_input` numerados. Espera al ciclo ocupado/libre de `detector_state` para cada frase. Separa los envíos según `maxVerifyPerMin` y el número de comprobaciones que inició la frase anterior. El servidor conserva su control de cuota y contexto reciente. Las reservas y los errores permiten pedir `check_claim` a mano. Reintentar tras un corte empieza una sesión nueva con todo el texto.

El protocolo no da un acuse por frase ni distingue con un campo propio las reservas de los datos en cola. Se reconoce la nota «En cola» y se espera brevemente por si el detector vuelve a arrancar tras agotar su primer plazo. Si cambia ese contrato, actualizar [comprobacion.ts](./comprobacion.ts). Una desconexión, un fallo del detector o la falta de respuesta dan opción de reintentar, sin atribuir al texto un resultado vacío.
