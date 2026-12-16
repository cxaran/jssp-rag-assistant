# Servidor MCP de KM-GA

Expone el laboratorio KM-GA (`ags-jssp-lab`) como herramientas del *Model Context Protocol* para que el gateway del asistente pueda lanzar corridas, consultar sus resultados, buscar y comparar corridas anteriores y recuperar definiciones de la base de conocimiento.

El servidor no contiene código del algoritmo. Importa el paquete `ags_lab` desde la carpeta del laboratorio y delega cada corrida en el mismo mecanismo que usa su interfaz local, de modo que los resultados pasan por la validación de horarios del laboratorio. No escribe nada dentro de esa carpeta: el laboratorio calcula el identificador de cada corrida a partir de sus fuentes, y un archivo nuevo ahí lo cambiaría.

## Requisitos

- Python 3.11, el mismo intérprete y las mismas versiones de `numpy`, `scikit-learn` y `psutil` con que se usa el laboratorio. Esas versiones forman parte del identificador de corrida.
- El laboratorio compilado (`build/ags-cpu.exe` y, si se usará GPU, `build/ags-cuda.exe`).
- El paquete `mcp`:

```powershell
py -3.11 -m pip install -r mcp_server/requirements.txt
```

Si el intérprete es compartido con otros proyectos, conviene instalar con un archivo de restricciones (`pip freeze` y `-c`) para que `pip` no actualice paquetes ya instalados.

## Configuración

La única ruta obligatoria es la del laboratorio. Se puede indicar de tres maneras; gana la primera que exista:

1. Argumento `--lab-root`.
2. Variable de entorno `KMGA_LAB_ROOT`.
3. Clave `lab_root` en `mcp_server/local.json`, que git ignora. `local.example.json` sirve de plantilla.

| Dato | Argumento | Variable | Clave en `local.json` | Valor por omisión |
| --- | --- | --- | --- | --- |
| Laboratorio | `--lab-root` | `KMGA_LAB_ROOT` | `lab_root` | ninguno |
| Carpeta de corridas | `--runs-dir` | `KMGA_RUNS_DIR` | `runs_dir` | `data/runs` |
| Catálogo de instancias | `--catalog-dir` | `KMGA_CATALOG_DIR` | `catalog_dir` | `data/instances/classical` |
| Base de conocimiento | `--knowledge-dir` | `KMGA_KNOWLEDGE_DIR` | `knowledge_dir` | `data/knowledge` |
| Ejecutable nativo | `--executable` | `KMGA_EXECUTABLE` | `executable` | el de `build/` según el backend |

## Arranque

Por `stdio`, que es como lo lanza un cliente MCP:

```powershell
py -3.11 mcp_server/run_server.py
```

Por HTTP local, en `http://127.0.0.1:4000/mcp`:

```powershell
py -3.11 mcp_server/run_server.py --transport streamable-http
```

El servidor escucha solo en `127.0.0.1`. No tiene autenticación, así que no debe exponerse a la red.

## Conexión con el gateway

El gateway del prototipo lee la conexión MCP de su archivo `.env`. Con HTTP, el servidor se arranca aparte y el gateway se conecta a él:

```text
MCP_TRANSPORT=http
MCP_SERVER_URL=http://127.0.0.1:4000/mcp
```

Con `stdio`, el gateway lanza el servidor como proceso hijo. Sus argumentos se separan por espacios, por lo que la ruta del repositorio no debe contenerlos:

```text
MCP_TRANSPORT=stdio
MCP_COMMAND=py
MCP_ARGS=-3.11 C:/ruta/a/jssp-rag-assistant/mcp_server/run_server.py
```

## Las ocho herramientas MCP

Una corrida puede durar más que la espera de una llamada MCP, que suele ser de 60 s. Por eso iniciar una corrida responde de inmediato, y la consulta de estado espera como máximo 45 s.

| Herramienta | Qué hace |
| --- | --- |
| `kmga_describe_instance` | Lee una instancia del catálogo o el texto enviado y devuelve `instance`, `logical_sha256`, `origin`, `jobs`, `machines` y `reference` sin iniciar una corrida. |
| `kmga_start_run` | Valida la solicitud, inicia la corrida en segundo plano y devuelve `run_handle`, `instance`, `origin` y `logical_sha256`. |
| `kmga_get_run_status` | Devuelve el estado, la generación alcanzada, el mejor *makespan* hasta el momento y `finished`. Con `wait_seconds` espera a que la corrida termine. |
| `kmga_get_run_result` | Devuelve el resumen del resultado validado y, si se pide, una página del horario. |
| `kmga_cancel_run` | Cancela una corrida en curso. |
| `kmga_search_runs` | Filtra y ordena las corridas registradas en la base de soluciones. |
| `kmga_compare_runs` | Compara entre 2 y 6 corridas registradas y advierte cuando no son comparables. |
| `kmga_search_knowledge` | Recupera fragmentos de la base de conocimiento con su archivo y sección de origen. |

