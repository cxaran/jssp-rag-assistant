import { startGatewayServer } from './server.js';

startGatewayServer()
  .then(({ url, runtime }) => {
    console.log(`[Gateway] Escuchando en ${url}`);
    console.log(
      `[Gateway] Modelo Gemini por defecto: ${runtime.config.defaultModel}`,
    );
    console.log(
      `[Gateway] GEMINI_API_KEY cargada: ${runtime.config.defaultApiKey ? 'Sí' : 'No (se solicitará en la interfaz)'}`,
    );
    console.log(
      `[Gateway] MCP: ${runtime.mcpManager.getStatus().connected ? 'Conectado' : 'Desconectado (listo para conectar)'}`,
    );
  })
  .catch((err) => {
    console.error('[Gateway] Error al iniciar:', err);
    process.exit(1);
  });
