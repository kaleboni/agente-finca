import { llamarServicio } from './mcp.js';

/**
 * Corre una tarea programada del MCP (recetas del mixer, avisos, recordatorios, resumen del lunes, precios de subasta,
 * índice verde de los potreros).
 * No usa el modelo, así que no gasta IA. Nunca lanza: un error queda en el log y la próxima corrida lo reintenta.
 */
export async function correrTarea(ruta: '/tareas/diarias' | '/tareas/resumen-semanal' | '/tareas/precios-subasta' | '/tareas/ndvi'): Promise<{ ok: boolean; detalle: unknown }> {
  try {
    const detalle = await llamarServicio<unknown>(ruta, { method: 'POST', body: {} });
    console.info(`[tareas] ${ruta}:`, JSON.stringify(detalle));
    return { ok: true, detalle };
  } catch (e) {
    console.error(`[tareas] ${ruta} falló:`, (e as Error).message);
    return { ok: false, detalle: (e as Error).message };
  }
}
