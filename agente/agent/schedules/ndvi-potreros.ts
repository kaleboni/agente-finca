import { defineSchedule } from 'eve/schedules';
import { correrTarea } from '../lib/tareas.js';

// Lunes y jueves a las 4 a. m. (Costa Rica), antes de los avisos de las 6: lee el índice verde (NDVI) de los potreros
// dibujados en el mapa, con las imágenes nuevas del satélite Sentinel-2 (pasa cada 2 a 5 días). Sin IA.
// Si no pudo leer nada, el MCP le deja un aviso al dueño; los potreros que pierden verde salen con los avisos de la mañana.
export default defineSchedule({
  cron: '0 4 * * 1,4',
  timezone: 'America/Costa_Rica',
  run({ waitUntil }) {
    waitUntil(correrTarea('/tareas/ndvi'));
  },
});
