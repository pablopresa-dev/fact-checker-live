# Evaluación de fiabilidad

Queremos saber si el verificador acierta más del 95 % de las veces que da un veredicto firme («Verdadero» o «Falso»), sin ocultar cuántas veces se abstiene ni cuántos bulos deja pasar.

**Estado a 19-12-2026: no demostrado.** Todavía no se ha pasado el conjunto por el verificador real: hacerlo cuesta saldo de Gemini, y esta rama no ha hecho ninguna llamada a un modelo. Lo que hay es:

- un conjunto de 517 afirmaciones con su respuesta de referencia;
- un medidor sin red;
- un guion para pasar el conjunto por el verificador, que no gasta salvo que se le pida;
- la puntuación de las pocas pasadas antiguas que ya estaban grabadas.

Este documento separa tres cosas:

| Qué | Cómo se obtuvo | ¿Dice algo de la precisión real? |
| --- | --- | --- |
| Pruebas simuladas | Red falsa (`verify/fakes.ts`), sin modelo | No. Solo comprueban que el medidor y el guion funcionan. |
| Pasadas grabadas | Tarjetas guardadas de versiones anteriores, con un debate de muestra | Poco. Son 26 casos y versiones antiguas. Es una pista, no un resultado. |
| Precisión de campo | Pasada real del código actual sobre el conjunto | **Falta medirla.** Necesita saldo (ver «Plan por fases»). |

## 1. El conjunto de referencia

Archivo: `eval/fiabilidad/conjunto.jsonl`, con una fila por afirmación. Las fuentes, licencias, descartes y huellas de las descargas están en `eval/fiabilidad/fuentes.json`.

Cada fila tiene estos campos: `id`, `texto`, `respuesta`, `tipo`, `tema`, `origen`, `enlace`, `licencia`, `fecha_dato`, `grupo`, `reserva`, `clave` y `hoy`. Las filas del grupo `real` tienen además `texto_sha`.

La respuesta usa las etiquetas del producto:

- `respaldado` (Verdadero);
- `contradicho` (Falso);
- `en_parte` (Debatible);
- `sin_datos` (lo correcto es abstenerse).

### Cuántas hay

| | Filas | Respaldado | Contradicho | En parte | Sin datos | En la reserva |
| --- | ---: | ---: | ---: | ---: | ---: | ---: |
| `real` (alguien lo dijo y unas personas lo revisaron) | 370 | 129 | 124 | 100 | 17 | 117 |
| `oficial` (frase hecha con una cifra oficial verdadera) | 56 | 56 | 0 | 0 | 0 | 15 |
| `alterada` (la misma frase con la cifra cambiada a propósito) | 91 | 0 | 58 | 27 | 6 | 31 |
| **Total** | **517** | **185** | **182** | **127** | **23** | **163** |

Las frases alteradas nunca se presentan como algo que alguien dijo: el texto está construido, no atribuido.

**Por tipo**

| Tipo | Filas |
| --- | ---: |
| Cifra | 146 |
| Cita | 107 |
| Hecho | 90 |
| Porcentaje | 74 |
| Clasificación | 40 |
| Comparación con fecha de partida | 27 |
| Matiz | 16 |
| Dato desfasado | 11 |
| Sin respuesta posible | 6 |

**Por tema**

| Tema | Filas |
| --- | ---: |
| Empleo | 84 |
| Salud | 59 |
| Política | 57 |
| Economía | 56 |
| Sociedad | 35 |
| Demografía | 32 |
| Seguridad | 30 |
| Educación | 22 |
| Inmigración | 18 |
| Medio ambiente | 17 |
| Ciencia | 13 |
| Vivienda | 11 |
| Energía | 10 |
| Otros | 73 |

Las 73 filas de «otros» son afirmaciones reales sin un tema claro por palabras clave.

**Casos difíciles incluidos a propósito**

- Porcentajes.
- Comparaciones con una fecha de partida, por ejemplo «subió desde 2014», y la misma comparación invertida.
- Matices: la cifra se desvía un 8–15 %, así que la respuesta es «en parte».
- Datos desfasados: el valor de hace 5 años presentado como actual.
- Clasificaciones: el país que más, o uno de mitad de tabla presentado como el que más.
- Preguntas sin respuesta posible: datos de un año que aún no se ha publicado, donde lo correcto es abstenerse.

