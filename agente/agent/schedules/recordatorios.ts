import { defineSchedule } from 'eve/schedules';
import { correrTarea } from '../lib/tareas.js';

// Todos los días a las 6 a. m. (Costa Rica): mixer del día, avisos y recordatorios por puesto. Sin IA.
export default defineSchedule({
  cron: '0 6 * * *',
  timezone: 'America/Costa_Rica',
  run({ waitUntil }) {
    waitUntil(correrTarea('/tareas/diarias'));
  },
});
