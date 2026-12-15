const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { app, BrowserWindow, ipcMain, Menu } = require('electron');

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
      if (parsed.geminiApiKey && typeof parsed.geminiApiKey === 'string') {
        return parsed.geminiApiKey.trim();
      }
    } catch {
      // Ignorar JSON corrupto
    }
  }

  // 2. Si el instalador NSIS capturó una API key en el directorio de instalación, la importa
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
  fs.writeFileSync(
    configPath,
    JSON.stringify({ geminiApiKey: apiKey.trim() }, null, 2),
    'utf-8',
  );
}

async function bootSharedGateway() {
  const gatewayEntry = path.resolve(__dirname, '../gateway/dist/server.js');
  const staticDir = path.resolve(__dirname, '../web/dist');
  const sampleDirectories = [
    path.resolve(__dirname, '../samples'),
    path.resolve(__dirname, '../data/instances/classical'),
  ];
  const samplesDir =
    sampleDirectories.find((directory) => fs.existsSync(directory)) ??
    sampleDirectories[0];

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

function createChatWindow() {
  windowCounter += 1;
  const currentNum = windowCounter;

  const win = new BrowserWindow({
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
      // Sesión efímera en memoria: al cerrar la ventana se borra todo el estado del navegador
      partition: `ephemeral-window-${currentNum}`,
    },
  });

  win.windowNumber = currentNum;
  win.loadURL(gatewayHandle.url);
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
    buildAppMenu();

    ipcMain.handle('app:getConfig', (event) => {
      const win = BrowserWindow.fromWebContents(event.sender);
      return {
        gatewayUrl: gatewayHandle.url,
        hasApiKey: Boolean(gatewayHandle.runtime.config.defaultApiKey),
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
