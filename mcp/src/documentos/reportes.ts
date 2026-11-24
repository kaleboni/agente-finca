import { redondear2 } from '../calculos/numeros.js';
import { avisosDeEmpresa, gananciaDe } from '../dominio/avisos.js';
import { cargarAnimales } from '../dominio/cargar.js';
import { ErrorFinca } from '../errores.js';
import { colones, fecha, kg } from '../herramientas/formato.js';
import { estadoInsumos } from '../herramientas/insumos.js';
import type { Tx } from '../tipos.js';
import { paraNombreArchivo, slugFinca } from './nombres.js';
import { armarPdf, type SeccionPdf } from './pdf.js';

type Opciones = { comprimir?: boolean };

const finca = async (tx: Tx, empresaId: string) =>
  (await tx.query<{ nombre: string; canton: string | null }>(`select nombre, canton from empresas where id = $1`, [empresaId])).rows[0];

const subtitulo = (f: { nombre: string; canton: string | null }, hoy: string) => `${f.nombre}${f.canton ? ` · ${f.canton}` : ''} · ${fecha(hoy)}`;

/** La compra de una factura de subasta: datos y animales con sus montos. */
export async function pdfCompra(tx: Tx, empresaId: string, numeroFactura: string, opciones: Opciones = {}): Promise<{ nombre: string; bytes: Uint8Array }> {
  const c = (await tx.query<{ id: string; fecha: string; subasta: string; numero: string; camionero: string | null }>(
    `select id, to_char(fecha, 'YYYY-MM-DD') as fecha, subasta, numero_factura as numero, camionero from compras
      where empresa_id = $1 and upper(trim(numero_factura)) = upper(trim($2)) order by fecha desc limit 1`, [empresaId, numeroFactura])).rows[0];
  if (!c) throw new ErrorFinca(`No encontré la compra con factura ${numeroFactura}.`);
  const lineas = (await tx.query<{ arete: string; tipo: string; kg: number; precioKg: number; monto: number; flete: number; total: number }>(
    `select a.arete, a.tipo, a.peso_ingreso_kg::float8 as kg, cl.precio_kg::float8 as "precioKg", cl.monto::float8 as monto,
            cl.flete::float8 as flete, cl.total_compra::float8 as total
       from animales a join compra_lineas cl on cl.empresa_id = a.empresa_id and cl.animal_id = a.id
      where a.empresa_id = $1 and a.compra_id = $2 order by a.arete`, [empresaId, c.id])).rows;
  const f = await finca(tx, empresaId);
  const suma = (k: 'kg' | 'monto' | 'flete' | 'total') => redondear2(lineas.reduce((s, l) => s + l[k], 0));
  const bytes = await armarPdf({
    titulo: `Compra · factura ${c.numero}`,
    subtitulo: subtitulo(f, c.fecha),
    secciones: [
      { titulo: 'Datos', texto: [`Fecha: ${fecha(c.fecha)}`, `Subasta: ${c.subasta}`, `Factura: ${c.numero}`, ...(c.camionero ? [`Camionero: ${c.camionero}`] : [])] },
      {
        titulo: `Animales (${lineas.length})`,
        columnas: ['Arete', 'Tipo', 'Kg', '₡/kg', 'Monto', 'Flete', 'Total'],
        filas: [
          ...lineas.map((l) => [l.arete, l.tipo, kg(l.kg), colones(l.precioKg), colones(l.monto), colones(l.flete), colones(l.total)]),
          ['Total', '', kg(suma('kg')), '', colones(suma('monto')), colones(suma('flete')), colones(suma('total'))],
        ],
      },
    ],
    pie: 'Generado por el agente de la finca con los datos registrados.',
  }, opciones);
  return { nombre: `${slugFinca(f.nombre)}_compra_${paraNombreArchivo(c.numero)}.pdf`, bytes };
}

