# Dos pasadas de audio en directo con Careo

Reproducción a 1× en modo Todo, con el mismo audio, proveedor y puntuador antes y después de cambiar el detector y el verificador. Feijóo se reprodujo en un único tramo de 636 segundos en las dos pasadas. La muestra y la revisión de Careo constan en [CAREO.md](../CAREO.md).

| Tramo | Detección antes | Detección después | Detección de Careo | Afirmaciones etiquetables detectadas antes → después | Discrepancias categóricas antes → después |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sánchez | 14/33 | 17/33 | 30/33 | 12/28 → 15/28 | 0 → 1 |
| Feijóo | 21/60 | 24/60 | 41/60 | 12/32 → 17/32 | 6 → 4 |

El total de Careo incluye frases que su referencia considera no comprobables. La última columna compara las etiquetas con las de la referencia usando el alineamiento automático de Careo. Puede contar una etiqueta como coincidente aunque use fuentes de otro año. No se ha hecho una auditoría exhaustiva de las fuentes de las tarjetas.

| Tramo | Transcripción recibida → tarjeta, mediana / p90 antes | Mediana / p90 después | Comprobaciones iniciadas antes → después |
| --- | ---: | ---: | ---: |
| Sánchez | 7,4 s / 8,7 s | 7,6 s / 10,6 s | 10 → 16 |
| Feijóo | 7,8 s / 10,6 s | 7,9 s / 9,8 s | 21 → 23 |

La latencia se mide desde que el servidor recibió el fragmento asociado a la tarjeta. Queda fuera el retraso entre el final de la frase hablada y la entrega de la transcripción. Las comprobaciones iniciadas cuentan tareas del verificador; las consultas internas del buscador pueden ser más de una por tarea.

El detector lee un poco de texto posterior para entender la frase, separa hechos explícitos de opiniones y admite más afirmaciones en una única respuesta cuando la transcripción definitiva llega en un bloque largo. El verificador recibe un fragmento corto alrededor de la cita para identificar mejor el suceso, el periodo y si se trata de un ejemplo o una propuesta. Se conservaron los proveedores, la concurrencia y los límites configurados.

- En el ejemplo salarial de Feijóo con un 4 % de inflación, la primera pasada refutó como hecho un supuesto. La segunda indicó que era un ejemplo hipotético y se abstuvo.
- En la visita de Sánchez a Ceuta, la primera usó como evidencia la crisis de 2021. La segunda encontró la visita del 31 de julio de 2026 que recoge Careo. La etiqueta coincidía en las dos pasadas.
- La primera pasada marcó como falsa una propuesta de cuota para la primera contratación de un autónomo. La segunda no lanzó esa tarjeta.

Para volver a puntuar las cuatro capturas, ejecuta en la copia de Careo de la revisión indicada:
```powershell
python -m evals.puntuar sanchez-2 "<fact-checker>/eval/careo-replays/antes/sanchez-2.jsonl"
python -m evals.puntuar sanchez-2 "<fact-checker>/eval/careo-replays/despues/sanchez-2.jsonl"
python -m evals.puntuar feijoo-1 "<fact-checker>/eval/careo-replays/antes/feijoo-1.jsonl"
python -m evals.puntuar feijoo-1 "<fact-checker>/eval/careo-replays/despues/feijoo-1.jsonl"
```

## Tercera pasada: detector frase a frase (2026-12-11)

El detector numera las frases nuevas y clasifica cada una (hecho, opinión, promesa, pregunta, hipótesis, relleno) en lugar de pedir una lista libre de afirmaciones, que en la práctica devolvía una por ventana. Cuando se alcanza el límite por minuto del verificador, las afirmaciones esperan en una cola priorizada (cifras primero) en lugar de descartarse. Mismos proveedores y límites.

| Tramo | Detección antes → después → frase a frase | Careo | Etiquetables detectadas | Correctas / incorrectas (alineamiento automático) | Mediana / p90 |
| --- | ---: | ---: | ---: | ---: | ---: |
| Sánchez | 14 → 17 → **23**/33 | 30/33 | 15/28 → **21**/28 | 14 / 0 | 6,3 s / 12,0 s |
| Feijóo | 21 → 24 → **35**/60 | 41/60 | 17/32 → **24**/32 | 18 / 6 | 6,5 s / 9,6 s |

