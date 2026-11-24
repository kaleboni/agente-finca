import { fileURLToPath } from 'node:url';

try {
  process.loadEnvFile('.env');
} catch {
  // Sin .env: se usan las variables del entorno.
}

/** Ids fijos de la finca de demostración (solo desarrollo). */
export const DEMO = {
  empresa: '00000000-0000-4000-8000-00000000de00',
  dueno: '00000000-0000-4000-8000-00000000de01',
} as const;

/** Misma carpeta que usa `npm run dev` por defecto. */
export const DB_LOCAL = process.env.DB_LOCAL ?? fileURLToPath(new URL('../../.datos-dev', import.meta.url));
