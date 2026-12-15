# Base de conocimiento

Documentos que el asistente recupera antes de preparar una corrida o de explicar un resultado (RAG de entrada). El servidor MCP los indexa por sección y los entrega con la herramienta `kmga_search_knowledge`, indicando el archivo y el encabezado de cada fragmento.

| Documento | Contenido |
| --- | --- |
| [parametros-kmga.md](parametros-kmga.md) | Variantes, mezclas, perfiles de K-Means, reglas de prioridad y parámetros admitidos con sus valores por omisión. |
| [indicadores.md](indicadores.md) | Makespan, cota LB1, brechas, estados, factibilidad y criterios de comparación. |
| [instancias.md](instancias.md) | Formato de archivo, numeración, catálogo y requisitos de ejecución. |

## Cómo agregar documentos

- Un archivo Markdown por tema, dentro de esta carpeta o de una subcarpeta.
- Un encabezado `#` con el título del documento y un encabezado `##` por cada sección. Cada sección es un fragmento recuperable, así que debe entenderse por sí sola.
- Secciones cortas: el servidor recorta los fragmentos a 1600 caracteres.
- Indicar la fuente de lo que se afirma.

El servidor detecta los cambios sin reiniciarse. Este archivo `README.md` no se indexa.

## Pendiente

Todavía no hay documentos con reglas de operación ni con preferencias del operador. Cuando se definan, se agregan aquí como archivos nuevos.
