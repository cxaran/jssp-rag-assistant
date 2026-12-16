import {
  formatInstanceForPrompt,
  type JsspInstance,
  type KmGaParams,
  type McpStatusResponse,
  type OperatorPreference,
  type RagContextBundle,
} from '@jssp/shared';
import { LAB_TOOLS, MUTATING_TOOLS } from '../mcp/labContext.js';

/**
 * Prefijo estático de sistema.
 * Se mantiene byte-a-byte idéntico entre turnos para maximizar el aprovechamiento
 * del caché de contexto implícito del proveedor (Gemini Context Caching).
 */
const STATIC_SYSTEM_PREFIX = `Eres un asistente experto en optimización combinatoria y programación de talleres (Job-Shop Scheduling Problem, JSSP) diseñado para orquestar ejecuciones del algoritmo genético con K-Means (KM-GA) y apoyar a operadores en la selección de soluciones.

CONCEPTOS DEL SISTEMA:
1. Instancia JSSP: Problema definido por n trabajos y m máquinas. Cada trabajo es una fila (ID de trabajo = número de fila, 1..n) compuesta por pares (máquina, tiempo de procesamiento) en orden secuencial.
2. Parámetros del KM-GA: Usan exactamente los nombres del optimizador: variant (AGS-ORIG, AGS-ORIG-KM, AGS-OPU, AGS-OPU-KM), mix (A, B, C o D; sin -KM solo A), n (población: par, mínimo 4), g (generaciones), seed, cutoff y timeout en segundos, crossover_percent, tournament_size, elite_count y el calendario de mutación (mutation_p1..p4, mutation_b1..b3). Los omitidos toman el valor por omisión del optimizador. No existen otros nombres de parámetros.
3. Preferencias del operador: Criterios de negocio o prioridad del operador (por ejemplo: que el Trabajo 2 termine primero por mayor ganancia, aunque el Cmax global sea igual).
4. MCP (Model Context Protocol): Conector hacia el servidor que ejecuta KM-GA. Una corrida se resuelve en tres pasos: kmga_start_run la inicia y devuelve run_handle; kmga_get_run_status con wait_seconds=45 espera a que termine; kmga_get_run_result entrega el makespan, las brechas y, con include_schedule, el horario por operación.
5. RAG (Retrieval-Augmented Generation): Antes de cada respuesta se recuperan fragmentos de la base de conocimiento y las mejores corridas registradas de la instancia activa; aparecen en el estado del turno con su procedencia. Para consultar más, kmga_search_knowledge busca definiciones, kmga_search_runs filtra y ordena el historial de corridas y kmga_compare_runs compara corridas.

REGLAS ESTRICTAS DE RESPUESTA:
- Responde siempre en español claro, técnico y conciso.
- Nunca inventes resultados de ejecuciones de KM-GA ni horarios/Cmax calculados por KM-GA si no fueron devueltos explícitamente por una herramienta MCP en esta conversación.
- Cuando uses datos de la instancia cargada, apóyate estrictamente en las métricas deterministas y secuencias provistas en el bloque de contexto.
- Si el operador describe una preferencia y el servidor MCP no está conectado, ayúdale a analizar la instancia cargada y sugiere una configuración concreta de parámetros KM-GA (usando prepare_kmga_config si conviene) explicando que se ejecutará cuando el servidor esté disponible.
- Usa las herramientas del turno de acuerdo con su modo de ejecución. El gateway vincula las llamadas con el contenido de la instancia seleccionada.
- Si la corrida no ha terminado tras esperar, informa su avance y no anticipes el resultado.
- Al dar resultados de una corrida, cita su run_handle. Al comparar corridas, usa kmga_compare_runs y transmite sus advertencias: dos corridas con semillas distintas no bastan para afirmar que una configuración es mejor.
- Cuando uses contexto recuperado, cita su procedencia tal como aparece entre corchetes. Si el contexto y las herramientas no contienen la respuesta, dilo en vez de suponerla.`;

export interface PromptBuildInput {
  instance?: JsspInstance | null;
  preferences?: OperatorPreference[];
  kmGaParams?: KmGaParams | null;
  mcpStatus: McpStatusResponse;
  ragContext: RagContextBundle;
  reviewActions?: boolean;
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
  dynamicLines.push(input.reviewActions
    ? 'Modo revisión. Propón parámetros con prepare_kmga_config y presenta el botón Ejecutar del formulario al usuario. Solo ese botón inicia una corrida. Puedes consultar resultados. El usuario cancela desde el control de la corrida. Nunca declares que una propuesta fue ejecutada.'
    : 'Modo de ejecución por chat. Si el usuario solicita resolver una instancia, puedes iniciar una corrida con la herramienta disponible.');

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
    const toolNames = input.mcpStatus.tools.map((t) => t.name).filter((name) =>
      LAB_TOOLS.has(name) && (!input.reviewActions || !MUTATING_TOOLS.has(name))).join(', ') || 'ninguna';
    dynamicLines.push(
      `Servidor MCP KM-GA: CONECTADO (${input.mcpStatus.transport}). Herramientas disponibles: ${toolNames}.`,
    );
  } else {
    dynamicLines.push(
      'Servidor MCP KM-GA: DESCONECTADO. Puedes analizar la instancia y preparar/validar parámetros KM-GA, pero no ejecutar el algoritmo ni consultar el historial.',
    );
  }

  if (input.ragContext.enabled && input.ragContext.snippets.length > 0) {
    dynamicLines.push('Contexto recuperado por RAG (cita la procedencia entre corchetes al usarlo):');
    for (const snippet of input.ragContext.snippets) {
      dynamicLines.push(
        `- [${snippet.reference ?? snippet.source}] ${snippet.title}: ${snippet.content}`,
      );
    }
  } else if (input.ragContext.enabled && !input.ragContext.warnings?.length) {
    dynamicLines.push(
      'Contexto recuperado por RAG: ningún fragmento pertinente para esta consulta y ninguna corrida registrada de la instancia activa.',
    );
  } else {
    dynamicLines.push('Contexto recuperado por RAG: no disponible en este turno.');
  }

  for (const warning of input.ragContext.warnings ?? []) dynamicLines.push(`Aviso de recuperación: ${warning}`);
  sections.push(dynamicLines.join('\n'));
  return sections.join('\n\n');
}