Careo, con el mismo puntuador, solo acierta 3/28 y 3/32 etiquetas porque se abstiene mucho; su ventaja está en detectar promesas y frases no comprobables. En Sánchez quedaron 6 afirmaciones en cola al acabar el audio: el límite de 6 comprobaciones por minuto es ahora el cuello de botella. Las 6 incorrectas de Feijóo están sin auditar.

```powershell
python -m evals.puntuar sanchez-2 "<fact-checker>/eval/careo-replays/frase-a-frase/sanchez-2.jsonl"
python -m evals.puntuar feijoo-1 "<fact-checker>/eval/careo-replays/frase-a-frase/feijoo-1.jsonl"
```

## Auditoría de la tercera pasada y cambios (2026-12-13)

### Medición: en qué segundo se dijo cada cita

El adaptador anterior fechaba cada cita con la llegada del fragmento definitivo que la contenía. En intervenciones largas, Gemini Transcribe Live entrega el definitivo en un bloque de varios minutos y el texto provisional va hasta 80 s por detrás del audio, así que algunas citas quedaban 60–96 s tarde y el puntuador, que exige menos de 45 s, no las contaba. [`herramientas/careo.py`](herramientas/careo.py) fecha ahora cada cita con el primer evento de transcripción que ya la contiene y la ajusta a la ventana de subtítulos que mejor casa en los 120 s anteriores. Con `--tiempos bloque` reproduce byte a byte los JSONL de `antes/`, `despues/` y `frase-a-frase/`.

| Pasada | Tramo | Etiquetables detectadas (bloque → escucha) | Correctas / incorrectas (bloque → escucha) |
| --- | --- | ---: | ---: |
| Frase a frase | Sánchez | 21/28 → 22/28 | 14 / 0 → 14 / 0 |
| Frase a frase | Feijóo | 24/32 → 25/32 | 18 / 6 → 19 / 6 |
| Después | Sánchez | 15/28 → 16/28 | 10 / 1 → 11 / 1 |
| Antes (los dos tramos) y después | Feijóo | sin cambios | sin cambios |

Las dos citas recuperadas («le dije a los ceutíes, no estáis solos» y «hay varias [comunidades] que están en superávit») sí se habían detectado.

### Las 6 discrepancias de Feijóo

| N.º | Frase | Referencia | Tarjeta | Causa |
| ---: | --- | --- | --- | --- |
| 21 | «yo cuando llegué a la Xunta en el año 2009» | respaldado | contradicho | La cita de la tarjeta del presupuesto empezaba por la llegada a la Xunta, y el puntuador la casó con las dos frases. |
| 25 | «Galicia estuvo entre las tres o las cuatro… La tercera» | impreciso | respaldado | El puesto depende de la medida: cuarta en puntos de PIB y novena en euros. La tarjeta eligió una medida en la que sale tercera. |
| 31 | «ser la tercera comunidad autónoma con el menor incremento» | impreciso | respaldado | La misma afirmación que la n.º 25, repetida y comprobada otra vez. |
| 35 | «tú has criticado a Sánchez por no comprometerse al 3,5» | impreciso | contradicho | Feijóo sí criticó a Sánchez por la cumbre de la OTAN, pero por otro motivo. La tarjeta trató el motivo como lo esencial. |
| 38 | «un 69 %, más de 220.000 millones… 2026… 2018» | impreciso | contradicho (2 tarjetas) | Lo esencial, que la recaudación se ha disparado, es cierto. Las dos cifras salen de bases distintas: +56–58,5 %, y +117.000 o +248.000 millones. |
| 57 | «dices que tú no vas a subir el gasto en defensa superior al 2 %» | impreciso | contradicho | Sánchez dijo 2,1 %, no 2 %. |

Cinco de las seis son afirmaciones que la referencia da por imprecisas y que el verificador etiquetó como categóricas. La sexta es una cita que abarca dos afirmaciones.

### Por qué faltaban detecciones y por qué se formó la cola

