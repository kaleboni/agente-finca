import { defineSchedule } from 'eve/schedules';
import { correrTarea } from '../lib/tareas.js';

// Los lunes a las 7 a. m. (Costa Rica): resumen de la semana para el dueño. Sin IA.
export default defineSchedule({
  cron: '0 7 * * 1',
  timezone: 'America/Costa_Rica',
  run({ waitUntil }) {
    waitUntil(correrTarea('/tareas/resumen-semanal'));
  },
});
