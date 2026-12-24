# De hecho — fact-checker de sobremesa

Una web para el móvil que escucha la conversación de la mesa, detecta los datos que se pueden comprobar y los contrasta
con fuentes. Las opiniones las deja en paz.

```
navegador ── micro → PCM 16 kHz (100 ms) ──WS + token temporal──► Gemini Transcribe Live
    │            ◄── texto provisional / final ──┘
    └── texto ──WS──► servidor Node
                       ├─ detector (Gemini Flash-Lite, JSON): ¿hay un dato falsable? cita literal, nota 0–1
                       ├─ filtro de interés, duplicados, umbral, N comprobaciones/min de media (hasta 12 ahorradas para ráfagas)
                       └─ verificador: Gemini + Google Search  (o Wikipedia, alternativa gratuita)
    ◄── tarjeta: etiqueta + resumen + fuente ──┘
```

## Modos

| Modo | Qué hace | Cuándo |
| --- | --- | --- |
| **Radar** (por defecto) | Comprueba en segundo plano lo que pasa el umbral. Solo **interrumpe** (tarjeta grande y vibración) si las fuentes lo **contradicen** o lo dejan **en parte**. Lo respaldado se queda en «Antes», sin avisar. | Comidas normales: casi nunca molesta. |
| **Todo** | Cada dato comprobado sale en grande. | Para probar y para debates. |
| **Botón** | Detecta, pero no comprueba nada hasta pulsar «¿Es verdad?». | Mínimo gasto. |

El botón **«¿Es verdad?»** funciona en los tres modos: mira el último minuto. Lo que ya estaba comprobado sale al
instante; lo pendiente se comprueba en ese momento. Si el detector no había visto nada, vuelve a leer el minuto con un
umbral más bajo.

En **Historial**, cada afirmación pendiente explica por qué espera. Pulsa **Comprobar** en su fila para verificarla
incluso después del último minuto o para reintentar un error. Las comprobaciones manuales pueden consumir cuota.

### Qué se queda sin comprobar

Estas afirmaciones aparecen en el historial con una nota y el botón **Comprobar**, pero no gastan una comprobación
automática:

- **Obviedades y biografía de relleno** («Madrid es la capital de España», «la ministra es gallega»). Las señala el
  detector, y el código lo ignora si hay una cifra, una ley, una cita, una acusación, un récord, una comparación u otra
  señal de que importa. Ante la duda, se comprueba. Se desactiva con `INTEREST_FILTER=off` en `apps/server/.env`.
- **Afirmaciones sin sujeto conocido** («el hablante votó en contra»), cuando sin saber quién es no se pueden
  comprobar. Si el dato se entiende solo, se quita «El hablante dice que…» y se comprueba.

Cuando alguien cuenta lo que dijo otra persona, el texto deja claro qué se comprueba: «Marta Gil dijo que el paro
bajó» (que lo dijo) o «El paro bajó» (que es cierto). Son dos afirmaciones distintas y no comparten veredicto.

Etiquetas: **Respaldado · En parte · Contradicho · Sin datos claros**. Nunca «verdadero» o «falso»: la etiqueta dice lo
que muestran las fuentes. Sin fuentes reales de la búsqueda no hay etiqueta.

## Arrancar

