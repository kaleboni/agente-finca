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
  /** Un usuario por puesto; en desarrollo se entra con el correo (sin clave). */
  usuarios: [
    { id: '00000000-0000-4000-8000-00000000de01', email: 'dueno@demo.local', rol: 'dueno' },
    { id: '00000000-0000-4000-8000-00000000de02', email: 'admin@demo.local', rol: 'administrador' },
    { id: '00000000-0000-4000-8000-00000000de03', email: 'contador@demo.local', rol: 'contador' },
    { id: '00000000-0000-4000-8000-00000000de04', email: 'peon@demo.local', rol: 'peon' },
  ],
} as const;

/** Misma carpeta que usa `npm run dev` por defecto. */
export const DB_LOCAL = process.env.DB_LOCAL ?? fileURLToPath(new URL('../../.datos-dev', import.meta.url));
