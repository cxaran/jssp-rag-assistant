# JSSP Lab · JSSP RAG Assistant

Aplicación web y de escritorio para investigar el *Job Shop Scheduling Problem*. La conversación reúne la instancia, las preferencias, la propuesta de KM-GA, el horario validado y las fuentes recuperadas por RAG. El catálogo incluye [242 instancias clásicas](data/instances/classical/README.md). El optimizador se ejecuta en el laboratorio externo `ags-jssp-lab`.

## Inicio rápido

Usa Node.js 20 o posterior y npm 10 o posterior. Para ejecutar el optimizador local, configura Python 3.11, las dependencias y el laboratorio compilado según el [README del servidor MCP](mcp_server/README.md). Indica la ruta del laboratorio en `mcp_server/local.json` o mediante `KMGA_LAB_ROOT`.

Desde la raíz del repositorio ejecuta lo siguiente en PowerShell.

```powershell
npm ci
npm run dev
```

1. Abre [la aplicación web](http://localhost:5173). En el primer inicio queda seleccionada FT06. Puedes buscar otra instancia, abrir **Instancias** para cargar un archivo o crear un hilo en **Nuevo experimento**.
2. Pulsa **Conectar MCP local** para iniciar el servidor incluido. Para usar otro servidor abre **Configuración**. El gateway escucha de forma predeterminada en `127.0.0.1:3001`.
3. Selecciona **Configurar corrida** o escribe `/ejecutar`. Revisa variante, mezcla, población, generaciones, presupuesto y semilla. Solo **Ejecutar corrida** envía el trabajo al optimizador desde esta interfaz. **Cancelar corrida** detiene el trabajo del motor. Detener la respuesta del chat solo interrumpe la generación del modelo.
4. Selecciona operaciones del Gantt, revisa la convergencia o exporta la vista en CSV. Para comparar, crea una segunda corrida de la misma instancia. Por ejemplo, prueba `AGS-OPU-KM` con mezcla D y `AGS-OPU` con mezcla A, conservando la semilla y el presupuesto.
5. Abre **Contexto** para verificar la huella, el identificador de corrida y las fuentes de las cifras. Las referencias del modelo se pueden consultar en cada respuesta, junto con los tokens de entrada, salida y caché informados por el proveedor.

La ejecución, las consultas documentales y el historial de soluciones funcionan sin clave de IA. Para el chat libre introduce tu clave en **Configuración** o configura `GEMINI_API_KEY` en un archivo `.env` local basado en [.env.example](.env.example). El chat envía al proveedor la consulta, el contexto de la instancia, las preferencias y las fuentes recuperadas. La interfaz solicita a Gemini propuestas revisables y conserva el control de ejecución en el formulario.

En escritorio usa `npm run dev:electron`. Para compilar el instalador de Windows x64 usa `npm run dist:win`. Consulta los [requisitos de la distribución](electron/README.md). En la instalación se necesita configurar `KMGA_LAB_ROOT` o conectarse a un servidor MCP externo.

### Comandos del chat

| Comando | Acción |
| --- | --- |
| `/instancia ft06`, `/preferencias` | Buscar una instancia y editar el contexto del experimento. |
| `/configurar`, `/ejecutar`, `/estado` | Revisar parámetros y consultar la ejecución. |
| `/gantt`, `/convergencia`, `/comparar`, `/exportar` | Explorar y exportar horarios y métricas. |
| `/buscar mezcla D`, `/fuentes` | Buscar en la base documental e inspeccionar evidencia. |
| `/similares` | Consultar otras instancias de igual número de trabajos y máquinas. Esta coincidencia de dimensiones no implica que los tiempos sean comparables. |

### Persistencia y procedencia

El navegador guarda localmente los últimos 80 mensajes por experimento, la instancia normalizada, sus preferencias y los identificadores de corrida. Los hilos se separan por experimento. **Quitar experimento** elimina ese registro local y conserva los resultados del servidor. Las vistas del historial muestran hasta 50 corridas factibles recientes. Los archivos de origen de un horario y el índice SQLite se conservan en el servidor MCP. El historial automático y la comparación usan la huella lógica del problema. La búsqueda documental usa BM25 sobre [los documentos Markdown](data/knowledge/README.md).

La interfaz adapta código de [MediCopilot, revisión f606a55](https://github.com/cxaran/medicopilot/tree/f606a55fbb10f75f91418df37640821fb80c7f96/frontend/src), en particular `MessageActions`, `Markdown`, la paleta de comandos, las respuestas sugeridas y los patrones de formularios y gráficos de `GeneratedUi`. Las series proceden de las mejoras registradas por el optimizador y el Gantt usa tiempos numéricos agrupados por máquina.

### Verificación

```powershell
npm run build
npm test
py -3.11 -m pytest -q mcp_server/tests
```

Con el laboratorio configurado, activa también la prueba del flujo de chat y la conexión MCP local.

```powershell
$env:KMGA_E2E = '1'
npm test
```

Las pruebas de integración usan un modelo simulado, el servidor Python y el optimizador real. El comportamiento de Gemini y la mejora experimental por reutilización del historial deben evaluarse por separado.

## Objetivos

**Objetivo general.** Integrar un modelo de lenguaje (LLM), recuperación de conocimiento y un algoritmo genético inicializado con K-Means (KM-GA) para generar, comparar y explicar horarios JSSP reproducibles.

- Recuperar la instancia, las restricciones, las preferencias declaradas y configuraciones anteriores pertinentes para la solicitud del usuario.
- Mantener en el chat el contexto de la instancia y de la corrida para que el usuario pueda hacer preguntas de seguimiento.
- Ejecutar KM-GA a través del *Model Context Protocol* (MCP) y verificar la factibilidad del horario generado.
- Conservar cada solución con sus indicadores y procedencia para responder preguntas en lenguaje natural con evidencia.
- Evaluar experimentalmente si reutilizar el historial para configurar nuevas corridas mejora la calidad, la convergencia o el tiempo de cómputo.

## Arquitectura de la aplicación

La generación aumentada por recuperación (RAG) interviene en dos momentos. Antes de ejecutar KM-GA, el gateway recupera la información necesaria para preparar la corrida. Después, recupera el horario validado y sus indicadores para responder las preguntas del usuario.

```mermaid
flowchart TD
    UI["Electron · frontend web de chat"]
    G["Backend gateway · contexto de sesión, RAG y cliente MCP"]
    IA["Proveedor de IA · LLM y caché de contexto"]
    C[("Catálogo y base documental")]
    M["Servidor MCP del optimizador"]
    K["KM-GA y validador de horarios"]
    B[("Base de soluciones")]
    UI <-->|"Mensajes, instancias, estado y resultados"| G
    G <-->|"Contexto de la consulta y respuesta del LLM"| IA
    C -->|"Recuperación de conocimiento"| M
    G <-->|"Solicitud de ejecución, estado y resultado"| M
    M <-->|"Instancia y parámetros · horario y métricas"| K
    M -->|"Indexa las corridas terminadas"| B
    B -->|"Historial y métricas"| M
```

| Componente | Responsabilidad |
| --- | --- |
| Electron y frontend web | La aplicación de escritorio aloja el chat. La interfaz muestra la instancia activa, la configuración, el estado de la ejecución y el horario con sus indicadores. |
| Backend gateway | Recibe archivos y mensajes, mantiene la relación entre conversación, instancia y corrida, prepara el contexto para el proveedor de IA e invoca al optimizador mediante un cliente MCP. |
| Proveedor de IA | Ejecuta el LLM para interpretar solicitudes y explicar los resultados. Su caché permite reutilizar partes estables del contexto entre llamadas compatibles. |
| RAG de entrada | Recupera la instancia y su versión, reglas, parámetros admitidos, preferencias aplicables y antecedentes relevantes. Distingue lo que el usuario exige de lo que sugiere el historial. |
| Servidor MCP | Expone el optimizador como herramienta. Recibe el identificador de instancia, la variante, los parámetros y la semilla. Valida la solicitud y devuelve el identificador de corrida y su estado, o la causa del error. |
| KM-GA | Agrupa trabajos por sus perfiles de carga, utiliza los grupos y reglas de prioridad para inicializar la población y evoluciona los candidatos. Su decodificador produce los intervalos de ejecución de cada operación. |
| Base de soluciones | Conserva entradas, horarios, indicadores, resultados de validación y referencias a los archivos de cada corrida. |
| RAG de salida | Localiza soluciones comparables, recupera sus valores registrados y explica las diferencias citando las corridas y los archivos que las respaldan. Si falta evidencia, lo indica. |

### Contexto del chat y caché del proveedor

El gateway vincula los mensajes con la instancia, su versión y la corrida seleccionada. Para cada llamada combina la pregunta actual con la evidencia recuperada. El proveedor de IA puede reutilizar en caché el contenido estable, por ejemplo, las instrucciones del asistente y las definiciones de los indicadores. Al cambiar de instancia o de corrida, el gateway recupera la evidencia correspondiente. Si la caché ha caducado, puede reconstruir el contexto a partir de la sesión y los datos guardados.

### De la instancia al resultado

1. **Recibir la instancia.** El usuario adjunta un archivo o selecciona una instancia como `ft06`. El gateway comprueba que puede interpretar las rutas y duraciones e identifica la versión que se usará.
2. **Preparar la corrida.** El gateway combina las preferencias del experimento con las secciones documentales y los antecedentes recuperados. El chat muestra la configuración que se enviará, incluida la semilla.
3. **Ejecutar mediante MCP.** El cliente MCP del gateway envía al servidor del optimizador la referencia de la instancia y los parámetros. El servidor invoca KM-GA y devuelve el identificador de corrida. Mientras se procesa, el chat puede mostrar su estado.
4. **Devolver el resultado.** Al finalizar, el gateway recibe por MCP el horario por operación, el resultado de la validación, el *makespan* y el tiempo de cómputo. El servidor MCP guarda la corrida y la interfaz muestra los resultados. Si la ejecución falla, muestra el estado y la causa disponible.
5. **Consultar en el mismo chat.** Ante «¿En qué máquina termina el último trabajo?», el RAG de salida recupera las operaciones de esa corrida. El LLM explica la respuesta con la máquina, el tiempo de finalización y la referencia al horario.

## Qué se guarda por solución

En JSSP, cada trabajo recorre una secuencia ordenada de operaciones. Cada operación requiere una máquina durante un tiempo determinado. En el caso base se busca minimizar el *makespan* (`Cmax`), el instante en que termina el último trabajo.

| Registro | Contenido |
| --- | --- |
| Identidad y procedencia | Identificadores de solución, corrida e instancia, versión de los datos y del optimizador, y archivos de origen. |
| Condiciones de ejecución | Rutas y duraciones, restricciones del problema, objetivo, variante de KM-GA, perfil de K-Means, regla de prioridad, parámetros, presupuesto y semilla. |
| Horario y factibilidad | Trabajo, operación, máquina, inicio y fin. El validador comprueba duraciones, precedencias y ausencia de solapamientos en cada máquina. |
| Desempeño | Valor y unidad de cada objetivo, tiempo de cómputo e indicadores de calidad disponibles. Por ejemplo, brecha respecto de una cota identificada o evolución de `Cmax` por generación. |

## Cómo se consulta el historial

- **«Recupera los horarios factibles con menor makespan para esta instancia de 30 trabajos».** El sistema filtra por instancia, versión y factibilidad, ordena por el valor numérico de `Cmax` y devuelve las corridas de origen.
- **«Compara la solución actual con la anterior».** Si ambas corresponden a la misma versión de la instancia y comparten restricciones y unidades, el sistema calcula la diferencia a partir de sus indicadores. Por ejemplo, pasar de 120 a 114 minutos reduce el *makespan* en 6 minutos. Estas cifras son ilustrativas.
- **«¿Qué parámetros han dado mejores resultados en instancias similares?»** El sistema presenta configuraciones observadas junto con el tamaño de las instancias, el presupuesto y las semillas. Esto permite elegir una configuración candidata y probarla.

Una consulta sobre consumo de combustible en una aplicación ferroviaria requeriría una definición de consumo y mediciones o estimaciones registradas. El horario y su *makespan*, por sí solos, son insuficientes para responderla.

## Retroalimentación y evaluación

Una solución validada pasa a ser conocimiento de entrada para la siguiente solicitud. Por ejemplo, el sistema puede recuperar corridas con una distribución de carga similar y proponer el perfil de K-Means y la regla de prioridad que allí funcionaron mejor. Como ampliación experimental se propone vincular cada nueva configuración directamente con las referencias del historial que motivaron su elección. Así se acumula experiencia sin reentrenar el LLM.

**Hipótesis de investigación.** Usar soluciones históricas para configurar KM-GA podría mejorar su desempeño en instancias nuevas. Para contrastarlo, se propone comparar una **configuración base sin historial** con una **configuración seleccionada con apoyo del historial**, manteniendo las mismas instancias de prueba, semillas, restricciones y presupuesto. El historial se fija antes de la evaluación y excluye las corridas de prueba.

Las medidas principales son el `Cmax` factible alcanzado con igual presupuesto, el tiempo hasta alcanzar una calidad de referencia y el tiempo total, incluida la recuperación. Por separado se comprueba si las explicaciones reproducen los valores almacenados y citan la corrida correcta. La mejora del optimizador queda como hipótesis hasta contar con resultados experimentales.

## Estructura del repositorio

```text
electron/            Aplicación de escritorio y empaquetado
web/src/lab/         Experimentos, formularios, contexto y visualizaciones
web/src/components/  Herramientas del chat, preferencias, archivos y configuración
gateway/src/         API Express, conexión con Gemini, RAG y cliente MCP
packages/shared/     Tipos, lector de instancias y validación de parámetros
mcp_server/          Adaptador Python del optimizador y base de soluciones
data/instances/      Catálogo de instancias JSSP
data/knowledge/      Documentación recuperable por sección
data/runs/           Resultados locales al usar la configuración predeterminada
```

## Licencia

El proyecto se distribuye bajo la [licencia MIT](LICENSE).
