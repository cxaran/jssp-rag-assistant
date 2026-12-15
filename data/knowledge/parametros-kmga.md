# Parámetros de KM-GA

Fuente: clase `Config` y núcleo del laboratorio `ags-jssp-lab` 1.1.1, y su documento «Definición de parámetros para las cuatro variantes».

## Variantes del algoritmo

El parámetro `variant` elige la representación y si se usa K-Means. Hay cuatro variantes:

- `AGS-ORIG`: representación matricial del artículo original, sin K-Means.
- `AGS-ORIG-KM`: la misma representación, con población inicial informada por K-Means.
- `AGS-OPU`: permutación de operaciones únicas, sin K-Means. Es el valor por omisión.
- `AGS-OPU-KM`: permutación de operaciones únicas, con población inicial informada por K-Means.

Las variantes `AGS-ORIG` y `AGS-ORIG-KM` no admiten instancias con rutas reentrantes, es decir, trabajos que visitan dos veces la misma máquina. Las variantes `AGS-OPU` las admiten. Comparar una variante con su versión `-KM` mide el efecto de K-Means; comparar `ORIG` con `OPU` mide el efecto de la representación y del decodificador.

## Mezcla de la población inicial

El parámetro `mix` define qué parte de la población inicial se construye con grupos de K-Means y reglas de prioridad, y qué parte es aleatoria. Solo aplica a las variantes terminadas en `-KM`; las variantes sin K-Means exigen la mezcla `A`.

- `A`: toda la población inicial es aleatoria. Es el valor por omisión.
- `B`: 70 % con el perfil P1 y la regla SPT; el resto aleatorio.
- `C`: 40 % con P1 y SPT, 40 % con P2 y SPT; el resto aleatorio.
- `D`: 20 % con P1 y SPT, 20 % con P1 y LPT, 20 % con P2 y MWR, 20 % con P2 y MOPNR; el resto aleatorio.

El parámetro `heuristic_percent` sustituye esas cuotas por un porcentaje total de individuos informados, repartido entre los bloques de la mezcla. Con `-1`, su valor por omisión, se conservan las cuotas propias de la mezcla.

## Perfiles de K-Means P1 y P2

K-Means agrupa los trabajos según un perfil con una fila por trabajo y una columna por máquina.

- P1 acumula, para cada trabajo y máquina, la duración de las operaciones que el trabajo realiza en esa máquina.
- P2 indica solo si la máquina aparece en la ruta del trabajo.

En instancias donde todos los trabajos visitan todas las máquinas, todos los vectores P2 son iguales y ese perfil no distingue grupos. Las instancias clásicas del catálogo son de ese tipo.

Los parámetros de K-Means son `k` (número de grupos, por omisión 3), `restarts` (reinicios, por omisión 10) y `km_init` (inicialización de centroides: `k-means++` por omisión, o `random`).

## Reglas de prioridad

Las reglas ordenan los grupos y los trabajos dentro de cada grupo al construir los individuos iniciales. Se aplican sobre la carga total, no sobre la siguiente operación.

- SPT: menor tiempo total de proceso primero.
- LPT: mayor tiempo total de proceso primero.
- MWR: mayor trabajo restante primero. Al inicio de la corrida coincide con LPT bajo los mismos grupos.
- MOPNR: mayor número de operaciones restantes primero.

## Tamaño de población y generaciones

- `n` es el tamaño de la población. Debe ser un entero par, mínimo 4. Por omisión 100.
- `g` es el número de generaciones, mínimo 1. Por omisión 500.

El producto de ambos determina el presupuesto de evaluaciones. Dos corridas solo se comparan en igualdad de condiciones si usan los mismos `n`, `g`, `cutoff` y `backend`.

## Semilla y réplica

- `seed` es la semilla maestra, entero no negativo. Por omisión 1.
- `replica` es el índice de réplica. Por omisión 0.

La misma instancia, configuración, semilla y réplica reproducen la misma corrida. Para obtener corridas independientes con la misma configuración se cambia `seed` o `replica`.

## Corte de evaluación y límite de tiempo

- `cutoff` es el corte de evaluación en segundos, por omisión 600. Al alcanzarlo se registra el mejor horario encontrado hasta ese instante; la corrida continúa hasta completar `g`.
- `stop_at_cutoff` detiene la corrida al llegar al corte. Por omisión es falso.
- `timeout` es el límite externo en segundos, por omisión 3600. Al superarlo la corrida termina con estado `TIMEOUT`.

La corrida también termina antes de completar `g` cuando se demuestra que el horario es óptimo.

## Cruce, selección y elitismo

- `crossover_percent`: porcentaje de la población que se renueva por cruce en cada generación, de 0 a 100. Por omisión 95.
- `tournament_size`: participantes en cada torneo de selección, de 1 a `n`. Por omisión 3.
- `elite_count`: mejores individuos que pasan intactos a la siguiente generación, de 0 a `n`. Por omisión 1.

## Mutación progresiva

El porcentaje de mutación cambia por tramos a lo largo de la corrida.

- `mutation_p1`, `mutation_p2`, `mutation_p3` y `mutation_p4` son los porcentajes de cada tramo. Por omisión 2, 3, 4 y 5.
- `mutation_b1`, `mutation_b2` y `mutation_b3` son las fronteras de los tramos, como porcentaje de `g`. Por omisión 25, 50 y 60. Deben cumplir `b1 < b2 < b3`.
- `inversion_percent` es la probabilidad de que una mutación sea por inversión en vez de intercambio. Por omisión 50.

Con los valores por omisión, la mutación es de 2 % hasta el 25 % de las generaciones, 3 % hasta el 50 %, 4 % hasta el 60 % y 5 % después.

## Perturbación de la población inicial

- `init_perturb_percent`: probabilidad de perturbar cada individuo inicial informado por K-Means. Por omisión 50.
- `init_inversion_percent`: probabilidad de que esa perturbación sea una inversión. Por omisión 50.

## Dónde se evalúa la población

El parámetro `backend` admite `cpu` (por omisión), `gpu` y `auto`. El resultado informa el que se usó realmente en `backend_effective`.