### De dónde salen y con qué derecho

| Origen | Filas | Licencia | Qué se guarda en el repositorio |
| --- | ---: | --- | --- |
| Eurostat (API JSON-stat, 12 indicadores) | 114 | CC BY 4.0 (aviso de copyright de Eurostat) | La frase completa |
| INE (Tempus3, tablas 1432, 1445 y 25204, por comunidad autónoma) | 20 | Aviso legal del INE: reutilización citando la fuente y la fecha | La frase completa |
| Wikidata (consultas SPARQL de elementos químicos y Juegos Olímpicos) | 13 | CC0 1.0 | La frase completa |
| Volcado ClaimReview de Data Commons (Newtral 155, Univision 83, Fast Check CL 60, Telemundo 31, la diaria 3) | 332 | La compilación es CC BY 4.0. El texto de cada verificación es de su medio. | **Solo** id, nota, medio, enlace, fecha y la huella `texto_sha`. Nada del artículo. |
| Referencias del debate a cuatro del 26-11-2026 (eldiario, Maldita, Verificat), ya en el banco del proyecto | 38 | Uso interno ya existente | **Solo** la respuesta, el medio y un identificador. Ni la frase ni la conversación. |

Las frases de los grupos `real` llevan `texto: null` en el repositorio. El texto completo solo está en `eval/results/fiabilidad/conjunto-local.jsonl`, una carpeta que git ignora, y lo genera el mismo guion. El guion de evaluación comprueba con `texto_sha` que la copia local es la misma.

Las 332 verificaciones del volcado se eligieron a mano. Están en `eval/fiabilidad/seleccion-claimreview.json`: 335 identificadores, con el criterio de selección. Se descartaron estas:

- 3 con una nota que no se pudo traducir a una etiqueta;
- 7 que repetían la misma afirmación;
- 12 en las que dos revisiones del mismo hecho no estaban de acuerdo.

**Fuentes descartadas**

- **Banco Mundial.** La API no respondía (tiempos de espera agotados y errores 502), así que no hay ninguna fila suya.
- **Wikidata.** Cuatro consultas devolvieron error 500 varias veces: capitales, montañas, obras y pinturas. Están anotadas en `fuentes.json`. Solo entraron las consultas de elementos y juegos.

### Sin repeticiones y con una reserva fija

- **Cada hecho entra una vez.** Cada fila tiene una `clave` del hecho (lugar, año e indicador, o la afirmación normalizada), y el medidor se niega a puntuar si una clave se repite.
- **Duplicados por texto.** El generador también descarta textos que solo cambian en la forma: textos iguales una vez normalizados, o con al menos un 60 % de palabras en común y las mismas cifras.
- **Reserva.** Un 30 % de las filas, 163 en total, se elige con una huella fija del id: `sha256("reserva-v1|" + id)`. No depende del orden ni del azar. La reserva no se usa para ajustar nada: es la última prueba.

**Cómo regenerarlo**

```
npm run eval:fiabilidad:conjunto -- --debate <carpeta debate4> --hoy 2026-12-19
```

Usa la caché de `eval/results/fiabilidad/crudo/`. Para no salir a la red, añade `--sin-red`. Solo hace peticiones GET, con un cliente genérico, sin claves y sin enviar nada del proyecto.

## 2. El medidor (sin red)

`apps/server/src/eval/fiabilidad/medir.ts` lee los resultados guardados, que son un JSONL con `id`, `veredicto`, `modo`, fuentes y tiempos.

```
npm run eval:fiabilidad:medir -- <resultados.jsonl> [--parte ajuste|reserva|todo] [--json]
```

Qué calcula, en total y por grupo, tema y tipo:

- **Acierto de los veredictos firmes**, con su intervalo de Wilson al 95 %. También da una vista aparte que deja fuera las filas cuya referencia es «en parte».
- **Cobertura**: firmes entre todas las filas. Además cuenta los «Debatible», las abstenciones, los errores y las filas sin resultado. Una fila sin resultado cuenta como fila: no se esconde.
- **Errores por separado**:
  - bulos detectados (Falso cuando la referencia es Falso);
  - bulos dados por verdaderos;
  - verdades dadas por falsas.
