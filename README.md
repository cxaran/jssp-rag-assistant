# JSSP RAG Assistant

Asistente para configurar ejecuciones de KM-GA y consultar sus resultados en el *Job Shop Scheduling Problem* (JSSP). Antes de la optimización, la generación aumentada por recuperación (RAG) permite preparar una corrida a partir de la instancia y de la experiencia disponible. Después, permite consultar los horarios obtenidos, explicar sus diferencias y recuperar esa experiencia en ejecuciones futuras.

**Estado del proyecto.** Este repositorio documenta el diseño. El motor KM-GA y el prototipo de consulta documental Focus existen por separado. Su integración, el servidor MCP y la base de soluciones están pendientes.

**Instancias disponibles.** El repositorio incluye [242 instancias clásicas de JSSP](data/instances/classical/README.md) para el RAG de entrada y los experimentos con KM-GA. El [catálogo](data/instances/classical/classical.json) permite localizar cada instancia por nombre y consultar sus dimensiones y valores de referencia.

## Prototipo ejecutable

La rama incluye una primera aplicación web y de escritorio para conversar con Gemini, cargar instancias JSSP y preparar parámetros KM-GA. El chat conserva el contexto en memoria del navegador; el gateway es sin estado. Las instancias se leen desde `data/instances/classical/`, sin duplicar el catálogo.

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

**Estado de integración:** El conector MCP está preparado, pero requiere el servidor KM-GA para ejecutar el optimizador. RAG permanece en modo *stub*; la aplicación todavía no guarda ni recupera el historial de soluciones.

## Objetivos

**Objetivo general.** Integrar un modelo de lenguaje (LLM), recuperación de conocimiento y un algoritmo genético inicializado con K-Means (KM-GA) para generar, comparar y explicar horarios JSSP reproducibles.

- Recuperar la instancia, las restricciones, las preferencias declaradas y configuraciones anteriores pertinentes para la solicitud del usuario.
- Ejecutar KM-GA a través del *Model Context Protocol* (MCP) y verificar la factibilidad del horario generado.
- Conservar cada solución con sus indicadores y procedencia para responder preguntas en lenguaje natural con evidencia.
- Evaluar experimentalmente si reutilizar el historial para configurar nuevas corridas mejora la calidad, la convergencia o el tiempo de cómputo.

## Arquitectura

```mermaid
flowchart TD
    U["Usuario"] <--> L["LLM"]
    L -->|"Preparar una ejecución"| E["RAG de entrada"]
    C["Instancias, reglas y preferencias"] --> E
    E -->|"Datos y configuración propuesta con fuentes"| L
    L <-->|"Solicitud de ejecución y estado de la corrida"| M["Servidor MCP"]
    M --> K["Motor KM-GA"]
    K --> V["Validación del horario y cálculo de indicadores"]
    V --> B[("Base de soluciones")]
    L -->|"Consultar o comparar horarios"| S["RAG de salida"]
    B --> S
    S -->|"Resultados y referencias de las corridas"| L
    B -.->|"Antecedentes para futuras ejecuciones"| E
```

| Componente | Responsabilidad |
| --- | --- |
| LLM | Interpreta la solicitud, coordina las consultas y la ejecución y explica los resultados en el lenguaje del usuario. |
| RAG de entrada | Recupera la instancia y su versión, reglas, parámetros admitidos, preferencias aplicables y antecedentes relevantes. Distingue lo que el usuario exige de lo que sugiere el historial. |
| Servidor MCP | Expone el optimizador como herramienta. Recibe el identificador de instancia, la variante, los parámetros y la semilla. Valida la solicitud y devuelve el identificador de corrida y su estado, o la causa del error. |
| KM-GA | Agrupa trabajos por sus perfiles de carga, utiliza los grupos y reglas de prioridad para inicializar la población y evoluciona los candidatos. Su decodificador produce los intervalos de ejecución de cada operación. |
| Base de soluciones | Conserva entradas, horarios, indicadores, resultados de validación y referencias a los archivos de cada corrida. |
| RAG de salida | Localiza soluciones comparables, recupera sus valores registrados y explica las diferencias citando las corridas y los archivos que las respaldan. Si falta evidencia, lo indica. |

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

```text
src/
  assistant/         Coordinación del LLM y consultas del usuario
  rag/input/         Recuperación de conocimiento para preparar corridas
  rag/output/        Recuperación y comparación de soluciones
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
