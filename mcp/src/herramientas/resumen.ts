import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { diasEntre } from '../calculos/ganado.js';
import { redondear2 } from '../calculos/numeros.js';
import { veDinero } from '../auth/permisos.js';
import { actualizado, avisosDeEmpresa, gananciaDe } from '../dominio/avisos.js';
import { cargarAnimales } from '../dominio/cargar.js';
import { cargarLotes } from '../dominio/ventas.js';
import { comprasDeInsumos } from './dinero.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, zFecha } from './comun.js';
import { colones, fecha, kg, tabla } from './formato.js';

export function registrarHerramientasResumen(server: McpServer, ctx: Contexto): void {
  const { empresaId, rol } = ctx.identidad;
  const dinero = veDinero(rol);

  agregar(server, ctx, 'resumen_finca', {
    description: 'Cómo está la finca hoy: animales en finca, kilos y cabezas por zona'
      + (dinero ? '; inversión, valor de mercado, ganancia estimada, gastos del mes y acumulados, ganancia del mes y defunciones con su pérdida.' : '.'),
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args, tx) => {
    const hoy = ctx.hoy();
    const animales = await cargarAnimales(tx, empresaId, dinero, hoy);
    const enFinca = animales.filter((a) => a.estado === 'en_finca');
    const kgTotal = redondear2(enFinca.reduce((s, a) => s + a.pesoActualKg, 0));
    const zonas = new Map<string, { zona: string; cabezas: number; kg: number }>();
    for (const a of enFinca) {
      const nombre = a.zona ?? 'Sin ubicación';
      const z = zonas.get(nombre) ?? { zona: nombre, cabezas: 0, kg: 0 };
      z.cabezas += 1;
      z.kg = redondear2(z.kg + a.pesoActualKg);
      zonas.set(nombre, z);
    }
    const porZona = [...zonas.values()].sort((a, b) => b.cabezas - a.cabezas || a.zona.localeCompare(b.zona));
    const datos: Record<string, unknown> = { enFinca: enFinca.length, kgTotal, porZona };
    const lineas = [`${enFinca.length} animales en finca · ${kg(kgTotal)}`];

    if (dinero) {
      const mes = hoy.slice(0, 7);
      const inversionTotal = redondear2(enFinca.reduce((s, a) => s + (a.totalCompra ?? 0), 0));
      const valorMercado = redondear2(enFinca.reduce((s, a) => s + gananciaDe(a, hoy).valorMercado, 0));
      const gananciaEstimada = redondear2(enFinca.reduce((s, a) => s + gananciaDe(a, hoy).ganancia, 0));
      const gastos = (await tx.query<{ fecha: string; monto: number }>(`select fecha, monto from gastos where empresa_id = $1 and fecha <= $2`, [empresaId, hoy])).rows;
      const gastosMes = redondear2(gastos.filter((g) => g.fecha.startsWith(mes)).reduce((s, g) => s + g.monto, 0));
      const gastosAcumulados = redondear2(gastos.reduce((s, g) => s + g.monto, 0));
      const lotesMes = (await cargarLotes(tx, empresaId)).filter((l) => l.fecha.startsWith(mes) && l.fecha <= hoy);
      const gananciaMes = redondear2(lotesMes.reduce((s, l) => s + l.liquidacion.neto, 0));
      const vendidosMes = lotesMes.reduce((s, l) => s + l.ventas.length, 0);
      const muertos = animales.filter((a) => a.estado === 'muerto');
      const perdidaDefunciones = redondear2(muertos.reduce((s, a) => s + (a.totalCompra ?? 0) + (a.costos ?? 0), 0));
      const conPrecioActualizado = enFinca.filter(actualizado).length;
      const comprasInsumosMes = (await comprasDeInsumos(tx, empresaId, `${mes}-01`, hoy)).total;
      const comprasInsumosAcumuladas = (await comprasDeInsumos(tx, empresaId, '0001-01-01', hoy)).total;
      Object.assign(datos, {
        inversionTotal, inversionPromedio: enFinca.length ? redondear2(inversionTotal / enFinca.length) : 0, valorMercado, conPrecioActualizado,
        gananciaEstimada, gastosMes, gastosAcumulados, comprasInsumosMes, comprasInsumosAcumuladas, gananciaMes, vendidosMes,
        defunciones: muertos.length, perdidaDefunciones,
      });
      lineas.push(
        `Inversión: ${colones(inversionTotal)} (promedio ${colones(enFinca.length ? inversionTotal / enFinca.length : 0)} por animal)`,
        `Valor de mercado: ${colones(valorMercado)} (${conPrecioActualizado} de ${enFinca.length} con precio actualizado)`,
        `Ganancia estimada: ${colones(gananciaEstimada)} (valor menos compra y costos de cada animal; no resta los gastos generales)`,
        `Gastos del mes: ${colones(gastosMes)} · acumulados ${colones(gastosAcumulados)}`,
        `Compras de insumos del mes: ${colones(comprasInsumosMes)} · acumuladas ${colones(comprasInsumosAcumuladas)}`,
        `Ganancia del mes: ${colones(gananciaMes)} (${vendidosMes} vendidos)`,
        `Defunciones: ${muertos.length} · pérdida ${colones(perdidaDefunciones)}`,
      );
    }
    return { texto: [...lineas, '', tabla(['Zona', 'Cabezas', 'Kilos'], porZona.map((z) => [z.zona, z.cabezas, kg(z.kg)]))].join('\n'), datos };
  });

  agregar(server, ctx, 'avisos', {
    description: 'Avisos de hoy: animales con más de 90 días, sin ubicación'
      + (dinero ? ', en pérdida o sin precio actualizado; mezclas del mixer sin costo' : '')
      + '; potreros listos para entrar o que toca rotar; insumos por acabarse.',
    inputSchema: {},
    annotations: LECTURA,
  }, async (_args, tx) => {
    const { avisos } = await avisosDeEmpresa(tx, empresaId, ctx.hoy(), dinero);
    return { texto: avisos.length ? avisos.map((a) => `• ${a.texto}`).join('\n') : 'Sin avisos por hoy.', datos: { avisos } };
  });

  agregar(server, ctx, 'lista_defunciones', {
    description: 'Animales muertos: fecha, arete, tipo, lugar, motivo y días en finca' + (dinero ? ', con la pérdida (compra más costos).' : '.'),
    inputSchema: { desde: zFecha.optional(), hasta: zFecha.optional() },
    annotations: LECTURA,
  }, async (args: { desde?: string; hasta?: string }, tx) => {
    const animales = new Map((await cargarAnimales(tx, empresaId, dinero, ctx.hoy())).map((a) => [a.id, a]));
    const filas = (await tx.query<{ id: string; animal_id: string; fecha: string; lugar: string | null; motivo: string | null }>(
      `select id, animal_id, fecha, lugar, motivo from defunciones where empresa_id = $1 order by fecha desc`, [empresaId])).rows
      .filter((d) => (!args.desde || d.fecha >= args.desde) && (!args.hasta || d.fecha <= args.hasta))
      .map((d) => {
        const a = animales.get(d.animal_id)!;
        const fila: Record<string, unknown> = { id: d.id, fecha: d.fecha, arete: a.arete, tipo: a.tipo, lugar: d.lugar, motivo: d.motivo, diasEnFinca: diasEntre(a.fechaIngreso, d.fecha) };
        if (dinero) fila.perdida = redondear2((a.totalCompra ?? 0) + (a.costos ?? 0));
        return fila;
      });
    const total = redondear2(filas.reduce((s, f) => s + ((f.perdida as number | undefined) ?? 0), 0));
    return {
      texto: `${filas.length} ${filas.length === 1 ? 'defunción' : 'defunciones'}${dinero ? ` · pérdida ${colones(total)}` : ''}\n\n`
        + tabla(['Fecha', 'Arete', 'Tipo', 'Lugar', 'Motivo', 'Días', ...(dinero ? ['Pérdida'] : [])], filas.map((f) => [
          fecha(f.fecha as string), f.arete as string, f.tipo as string, f.lugar as string | null, f.motivo as string | null, f.diasEnFinca as number,
          ...(dinero ? [colones(f.perdida as number)] : [])])),
      datos: { defunciones: filas },
    };
  });
}
