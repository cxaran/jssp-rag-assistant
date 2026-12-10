# Instancias clásicas de JSSP

Esta colección contiene 242 instancias de ocho familias. El [catálogo](classical.json) identifica cada una por su nombre, número de trabajos, número de máquinas y ruta relativa a esta carpeta. Por ejemplo, la entrada `ft06` apunta a [ft/ft06.txt](ft/ft06.txt), una instancia de seis trabajos y seis máquinas.

| Familia | Instancias | Origen |
| --- | ---: | --- |
| [ABZ](abz/) | 5 | Adams, Balas y Zawack (1988) |
| [DMU](dmu/) | 80 | Demirkol, Mehta y Uzsoy (1998) |
| [FT](ft/) | 3 | Fisher y Thompson (1963) |
| [LA](la/) | 40 | Lawrence (1984) |
| [ORB](orb/) | 10 | Applegate y Cook (1991) |
| [SWV](swv/) | 20 | Storer, Wu y Vaccari (1992) |
| [TA](ta/) | 80 | Taillard (1993) |
| [YN](yn/) | 4 | Yamada y Nakano (1992) |

## Cómo leer los archivos

La primera línea contiene el número de trabajos y el número de máquinas. Cada línea posterior describe un trabajo mediante pares de enteros `máquina duración`, en el orden de sus operaciones. Las máquinas se numeran desde cero. En [orb07](orb/orb07.txt), la última operación del décimo trabajo tiene duración cero y se conserva en su posición de la ruta.

Para abrir una instancia desde el RAG de entrada o desde el optimizador, busca su identificador en `name` y resuelve el campo `path` relativo al catálogo. Esto también funciona para `yn1`, cuyo archivo se llama [yn01.txt](yn/yn01.txt).

## Valores de referencia

En esta versión del catálogo, 182 entradas incluyen un *makespan* óptimo en `optimum`. Las otras 60 contienen `optimum: null` y dos cotas en `bounds.lower` y `bounds.upper`. Al comparar una corrida de KM-GA, indica si el valor de referencia utilizado es un óptimo reportado, una cota inferior o una cota superior.

## Procedencia

Los archivos TXT y el catálogo conservan el contenido de la distribución de SchedulingLab. El [manifiesto](manifest.json) identifica las familias y su origen. Las [fuentes de consulta](FUENTES.md) y la [licencia MIT de SchedulingLab](LICENSE) acompañan a la colección.
