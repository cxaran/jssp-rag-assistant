// Adaptación del selector de frontend/src/core/chat-shell/composer-commands.ts
// de MediCopilot (f606a55). La paleta solo abre vistas o prepara una propuesta.
export const commands = [
  ['/instancia', 'Buscar una instancia del catálogo'],
  ['/configurar', 'Preparar parámetros de KM-GA'],
  ['/ejecutar', 'Revisar antes de ejecutar'],
  ['/estado', 'Consultar la corrida activa'],
  ['/gantt', 'Abrir el horario por máquina'],
  ['/convergencia', 'Ver el mejor Cmax por generación'],
  ['/comparar', 'Elegir otra corrida de la instancia'],
  ['/similares', 'Consultar instancias de igual tamaño'],
  ['/fuentes', 'Ver la evidencia recuperada'],
  ['/buscar', 'Buscar en la base de conocimiento'],
  ['/exportar', 'Descargar los datos de la vista'],
  ['/preferencias', 'Gestionar preferencias del experimento'],
] as const;
export function parseComposerPalette(input: string) {
  if (!input.startsWith('/')) return null;
  const [token, ...rest] = input.toLowerCase().split(/\s+/);
  return {
    token,
    query: rest.join(' ').trim(),
    matches: commands.filter(([name]) => name.startsWith(token)),
  };
}