- **Resultados repetidos**: si un id aparece dos veces, cuenta una sola vez.
- **Cuántos firmes harían falta** para demostrar el 95 % con el acierto observado.

**Cuándo el veredicto del objetivo es «cumplido»**

El medidor solo dice «cumplido» si se cumplen las cuatro condiciones:

1. todos los resultados son de una pasada real (`modo: "real"`);
2. hay al menos 100 veredictos firmes;
3. el límite inferior de Wilson supera el 95 %;
4. no hay resultados simulados ni grabados.

En cualquier otro caso dice «no demostrado». Una simulación nunca puede dar «cumplido»: lo impide el código, y una prueba lo comprueba.

**Cuántos veredictos firmes hacen falta para demostrar más del 95 %** (con el límite inferior de Wilson):

| Acierto observado | Firmes necesarios |
| --- | ---: |
| 100 % | 100 (el mínimo que exige el medidor) |
| 99 % | 142 |
| 98 % | 230 |
| 97 % | 465 |
| 96 % | 1.825 |

Con un acierto real cercano al 96 %, ni siquiera el conjunto entero bastaría para demostrarlo.

## 3. Lo que ya estaba grabado

Estos datos son pequeños y antiguos. **No son un resultado general.**

### Debate a cuatro (`npm run eval:fiabilidad:grabado -- --debate <carpeta>`)

El guion empareja las 38 referencias del debate con las tarjetas de las pasadas guardadas `debate4-*.jsonl`:

- Una tarjeta se empareja con una referencia si contiene al menos la mitad de las palabras de la referencia y todas sus cifras.
- Si una referencia aparece en más de una pasada, gana la más reciente.
- Solo se guardan recuentos, nunca enlaces ni títulos.

El resultado está en `eval/fiabilidad/grabado.jsonl`.

- **Emparejadas:** 26 de 38. Vienen de 3 pasadas: 18 de `base/debate4-0-9000`, 6 de `validacion-final/debate4-4200-1580` y 2 de `validacion-pulido/debate4-4355-420`. Otras 3 pasadas guardadas no tenían tarjetas con veredicto.
- **Firmes:** 19, el 50 % de las 38 filas.
- **Acierto en firmes:** 14 de 19 = **73,7 %** [51,2 %–88,2 %].
- **Sin las filas «en parte»:** 82,4 % [59,0 %–93,8 %].
- **Errores:** 1 bulo dado por verdadero y ninguna verdad dada por falsa. Los otros 4 fallos son veredictos firmes donde no tocaba: 2 sobre afirmaciones cuya referencia es «en parte» y 2 sobre afirmaciones donde lo correcto era abstenerse.
- **Debatible:** 7, de los que 3 coinciden con la referencia.
- **Objetivo:** **no demostrado**. Son resultados grabados de versiones anteriores, y muy pocos.

### Careo (`eval/careo-replays/sexta/resumen.json`)

| Debate | Correctas | Incorrectas | Etiquetables | Acierto [IC 95 %] |
| --- | ---: | ---: | ---: | --- |
| sánchez-2 | 20 | 0 | 28 | 100 % [84 %–100 %] |
| feijóo-1 | 20 | 13 | 32 | 61 % [44 %–75 %] |

La diferencia entre los dos debates muestra lo que pesa el contenido de cada uno. Con tan pocos casos no se puede sacar una cifra general.

### Pista: ¿ayudaría exigir más respaldo?

Esto solo se ha mirado sobre los 19 firmes grabados. **No se ha cambiado el producto.**

| Regla | Firmes | Aciertos | Acierto |
| --- | ---: | ---: | ---: |
| Sin exigir nada (como ahora) | 19 | 14 | 73,7 % |
| Una fuente oficial o dos dominios distintos | 17 | 14 | 82,4 % |
| Solo con fuente oficial | 2 | 2 | 100 % |

Exigir una fuente oficial o dos dominios quitaría dos firmes, ambos fallos, y no perdería ningún acierto. Los otros tres fallos tenían ese respaldo, así que no bastaría. Exigir siempre fuente oficial dejaría casi sin cobertura.

Con 19 casos es solo una pista. Conviene comprobarla en la pasada real midiendo `respaldo`, que el guion ya guarda.

## 4. El guion para cuando haya saldo