El laboratorio ejecuta una corrida a la vez. Si hay una en curso, `kmga_start_run` responde con un error que la identifica.

### Parámetros de `kmga_start_run`

La instancia se indica con `instance`, por su nombre en el catálogo (`ft06`, `la01`, `ta01`, `dmu01`). Para una instancia fuera del catálogo se envía su contenido en `instance_text`.

Los parámetros del algoritmo llevan los nombres de la clase `Config` del laboratorio. Los que se omiten toman su valor por omisión.

| Parámetro | Significado | Por omisión |
| --- | --- | --- |
| `variant` | `AGS-ORIG`, `AGS-ORIG-KM`, `AGS-OPU` o `AGS-OPU-KM` | `AGS-OPU` |
| `mix` | Mezcla de la población inicial, de `A` a `D`. Sin `-KM` solo se admite `A` | `A` |
| `n` | Tamaño de la población: par, mínimo 4 | 100 |
| `g` | Generaciones | 500 |
| `seed`, `replica` | Semilla maestra e índice de réplica | 1 y 0 |
| `cutoff` | Corte de evaluación, en segundos | 600 |
| `timeout` | Límite externo, en segundos | 3600 |
| `stop_at_cutoff` | Detener la corrida al llegar al corte | `false` |
| `backend` | `cpu`, `auto` o `gpu` | `cpu` |
| `crossover_percent` | Porcentaje de la población renovado por cruce | 95 |
| `tournament_size`, `elite_count` | Selección por torneo y elitismo | 3 y 1 |
| `inversion_percent` | Probabilidad de que una mutación sea por inversión | 50 |
| `mutation_p1`…`mutation_p4` | Porcentaje de mutación en cada tramo de la corrida | 2, 3, 4 y 5 |
| `mutation_b1`…`mutation_b3` | Fronteras de esos tramos, en porcentaje de `g` | 25, 50 y 60 |
| `heuristic_percent` | Porcentaje de individuos iniciales informados; `-1` conserva las cuotas de la mezcla | -1 |
| `init_perturb_percent`, `init_inversion_percent` | Perturbación de los individuos iniciales informados | 50 y 50 |
| `k`, `restarts`, `km_init` | Grupos, reinicios e inicialización de K-Means | 3, 10 y `k-means++` |

Respecto de los valores por omisión del laboratorio, el servidor solo cambia dos ajustes que no alteran el algoritmo: registra el avance cada 10 generaciones y no guarda la traza completa de poblaciones.

Un parámetro con otro nombre se rechaza con un error; no se ignora. Así, una solicitud escrita con otro vocabulario (por ejemplo `populationSize`) no produce una corrida con valores por omisión que aparente responder a lo pedido.

### Resultado

`kmga_get_run_result` devuelve un resumen de pocos kilobytes, aunque el `result.json` del laboratorio puede pesar varios megabytes:

- `status` (`OK`, `NOT_APPLICABLE`, `TIMEOUT` o `FAIL`), `feasible` y `termination_reason`.
- `final` y `cutoff`: *makespan*, generación, segundos y brecha contra la cota LB1.
- `reference` y `gap_reference_percent`: el óptimo de `classical.json` o, en las instancias abiertas, la mejor cota superior publicada, y la brecha del resultado contra ese valor.
- `job_completion_times`: instante en que termina cada trabajo.
- `last_operations`: las operaciones que terminan en el *makespan*, con su trabajo y su máquina.
- `history`: hasta 40 puntos de la convergencia. La serie completa está en `history.csv`.
- `improvements` contiene el primer valor observado y cada mejora estricta del mejor *makespan* acumulado, con su generación. `last_generation` indica la última generación observada de la corrida. Estos campos describen la evolución completa incluso cuando se consulta el horario al corte.
- `lab_run_id`, `config`, `run_seed`, `directory` y `files`: la procedencia de la corrida y la ubicación de sus archivos.

