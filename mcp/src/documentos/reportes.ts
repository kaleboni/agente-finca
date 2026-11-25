import { redondear2 } from '../calculos/numeros.js';
import type { Liquidacion } from '../calculos/planilla.js';
import { avisosDeEmpresa, gananciaDe } from '../dominio/avisos.js';
import { cargarAnimales } from '../dominio/cargar.js';
import { ErrorFinca } from '../errores.js';
import { colones, fecha, kg } from '../herramientas/formato.js';
import { estadoInsumos } from '../herramientas/insumos.js';
import type { Tx } from '../tipos.js';
import { paraNombreArchivo, slugFinca } from './nombres.js';
import { armarPdf, type SeccionPdf } from './pdf.js';
import type { Hoja } from './xlsx.js';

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

interface LineaReporte { empleado: string; dias: number; horasExtra: number; feriados: number; bruto: number; rebajoCcss: number; rebajos: number; neto: number; patronalCcss: number; ins: number }

async function datosPlanilla(tx: Tx, empresaId: string, planillaId: string) {
  const p = (await tx.query<{ desde: string; hasta: string; estado: string }>(
    `select to_char(desde, 'YYYY-MM-DD') as desde, to_char(hasta, 'YYYY-MM-DD') as hasta, estado from planillas where empresa_id = $1 and id::text = $2`,
    [empresaId, planillaId])).rows[0];
  if (!p) throw new ErrorFinca('No encontré esa planilla.');
  const lineas = (await tx.query<LineaReporte>(
    `select e.nombre as empleado, l.dias::float8 as dias, l.horas_extra::float8 as "horasExtra", l.feriados::float8 as feriados, l.bruto::float8 as bruto,
            l.rebajo_ccss::float8 as "rebajoCcss", l.rebajos::float8 as rebajos, l.neto::float8 as neto, l.patronal_ccss::float8 as "patronalCcss", l.ins::float8 as ins
       from planilla_lineas l join empleados e on e.id = l.empleado_id where l.planilla_id = $1 order by e.nombre`, [planillaId])).rows;
  const suma = (k: keyof LineaReporte) => redondear2(lineas.reduce((s, l) => s + (l[k] as number), 0));
  return { p, lineas, suma };
}

const ESTIMADO_PIE = 'Estimado: revisar con el contador o el MTSS.';

/** PDF de una planilla: una fila por empleado y los totales. */
export async function pdfPlanilla(tx: Tx, empresaId: string, planillaId: string, opciones: Opciones = {}): Promise<{ nombre: string; bytes: Uint8Array }> {
  const f = await finca(tx, empresaId);
  const { p, lineas, suma } = await datosPlanilla(tx, empresaId, planillaId);
  const bytes = await armarPdf({
    titulo: `Planilla del ${fecha(p.desde)} al ${fecha(p.hasta)}`,
    subtitulo: `${subtitulo(f, p.hasta)} · ${p.estado}`,
    secciones: [
      {
        titulo: `Empleados (${lineas.length})`, columnas: ['Empleado', 'Días', 'Bruto', 'CCSS obrero', 'Rebajos', 'Neto'],
        filas: [...lineas.map((l) => [l.empleado, l.dias, colones(l.bruto), colones(l.rebajoCcss), colones(l.rebajos), colones(l.neto)]),
          ['Total', '', colones(suma('bruto')), colones(suma('rebajoCcss')), colones(suma('rebajos')), colones(suma('neto'))]],
      },
      { titulo: 'Cargas de la finca', texto: [`CCSS patronal: ${colones(suma('patronalCcss'))}`, `Póliza INS: ${colones(suma('ins'))}`,
        `Costo total: ${colones(redondear2(suma('bruto') + suma('patronalCcss') + suma('ins')))}`] },
    ],
    pie: ESTIMADO_PIE,
  }, opciones);
  return { nombre: `${slugFinca(f.nombre)}_planilla_${p.desde.replace(/-/g, '')}.pdf`, bytes };
}

