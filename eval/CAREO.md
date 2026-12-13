# Benchmark de detección y verificación en directo

La referencia de comparación es [Careo, revisión `cfdfd79`](https://github.com/BorjaGM1/careo/tree/cfdfd79cfa3a964b7775a94a1f54be2c68479c67/evals). Sus referencias de estos tramos las preparó un agente independiente. Careo también tiene revisiones de evidencia y un conjunto aparte de verificaciones [publicadas por redacciones](https://github.com/BorjaGM1/careo/tree/cfdfd79cfa3a964b7775a94a1f54be2c68479c67/evals/humanas).

La [comparación antes y después de los cambios de contexto](careo-replays/RESULTADOS.md) incluye las capturas que se pueden volver a puntuar sin consumir cuota.

## Línea base histórica

| Tramo | Afirmaciones de referencia | Detectadas en directo | Detectadas por Careo | Mediana desde inicio de búsqueda hasta tarjeta |
| --- | ---: | ---: | ---: | ---: |
| `sanchez-2` | 33 | 16 | 30 | 6,0 s |
| `feijoo-1` | 60 | 24 | 41 | 6,1 s |

Se reprodujo audio a velocidad real por la misma transcripción y el mismo verificador que usa la web en modo Todo. Se enviaron las muestras de audio directamente, sin pasar por el micrófono. La línea base es anterior a los últimos ajustes de contexto provisional. Las intervenciones se alinearon con los subtítulos de Careo porque el audio del pódcast lleva un desfase respecto a YouTube.

- Sánchez. [Audio oficial](https://traffic.megaphone.fm/APO3569494233.mp3), desde el segundo 2581 durante 570 s. El tramo cubre aproximadamente 40:00–49:30 en YouTube.
- Feijóo. [Audio oficial](https://traffic.megaphone.fm/APO2626085968.mp3), desde el segundo 1919 durante 570 s y desde el 2483 durante 72 s, con 6 s de solape debido a la diferencia entre las versiones. El tramo cubre aproximadamente 30:00–39:30 en YouTube.

El puntuador emparejó 8 etiquetas de Sánchez y 6 de Feijóo con su referencia. Esas coincidencias quedaron sin revisión de fuentes; al revisar una de Sánchez se vio que la tarjeta usaba Ceuta 2021 para una afirmación sobre 2026. También hubo 10 discrepancias automáticas en Feijóo. El porcentaje de detección y la coincidencia de etiqueta se pueden comparar con el mismo puntuador. La corrección exige además leer la fuente y comprobar alcance, fecha, unidad y población.

## Volver a puntuar sin consumir cuota

Los dos JSONL de `careo-baseline/` contienen los eventos de detección y las tarjetas de la pasada histórica adaptados al formato de Careo. Ejecuta desde una copia de Careo en la revisión indicada, con Python 3.11 o posterior. Sustituye `<fact-checker>` por la ruta a este repositorio.

```powershell
python -m evals.puntuar sanchez-2 "<fact-checker>/eval/careo-baseline/sanchez-2.jsonl"
python -m evals.puntuar feijoo-1 "<fact-checker>/eval/careo-baseline/feijoo-1.jsonl"
```

Para iterar sobre la detección sin volver a transcribir, usa las capturas públicas `evals/oido/` de Careo como entrada del verificador en modo Todo. Conserva el orden y los tiempos entre fragmentos y guarda las salidas en un archivo aparte para poder puntuarlo de nuevo sin llamadas. Esta vía sigue consumiendo cuota de detección y verificación cuando se invocan los modelos. Para medir transcripción y latencia de extremo a extremo, reproduce el audio a 1× en la pasada final. Los datos históricos solo miden desde que comienza la búsqueda.

## Objetivo para Claude Code

En una sesión abierta en la raíz de este proyecto, pega la siguiente línea. Los umbrales son metas iniciales de mejora respecto a la referencia histórica y se verifican también contra una pasada inicial del código que haya en ese momento. [Documentación de /goal](https://code.claude.com/docs/en/goal).

```text
/goal Mejorar la detección y verificación en directo de fact-checker-live siguiendo eval/CAREO.md. Mide primero el código actual y usa el mismo material y puntuador de Careo para comparar. Apunta al menos a 20/33 detecciones en sanchez-2 y 30/60 en feijoo-1, sin bajar respecto a la pasada inicial, sin aumentar tarjetas con veredicto incorrecto o alcance cambiado en la revisión de fuentes y sin empeorar la mediana ni el p90 desde el final de la afirmación hasta la tarjeta. Añade controles de regresión para «muertes por violencia de género» frente a homicidios generales, pensiones con superlativos sin cifras, leyes aprobadas frente a propuestas y tres reformulaciones del mismo dato que deben producir una sola tarjeta. Comprueba que una tarjeta numérica cita periodos, unidades y valores comparables y que una jurídica cita la norma o documento aplicable. Reutiliza Gemini y la búsqueda configurados. Mide primero transcripción, detección, cola y búsqueda por separado. Paraleliza afirmaciones independientes dentro de los límites actuales; reutiliza evidencia de duplicados. Usa grabaciones para iterar, con un máximo de dos pasadas completas con el servicio actual, una inicial y una final. No añadas proveedores, claves, recargas, ni aumentes los límites de cuota. Termina al cumplir los criterios o tras seis iteraciones. Muestra los resultados iniciales y finales, llamadas consumidas, ejemplos de errores y qué objetivos quedan abiertos, junto con npm test y npm run typecheck.
```