Con `include_schedule` se agrega el horario por operación. Se puede acotar a un trabajo (`job_id`) o paginar por máquinas (`machine_start`, `machine_limit`). Para leer una selección completa, empieza con `operation_offset=0` y repite la llamada con `schedule.next_operation_offset` mientras tenga valor. Cuando sea `null`, avanza al siguiente bloque de máquinas sumando `schedule.machine_limit` a `machine_start` hasta alcanzar `schedule.total_machines`.

**Numeración.** `job_id` y `step` cuentan desde 1, igual que en el asistente. `machine` conserva la numeración del archivo de la instancia.

## Base de soluciones

Cada corrida terminada se registra en `data/runs/solutions.sqlite` con su instancia y la huella de sus datos, la configuración, el estado, la factibilidad, el *makespan*, las brechas, el tiempo y la carpeta de sus archivos.

La base es un índice de las carpetas de `data/runs/jobs`, que siguen siendo la fuente de los datos. Si se borra, el servidor la reconstruye al arrancar. La migración automática de la versión 1 a la 2 conserva las filas existentes y recupera `logical_sha256` de la solicitud o del resultado histórico cuando están disponibles. Si falta temporalmente el resultado de una corrida completada, una sincronización posterior vuelve a buscarlo.

`kmga_search_runs` filtra por nombre, `logical_sha256`, variante, mezcla y tamaño (`min_jobs`, `max_jobs`, `min_machines`, `max_machines`). Usa la huella lógica como único filtro de identidad para recuperar también archivos equivalentes con otros nombres o saltos de línea. Los filtros se combinan con AND. El criterio de orden lo establece `order_by`.

| `order_by` | Orden |
| --- | --- |
| `makespan` | Menor *makespan* primero. Solo tiene sentido dentro de una misma instancia. |
| `gap_reference` | Menor brecha contra la referencia del catálogo. Sirve entre instancias distintas. |
| `seconds` | Corridas más rápidas primero. |
| `recent` | Corridas más recientes primero. |

Por omisión solo devuelve corridas con horario factible; con `feasible_only` en falso incluye las canceladas y las fallidas.

`kmga_compare_runs` toma la primera corrida como base y devuelve la diferencia de *makespan* y de tiempo de las demás, los parámetros que difieren y estas advertencias:

- El campo `same_instance` indica si coinciden las identidades lógicas. Para una fila histórica sin huella lógica, solo se admite equivalencia si coinciden las huellas del archivo y las identidades lógicas conocidas son compatibles. Si la identidad de una corrida difiere de la base o está sin verificar, sus diferencias numéricas se devuelven como `null`.
- Alguna corrida no tiene horario factible.
- El presupuesto de cómputo difiere (`n`, `g`, `cutoff`, `timeout`, `stop_at_cutoff` o `backend`).

## Base de conocimiento

`kmga_search_knowledge` busca en los documentos Markdown de [`data/knowledge`](../data/knowledge/README.md). Cada sección `##` es un fragmento, y cada resultado indica su archivo y su encabezado para que la respuesta pueda citarlos. Si ninguna sección trata el tema, no devuelve nada.

La búsqueda es léxica (BM25), sin modelos ni dependencias adicionales. Los documentos nuevos o modificados se indexan sin reiniciar el servidor.

## Dónde quedan las corridas

Cada corrida ocupa una carpeta en `data/runs/jobs/<run_handle>/`, con la solicitud, el estado y la carpeta del intento que genera el laboratorio (`result.json`, `manifest.json`, `history.csv`, `schedule_final.csv`, `gantt.svg`). Git ignora el contenido de `data/runs`. Los resultados siguen disponibles aunque el servidor se reinicie.

`run_handle` identifica la solicitud hecha a este servidor. `lab_run_id` es el identificador reproducible del laboratorio: la misma instancia, configuración, código y entorno producen el mismo valor.

## Pruebas

```powershell
py -3.11 -m pytest mcp_server/tests -q
```

Las pruebas de integración lanzan corridas reales y cortas a través del protocolo MCP. Se omiten si no hay laboratorio configurado.

## Límites actuales

- Una corrida a la vez y sin cola de espera.
- La base de conocimiento no tiene todavía documentos de reglas de operación ni de preferencias del operador.
- La búsqueda de conocimiento es léxica: encuentra los términos de la pregunta, no sus sinónimos.
- La base de soluciones no resume configuraciones por grupos de corridas; eso queda para el estudio de retroalimentación con historial.
