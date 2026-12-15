# JSSP RAG Assistant

Aplicación de escritorio propuesta para resolver instancias del *Job Shop Scheduling Problem* (JSSP) y consultar los resultados en un chat web integrado en Electron. Desde el chat, el usuario puede seleccionar una instancia del catálogo o cargar un archivo, pedir que se ejecute KM-GA y consultar el horario obtenido. El backend actúa como *gateway* entre el chat, el proveedor de IA y el optimizador.

**Estado del proyecto.** Este repositorio contiene el diseño, las instancias clásicas, un prototipo ejecutable del chat con su gateway y el [servidor MCP de KM-GA](mcp_server/README.md). El motor KM-GA y el prototipo de consulta documental Focus existen por separado. El gateway se conecta al servidor MCP, lanza corridas, las registra en una base de soluciones y recupera conocimiento e historial antes de cada respuesta. El flujo completo del chat está probado con un modelo simulado; falta probarlo con el proveedor real y evaluar la retroalimentación con historial.

**Instancias disponibles.** El repositorio incluye [242 instancias clásicas de JSSP](data/instances/classical/README.md) para el RAG de entrada y los experimentos con KM-GA. El [catálogo](data/instances/classical/classical.json) permite localizar cada instancia por nombre y consultar sus dimensiones y valores de referencia.

## Prototipo ejecutable

El repositorio incluye una primera aplicación web y de escritorio para conversar con Gemini, cargar instancias JSSP y preparar parámetros KM-GA. El chat conserva el contexto en memoria del navegador; el gateway es sin estado y las corridas se guardan en el servidor MCP. Las instancias se leen desde `data/instances/classical/`, sin duplicar el catálogo.

### Requisitos y ejecución

