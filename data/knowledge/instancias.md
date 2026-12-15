# Instancias JSSP

Fuente: catálogo `data/instances/classical` de este repositorio.

## Formato de archivo

Cada instancia es un archivo de texto. La primera línea tiene el número de trabajos `n` y el número de máquinas `m`. Le sigue una línea por trabajo con pares `máquina tiempo`, en el orden en que el trabajo debe recorrer las máquinas.

En las instancias del catálogo las máquinas se numeran desde 0.

## Numeración de trabajos, pasos y máquinas

En los resultados, `job_id` y `step` cuentan desde 1: el trabajo 1 es la primera fila del archivo y el paso 1 su primera operación. `machine` conserva la numeración del archivo de la instancia.

## Catálogo de instancias clásicas

El catálogo reúne 242 instancias de la literatura, en las familias FT, LA, ABZ, ORB, SWV, YN, TA y DMU. Se seleccionan por nombre, por ejemplo `ft06`, `la01`, `ta01` o `dmu01`.

Todas tienen al menos 4 trabajos y ninguna tiene rutas reentrantes, así que admiten las cuatro variantes de KM-GA.

## Instancias fuera del catálogo

Una instancia que no está en el catálogo se envía como texto en el mismo formato. No tiene valor de referencia, por lo que su resultado solo informa la brecha contra LB1.

## Requisitos para ejecutar KM-GA

- La instancia debe tener al menos 4 trabajos.
- Las variantes `AGS-ORIG` y `AGS-ORIG-KM` no admiten rutas reentrantes.
- Se ejecuta una corrida a la vez.