Necesitas Node 22 o más reciente y una API key de [Google AI Studio](https://aistudio.google.com/apikey).

```bash
npm install
cp apps/server/.env.example apps/server/.env   # pon tu GEMINI_API_KEY
npm run dev                                     # servidor :8787 + web :5173
```

Abre <http://localhost:5173>. Para probar sin micro, abre <http://localhost:5173/?debug=1> y escribe frases en
«Escribe una frase para probar sin micro…». Para ver las pantallas con datos de ejemplo, sin micro ni servidor, abre
<http://localhost:5173/preview.html> (solo en desarrollo: no entra en la compilación). `?vista=` elige la pantalla:
`portada`, `sesion`, `historial`, `resumen`, `numeros` (vacía, o con `&datos=ejemplo`), `texto` y `estados`.

**En el móvil** (misma wifi): `LAN=1 npm run dev`. Abre `https://<ip-del-portátil>:5173` y acepta el certificado
autofirmado: el navegador solo deja usar el micro con https. Ojo: así el servidor queda accesible para toda la red
local, y cualquiera en ella podría gastar tu cuota.

## Carril rápido, Profundizar y otros interruptores

Van en `apps/server/.env` y todos estos vienen apagados:

- `VERIFY_FAST=on`: un modelo ligero (`VERIFY_FAST_MODEL`, `VERIFY_FAST_THINKING`, hasta `VERIFY_FAST_TIMEOUT_MS`)
  comprueba en paralelo al de siempre y la tarjeta sale con el primero que tenga veredicto y fuentes.
- `VERIFY_DEEP=on`: añade a las tarjetas el botón **Profundizar**, que lee páginas completas y puede tardar 40 segundos.
- `VERIFY_CACHE=on`: reutiliza veredictos del mismo día; los de Google necesitan además `VERIFY_CACHE_GOOGLE=on`, y sus
  condiciones no permiten guardarlos.
- `FACTCHECK=on`: consulta a la vez los artículos de verificadores humanos; necesita `FACTCHECK_API_KEY`.
- `VERIFY_STREAM=on`: pide el titular antes que la explicación; la sesión todavía no lo muestra.
- `VERIFY_BRIEF=on`: pide al verificador de Gemini una explicación de una sola frase y un contraste de pocas palabras.
  Las fuentes de Google llegan al final de la respuesta, así que escribir menos adelanta la tarjeta. El veredicto, las
  siete líneas y el reintento no cambian. El ahorro está sin medir con llamadas reales.

`VERIFY_TIMINGS` viene encendido: escribe en el registro del servidor cuánto tarda cada tramo, sin nada de lo que se dijo.

Gane quien gane, el otro carril sigue hasta acabar (el rápido, como mucho hasta su límite) y el veredicto ya no cambia.
Si llega a otro veredicto con fuentes, la tarjeta avisa: «Una segunda comprobación no coincide». Si coincide y había
ganado el rápido, el de siempre añade la explicación y sus fuentes. No encontrar datos no cuenta como coincidir ni como
discrepar: si el veredicto era del rápido, la tarjeta dice que el otro ni lo confirma ni lo desmiente. Quitar la tarjeta
o empezar otra sesión corta los dos. Cada comprobación hace así dos búsquedas de Google, aunque cuenta como una en los
límites de la sesión.

Profundizar nunca se lanza solo. Si falla o no puede leer ninguna página, se mantiene el veredicto anterior. Lo que pide
una persona (Profundizar, Comprobar o «¿Es verdad?») no gasta el presupuesto de comprobaciones automáticas.

### Adónde va el tiempo

Cada tarjeta comprobada deja una línea `[claim]` en el registro, en milisegundos:

| Campo | Tramo |
| --- | --- |
| `transcribeMs` | Del fin de la frase en el audio a su texto. Solo si el navegador sabe cuándo acabó: es una estimación por el silencio. |
| `settleMs` | Del texto completo de la frase al inicio de la detección. Incluye `queueMs`, la espera a que el detector quede libre. |
| `detectMs` | Detección. |
| `waitMs` | De la detección al inicio de la comprobación. |
| `verifyMs` | Del inicio de la comprobación al primer veredicto. `lane` dice qué carril ganó. |
| `completeMs` | Del inicio de la comprobación al final de los dos carriles. `agreed` dice si coinciden; falta si solo uno llegó a un veredicto. |
| `totalMs` | Del texto de la frase al primer veredicto. |
| `speechToCardMs` | Del fin de la frase en el audio a la tarjeta con fuentes. Solo si el navegador sabe cuándo acabó la frase y si la tarjeta trae fuentes. |

Con `?debug=1`, la web enseña las medias.

## Ficha de la conversación (opcional)

Se rellena en **Ajustes**, con **Añadir ficha**, antes de empezar o durante la sesión, y ahí mismo se cambia. Tema,
participantes (nombre, quién es y, en una llamada, en qué lado está) y vocabulario. Sin ficha, los nombres funcionan como siempre. Con ella:

- El detector corrige nombres mal oídos y atribuye frases, pero solo si lo que se ha oído lo confirma. Si pone un
  nombre de la ficha que nadie ha dicho, ni siquiera su cargo, la afirmación espera como candidata.
- Si en un lado de la llamada pones a una sola persona, se entiende que es quien habla en él. Si hay varias, ponlas todas.
- La transcripción recibe los nombres y el vocabulario como `customVocabulary`, junto a `CUSTOM_VOCABULARY`. La
  [documentación de Google](https://aistudio.google.com/docs/live-api/live-transcribe) admite hasta 1.000 términos en
  `gemini-transcribe-live-1` y recomienda
  [hasta 100](https://aistudio.google.com/docs/live-api/capabilities): con ficha se envían 100 como mucho, primero los
  suyos. Si cambias la ficha a mitad, se abre otra sesión de transcripción.

El servidor la recorta: tema de 200 caracteres, 12 participantes (nombre de 60, descripción de 100) y 40 términos de 60.
El modelo la recibe como datos, nunca como instrucciones. Vive en la memoria de la sesión y se borra al reiniciarla.

La web la envía con `set_brief` (la ficha entera, o `null` para quitarla) y usa la versión que devuelve el servidor en
`brief`. `ServerLink` la reenvía si se corta la conexión. Cada `Transcriber` recibe `setVocabulary(briefVocabulary(ficha))`.

## Modo llamada

Escucha una videollamada sin meter ningún bot en ella. El navegador captura dos sonidos a la vez y cada uno tiene su
propia transcripción:

- **yo**: tu micrófono.
- **llamada**: el sonido de lo que compartes (la pestaña, la ventana o la pantalla de la llamada). Si al otro lado hay
  varias personas, todas cuentan como «llamada».

Así cada afirmación sale con quién la dijo, y el detector lee la conversación por turnos. Los duplicados, el
presupuesto de comprobaciones y los límites son comunes a los dos. Sin modo llamada, todo funciona como antes.

Al empezar, el navegador pregunta qué quieres compartir. Lo pregunta **cada vez** y solo tras un clic: no se puede
recordar el permiso. Elige dónde tienes la llamada y **activa la opción de compartir el audio**; sin ella no se oye
nada. Sigues oyendo la llamada con normalidad.

| Navegador | Qué puede escuchar |
| --- | --- |
| Chrome o Edge (109 o posterior) en Windows | Una pestaña, o el sonido de todo el sistema al compartir la pantalla. Sirve para llamadas en la web y en aplicaciones de escritorio. |
| Chrome o Edge en macOS y Linux | Con seguridad, solo una pestaña: abre la llamada en el navegador. |
| Firefox, Safari y móviles | No disponible: no dan el audio de lo que se comparte. |

Si compartes todo el sistema, también se transcribe cualquier otro sonido del ordenador (música, vídeos, avisos).
Compartir solo la pestaña de la llamada es más limpio y más privado.

**Mejor con auriculares.** Sin ellos, el micrófono recoge la voz de la llamada y la misma frase llega dos veces. Si
casi el mismo texto llega por los dos lados con menos de 8 segundos de diferencia, se atribuye a «llamada» y no cuenta
como otra afirmación ni como repetición. Ante la duda (frase corta, otra cifra, una negación, una palabra distinta) se
conserva lo que dijiste. Si repites palabra por palabra una frase de la llamada en esos segundos, se toma por eco.
Cuando no se puede saber de quién es la voz, la tarjeta lo dice («atribución dudosa»), y se comprueba igual. A
«llamada» nunca se le pone nombre, salvo que la ficha diga que en ese lado hay una sola persona.

**Rectificaciones, referencias e ironía.** Si quien habla se corrige («perdón, eran tres mil»), se comprueba el dato
corregido y las dos tarjetas quedan enlazadas; lo que se dijo primero se conserva. Que el otro lado de la llamada
corrija un dato es un desacuerdo: se comprueban los dos. Una frase que depende de algo anterior que no está claro
(«esa ley», «allí», «el doble») y una ironía que se nota en las palabras esperan al botón Comprobar. Ante la duda, el
dato se comprueba.

**Avisa a los participantes.** Antes de empezar, di a todas las personas de la llamada que la estás transcribiendo con
una herramienta que envía el audio a Google, y para si alguien no está de acuerdo. La aplicación no las avisa y el
resto no ve ningún bot. Según el país y el contexto puede hacer falta su consentimiento; en el trabajo, consulta
también las normas de tu empresa.

## Aviso de reunión (extensión opcional)

Una web no puede ver otras pestañas ni aplicaciones. Por eso el aviso va en una extensión aparte para Chrome y Edge, en
`apps/extension`. Sin ella todo funciona igual: se abre la web y se empieza a mano.

Al entrar en una reunión de Meet, Zoom o Teams **en el navegador**, sale un aviso con «Abrir De hecho», «Ahora no» y
«No avisar en este sitio», una vez por reunión. Abrir la aplicación no empieza nada: llega con «En una llamada» elegido
y «Antes de empezar» abierto, con el foco en «Elegir qué compartir». Escuchar exige pulsar ahí y elegir qué compartir en
la ventana del navegador.

**Cuántos clics son.** Desde el aviso hasta estar escuchando, cuatro: «Abrir De hecho», «Elegir qué compartir», la
pestaña de la reunión y «Compartir». Uno más si el audio no viene activado en esa ventana, y otro la primera vez, para
permitir el micrófono.

### Cargarla sin publicar

No está en ninguna tienda.

1. Abre `chrome://extensions` (o `edge://extensions`) y activa el **Modo de desarrollador**.
2. Pulsa **Cargar descomprimida** y elige la carpeta `apps/extension`.
3. En la pantalla de opciones que se abre, marca los servicios y acepta el permiso. Empieza todo apagado.
4. Si la aplicación no está en `http://127.0.0.1:8795`, cambia la dirección. Solo vale `https`, o `http` con `localhost`
   o `127.0.0.1`. Se guarda sin lo que vaya detrás de `?`: el código de invitación se escribe en la web.

Al cambiar el código de la extensión, pulsa el botón de recargar en esa misma página.

### Qué detecta y qué no

Solo compara la dirección de la página. No lee nombres, participantes, chat ni contenido, no oye, no graba y no envía
nada fuera.

- **Aplicaciones de escritorio de Zoom y Teams: no se pueden detectar** desde el navegador. Pulsa el icono de la
  extensión, o Alt+Mayús+V, para abrir De hecho. El atajo no pide permisos y se cambia en `chrome://extensions/shortcuts`.
- No distingue la sala de espera, la reunión en curso y la pantalla de «has salido»: comparten dirección.
- **Meet:** solo direcciones con código (`/abc-defg-hij`), no la portada.
- **Zoom:** solo `/wc/…` con número de reunión en `app.zoom.us` y `zoom.us`. No avisa en la página del enlace (`/j/…`), que
  suele abrir la aplicación, ni en subdominios de empresa.
- **Teams:** enlaces de reunión, entrada como invitado y la web abierta desde un enlace. Si entras desde el calendario o el
  chat, la dirección puede no cambiar y no hay aviso. En un enlace no se sabe si seguirás en la web o en la aplicación.
  Una misma reunión puede avisar dos veces si cambia de dirección. Si la dirección no identifica la reunión, otra igual
  tampoco avisa hasta pasadas 12 horas.

Los formatos de dirección de Zoom y Teams no son un contrato público y pueden cambiar. No se han probado con reuniones reales.

### Permisos

Al instalarla no tiene acceso a ningún sitio.

| Permiso | Para qué |
| --- | --- |
| `scripting` | Poner el aviso en la página de la reunión y decirle a la aplicación ya abierta que prepare la llamada. No hay ningún código puesto de antemano en las páginas. |
| `storage` | Guardar la dirección de la aplicación. Las reuniones ya avisadas se recuerdan solo en memoria, hasta 12 horas o hasta cerrar el navegador. |
| `https://meet.google.com` | Opcional, al marcar Meet. Ver la dirección de sus pestañas y mostrar el aviso. |
| `https://app.zoom.us`, `https://zoom.us` | Opcional, al marcar Zoom. Lo mismo. |
| `https://teams.microsoft.com`, `https://teams.live.com`, `https://teams.cloud.microsoft` | Opcional, al marcar Teams. Lo mismo. |
| `http://127.0.0.1`, `http://localhost` | Opcional, solo el que use la aplicación. Encontrar su pestaña para volver a ella. El navegador no permite limitarlo a un puerto. |

El navegador concede cada sitio entero, no solo sus páginas de reunión, y en su aviso dirá que la extensión puede leer y
cambiar datos de ese sitio. Es lo que permite el permiso, no lo que hace el código. No usa `tabs`, `notifications` ni
`<all_urls>`. «No avisar en este sitio» devuelve el permiso del servicio.

Si la aplicación está en una dirección `https`, se abre siempre una pestaña nueva: buscar la que ya está abierta exigiría
pedir acceso a cualquier web. Si ya hay una sesión en marcha, la extensión solo enseña su pestaña, sin tocarla.

## Beta con invitación en Docker y Cloud Run

En local se puede dejar `ACCESS_CODE` vacío. Con `NODE_ENV=production` el servidor exige un código largo y
aleatorio salvo apertura deliberada con `ALLOW_OPEN_ACCESS=true`. Comparte `https://tu-servicio/#code=CODIGO`
(codificado como parámetro de URL). La web también acepta enlaces antiguos con `?code=`, que pueden quedar en
los registros del primer acceso. Borra el código de la barra, lo conserva en localStorage y lo envía en la cabecera
`X-Access-Code` de /api/token y en el primer mensaje de /ws (hello con mode y code, en 5 segundos). En producción
ninguno acepta el código en la URL. Si hay Origin se exige el del servicio por HTTPS, salvo pruebas locales.
Sin Origin se sigue comprobando el código.

### Límites de la beta

Valores de producción por proceso. Los nuevos cupos solo se activan en desarrollo si se configuran. El día cambia
a las 00:00 UTC. Los periodos más cortos son móviles. Un fallo del proveedor también consume su intento.

| Ámbito | Variable | Valor | Máximo diario con estos valores |
|---|---|---:|---|
| Búsquedas y lecturas | `DAILY_SEARCH` | 1500 | 1500 llamadas |
| A fondo | `DAILY_DEEP` | 100 | 100 llamadas |
| Detección, temas y punto de encuentro | `DAILY_DETECT` | 30000 | 30 000 llamadas: hasta 4096 tokens de salida las de detección, 6000 las del punto de encuentro y 9000 las de temas |
| Transcripción | `DAILY_TOKENS` | 1500 | 1500 solicitudes de acceso de un solo uso |
| Conexiones por IP | `IP_CONNECTIONS` | 12 simultáneas | Rigen los topes diarios por IP y los del servicio |
| Transcripción por IP | `IP_TOKENS_PER_MIN`, `IP_TOKENS_PER_DAY` | 30/min, 800/día | 800 solicitudes |
| Comprobaciones por IP | `IP_CHECKS_PER_HOUR` | 1500/h | 36 000 operaciones en teoría: antes rigen los topes diarios por IP y los del servicio |
| Búsquedas y lecturas por IP | `IP_SEARCH_PER_DAY` | 500/día | 500 llamadas |
| A fondo por IP | `IP_DEEP_PER_DAY` | 15/día | 15 llamadas |
| Detección, temas y punto de encuentro por IP | `IP_DETECT_PER_DAY` | 5000/día | 5000 llamadas |
| Códigos fallidos por IP | `IP_FAILED_CODES_PER_MIN` | 12/min | 17 280 fallos, sin llamadas de pago |
| Mensajes por conexión | `WS_MESSAGES_PER_SEC` | 60/s, 64 KiB por mensaje | Rigen los topes diarios por IP y los del servicio |
| Manuales por sesión | `MAX_MANUAL_PER_SESSION`, `MAX_DEEP_PER_SESSION` | 300, hasta 30 a fondo | Rigen los topes diarios por IP y los del servicio |
| Automáticas por sesión | `MAX_VERIFY_PER_MIN`, `VERIFY_BURST`, `MAX_VERIFY_PER_SESSION` | 6/min, reserva 12, total 750 | Rigen los topes diarios por IP y los del servicio |

Se cuentan las llamadas de la aplicación, incluidas las rápidas, reintentos, búsquedas auxiliares y Wikipedia.
El proveedor puede hacer varias consultas internas por llamada. Profundizar tiene su propio contador diario, por IP y del servicio.
Cada detección forzada por canal y cada tarjeta que se comprueba a petición consumen cupo manual. Hasta cinco
comprobaciones simultáneas por sesión, una sola a fondo. Dos horas a seis automáticas por minuto más la reserva
caben en 750. La red admite varios usuarios con dos canales y renovaciones frecuentes de la transcripción.

En [Cloud Run directo](https://discuss.google.dev/t/cloud-run-which-client-ip-can-i-safely-use-for-rate-limiting/409611)
(`K_SERVICE`) se toma solo la última IP de `X-Forwarded-For`. La añade el proxy y el cliente puede inventar
todo lo anterior. Fuera de Cloud Run se usa el par del socket. Con un [balanceador adicional](https://docs.cloud.google.com/load-balancing/docs/https)
hay que revisar los saltos de confianza antes de publicar. Solo se usa como clave un resumen con sal aleatoria
en memoria. Reconectar conserva los cupos de red y servicio.

```bash
docker build -t fact-checker-live .
docker run --rm -p 127.0.0.1:8080:8080 --env-file apps/server/.env fact-checker-live
```

Para Cloud Run, publica la imagen en Artifact Registry y despliega un único servicio en el puerto 8080 con HTTPS
y acceso público a la pantalla de entrada. Inyecta `GEMINI_API_KEY` y `ACCESS_CODE` desde Secret Manager al ejecutar
el contenedor. Usa `--timeout=3600 --max-instances=1 --concurrency=80` y una sola revisión con tráfico.
Cada [WebSocket de Cloud Run](https://docs.cloud.google.com/run/docs/triggering/websockets) ocupa una petición.
El máximo de una hora evita cortes frecuentes. Las 80 plazas admiten varias conversaciones y solicitudes HTTP
simultáneas. Antes de ampliar la beta mide la memoria con esa carga. Cada instancia tendría sus propios contadores
y sesiones. Un reinicio, una revisión nueva o dos instancias solapadas pueden reiniciar o multiplicar el cupo.
Si necesitas un techo estricto entre reinicios o escalar, usa contadores compartidos y atómicos antes de hacerlo.

La web renueva la conexión a los 55 minutos. Ante un corte breve, vuelve a presentar la invitación y una clave
aleatoria de reanudación, solo en memoria. Conserva hasta 32 frases finales pendientes de confirmación, en orden.
La misma instancia mantiene la sesión hasta 60 segundos tras el corte (máximo 32 sesiones en espera), devuelve
los cambios de tarjetas y descarta las frases ya recibidas. Si la sesión caduca o cambia la instancia, las tarjetas
siguen a la vista pero se pierde el contexto para reintentarlas. Al cerrar normalmente o reiniciar la conversación
se descarta su contenido. Un 429 de Google solo afecta a esa comprobación. Si falta permiso se vuelve a probar
a los cinco minutos.

Comprueba que `/api/health` devuelve `hasKey: true` e `inviteRequired: true` antes de compartir la URL. La invitación protege `/api/token` y
`/ws`. El frontend compilado se sirve desde `apps/web/dist` salvo que definas `STATIC_DIR`.

### Web en Vercel, servidor en Cloud Run

La web pública es `https://dehecho.vercel.app`. Vercel solo sirve los archivos: no admite WebSocket, así que el navegador
pide el token y abre `/ws` directamente en Cloud Run, que es otro origen. Las invitaciones son
`https://dehecho.vercel.app/#code=CODIGO`. La web que sirve Cloud Run sigue funcionando igual.

1. **Primero, Cloud Run.** Despliega este código con `ALLOWED_ORIGINS=https://dehecho.vercel.app`: orígenes exactos, separados
   por comas, sin barra final. Si uno está mal escrito, el servidor no arranca. Vacío, solo vale el origen del servicio.
2. **Después, Vercel.** Importa el repositorio con la raíz como «Root Directory». `vercel.json` ya fija la instalación
   (`npm ci`), la compilación (`npm run build:vercel`), la carpeta (`apps/web/dist`), las cabeceras y la reescritura a
   `index.html`. No hace falta ninguna variable.
3. **Comprueba** en `https://dehecho.vercel.app` que se puede escuchar y que no hay errores de CORS ni de CSP en la consola.

El origen del servidor está en `apps/web/.env.vercel` (`VITE_API_ORIGIN`) y en `connect-src` de `vercel.json`. Si cambia,
cambia los dos: una prueba avisa si no coinciden, o si las cabeceras se separan de las de `http-policy.ts`. Una variable
`VITE_API_ORIGIN` definida en Vercel ganaría a la del archivo: no la definas. Con `npm run build`, sin variable, la web usa su mismo origen.

Las vistas previas de Vercel tienen otra dirección y el servidor las rechaza (403 y cierre 4403) salvo que las añadas a
`ALLOWED_ORIGINS`. Los códigos y resultados guardados, y la aplicación instalada, son de cada dirección: no pasan de la
de Cloud Run a la nueva.

Para probarlo en local, en dos terminales y con la web en otro puerto (sintaxis de bash):

```bash
npm run build && NODE_ENV=production ALLOW_OPEN_ACCESS=true ALLOWED_ORIGINS=http://localhost:4173 npm start -w apps/server
VITE_API_ORIGIN=http://127.0.0.1:8787 npm run build && npm run preview -w apps/web -- --host localhost --port 4173
```

## Comprobaciones

```bash
npm run typecheck
npm test                         # tests unitarios (normalizar, duplicados, citas literales)
npm run eval:detector            # precisión/recall y latencia del detector con eval/detector.es.jsonl (gasta cuota)
npm run eval:detector -- 10      # solo las 10 primeras
npm run eval:replay -- <captura> <salida> --stub-verify   # repite una pasada grabada por la sesión, sin audio (gasta detector)
npm run eval:replay -- <captura> <salida> --fast on       # con el carril rápido; imprime los tiempos por tramo (gasta detector y búsquedas)
npm run eval:reverify -- <captura> <salida>               # vuelve a verificar las afirmaciones de una pasada (gasta búsquedas)
```

Las pasadas con audio real y su puntuación con Careo están en [eval/careo-replays/](eval/careo-replays/RESULTADOS.md).

## Coste y nivel gratuito (consultado el 11-12-2026)

- **Transcripción (`gemini-transcribe-live-1`)**: gratis en el nivel gratuito (50.000 tokens/min; 25 tokens/s de
  audio caben de sobra). De pago: unos 0,38 $/hora.
  El **modo llamada** hace dos transcripciones a la vez, así que cuesta el doble: unos 0,76 $/hora. También gasta el
  doble de tokens por minuto (unos 3.000) y algo más de detector, que lee a cada hablante por separado.
- **Detector (Flash-Lite)**: gratis en el nivel gratuito, con límites por minuto. De pago cuesta céntimos por comida.
- **Google Search grounding**: **no está en el nivel gratuito** para Gemini 3.x. Con facturación activada incluye
  5.000 búsquedas al mes gratis (compartidas entre los modelos Gemini 3+). Después, 14 $ por 1.000 búsquedas, con un
  tope de 1.500 al día.
- **Comprobaciones automáticas**: `MAX_VERIFY_PER_MIN` (6) es la media por minuto. Los ratos tranquilos ahorran hasta
  `VERIFY_BURST` (12) para una ráfaga: un minuto puede llegar a 18 (las 12 ahorradas más las 6 que se recargan en
  ese minuto) si los anteriores gastaron poco. El tope por sesión sigue en `MAX_VERIFY_PER_SESSION` (750 en producción, 150 en local). En un
  tramo de 10 minutos el máximo pasa de 60 a 72 comprobaciones.
- En el nivel gratuito **Google puede usar el contenido para mejorar sus productos**. En el de pago, no. Son
  conversaciones privadas: tenlo en cuenta.

Con `VERIFIER=auto` (por defecto) se intenta Google y, si la key no puede usarlo, se pasa a **Wikipedia**. Wikipedia es
gratis y la cita se comprueba en la página, pero cubre poco: dirá «sin datos» a menudo, sobre todo con cifras recientes.

## Estructura

- `packages/shared`: tipos y mensajes del WebSocket.
- `apps/server`: token temporal (`token.ts`), detector (`detector.ts`), verificadores (`verify/`) y sesión
  (`session.ts`: planificación, duplicados, límites, qué interrumpe; `echo.ts`: eco de la llamada en el micro;
  `brief.ts`: ficha de la conversación).
- `apps/web`: micro (`public/pcm-worklet.js`, `lib/mic.ts`), audio de la llamada (`lib/call-audio.ts`), transcripción en el navegador con rotación de sesiones
  de 10 min (`lib/transcriber.ts`) y UI (`App.tsx`).
- `apps/extension`: aviso de reunión para Chrome y Edge, sin compilar (`meetings.js`: reglas de direcciones).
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
transcripción vive en memoria y se pierde al cerrar normalmente o al caducar el plazo de reconexión. El servidor no guarda nada en disco.

La ficha de la conversación tampoco se guarda en disco, pero sus datos van a Google con cada lectura del detector, y
los nombres y el vocabulario, también con la transcripción.

Los resultados se guardan solo en el dispositivo y solo con permiso: para una conversación o con «Guardar siempre». Son la
fecha, el lugar, el título, y de cada afirmación su texto, el veredicto, el tema, el nombre que le pongas y tu pronóstico.
Nunca el audio, la transcripción, las citas, las explicaciones, las fuentes ni las sugerencias de Google. Se ven, se
descargan y se borran en «En números».

«Comprobar un texto» envía al servidor y a Google el texto que pegas o compartes desde Android, por una conexión aparte que
se cierra al salir. «Compartir» hace la imagen en el dispositivo y no la envía a ningún sitio. La imagen, su texto y el
«Informe para compartir» llevan la frase, el veredicto y las fuentes, no el texto que sale de los resultados de la búsqueda.

El sonido está apagado hasta que se enciende en Ajustes; cuando está activo, suena también con el micrófono abierto.

El «Punto de encuentro» solo se pide a mano. Los temas, solo al terminar y si se guardan los resultados. El primero envía a Google las afirmaciones comprobadas, su
veredicto y su resumen, quién las dijo si es una llamada y está claro, y los nombres y descripciones de la ficha. Los temas
envían solo el texto de las afirmaciones. Ninguno envía la transcripción. El punto de encuentro no se guarda.

En el modo llamada también va a Google el audio de las demás personas (y, si compartes todo el sistema, el de cualquier
otra aplicación). El navegador obliga a pedir vídeo para dar el audio: la aplicación no lo lee, guarda ni envía. Al
compartir una pestaña, el vídeo se para en cuanto empieza; con una ventana o una pantalla se deja activo pero en negro,
porque no está comprobado que el audio siga al pararlo.

La prueba con audio real y la línea base comparable con Careo están en [eval/CAREO.md](eval/CAREO.md).