- **Atribuciones**: «como dice Abascal, que mi rey es Mohamed», «has criticado mucho a Sánchez por la deuda», «está callado, no planteas ninguna aleación» (objeción). El detector descartaba como `no_afirma` lo que se repite de otro para rebatirlo.
- **Coletillas y actos públicos**: «las cuotas le han subido a todo el mundo, ¿no?» se trataba como pregunta, y «estuve ahora en Perú» como recuerdo personal.
- **Repeticiones**: «no ha habido presidente… más veces que yo en Ceuta» repite el n.º 8. El detector tenía orden de omitir reformulaciones, y la referencia la cuenta aparte.
- **Cola de Sánchez**: a los 542 s llegó un definitivo de 3.993 caracteres, del que el detector ya había leído unos 2.600 como provisional. En 23 s salieron 11 afirmaciones, y el límite de 6 por minuto dejó 6 en cola al acabar. Tres eran la misma frase (n.º 30) detectada tres veces, y otra («esos veintitantos días») repetía la de los 25 días. Las afirmaciones en cola no estaban en la lista de «ya detectadas» que recibe el detector. En Feijóo se descartaron 2 por llegar tarde.

### Cambios

- **Detector**: cuenta como comprobables las atribuciones a personas públicas (kind `cita`: se comprueba que lo dijeron, no que tengan razón), las afirmaciones rematadas con «¿no?», los actos públicos de quien habla y las tendencias medibles. Separa en dos citas los hechos distintos de una frase, y el dato de la petición que lo acompaña. Recibe numeradas todas las afirmaciones guardadas, también las que esperan en cola, y marca con `repite` la que una frase repite.
- **Sesión**: una repetición con otras palabras se anota en la misma tarjeta («Repetido una vez: «…»») y no se vuelve a comprobar. Si la cita es la misma, se trata como una relectura y no se anota. El código rechaza un `repite` con cifras distintas o sin palabras en común. Un definitivo ya no se vuelve a leer entero: la parte leída como provisional pasa a contexto. Sin saldo en la API (402), el aviso dice que falta saldo en vez de «límite de peticiones» cada 15 s.
- **Verificador**: separa lo esencial (si ocurrió, quién, el sentido y el orden de magnitud) de los detalles (cifra exacta, puesto, motivo, base). «Falso» exige que lo esencial sea falso o que la cifra se aleje más de un 25 %. Una cifra algo distinta, un puesto que cambia según la medida, el motivo equivocado de una crítica o dos cifras de bases distintas son «en parte». Responde también `NUCLEO` y `DETALLES`, y el código convierte «falso» con núcleo cierto en «en parte», y «verdadero» con detalles inexactos también en «en parte».
- **Herramientas**: [`replay-audio.mts`](herramientas/replay-audio.mts) (audio a 1×), `npm run eval:replay` (vuelve a pasar una captura por la sesión sin audio; con `--stub-verify`, sin búsquedas), `npm run eval:reverify` (vuelve a verificar las afirmaciones de una captura) y [`careo.py`](herramientas/careo.py) (adapta y puntúa).

Cambios añadidos tras medir con API (mismo día):

- **Cola**: al liberarse varios huecos a la vez (los de una ráfaga que cumplen 60 s), solo se usaba uno, y el siguiente esperaba a que caducara otro inicio. Mientras tanto, la cola esperaba con huecos libres y las afirmaciones que llegaban se saltaban el orden. Ahora cada hueco libre se da a la mejor afirmación en espera, sea nueva o antigua. El tope sigue siendo 6 por cada 60 s.
- **Plazos**: una llamada al detector sin respuesta dejaba la sesión sin detectar hasta el final, porque el detector espera a cada llamada antes de la siguiente. Ahora el detector tiene 30 s (reintenta una vez y después sigue) y el verificador 45 s.
- **Verificador**: las noticias que recogen la propia entrevista («X afirmó en la entrevista que…») no prueban lo que dice quien habla. Una promesa o un plan de quien habla no se comprueba. Una paráfrasis fiel de lo que alguien dijo no es un detalle inexacto. «Duplicar» y «la mitad» son aproximaciones. Una cifra fiscal se contrasta con las bases habituales antes de darla por falsa.
- **Ejemplos neutros**: los ejemplos que la sesión anterior añadió a los prompts copiaban frases de la referencia («como dice Abascal…», «estuve ahora en Perú», el de la Xunta, el del 2,5 %, «la deuda crece en casi todo el mundo»). Se cambiaron por frases inventadas que enseñan la misma regla. La pasada que los usaba se descartó (ver abajo).
- **Adaptador**: una repetición se muestra en la tarjeta de su afirmación, con su veredicto. `careo.py` la emite como hallazgo con esa misma tarjeta. Sin repeticiones, el resultado es idéntico byte a byte (`antes/`, `despues/`, `frase-a-frase/`).