- Node.js 20 o posterior y npm 10 o posterior.
- Una clave `GEMINI_API_KEY` de [Google AI Studio](https://aistudio.google.com/app/apikey) para usar el chat.

```powershell
npm install
Copy-Item .env.example .env
```

Edita `.env` y añade tu clave Gemini; no compartas ni subas ese archivo. Después, ejecuta:

```powershell
npm run dev
```

Abre `http://localhost:5173`. El gateway escucha en `http://127.0.0.1:3001`. Para verificar compilación y pruebas:

```powershell
npm run build
npm test
```

También se puede abrir la aplicación de escritorio en desarrollo con `npm run dev:electron` y generar el instalador Windows con `npm run dist:win`.

**Estado de integración:** El gateway se conecta al servidor de KM-GA de [`mcp_server/`](mcp_server/README.md) y ofrece sus herramientas al modelo. El gateway y el servidor usan los mismos nombres de parámetros. El servidor registra cada corrida en la base de soluciones y mantiene la [base de conocimiento](data/knowledge/README.md); antes de cada respuesta, el gateway recupera de ahí los fragmentos pertinentes y las mejores corridas de la instancia activa. Falta probar el chat con Gemini real, y la base de conocimiento aún no tiene reglas de operación ni preferencias del operador.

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
    C[("Catálogo de instancias, reglas y preferencias")]
    M["Servidor MCP del optimizador"]
    K["KM-GA y validador de horarios"]
    B[("Base de soluciones")]
    UI <-->|"Mensajes, instancias, estado y resultados"| G
    G <-->|"Contexto de la consulta y respuesta del LLM"| IA
    C -->|"RAG de entrada"| G
    G <-->|"Solicitud de ejecución, estado y resultado"| M
    M <-->|"Instancia y parámetros · horario y métricas"| K
    G -->|"Registra la corrida validada"| B
    B -->|"RAG de salida e historial para nuevas corridas"| G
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
2. **Preparar la corrida.** El RAG de entrada recupera las reglas, preferencias y antecedentes aplicables. El chat muestra la configuración que se enviará, incluida la semilla.
3. **Ejecutar mediante MCP.** El cliente MCP del gateway envía al servidor del optimizador la referencia de la instancia y los parámetros. El servidor invoca KM-GA y devuelve el identificador de corrida. Mientras se procesa, el chat puede mostrar su estado.
4. **Devolver el resultado.** Al finalizar, el gateway recibe por MCP el horario por operación, el resultado de la validación, el *makespan* y el tiempo de cómputo. Guarda la corrida y presenta esos datos en Electron. Si la ejecución falla, muestra el estado y la causa disponible.
5. **Consultar en el mismo chat.** Ante «¿En qué máquina termina el último trabajo?», el RAG de salida recupera las operaciones de esa corrida. El LLM explica la respuesta con la máquina, el tiempo de finalización y la referencia al horario.

## Qué se guarda por solución

En JSSP, cada trabajo recorre una secuencia ordenada de operaciones. Cada operación requiere una máquina durante un tiempo determinado. En el caso base se busca minimizar el *makespan* (`Cmax`), el instante en que termina el último trabajo.

| Registro | Contenido |
| --- | --- |
| Identidad y procedencia | Identificadores de solución, corrida e instancia, versión de los datos y del optimizador, y archivos de origen. |
| Condiciones de ejecución | Rutas y duraciones, restricciones, preferencias declaradas, objetivo, variante de KM-GA, perfil de K-Means, regla de prioridad, parámetros, presupuesto y semilla. |
| Horario y factibilidad | Trabajo, operación, máquina, inicio y fin. El validador comprueba duraciones, precedencias y ausencia de solapamientos en cada máquina. |
| Desempeño | Valor y unidad de cada objetivo, tiempo de cómputo e indicadores de calidad disponibles. Por ejemplo, brecha respecto de una cota identificada o evolución de `Cmax` por generación. |

## Cómo se consulta el historial

- **«Recupera los horarios factibles con menor makespan para esta instancia de 30 trabajos».** El sistema filtra por instancia, versión y factibilidad, ordena por el valor numérico de `Cmax` y devuelve las corridas de origen.
- **«Compara la solución actual con la anterior».** Si ambas corresponden a la misma versión de la instancia y comparten restricciones y unidades, el sistema calcula la diferencia a partir de sus indicadores. Por ejemplo, pasar de 120 a 114 minutos reduce el *makespan* en 6 minutos. Estas cifras son ilustrativas.
- **«¿Qué parámetros han dado mejores resultados en instancias similares?»** El sistema presenta configuraciones observadas junto con el tamaño de las instancias, el presupuesto y las semillas. Esto permite elegir una configuración candidata y probarla.

Una consulta sobre consumo de combustible en una aplicación ferroviaria requeriría una definición de consumo y mediciones o estimaciones registradas. El horario y su *makespan*, por sí solos, son insuficientes para responderla.

## Retroalimentación y evaluación

Una solución validada pasa a ser conocimiento de entrada para la siguiente solicitud. Por ejemplo, el sistema puede recuperar corridas con una distribución de carga similar y proponer el perfil de K-Means y la regla de prioridad que allí funcionaron mejor. La nueva corrida conserva tanto las referencias consultadas como la configuración finalmente utilizada. Así se acumula experiencia sin reentrenar el LLM.

**Hipótesis de investigación.** Usar soluciones históricas para configurar KM-GA podría mejorar su desempeño en instancias nuevas. Para contrastarlo, se propone comparar una **configuración base sin historial** con una **configuración seleccionada con apoyo del historial**, manteniendo las mismas instancias de prueba, semillas, restricciones y presupuesto. El historial se fija antes de la evaluación y excluye las corridas de prueba.

Las medidas principales son el `Cmax` factible alcanzado con igual presupuesto, el tiempo hasta alcanzar una calidad de referencia y el tiempo total, incluida la recuperación. Por separado se comprueba si las explicaciones reproducen los valores almacenados y citan la corrida correcta. La mejora del optimizador queda como hipótesis hasta contar con resultados experimentales.

## Estructura propuesta del repositorio

El código actual todavía no sigue esta estructura: el prototipo está en `electron/`, `web/`, `gateway/` y `packages/shared/`, y el servidor MCP en `mcp_server/`.

```text
src/
  desktop/           Aplicación Electron que aloja la interfaz web
  web/               Chat, carga de instancias y presentación de resultados
  gateway/           Backend que coordina la sesión y la ejecución
    assistant/       Contexto del chat, llamadas al proveedor y uso de caché
    rag/input/       Recuperación de conocimiento para preparar corridas
    rag/output/      Recuperación y comparación de soluciones
    mcp_client/      Envío de instancias y consulta del estado y los resultados
  mcp_server/        Herramientas para invocar KM-GA y consultar su estado
  optimizer/         Adaptador al motor existente y validación de resultados
  solutions/         Lectura y escritura del registro de soluciones
data/
  instances/         Instancias JSSP y sus versiones
  knowledge/         Reglas, definiciones de indicadores y documentación
  runs/              Horarios, configuraciones y métricas por corrida
experiments/         Comparación de ejecuciones con y sin historial
tests/               Pruebas de factibilidad, recuperación e integración
```

## Licencia

El proyecto se distribuye bajo la [licencia MIT](LICENSE).