```
npm run eval:fiabilidad -- [--dry-run] [--parte ajuste|reserva|todo] [--grupo real|oficial|alterada] [--muestra N]
npm run eval:fiabilidad -- --gastar --max-llamadas N --max-euros X ...
```

- **No gasta por defecto.** Sin `--gastar` no llama a nada: cuenta las comprobaciones y estima el coste, citando de dónde sale el precio. Si se pasan `--gastar` y `--dry-run` a la vez, no arranca.
- **Topes obligatorios.** Con `--gastar` hacen falta `--max-llamadas` y `--max-euros`, los dos mayores que cero. Al llegar a cualquiera de los dos topes se para.
- **Se puede reanudar.** Salta los ids que ya tienen veredicto en el archivo de salida, y lo ya gastado cuenta para los topes.
- **Usa el carril normal**, sin caché ni carril doble, tal como sale el producto.
- **No delata la respuesta.** El verificador solo recibe la frase y la fecha del conjunto, nunca el id ni la respuesta. Una prueba lo comprueba.
- **Precio usado:** 0,030 $ por comprobación, medido el 13-12-2026 con Gemini 3.8 Flash y búsqueda de Google sobre 79 afirmaciones. Según el README, la búsqueda cuesta 14 $ por cada 1.000 tras las 5.000 gratis al mes. Se cuenta 1 $ = 1 €, lo que sobrestima el gasto en euros.

**Coste estimado (en seco, 0 llamadas)**

| Parte | Comprobaciones | Coste estimado |
| --- | ---: | ---: |
| Muestra de 40 | 40 | 1,20 $ |
| Ajuste (sin la reserva) | 354 | 10,62 $ |
| Todo | 517 | 15,51 $ |

### Plan por fases

1. **Muestra pequeña:** `--muestra 40 --gastar --max-llamadas 45 --max-euros 2`. Sirve para comprobar que todo funciona de punta a punta con dinero real (tiempos, errores, formato), no para sacar conclusiones.
2. **Parte de ajuste:** `--parte ajuste --gastar --max-llamadas 380 --max-euros 13`. Se puntúa con `npm run eval:fiabilidad:medir -- eval/results/fiabilidad/resultados.jsonl --parte ajuste`. Aquí se pueden estudiar los fallos y probar cambios.
3. **Reserva, al final y una sola vez:** `--parte reserva --salida eval/results/fiabilidad/reserva.jsonl --gastar --max-llamadas 180 --max-euros 6`, con la versión ya congelada y sin volver a ajustar después. Es el único número que vale como estimación honesta.

Aunque todo salga bien, la reserva tiene 163 filas. Para demostrar más del 95 % se necesitan al menos 100 firmes y un acierto observado de alrededor del 98 % o más (ver la tabla de la sección 2). Si no se llega, el resultado será «no demostrado», y para demostrarlo harán falta más filas, no más ajustes.

## 5. Qué falta

- **La pasada real del código actual sobre el conjunto.** Es lo único que puede medir el acierto de campo, y necesita saldo.
- **Medir con audio real.** Este conjunto mide el verificador con frases escritas. El tiempo de respuesta (el objetivo de menos de 5 s) y el efecto de la transcripción y del detector solo se pueden medir con audio y llamadas reales. Este trabajo no dice nada sobre eso.
- **Fuentes pendientes.** Cuando respondan, se podrían añadir el Banco Mundial y las consultas de Wikidata que fallaron.
- **Las filas de «otros».** Clasificar por tema las 73 que quedan mejoraría el desglose por tema.

## Pruebas

`apps/server/src/eval/fiabilidad/fiabilidad.test.ts` usa una red simulada y no hace ninguna llamada real. Comprueba lo siguiente:

- los valores del intervalo de Wilson y los firmes necesarios;
- que una simulación o una pasada grabada nunca dan «cumplido»;
- los recuentos;
- que una clave repetida hace fallar el medidor;
- que las revisiones en conflicto se descartan;
- el reparto de la reserva y la clasificación por tipo;
- el emparejamiento de lo grabado;
- la comprobación de `texto_sha`;
- el guion: que no gasta por defecto, que exige los dos topes, que se para en ellos, que se puede reanudar, que el verificador no ve la respuesta, y que el medidor dice «no demostrado» con resultados simulados.
