# Aplicación de escritorio para Windows x64

El escritorio sirve la interfaz web y el gateway desde el equipo del usuario. El paquete incluye el servidor MCP, las instancias del catálogo clásico y los documentos de conocimiento que consulta el asistente.

## Compilar

Desde la raíz del repositorio, con las dependencias del monorepo disponibles:

```powershell
npm run dev:electron
npm run dist:win
```

El primer comando abre la aplicación en desarrollo. El segundo genera el instalador NSIS en `release/`. Para comprobar la distribución directamente desde su carpeta, usa `npm run build` y después `npm run pack:win -w electron`.

## Conectar el laboratorio

La conexión local usa el lanzador de Python de Windows (`py -3.11`). Ese intérprete debe disponer de las dependencias del laboratorio, del paquete MCP indicado en [requirements.txt](../mcp_server/requirements.txt) y de acceso a una copia del laboratorio con el ejecutable del optimizador compilado.

Configura `KMGA_LAB_ROOT` con la ruta de esa copia antes de iniciar la aplicación. La conexión MCP local inicia el servidor incluido en la distribución y utiliza el catálogo y los documentos empacados. Para señalar otro ejecutable del laboratorio se puede definir `KMGA_EXECUTABLE`.

Las corridas y su índice SQLite se escriben en la subcarpeta `runs` del perfil Electron. Para seleccionar otro almacenamiento define `KMGA_RUNS_DIR`. Las ventanas comparten el historial local del mismo perfil. La clave de Gemini se introduce desde la aplicación y se cifra con el almacén seguro de Windows al guardarla.
