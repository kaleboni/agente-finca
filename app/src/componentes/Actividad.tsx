import { nombreLegible } from './Confirmacion.js';

const CORRIENDO = new Set(['streaming', 'requested', 'running']);

/** Mientras una herramienta corre: "· consultando existencias insumos". Al terminar no muestra nada. */
export function Actividad({ nombre, estado }: { nombre: string; estado: string }) {
  if (!CORRIENDO.has(estado)) return null;
  return <p className="actividad" aria-live="polite">· consultando {nombreLegible(nombre)}…</p>;
}
