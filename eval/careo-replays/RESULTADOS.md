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
