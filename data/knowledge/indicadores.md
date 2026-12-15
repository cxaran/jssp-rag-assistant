# Indicadores de una corrida

Fuente: resultados que entrega el laboratorio `ags-jssp-lab` 1.1.1 y el servidor MCP de KM-GA.

## Makespan

El makespan, o `Cmax`, es el instante en que termina la última operación del horario. Es el objetivo que KM-GA minimiza: un valor menor es mejor. Se expresa en las unidades de tiempo de la instancia.

Cada corrida informa dos valores:

- `final.makespan`: el mejor horario al terminar la corrida.
- `cutoff.makespan`: el mejor horario al llegar al corte de evaluación.

Si la corrida termina antes del corte, ambos coinciden.

## Cota inferior LB1

LB1 es una cota inferior del makespan que el laboratorio calcula para cada instancia mediante relajaciones de una máquina con interrupción. Ningún horario factible puede tener un makespan menor que LB1.

Si el makespan de un horario factible iguala una LB1 verificada, ese horario es óptimo y la corrida se detiene. El resultado lo indica en `optimality_certified`.

## Brecha contra LB1

`gap_LB1` es la diferencia relativa entre el makespan y LB1, en porcentaje: `100 × (makespan − LB1) / LB1`. Una brecha de 0 significa que el horario es óptimo.

Como LB1 puede ser menor que el óptimo, una brecha positiva no implica que el horario sea mejorable.

## Valor de referencia del catálogo

Para las instancias clásicas, el catálogo `classical.json` registra un valor de referencia:

- El óptimo conocido, en 182 de las 242 instancias.
- La mejor cota superior publicada, en las 60 instancias que siguen abiertas, junto con su cota inferior.

El resultado lo informa en `reference`, con el tipo `optimum` o `best_known_upper_bound`.

## Brecha contra la referencia

`gap_reference_percent` es `100 × (makespan − referencia) / referencia`. Sirve para comparar la calidad entre instancias distintas, cuyo makespan no es comparable de forma directa.

Esta brecha y `gap_LB1` dividen entre cantidades distintas y no son intercambiables.

## Estado de una corrida

- `OK`: la corrida terminó y su horario pasó la validación.
- `NOT_APPLICABLE`: la variante no admite la instancia.
- `TIMEOUT`: se superó el límite externo de tiempo.
- `FAIL`: la corrida falló o su resultado no pasó la validación.
- `CANCELLED`: se canceló antes de terminar; no deja un resultado validado.

## Factibilidad del horario

Un horario es factible cuando cada operación dura lo que indica la instancia, cada trabajo respeta el orden de su ruta y ninguna máquina procesa dos operaciones a la vez. El laboratorio valida estas condiciones antes de entregar el resultado; `feasible` es verdadero solo si el horario las cumple.

## Tiempo de cómputo y convergencia

- `final.seconds`: segundos de cómputo al terminar la última generación.
- `wall_seconds`: duración total de la corrida, incluida la preparación.
- `history`: mejor makespan por generación. El resultado resumido trae una muestra; la serie completa está en `history.csv`.

## Procedencia

Cada corrida tiene dos identificadores:

- `run_handle`: identifica la solicitud en el servidor MCP y su carpeta en `data/runs/jobs`.
- `lab_run_id`: identificador reproducible del laboratorio. La misma instancia, configuración, código y entorno producen el mismo valor.

Los archivos de la corrida (`result.json`, `manifest.json`, `history.csv`, `schedule_final.csv`, `gantt.svg`) están en la carpeta que indica `directory`.

## Cuándo dos corridas son comparables

Dos corridas son comparables cuando resuelven la misma versión de la misma instancia y usan el mismo presupuesto: `n`, `g`, `cutoff` y `backend`. Con semillas distintas, una diferencia entre dos corridas aisladas puede deberse al azar; para concluir que una configuración es mejor hacen falta varias semillas por configuración.