### Cuarta pasada (2026-12-13)

Audio a 1× en modo Todo con el código final y los mismos proveedores y límites (6 comprobaciones por minuto, 3 en paralelo). Se puntuó con `careo.py --tiempos escucha` y Careo cfdfd79, y se compara con la tercera pasada puntuada igual. Capturas adaptadas en [`cuarta/`](cuarta/).

| Tramo | Etiquetables detectadas | Correctas / incorrectas | Filas perdidas por «en parte» | Comprobaciones | En cola al final / descartadas por tarde | Verificación, mediana / p90 | Oída → tarjeta, mediana / p90 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sánchez | 22 → **27**/28 | 14 / 0 → **18 / 1** | 1 → 1 | 20 → 25 | 6 / 0 → **3 / 0** | 6,3 / 12,0 → 6,1 / 7,6 s | 11,5 / 16,9 → 9,8 / 16,4 s |
| Feijóo | 25 → **28**/32 | 19 / 6 → **19 / 6** | 3 → 7 | 38 → 41 | 0 / 2 → 0 / 4 | 6,5 / 9,6 → 6,1 / 8,5 s | 12,8 / 51,3 → 13,6 / 47,0 s |

En total se detectan 30/33 frases en Sánchez y 41/60 en Feijóo, las mismas cifras que Careo. Una de las 18 correctas de Sánchez (n.º 15, «no ha habido presidente… más veces que yo en Ceuta») es una repetición anotada en la tarjeta del n.º 8.

**Ruido.** Las filas que la referencia da por no comprobables (promesas, opiniones, supuestos) se detectan igual o menos: Sánchez 1 → 1 y Feijóo 5 → 4. Pero en Feijóo dos acaban con etiqueta categórica (ver errores).

**Detección con la transcripción fija.** El audio cambia de una pasada a otra, así que también se pasó la transcripción grabada de la tercera pasada por el detector nuevo con `npm run eval:replay -- --stub-verify`, sin búsquedas. Resultado: Sánchez 22 → 23/28 y Feijóo 25 → 28/32, con 97 y 79 llamadas al detector. Con los ejemplos copiados de la referencia daba 25/28 y 28/32, así que en Sánchez dos de las tres detecciones de más parecen venir de esos ejemplos. Es una sola ejecución de cada versión, con la variación propia del modelo.

**Cola.** Con el arreglo, la cola usa todos los huecos: en Feijóo la ventana de 60 s está llena (6 de 6) cada vez que alguien espera. Lo que queda se debe al tope, no al reparto:
- **Sánchez**: el definitivo de los 542 s trae entre 9 y 12 afirmaciones en medio minuto, según la pasada. Con 6 por minuto, las que quedan cuando acaba el tramo, 16 s después, no se comprueban. Han sido 3 en esta pasada y 7 en la descartada A. En un debate que siguiera, se comprobarían en el minuto siguiente.
- **Feijóo**: el definitivo de 4.093 caracteres de los 279 s trae 9 afirmaciones de golpe con la ventana ya llena. Tres esperan más de 90 s y se descartan, más una posterior.

Vaciar estas ráfagas exige permitir más de 6 comprobaciones en algún minuto, es decir, subir el límite, y eso sube el gasto.

**Errores que quedan.**

