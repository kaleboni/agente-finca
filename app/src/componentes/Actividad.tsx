import { nombreLegible } from './Confirmacion.js';

const CORRIENDO = new Set(['streaming', 'requested', 'running']);

export const estaCorriendo = (estado: string) => CORRIENDO.has(estado);

/** Lo que se consulta, dicho como en la finca y no como se llama la herramienta. */
const CONSULTAS: Record<string, string> = {
  'resumen finca': 'cómo va la finca', 'buscar animales': 'los animales', 'identificar animal': 'el arete', 'ganado por zona': 'el ganado de cada zona',
  'historial animal': 'la historia del animal', 'estado zonas': 'los potreros', 'resumen pesas': 'las pesas', 'existencias insumos': 'los insumos',
  'receta mixer': 'la dieta del mixer', avisos: 'los avisos', 'lista defunciones': 'las muertes', tratamientos: 'los tratamientos',
  'plan sanitario': 'el plan sanitario', revisiones: 'las revisiones', hallazgos: 'lo que hay por atender', medicamentos: 'los medicamentos',
  'animales en retiro': 'los animales en retiro', 'pronostico venta': 'cuáles van a estar para vender', 'ndvi potreros': 'qué tan verdes están los potreros',
  'calcular tanda': 'la tanda del mixer', 'buscar conversaciones': 'lo que hablaron antes', 'buscar documentos': 'los documentos', 'buscar notas': 'las notas',
  'costo estabulado': 'los costos del estabulado', 'resumen gastos': 'los gastos', rentabilidad: 'la ganancia', 'historial ventas': 'las ventas',
  'referencias precio': 'los precios', 'precios subasta': 'los precios de subasta', 'leer factura electronica': 'la factura', 'cierre lote': 'cómo cerró el lote',
  'vender o engordar': 'si conviene vender o engordar', 'historial cambios': 'los cambios', 'ver perfil empresa': 'los datos de la finca',
};

/** Lo que hace el agente, dicho como lo diría una persona: "Revisando los insumos…". */
export function textoActividad(nombre: string): string {
  const n = nombreLegible(nombre);
  if (/^(registrar|crear|agregar|anotar|guardar|mover|vender|cerrar|marcar)\b/.test(n)) return `Preparando: ${n}`;
  if (/^(generar|exportar|armar)\b/.test(n)) return `Armando ${n.replace(/^(generar|exportar|armar)\s*/, '')}`;
  return `Revisando ${CONSULTAS[n] ?? n}`;
}

/** Mientras una herramienta corre, un renglón con lo que está haciendo. Al terminar no muestra nada. */
export function Actividad({ nombre, estado }: { nombre: string; estado: string }) {
  if (!estaCorriendo(estado)) return null;
  return (
    <p className="actividad" aria-live="polite">
      <span className="puntos" aria-hidden="true"><i /><i /><i /></span>
      {textoActividad(nombre)}…
    </p>
  );
}
