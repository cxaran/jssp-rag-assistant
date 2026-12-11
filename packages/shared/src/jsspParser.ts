import type {
  JsspInstance,
  JsspJob,
  JsspOperation,
  JsspParseResult,
} from './types.js';

/**
 * Parsea una instancia clásica de Job-Shop Scheduling Problem (JSSP).
 *
 * Formato esperado:
 * - Primera línea efectiva: `n m` (n trabajos, m máquinas).
 * - Siguientes `n` líneas: una fila por trabajo con pares `máquina tiempo`.
 * - El identificador del trabajo corresponde al número de fila (1..n).
 * - Se ignoran líneas vacías y comentarios iniciados con `#` o `//`.
 */
export function parseJsspInstance(
  rawText: string,
  name = 'instancia-sin-nombre.txt',
): JsspParseResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!rawText || !rawText.trim()) {
    return {
      ok: false,
      errors: ['El contenido de la instancia está vacío.'],
      warnings,
    };
  }

  const lines = rawText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#') && !line.startsWith('//'));

  if (lines.length < 2) {
    return {
      ok: false,
      errors: [
        'Se requieren al menos 2 líneas válidas: cabecera `n m` y las filas de trabajos.',
      ],
      warnings,
    };
  }

  const headerTokens = lines[0].split(/\s+/);
  if (headerTokens.length < 2) {
    return {
      ok: false,
      errors: [
        `La primera línea debe contener "n m" (trabajos y máquinas). Se recibió: "${lines[0]}".`,
      ],
      warnings,
    };
  }

  const numJobs = Number(headerTokens[0]);
  const numMachines = Number(headerTokens[1]);

  if (!Number.isInteger(numJobs) || numJobs <= 0) {
    errors.push(`Número de trabajos inválido en cabecera: "${headerTokens[0]}".`);
  }
  if (!Number.isInteger(numMachines) || numMachines <= 0) {
    errors.push(`Número de máquinas inválido en cabecera: "${headerTokens[1]}".`);
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }

  const jobLines = lines.slice(1);
  if (jobLines.length < numJobs) {
    return {
      ok: false,
      errors: [
        `La cabecera declara ${numJobs} trabajos, pero solo se encontraron ${jobLines.length} filas de trabajos.`,
      ],
      warnings,
    };
  }

  if (jobLines.length > numJobs) {
    warnings.push(
      `Se encontraron ${jobLines.length} filas después de la cabecera; solo se procesaron las primeras ${numJobs}.`,
    );
  }

  const jobs: JsspJob[] = [];
  const allMachines = new Set<number>();

  for (let i = 0; i < numJobs; i++) {
    const rowTokens = jobLines[i].split(/\s+/);
    const jobId = i + 1;

    if (rowTokens.length === 0 || rowTokens.length % 2 !== 0) {
      errors.push(
        `Trabajo ${jobId} (fila ${i + 2}): debe tener un número par de valores (pares máquina tiempo), pero tiene ${rowTokens.length}.`,
      );
      continue;
    }

    const operations: JsspOperation[] = [];
    let totalDuration = 0;

    for (let j = 0; j < rowTokens.length; j += 2) {
      const machine = Number(rowTokens[j]);
      const duration = Number(rowTokens[j + 1]);

      if (!Number.isInteger(machine) || machine < 0) {
        errors.push(
          `Trabajo ${jobId}, operación ${j / 2 + 1}: máquina inválida "${rowTokens[j]}".`,
        );
        continue;
      }
      if (!Number.isFinite(duration) || duration < 0) {
        errors.push(
          `Trabajo ${jobId}, operación ${j / 2 + 1}: tiempo inválido "${rowTokens[j + 1]}".`,
        );
        continue;
      }

      allMachines.add(machine);
      totalDuration += duration;
      operations.push({
        step: j / 2 + 1,
        machine,
        duration,
      });
    }

    if (operations.length !== numMachines) {
      warnings.push(
        `Trabajo ${jobId} tiene ${operations.length} operaciones (la cabecera declara ${numMachines} máquinas).`,
      );
    }

    jobs.push({
      id: jobId,
      index: i,
      label: `Trabajo ${jobId}`,
      operations,
      totalDuration,
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors, warnings };
  }

  const minMachine = Math.min(...allMachines);
  const maxMachine = Math.max(...allMachines);
  let machineIndexBase: 0 | 1 = 0;

  if (minMachine === 1 && maxMachine === numMachines) {
    machineIndexBase = 1;
  } else if (minMachine === 0 && maxMachine < numMachines) {
    machineIndexBase = 0;
  } else if (maxMachine >= numMachines) {
    warnings.push(
      `Se detectaron índices de máquina fuera de rango esperado [0..${numMachines - 1}] (min=${minMachine}, max=${maxMachine}).`,
    );
  }

  const machineLoads: Record<number, number> = {};
  let totalOperations = 0;
  let totalProcessingTime = 0;
  let minJobDuration = Number.POSITIVE_INFINITY;
  let maxJobDuration = 0;

  for (const job of jobs) {
    totalOperations += job.operations.length;
    totalProcessingTime += job.totalDuration;
    if (job.totalDuration < minJobDuration) minJobDuration = job.totalDuration;
    if (job.totalDuration > maxJobDuration) maxJobDuration = job.totalDuration;

    for (const op of job.operations) {
      machineLoads[op.machine] = (machineLoads[op.machine] ?? 0) + op.duration;
    }
  }

  const maxMachineLoad = Math.max(0, ...Object.values(machineLoads));
  const trivialLowerBound = Math.max(maxJobDuration, maxMachineLoad);

  const canonicalRows = [
    `${numJobs} ${numMachines}`,
    ...jobs.map((job) =>
      job.operations.map((op) => `${op.machine} ${op.duration}`).join(' '),
    ),
  ];

  const instance: JsspInstance = {
    name,
    numJobs,
    numMachines,
    machineIndexBase,
    jobs,
    metrics: {
      totalOperations,
      totalProcessingTime,
      minJobDuration: Number.isFinite(minJobDuration) ? minJobDuration : 0,
      maxJobDuration,
      maxMachineLoad,
      trivialLowerBound,
      machineLoads,
    },
    rawCanonical: canonicalRows.join('\n'),
  };

  return {
    ok: true,
    instance,
    errors,
    warnings,
  };
}