/** Hoja de Excel de una planilla. */
export async function hojaPlanilla(tx: Tx, empresaId: string, planillaId: string): Promise<{ nombre: string; hoja: Hoja; finca: string }> {
  const f = await finca(tx, empresaId);
  const { p, lineas, suma } = await datosPlanilla(tx, empresaId, planillaId);
  return {
    nombre: `${slugFinca(f.nombre)}_planilla_${p.desde.replace(/-/g, '')}.xlsx`, finca: f.nombre,
    hoja: {
      nombre: 'Planilla', titulo: `Planilla del ${fecha(p.desde)} al ${fecha(p.hasta)} (${p.estado}) · ${ESTIMADO_PIE}`,
      encabezados: ['Empleado', 'Días', 'Horas extra', 'Feriados', 'Bruto (₡)', 'CCSS obrero (₡)', 'Rebajos (₡)', 'Neto (₡)', 'CCSS patronal (₡)', 'INS (₡)'],
      anchos: [22, 8, 11, 10, 14, 15, 12, 14, 16, 12],
      filas: lineas.map((l) => [l.empleado, l.dias, l.horasExtra, l.feriados, l.bruto, l.rebajoCcss, l.rebajos, l.neto, l.patronalCcss, l.ins]),
      totales: ['TOTALES:', '', '', '', suma('bruto'), suma('rebajoCcss'), suma('rebajos'), suma('neto'), suma('patronalCcss'), suma('ins')],
    },
  };
}

/** PDF de una liquidación guardada, con su desglose. */
export async function pdfLiquidacion(tx: Tx, empresaId: string, liquidacionId: string, opciones: Opciones = {}): Promise<{ nombre: string; bytes: Uint8Array }> {
  const f = await finca(tx, empresaId);
  const l = (await tx.query<{ empleado: string; salida: string; motivo: string; d: Liquidacion }>(
    `select e.nombre as empleado, to_char(q.fecha_salida, 'YYYY-MM-DD') as salida, q.motivo, q.desglose as d
       from liquidaciones q join empleados e on e.id = q.empleado_id where q.empresa_id = $1 and q.id::text = $2`, [empresaId, liquidacionId])).rows[0];
  if (!l) throw new ErrorFinca('No encontré esa liquidación.');
  const MOTIVO: Record<string, string> = { despido_responsabilidad: 'Despido con responsabilidad patronal', despido_justificado: 'Despido justificado', renuncia: 'Renuncia' };
  const d = l.d;
  const bytes = await armarPdf({
    titulo: `Liquidación de ${l.empleado}`,
    subtitulo: subtitulo(f, l.salida),
    secciones: [
      { titulo: 'Datos', texto: [`Salida: ${fecha(l.salida)}`, `Motivo: ${MOTIVO[l.motivo] ?? l.motivo}`, `Tiempo trabajado: ${d.mesesTrabajados} meses`,
        `Salario diario promedio: ${colones(d.salarioDiarioPromedio)}`] },
      {
        titulo: 'Desglose', columnas: ['Concepto', 'Días', 'Monto'],
        filas: [['Salario pendiente', '', colones(d.salarioPendiente)], ['Vacaciones', d.vacaciones.dias, colones(d.vacaciones.monto)],
          ['Aguinaldo proporcional', '', colones(d.aguinaldo)], ['Preaviso', d.preaviso.dias, colones(d.preaviso.monto)],
          ['Cesantía', d.cesantia.dias, colones(d.cesantia.monto)], ['Total', '', colones(d.total)]],
      },
    ],
    pie: ESTIMADO_PIE,
  }, opciones);
  return { nombre: `${slugFinca(f.nombre)}_liquidacion_${slugFinca(l.empleado)}_${l.salida.replace(/-/g, '')}.pdf`, bytes };
}
