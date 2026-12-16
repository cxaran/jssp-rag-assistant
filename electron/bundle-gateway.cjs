const path = require('node:path');
const { build } = require('esbuild');

// El proceso principal importa un módulo autónomo: una instalación no tiene los
// enlaces de npm a @jssp/shared ni las dependencias elevadas del monorepo.
build({
  absWorkingDir: path.resolve(__dirname, '..'),
  entryPoints: ['gateway/dist/server.js'],
  outfile: 'electron/build/gateway/server.mjs',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  banner: { js: "import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);" },
}).catch(() => { process.exitCode = 1; });
