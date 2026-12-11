import {
  formatInstanceForPrompt,
  type JsspInstance,
  type KmGaParams,
  type McpStatusResponse,
  type OperatorPreference,
  type RagContextBundle,
} from '@jssp/shared';

/**
 * Prefijo estático de sistema.
 * Se mantiene byte-a-byte idéntico entre turnos para maximizar el aprovechamiento
 * del caché de contexto implícito del proveedor (Gemini Context Caching).
 */
const STATIC_SYSTEM_PREFIX = `Eres un asistente experto en optimización combinatoria y programación de talleres (Job-Shop Scheduling Problem, JSSP) diseñado para orquestar ejecuciones del algoritmo genético con K-Means (KM-GA) y apoyar a operadores en la selección de soluciones.

CONCEPTOS DEL SISTEMA:
1. Instancia JSSP: Problema definido por n trabajos y m máquinas. Cada trabajo es una fila (ID de trabajo = número de fila, 1..n) compuesta por pares (máquina, tiempo de procesamiento) en orden secuencial.
2. Parámetros del KM-GA: Controlan el comportamiento del algoritmo (criterio de parada, porcentaje de población inicial generada con K-Means frente a aleatoria, tamaño de población, mutación, cruce, selección, reemplazo y semilla).
3. Preferencias del operador: Criterios de negocio o prioridad del operador (por ejemplo: que el Trabajo 2 termine primero por mayor ganancia, aunque el Cmax global sea igual).
4. MCP (Model Context Protocol): Conector hacia el servidor externo de Jordan que ejecuta KM-GA y devuelve un conjunto de soluciones.
5. RAG (Retrieval-Augmented Generation): Módulo que recuperará instancias, parámetros, preferencias e histórico de soluciones (actualmente en preparación para la siguiente fase).

REGLAS ESTRICTAS DE RESPUESTA:
- Responde siempre en español claro, técnico y conciso.
- Nunca inventes resultados de ejecuciones de KM-GA ni horarios/Cmax calculados por KM-GA si no fueron devueltos explícitamente por una herramienta MCP en esta conversación.
- Cuando uses datos de la instancia cargada, apóyate estrictamente en las métricas deterministas y secuencias provistas en el bloque de contexto.
- Si el operador describe una preferencia y el servidor MCP aún no está conectado, ayúdale a analizar la instancia cargada y sugiere una configuración concreta de parámetros KM-GA (usando la herramienta de validación/propuesta si conviene) explicando cómo se enviará al MCP en cuanto esté disponible.
- Si el servidor MCP está conectado y expone herramientas para ejecutar KM-GA, utilízalas cuando el usuario pida resolver o reparametrizar, y selecciona/explica la solución que mejor cumpla las preferencias del operador.`;

export interface PromptBuildInput {
  instance?: JsspInstance | null;
  preferences?: OperatorPreference[];
  kmGaParams?: KmGaParams | null;
  mcpStatus: McpStatusResponse;
  ragContext: RagContextBundle;
}

/**
 * Construye el system prompt estructurado en capas de estabilidad decreciente
 * (Estático -> Instancia activa -> Contexto dinámico del turno) para favorecer
 * hits de caché de prefijo en Gemini.
 */
export function buildCacheFriendlySystemPrompt(input: PromptBuildInput): string {
  const sections: string[] = [STATIC_SYSTEM_PREFIX];

  // Capa 2: Instancia JSSP activa (estable durante toda la conversación sobre la misma instancia)
  if (input.instance) {
    sections.push(
      `=== CONTEXTO ESTABLE DE INSTANCIA JSSP ===\n${formatInstanceForPrompt(input.instance)}`,
    );
  } else {
    sections.push(
      '=== CONTEXTO ESTABLE DE INSTANCIA JSSP ===\nNo hay ninguna instancia JSSP cargada todavía. Si el usuario pregunta por una instancia, indícale que puede cargar un archivo (.txt/.jssp) o elegir una instancia de ejemplo desde el panel lateral.',
    );
  }

  // Capa 3: Contexto dinámico (preferencias, parámetros sugeridos, estado MCP y RAG)
  const dynamicLines: string[] = ['=== ESTADO OPERATIVO DEL TURNO ==='];

  if (input.preferences && input.preferences.length > 0) {
    dynamicLines.push('Preferencias activas del operador:');
    for (const pref of input.preferences) {
      const jobTag = pref.priorityJobId ? ` [Trabajo ${pref.priorityJobId}]` : '';
      dynamicLines.push(
        `- (${pref.priority.toUpperCase()})${jobTag} ${pref.description}`,
      );
    }
  } else {
    dynamicLines.push('Preferencias activas del operador: ninguna especificada aún.');
  }

  if (input.kmGaParams && Object.keys(input.kmGaParams).length > 0) {
    dynamicLines.push(
      `Parámetros KM-GA actuales del operador: ${JSON.stringify(input.kmGaParams)}`,
    );
  }

  if (input.mcpStatus.connected) {
    const toolNames = input.mcpStatus.tools.map((t) => t.name).join(', ') || 'ninguna';
    dynamicLines.push(
      `Servidor MCP KM-GA: CONECTADO (${input.mcpStatus.transport} -> ${input.mcpStatus.target}). Herramientas disponibles: ${toolNames}.`,
    );
  } else {
    dynamicLines.push(
      'Servidor MCP KM-GA: DESCONECTADO (Ronda 1 — esperando conexión al servidor MCP de Jordan). Puedes analizar la instancia y preparar/validar parámetros KM-GA, pero no ejecutar el algoritmo todavía.',
    );
  }

  if (input.ragContext.enabled && input.ragContext.snippets.length > 0) {
    dynamicLines.push('Contexto recuperado por RAG:');
    for (const snippet of input.ragContext.snippets) {
      dynamicLines.push(
        `- [${snippet.source}] ${snippet.title} (score=${snippet.score.toFixed(2)}): ${snippet.content}`,
      );
    }
  } else {
    dynamicLines.push(
      'Módulo RAG: en modo stub (Ronda 1, listo para conectar catálogo e histórico en Ronda 2).',
    );
  }

  sections.push(dynamicLines.join('\n'));
  return sections.join('\n\n');
}
