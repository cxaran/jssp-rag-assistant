const path = require('node:path');
const catalog = require('../data/instances/classical/classical.json');

module.exports = {
  appId: 'mx.residencias.jssp-kmga-assistant',
  productName: 'JSSP KM-GA Assistant',
  directories: { output: '../release' },
  electronVersion: require('electron/package.json').version,
  // Usa el Electron de npm en builds Windows x64 locales, también sin conexión.
  ...(process.platform === 'win32' && process.arch === 'x64' && {
    electronDist: path.dirname(require('electron')),
  }),
  files: ['main.cjs', 'preload.cjs'],
  extraResources: [
    { from: 'build/gateway', to: 'runtime/gateway/dist', filter: ['server.mjs'] },
    { from: '../web/dist', to: 'runtime/web/dist', filter: ['index.html', 'assets/**/*.{js,css,woff,woff2,ttf,svg,png,webp}'] },
    { from: '../mcp_server', to: 'runtime/mcp_server', filter: [
      'run_server.py', 'requirements.txt',
      ...['__init__', 'catalog', 'knowledge', 'runs', 'server', 'settings', 'store'].map(name => `kmga_mcp/${name}.py`),
    ] },
    { from: '../data/instances/classical', to: 'runtime/data/instances/classical',
      filter: ['classical.json', 'manifest.json', 'LICENSE', 'README.md', 'FUENTES.md', ...catalog.map(entry => entry.path)] },
    { from: '../data/knowledge', to: 'runtime/data/knowledge',
      filter: ['README.md', 'parametros-kmga.md', 'instancias.md', 'indicadores.md'] },
  ],
  win: { target: [{ target: 'nsis', arch: ['x64'] }] },
  nsis: { oneClick: false, allowToChangeInstallationDirectory: true },
};