/**
 * Serializa de forma determinista y compacta la instancia para el prefijo del prompt
 * (diseñado para maximizar hits de Context Caching en el proveedor LLM).
 */
export function formatInstanceForPrompt(instance: JsspInstance): string {
  const machineSummary = Object.entries(instance.metrics.machineLoads)
    .sort(([a], [b]) => Number(a) - Number(b))
    .map(([m, load]) => `M${m}:${load}`)
    .join(', ');

  const lines: string[] = [
    `Instancia JSSP activa: ${instance.name}`,
    `Dimensiones: ${instance.numJobs} trabajos x ${instance.numMachines} máquinas (base de máquina: ${instance.machineIndexBase})`,
    `Métricas deterministas:`,
    `- Total operaciones: ${instance.metrics.totalOperations}`,
    `- Tiempo total de proceso: ${instance.metrics.totalProcessingTime}`,
    `- Duración mínima / máxima de un trabajo: ${instance.metrics.minJobDuration} / ${instance.metrics.maxJobDuration}`,
    `- Carga máxima en una máquina: ${instance.metrics.maxMachineLoad}`,
    `- Cota inferior trivial de Cmax: ${instance.metrics.trivialLowerBound}`,
    `- Carga por máquina: ${machineSummary}`,
    `Definición de trabajos (ID de trabajo = número de fila 1..${instance.numJobs}; formato M<máquina>(<tiempo>)):`,
  ];

  for (const job of instance.jobs) {
    const seq = job.operations
      .map((op) => `M${op.machine}(${op.duration})`)
      .join(' -> ');
    lines.push(`Trabajo ${job.id} [total=${job.totalDuration}]: ${seq}`);
  }

  return lines.join('\n');
}