/** El estado de la finca hoy: ganado por zona, avisos y, para quien ve plata, inversión y valor de mercado. */
export async function pdfEstadoFinca(tx: Tx, empresaId: string, hoy: string, conDinero: boolean, opciones: Opciones = {}): Promise<{ nombre: string; bytes: Uint8Array; dinero: boolean }> {
  const f = await finca(tx, empresaId);
  const enFinca = (await cargarAnimales(tx, empresaId, conDinero, hoy)).filter((a) => a.estado === 'en_finca');
  const porZona = new Map<string, { cabezas: number; kg: number }>();
  for (const a of enFinca) {
    const z = porZona.get(a.zona ?? 'Sin ubicación') ?? { cabezas: 0, kg: 0 };
    porZona.set(a.zona ?? 'Sin ubicación', { cabezas: z.cabezas + 1, kg: z.kg + a.pesoActualKg });
  }
  const avisos = (await avisosDeEmpresa(tx, empresaId, hoy, conDinero)).avisos.filter((a) => conDinero || !a.dinero);
  const secciones: SeccionPdf[] = [
    { titulo: 'Resumen', texto: [`Animales en finca: ${enFinca.length}`, `Kilos en pie: ${kg(redondear2(enFinca.reduce((s, a) => s + a.pesoActualKg, 0)))}`] },
    {
      titulo: 'Ganado por zona', columnas: ['Zona', 'Cabezas', 'Kg en pie'],
      filas: [...porZona].sort((a, b) => a[0].localeCompare(b[0])).map(([z, v]) => [z, v.cabezas, kg(redondear2(v.kg))]),
    },
  ];
  if (conDinero) {
    const inversion = redondear2(enFinca.reduce((s, a) => s + (a.totalCompra ?? 0) + (a.costos ?? 0), 0));
    const valor = redondear2(enFinca.reduce((s, a) => s + gananciaDe(a, hoy).valorMercado, 0));
    secciones.push({ titulo: 'Plata', texto: [`Invertido (compra y costos): ${colones(inversion)}`, `Valor de mercado: ${colones(valor)}`, `Ganancia potencial: ${colones(redondear2(valor - inversion))}`] });
  }
  secciones.push({ titulo: `Avisos (${avisos.length})`, texto: avisos.length ? avisos.slice(0, 40).map((a) => `• ${a.texto}`) : ['Sin avisos.'] });
  const bytes = await armarPdf({ titulo: 'Estado de la finca', subtitulo: subtitulo(f, hoy), secciones, pie: 'Generado por el agente de la finca.' }, opciones);
  return { nombre: `${slugFinca(f.nombre)}_estado_${hoy.replace(/-/g, '')}.pdf`, bytes, dinero: conDinero };
}

/** Inventario sin montos: el ganado por zona y las existencias de insumos. */
export async function pdfInventario(tx: Tx, empresaId: string, hoy: string, opciones: Opciones = {}): Promise<{ nombre: string; bytes: Uint8Array }> {
  const f = await finca(tx, empresaId);
  const enFinca = (await cargarAnimales(tx, empresaId, false, hoy)).filter((a) => a.estado === 'en_finca')
    .sort((a, b) => (a.zona ?? '').localeCompare(b.zona ?? '') || a.arete.localeCompare(b.arete));
  const insumos = await estadoInsumos(tx, empresaId, hoy, false);
  const bytes = await armarPdf({
    titulo: 'Inventario', subtitulo: subtitulo(f, hoy),
    secciones: [
      {
        titulo: `Ganado en finca (${enFinca.length})`, columnas: ['Zona', 'Arete', 'Tipo', 'Días en finca', 'Peso actual'],
        filas: enFinca.map((a) => [a.zona ?? 'Sin ubicación', a.arete || 'sin arete', a.tipo, a.diasEnFinca, kg(a.pesoActualKg)]),
      },
      {
        titulo: 'Insumos', columnas: ['Insumo', 'Existencia', 'Alcanza (días)'],
        filas: insumos.map((i) => [i.insumo, `${i.existencia} ${String(i.unidad ?? '')}`.trim(), i.diasQueAlcanza ?? '']),
      },
    ],
    pie: 'Generado por el agente de la finca.',
  }, opciones);
  return { nombre: `${slugFinca(f.nombre)}_inventario_${hoy.replace(/-/g, '')}.pdf`, bytes };
}
