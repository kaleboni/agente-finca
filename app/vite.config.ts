import react from '@vitejs/plugin-react';
import { eveVite } from 'eve/vite';
import { defineConfig } from 'vite';

// En desarrollo: /eve va al agente (eve dev, puerto 2000); /.well-known/workflow no: son llamadas internas de eve.
// /api va al MCP (puerto 3100) sin el prefijo.
// Al construir para Vercel, eveVite() agrega el agente (../agente) como servicio del mismo proyecto en /eve/v1/*.
// Solo al construir: en desarrollo y en las pruebas los tres servicios siguen corriendo aparte, como siempre.
// Vercel pone VERCEL=1 al construir (la app no trae los tipos de Node, por eso se lee así).
const enVercel = Boolean((globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.VERCEL);

export default defineConfig(({ command }) => ({
  plugins: [
    react(),
    ...(command === 'build' && enVercel
      ? [eveVite({ eveRoot: '../agente', eveBuildCommand: 'npm ci --no-audit --no-fund && npx eve build' })]
      : []),
  ],
  server: {
    port: 5173,
    proxy: {
      '/eve': 'http://127.0.0.1:2000',
      '/api': { target: 'http://127.0.0.1:3100', rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
}));