| Tramo | N.º | Frase | Referencia | Tarjeta | Causa |
| --- | ---: | --- | --- | --- | --- |
| Sánchez | 12 | «yo no me fui de vacaciones» | contradicho | respaldado | El detector la reescribió como «el presidente afirma que no se fue de vacaciones», y el verificador comprobó que lo dijo con noticias de esta entrevista. La regla nueva no bastó. La causa está en la reescritura del detector; probé a cambiarla, pero no se pudo validar con el pasaje aislado y no se incluyó. |
| Feijóo | 4 | «una mujer autónoma… no tendrá que pagar la cuota» | no comprobable | respaldado | Es una de sus propuestas; el verificador la comparó con la ley vigente. |
| Feijóo | 13 | «si te suben un 4 %, un 5 %… vas a pagar más cuota» | no comprobable | respaldado | Un supuesto; el verificador comprobó el mecanismo general. |
| Feijóo | 25, 31 | «entre las tres o las cuatro… la tercera» | impreciso | respaldado | El puesto depende de la medida. |
| Feijóo | 35 | «has criticado a Sánchez por no comprometerse al 3,5» | impreciso | respaldado | La crítica existió, pero por otro motivo. En la tercera pasada salió contradicho. |
| Feijóo | 38 | «un 69 %, más de 220.000 millones» | impreciso | contradicho (2) | Igual en las tres pasadas: el verificador no encuentra la base en la que la cifra encaja. |

Respecto a la tercera pasada, ya no fallan la cita doble de la Xunta (n.º 21, ahora dos citas) ni el 2 % frente a 2,1 % (n.º 57, ahora «en parte»). La regla de núcleo y detalles deja en «en parte» 4 filas etiquetables más en Feijóo (de 3 a 7). No se ha cumplido el objetivo de errores (0 en Sánchez y ≤ 2 en Feijóo). Cuatro de los seis de Feijóo son juicios de imprecisión que cambian de una pasada a otra, y forzarlos con el prompt sería ajustarse a estas frases.

**Pasadas descartadas.**
- **A** (prompts con ejemplos copiados de la referencia, antes de los cambios del verificador). Sánchez 26/28 y 17 / 2; Feijóo 29/32 y 20 / 7.
- **Primera pasada final de Feijóo.** Gemini Transcribe Live devolvió texto inventado en inglés entre los 373 y los 470 s, y desde los 441 s el detector no volvió a responder: 19/32 y 15 / 9. Pasada con un detector simulado, la misma transcripción sigue llegando al detector, así que la sesión no se rompió por el texto basura. Esta pasada dio lugar a los plazos. Ráfagas cortas de ese texto inventado aparecen también en otras capturas.

**Llamadas consumidas el 13-12-2026.**
- **Comprobaciones con búsqueda**: 65 en la pasada A, unas 25 en una nueva verificación interrumpida, 25 en Sánchez final, 30 en la Feijóo descartada y 41 en Feijóo final. Unas 186 en total.
- **Detector**: 357 llamadas en los dos pares de replays sin búsquedas, más las de las pasadas con audio, que no se cuentan.
- **Transcripción**: unos 51 minutos de audio.

```powershell
python -m evals.puntuar sanchez-2 "<fact-checker>/eval/careo-replays/cuarta/sanchez-2.jsonl"
python -m evals.puntuar feijoo-1 "<fact-checker>/eval/careo-replays/cuarta/feijoo-1.jsonl"
```

Para repetir la pasada, con el servidor y la web en marcha (`npm run dev`):

```powershell
npx tsx eval/careo-replays/herramientas/replay-audio.mts sanchez 2581 570 <ffmpeg> <carpeta salida> <carpeta mp3>
npx tsx eval/careo-replays/herramientas/replay-audio.mts feijoo 1919 636 <ffmpeg> <carpeta salida> <carpeta mp3>
python eval/careo-replays/herramientas/careo.py --careo <Careo cfdfd79> --sanchez <salida>/sanchez-2581-570.jsonl --feijoo <salida>/feijoo-1919-636.jsonl --salida <carpeta> --detalles
```

### Quinta pasada: ráfagas (2026-12-13)

