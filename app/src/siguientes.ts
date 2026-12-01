/**
 * El agente cierra sus respuestas con 2 o 3 "siguientes pasos", cada uno en su línea con `» `
 * (lo pide agent/instructions.md). La app los quita del texto y los muestra como botones para tocar.
 */
const MARCA = /^\s*»\s*(.+?)\s*$/;
const MAX = 3;
const LARGO_MAX = 80;

export function separarSiguientes(texto: string): { cuerpo: string; siguientes: string[] } {
  const lineas = texto.split('\n');
  const siguientes: string[] = [];
  // Solo las líneas `» ` del final (ignorando líneas vacías): una `»` en medio del texto se queda como está.
  let corte = lineas.length;
  for (let i = lineas.length - 1; i >= 0; i--) {
    const l = lineas[i];
    if (!l.trim()) { corte = i; continue; }
    const m = MARCA.exec(l);
    if (!m) break;
    siguientes.unshift(m[1]);
    corte = i;
  }
  if (!siguientes.length) return { cuerpo: texto, siguientes: [] };
  const limpios = [...new Set(siguientes.map((s) => s.replace(/\*\*/g, '').trim()).filter((s) => s && s.length <= LARGO_MAX))];
  return { cuerpo: lineas.slice(0, corte).join('\n').trimEnd(), siguientes: limpios.slice(0, MAX) };
}
