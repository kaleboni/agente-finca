import { defineSchedule } from 'eve/schedules';
import { correrTarea } from '../lib/tareas.js';

// Los domingos a las 8 p. m. (Costa Rica): trae los precios de las subastas de la semana, antes del resumen del lunes.
// Sin IA. Si una subasta no se pudo leer, el MCP le deja un aviso al dueño.
export default defineSchedule({
  cron: '0 20 * * 0',
  timezone: 'America/Costa_Rica',
  run({ waitUntil }) {
    waitUntil(correrTarea('/tareas/precios-subasta'));
  },
});
