import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// En desarrollo: /eve y /.well-known/workflow van al agente (eve dev, puerto 2000);
// /api va al MCP (puerto 3100) sin el prefijo.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/eve': 'http://127.0.0.1:2000',
      '/.well-known/workflow': 'http://127.0.0.1:2000',
      '/api': { target: 'http://127.0.0.1:3100', rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