El límite de 6 comprobaciones por cada 60 s pasa a ser un cubo de fichas. Se recarga a 6 por minuto (`MAX_VERIFY_PER_MIN`) y guarda hasta 12 (`VERIFY_BURST`), así que una ráfaga gasta lo ahorrado en los ratos tranquilos. Un minuto puede llegar a 18 (las 12 ahorradas más las 6 que se recargan) y la media sigue en 6. En un tramo de 10 minutos el máximo pasa de 60 a 72 búsquedas. El tope de 150 por sesión no cambia. Pulsar el botón también gasta del cubo y puede dejarlo en negativo: las automáticas esperan más.

La primera pasada de Sánchez con el cubo descartó 3 afirmaciones por llegar tarde cuando aún quedaban fichas. El plazo de 90 s contaba desde que la afirmación apareció con nota baja en el texto provisional. Al llegar el definitivo, más de 90 s después, ya estaba caducada nada más entrar en la cola. Ahora el plazo cuenta desde que entra en la cola. Esa pasada se descartó y Sánchez se repitió. En Feijóo no se descartó nada, así que este arreglo no cambia su pasada. Capturas adaptadas en [`quinta/`](quinta/).

| Tramo | Etiquetables detectadas | Correctas / incorrectas | Filas perdidas por «en parte» | Comprobaciones (máx. en 60 s) | En cola al final / descartadas por tarde | Verificación, mediana / p90 | Oída → tarjeta, mediana / p90 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Sánchez, cuarta → quinta | 27 → 25/28 | 18 / 1 → **21 / 2** | 1 → 1 | 25 (6) → 33 (10) | 3 / 0 → **0 / 0** | 6,1 / 7,6 → 5,6 / 11,0 s | 9,8 / 16,4 → 12,1 / 48,0 s |
| Feijóo, cuarta → quinta | 28 → 28/32 | 19 / 6 → **23 / 9** | 7 → 2 | 41 (6) → 46 (14) | 0 / 4 → **0 / 0** | 6,1 / 8,5 → 5,3 / 10,3 s | 13,6 / 47,0 → 10,1 / 18,3 s |

**Cola.** Resuelta en las dos: nada queda en cola al final y nada se descarta.
- **Feijóo**: el definitivo de los 279 s ya no espera; el p90 de oída a tarjeta baja de 47 a 18 s.
- **Sánchez**: el p90 sube a 48 s por cuatro afirmaciones que el texto provisional dio con nota baja (0,4–0,5). El definitivo, que llegó unos 140 s después, las confirmó. Antes se habrían descartado; ahora salen tarde, pero salen.
- **Variación**: la detección varía entre pasadas. Sánchez tuvo 27, 26 y 25 etiquetables con código casi igual, porque la transcripción cambia de una pasada a otra.

**Errores.** Más comprobaciones son más afirmaciones etiquetadas, también en las filas que la referencia da por imprecisas o no comprobables:
- **Sánchez, n.º 6** («se compra en todos los países», impreciso): ahora se comprueba y sale respaldado.
- **Feijóo, n.º 26** («iba a mantener la sanidad pública», impreciso): antes se descartaba por tarde y ahora sale respaldado.
- **Feijóo, n.º 34** («la deuda de Estados Unidos empieza a ser catastrófica», no comprobable): en la cuarta pasada no se detectó; ahora se detecta y sale respaldado.
- **Feijóo, n.º 30 y 57**: cambian de «en parte» a respaldado por la variación entre pasadas.
- **Feijóo, n.º 13** (el supuesto del 4 %): ya no falla.
- **Se repiten** los errores de Sánchez n.º 12 y de Feijóo n.º 4, 25, 31, 35 y 38.

**Llamadas de esta pasada**: 108 comprobaciones con búsqueda (29 en la Sánchez descartada, 46 en Feijóo y 33 en Sánchez) y unos 30 minutos de audio. Con lo anterior, unas 294 comprobaciones y unos 81 minutos de audio el 13-12-2026.

```powershell
python -m evals.puntuar sanchez-2 "<fact-checker>/eval/careo-replays/quinta/sanchez-2.jsonl"
python -m evals.puntuar feijoo-1 "<fact-checker>/eval/careo-replays/quinta/feijoo-1.jsonl"
```
