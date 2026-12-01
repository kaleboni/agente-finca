import { nombreLegible } from './Confirmacion.js';

const CORRIENDO = new Set(['streaming', 'requested', 'running']);

export const estaCorriendo = (estado: string) => CORRIENDO.has(estado);

/** Lo que hace el agente, dicho como lo diría una persona: "Revisando existencias insumos…". */
export function textoActividad(nombre: string): string {
  const n = nombreLegible(nombre);
  if (/^(registrar|crear|agregar|anotar|guardar|mover|vender|cerrar|marcar)\b/.test(n)) return `Preparando: ${n}`;
  if (/^(generar|exportar|armar)\b/.test(n)) return `Armando ${n.replace(/^(generar|exportar|armar)\s*/, '')}`;
  return `Revisando ${n}`;
}

/** Mientras una herramienta corre, una pastilla con lo que está haciendo. Al terminar no muestra nada. */
export function Actividad({ nombre, estado }: { nombre: string; estado: string }) {
  if (!estaCorriendo(estado)) return null;
  return (
    <p className="actividad" aria-live="polite">
      <span className="girando" aria-hidden="true" />
      {textoActividad(nombre)}…
    </p>
  );
}
