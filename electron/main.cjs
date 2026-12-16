const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, dialog, ipcMain, Menu, protocol, safeStorage } = require('electron');

// Un origen estable permite reabrir el historial aunque el gateway cambie de puerto.
const desktopOrigin = 'jssp://app';
protocol.registerSchemesAsPrivileged([{
  scheme: 'jssp',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);
let gatewayHandle = null;
let windowCounter = 0;

function getUserConfigPath() {
  return path.join(app.getPath('userData'), 'config.json');
}

function readStoredApiKey() {
  // 1. Revisa config.json del perfil del usuario
  const configPath = getUserConfigPath();
  if (fs.existsSync(configPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(configPath, 'utf-8'));
      if (typeof parsed.encryptedGeminiApiKey === 'string' && safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(parsed.encryptedGeminiApiKey, 'base64'));
      }
      if (parsed.geminiApiKey && typeof parsed.geminiApiKey === 'string') {
        return parsed.geminiApiKey.trim();
      }
    } catch {
      // Ignorar JSON corrupto
    }
  }

  // Compatibilidad con las primeras instalaciones que generaban gemini.key.
  const installerKeyPath = path.join(path.dirname(process.execPath), 'gemini.key');
  if (fs.existsSync(installerKeyPath)) {
    try {
      const key = fs.readFileSync(installerKeyPath, 'utf-8').trim();
      if (key) {
        saveStoredApiKey(key);
        return key;
      }
    } catch {
      // Ignorar si no hay permisos de lectura
    }
  }

  return '';
}

function saveStoredApiKey(apiKey) {
  const configPath = getUserConfigPath();
  fs.mkdirSync(path.dirname(configPath), { recursive: true });
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('El sistema no permite guardar la clave de forma cifrada.');
  }
  const encrypted = safeStorage.encryptString(apiKey.trim()).toString('base64');
  fs.writeFileSync(configPath, JSON.stringify({ encryptedGeminiApiKey: encrypted }), 'utf-8');
}

async function bootSharedGateway() {
  const root = app.isPackaged ? path.join(process.resourcesPath, 'runtime') : path.resolve(__dirname, '..');
  const gatewayEntry = path.join(root, 'gateway', 'dist', app.isPackaged ? 'server.mjs' : 'server.js');
  const staticDir = path.join(root, 'web', 'dist');
  const samplesDir = path.join(root, 'data', 'instances', 'classical');
  process.env.KMGA_MCP_SCRIPT ??= path.join(root, 'mcp_server', 'run_server.py');
  process.env.KMGA_CATALOG_DIR ??= samplesDir;
  process.env.KMGA_KNOWLEDGE_DIR ??= path.join(root, 'data', 'knowledge');
  if (app.isPackaged) process.env.KMGA_RUNS_DIR ??= path.join(app.getPath('userData'), 'runs');

  const gatewayMod = await import(pathToFileURL(gatewayEntry).href);
  const storedKey = readStoredApiKey();

  gatewayHandle = await gatewayMod.startGatewayServer({
    port: Number(process.env.GATEWAY_PORT || 0),
    host: '127.0.0.1',
    defaultApiKey: storedKey || undefined,
    staticDir,
    samplesDir,
  });

  return gatewayHandle;
}

function serveDesktopOrigin() {
  protocol.handle('jssp', async (request) => {
    const url = new URL(request.url);
    if (url.host !== 'app' || !gatewayHandle) return new Response(null, { status: 404 });
    const headers = new Headers();
    for (const name of ['Accept', 'Content-Type', 'Authorization', 'x-gemini-api-key']) {
      if (request.headers.has(name)) headers.set(name, request.headers.get(name));
    }
    // El gateway sigue en loopback. El cuerpo de la respuesta puede ser un stream del chat.
    return fetch(gatewayHandle.url + url.pathname + url.search, {
      method: request.method, headers, signal: request.signal, redirect: 'error',
      body: request.body ? await request.arrayBuffer() : undefined,
    });
  });
}

function createChatWindow() {
  windowCounter += 1;
  const currentNum = windowCounter;

  const win = new BrowserWindow({
    show: !app.commandLine.hasSwitch('headless'),
    width: 1280,
    height: 820,
    minWidth: 900,
    minHeight: 620,
    title: `Asistente JSSP · KM-GA (Ventana #${currentNum})`,
    backgroundColor: '#0f172a',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  win.windowNumber = currentNum;
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(desktopOrigin + '/')) event.preventDefault();
  });
  win.loadURL(desktopOrigin + '/');
  return win;
}

function buildAppMenu() {
  const template = [
    {
      label: 'Archivo',
      submenu: [
        {
          label: 'Nueva ventana (mismo Gateway)',
          accelerator: 'CmdOrCtrl+N',
          click: () => createChatWindow(),
        },
        { type: 'separator' },
        { role: 'close', label: 'Cerrar ventana' },
        { role: 'quit', label: 'Salir' },
      ],
    },
    {
      label: 'Edición',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' },
      ],
    },
    {
      label: 'Ver',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// Single-instance lock: al abrir la app varias veces, reutiliza el mismo Gateway Express
// y abre una nueva ventana independiente con su propio contexto en memoria JS.
const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (gatewayHandle) {
      createChatWindow();
    }
  });

  app.whenReady().then(async () => {
    await bootSharedGateway();
    serveDesktopOrigin();
    buildAppMenu();

    ipcMain.handle('app:getConfig', (event) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      return {
        gatewayUrl: desktopOrigin,
        hasApiKey: Boolean(gatewayHandle.runtime.config.defaultApiKey || readStoredApiKey()),
        defaultModel: gatewayHandle.runtime.config.defaultModel,
        windowNumber: win?.windowNumber ?? 1,
      };
    });

    ipcMain.handle('app:saveApiKey', (_event, apiKey) => {
      if (typeof apiKey === 'string' && apiKey.trim()) {
        saveStoredApiKey(apiKey);
        gatewayHandle.runtime.updateRuntimeConfig({ apiKey: apiKey.trim() });
      }
      return { ok: true };
    });

    ipcMain.handle('app:openNewWindow', () => {
      createChatWindow();
    });

    createChatWindow();
  }).catch((error) => {
    dialog.showErrorBox('No se pudo abrir el asistente JSSP', error.message);
    app.quit();
  });

  app.on('window-all-closed', async () => {
    if (gatewayHandle) {
      await gatewayHandle.close();
      gatewayHandle = null;
    }
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
