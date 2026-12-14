# ¿Es verdad? — fact-checker de sobremesa

Una web para el móvil que escucha la conversación de la mesa, detecta los datos que se pueden comprobar y los contrasta
con fuentes. Las opiniones las deja en paz.

```
navegador ── micro → PCM 16 kHz (100 ms) ──WS + token temporal──► Gemini Transcribe Live
    │            ◄── texto provisional / final ──┘
    └── texto ──WS──► servidor Node
                       ├─ detector (Gemini Flash-Lite, JSON): ¿hay un dato falsable? cita literal, nota 0–1
                       ├─ duplicados, umbral, N comprobaciones/min de media (hasta 12 ahorradas para ráfagas)
                       └─ verificador: Gemini + Google Search  (o Wikipedia, alternativa gratuita)
    ◄── tarjeta: etiqueta + resumen + fuente ──┘
```

## Modos

| Modo | Qué hace | Cuándo |
| --- | --- | --- |
| **Radar** (por defecto) | Comprueba en segundo plano lo que pasa el umbral. Solo **interrumpe** (tarjeta grande y vibración) si las fuentes lo **contradicen** o lo dejan **en parte**. Lo respaldado se queda en el historial. | Comidas normales: casi nunca molesta. |
| **Todo** | Cada dato comprobado sale en grande. | Para probar y para debates. |
| **Botón** | Detecta, pero no comprueba nada hasta pulsar «¿Es verdad?». | Mínimo gasto. |

El botón **«¿Es verdad?»** funciona en los tres modos: mira el último minuto. Lo que ya estaba comprobado sale al
instante; lo pendiente se comprueba en ese momento. Si el detector no había visto nada, vuelve a leer el minuto con un
umbral más bajo.

En **Historial**, cada afirmación pendiente explica por qué espera. Pulsa **Comprobar** en su fila para verificarla
incluso después del último minuto o para reintentar un error. Las comprobaciones manuales pueden consumir cuota.

Etiquetas: **Respaldado · En parte · Contradicho · Sin datos claros**. Nunca «verdadero» o «falso»: la etiqueta dice lo
que muestran las fuentes. Sin fuentes reales de la búsqueda no hay etiqueta.

## Arrancar

Necesitas Node 22 o más reciente y una API key de [Google AI Studio](https://aistudio.google.com/apikey).

```bash
npm install
cp apps/server/.env.example apps/server/.env   # pon tu GEMINI_API_KEY
npm run dev                                     # servidor :8787 + web :5173
```

Abre <http://localhost:5173>. Sin micro, abre **Historial** y escribe frases en «Escribe una frase para probar».

**En el móvil** (misma wifi): `LAN=1 npm run dev`. Abre `https://<ip-del-portátil>:5173` y acepta el certificado
autofirmado: el navegador solo deja usar el micro con https. Ojo: así el servidor queda accesible para toda la red
local, y cualquiera en ella podría gastar tu cuota.

## Beta con invitación en Docker y Cloud Run

Con `ACCESS_CODE` vacío, el servidor queda abierto para uso local. Para la beta, define un código largo y aleatorio
en el servidor. Se puede escribir al entrar o compartir en un enlace `https://tu-servicio/?code=CODIGO`. La web lo
guarda en `localStorage` y lo quita de la barra de direcciones. El enlace y la conexión WebSocket pueden dejar el
código en registros de solicitudes. Limita el acceso a esos registros y cambia el código si se filtra.

```bash
docker build -t fact-checker-live .
docker run --rm -p 127.0.0.1:8080:8080 --env-file apps/server/.env fact-checker-live
```

Para Cloud Run, publica la imagen en Artifact Registry y despliega un único servicio en el puerto 8080 con HTTPS
y acceso público a la pantalla de entrada. Inyecta `GEMINI_API_KEY` y `ACCESS_CODE` desde Secret Manager al ejecutar
el contenedor. Configura un tiempo de espera suficiente para las sesiones WebSocket. Comprueba que `/api/health`
devuelve `hasKey: true` e `inviteRequired: true` antes de compartir la URL. La invitación protege `/api/token` y
`/ws`. El frontend compilado se sirve desde `apps/web/dist` salvo que definas `STATIC_DIR`.

## Comprobaciones

```bash
npm run typecheck
npm test                         # tests unitarios (normalizar, duplicados, citas literales)
npm run eval:detector            # precisión/recall y latencia del detector con eval/detector.es.jsonl (gasta cuota)
npm run eval:detector -- 10      # solo las 10 primeras
npm run eval:replay -- <captura> <salida> --stub-verify   # repite una pasada grabada por la sesión, sin audio (gasta detector)
npm run eval:reverify -- <captura> <salida>               # vuelve a verificar las afirmaciones de una pasada (gasta búsquedas)
```

Las pasadas con audio real y su puntuación con Careo están en [eval/careo-replays/](eval/careo-replays/RESULTADOS.md).

## Coste y nivel gratuito (consultado el 11-12-2026)

- **Transcripción (`gemini-transcribe-live-1`)**: gratis en el nivel gratuito (50.000 tokens/min; 25 tokens/s de
  audio caben de sobra). De pago: unos 0,38 $/hora.
- **Detector (Flash-Lite)**: gratis en el nivel gratuito, con límites por minuto. De pago cuesta céntimos por comida.
- **Google Search grounding**: **no está en el nivel gratuito** para Gemini 3.x. Con facturación activada incluye
  5.000 búsquedas al mes gratis (compartidas entre los modelos Gemini 3+). Después, 14 $ por 1.000 búsquedas, con un
  tope de 1.500 al día.
- **Comprobaciones automáticas**: `MAX_VERIFY_PER_MIN` (6) es la media por minuto. Los ratos tranquilos ahorran hasta
  `VERIFY_BURST` (12) para una ráfaga: un minuto puede llegar a 18 (las 12 ahorradas más las 6 que se recargan en
  ese minuto) si los anteriores gastaron poco. El tope por sesión sigue en `MAX_VERIFY_PER_SESSION` (150). En un
  tramo de 10 minutos el máximo pasa de 60 a 72 búsquedas.
- En el nivel gratuito **Google puede usar el contenido para mejorar sus productos**. En el de pago, no. Son
  conversaciones privadas: tenlo en cuenta.

Con `VERIFIER=auto` (por defecto) se intenta Google y, si la key no puede usarlo, se pasa a **Wikipedia**. Wikipedia es
gratis y la cita se comprueba en la página, pero cubre poco: dirá «sin datos» a menudo, sobre todo con cifras recientes.

## Estructura

- `packages/shared`: tipos y mensajes del WebSocket.
- `apps/server`: token temporal (`token.ts`), detector (`detector.ts`), verificadores (`verify/`) y sesión
  (`session.ts`: planificación, duplicados, límites, qué interrumpe).
- `apps/web`: micro (`public/pcm-worklet.js`, `lib/mic.ts`), transcripción en el navegador con rotación de sesiones
  de 10 min (`lib/transcriber.ts`) y UI (`App.tsx`).
- `eval/`: frases de sobremesa etiquetadas (dato / opinión).

## Ideas tomadas de careo

[careo](https://github.com/BorjaGM1/careo) (MIT) verifica entrevistas políticas con minutos de retraso. De ahí viene:

- La cita literal y la afirmación reescrita van por separado. El código comprueba que la cita está en lo oído.
- El filtro de falsabilidad (`falsable / vaga / valoracion / mezcla / no_afirma`). Solo pasa `falsable`. En careo
  redujo las etiquetas falsas de 8 a 4.
- Reglas de alcance: mismo dato, periodo y denominador. Que no haya respaldo no es contradicción.
- Pedir la versión más reciente del mismo dato.

No se ha copiado lo que cuesta minutos: búsquedas en serie, tres votos por cita ni segunda pasada de audio. Avisos de
licencia en [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Privacidad

El audio va directo del navegador a Google con un token de un solo uso. La API key se queda en el servidor. La
transcripción vive en memoria y se pierde al cerrar. No se guarda nada en disco.

La prueba con audio real y la línea base comparable con Careo están en [eval/CAREO.md](eval/CAREO.md).
