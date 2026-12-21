import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { NOMBRE_CATEGORIA, textoRango } from '../calculos/precios-subasta.js';
import { redondear2 } from '../calculos/numeros.js';
import { decidirVenta, PLAZOS, type Decision, type Escenario } from '../calculos/vender-o-engordar.js';
import { DIAS_GASTOS, datosVentaDeEmpresa, type AnimalVenta, type DatosVenta } from '../dominio/vender-o-engordar.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, buscarAnimalPorArete, buscarZona, LECTURA } from './comun.js';
import { colones, kg, numero, tabla } from './formato.js';

/** Sin zona ni aretes, cuántos animales salen uno por uno (los que están en el peso o cerca). */
const MAXIMO_LISTA = 15;
/** «Cerca del peso de venta»: llegan en estos días o menos. */
const DIAS_CERCA = 30;
/** Con hasta estos animales se muestra cada plazo de cada uno. */
const DETALLE_PLAZOS = 3;

type Fila = AnimalVenta & { decision: Decision };

const CORTO: Record<Decision['estado'], (d: Decision) => string> = {
  vender_ya: () => 'vender ya',
  seguir: (d) => `seguir ${d.mejor!.dias} días`,
  da_igual: () => 'da casi lo mismo',
  sin_precio: () => 'no se puede: sin precio',
  sin_ritmo: () => 'no se puede: falta pesarlo',
};

const PRECIO: Record<string, string> = {
  consulta: 'el ₡/kg que usted preguntó', fijado: 'el precio fijado a mano', subasta: 'el de subasta de su categoría y del rango de peso de cada día',
};

/** «Hoy», «15 días», «28 días (llega al peso de venta)». */
const plazo = (s: Escenario) => (s.dias === 0 ? 'Hoy' : `${s.dias} días${s.nota ? ` (${s.nota})` : ''}`);

/** El plazo más largo que se compara (0 si no hay). */
const ultimoPlazo = (d: Decision) => d.escenarios[d.escenarios.length - 1]?.dias ?? 0;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Cada plazo de un animal: peso, rango, ₡/kg, valor neto, costo y la diferencia contra vender hoy. */
function detalle(f: Fila): string {
  const d = f.decision;
  const cabeza = `**${f.arete}** (${f.categoria ? NOMBRE_CATEGORIA[f.categoria] : f.tipo}): ${d.recomendacion}. ${capital(d.motivo)}.`
    + (d.fuentePrecio ? ` ₡/kg: ${PRECIO[d.fuentePrecio]}.` : '')
    + (d.salto && d.salto.dias <= ultimoPlazo(d) ? ` En ${d.salto.dias} días pasa de ${d.salto.desde} a ${d.salto.hacia}: el kilo ${d.salto.cambioKg < 0 ? 'baja' : 'sube'} ${colones(Math.abs(d.salto.cambioKg))}.` : '')
    + (d.avisos.length ? ` Confianza baja: ${d.avisos.join('; ')}.` : '');
  if (!d.escenarios.length) return cabeza;
  const conRango = d.fuentePrecio === 'subasta';
  return `${cabeza}\n\n${tabla(
    ['Plazo', 'Peso', ...(conRango ? ['Rango'] : []), '₡/kg', 'Valor neto', 'Costo de tenerlo', 'Contra vender hoy'],
    [d.hoy, ...d.escenarios].map((s) => [plazo(s), kg(s.pesoKg), ...(conRango ? [s.rango ? textoRango(s.rango) : 'sin precio'] : []),
      s.precioKg === null ? null : colones(s.precioKg), s.valorNeto === null ? null : colones(s.valorNeto), colones(s.costo),
      s.diferencia === null ? null : s.dias === 0 ? '—' : `${s.diferencia >= 0 ? '+' : '−'}${colones(Math.abs(s.diferencia))}`]),
  )}`;
}

function filaTabla(f: Fila): (string | number | null)[] {
  const d = f.decision;
  return [
    f.arete, f.zona, kg(f.pesoHoyKg), f.tendencia.kgDia === null ? '—' : `${numero(f.tendencia.kgDia)} kg/día`,
    d.hoy.precioKg === null ? null : colones(d.hoy.precioKg), d.hoy.valorNeto === null ? null : colones(d.hoy.valorNeto),
    CORTO[d.estado](d), d.mejor && d.mejor.diferencia! > 0 ? colones(d.mejor.diferencia!) : null,
    d.confianza === 'alta' ? 'alta' : `baja: ${d.avisos[0] ?? d.motivo}`,
  ];
}
const COLUMNAS = ['Arete', 'Zona', 'Peso hoy (estimado)', 'Engorda', '₡/kg hoy', 'Valor neto hoy', 'Conviene', 'Deja de más', 'Confianza'];

function datoAnimal(f: Fila) {
  return {
    arete: f.arete, tipo: f.tipo, zona: f.zona, categoria: f.categoria, pesoHoyKg: f.pesoHoyKg, kgDia: f.tendencia.kgDia,
    pesoVentaKg: f.pesoVenta?.pesoKg ?? null, costoDia: f.costo.porDia, ...f.decision,
  };
}

/** Las notas de siempre: de dónde sale cada número y que es un estimado. */
function notas(d: DatosVenta, filas: Fila[], precioKg: number | undefined): string {
  const partes = [
    `Valor neto: kilos × ₡/kg, menos la comisión (${numero(d.comisionPct)} %) y el flete (${colones(d.flete)} por cabeza), de las últimas ventas liquidadas.`,
    precioKg !== undefined
      ? `Con ${colones(precioKg)}/kg para todos los pesos, como usted preguntó.`
      : 'Supone que el ₡/kg de hoy se mantiene en todo el plazo (no adivina precios); con subasta cambia solo si el animal pasa a otro rango de peso.',
  ];
  const costo: string[] = [];
  if (filas.some((f) => f.costo.alimento !== null)) costo.push(`en el estabulado, el alimento: ${colones(d.alimentoDia!)} por cabeza al día (últimos 7 días)`);
  if (filas.some((f) => f.costo.gastos !== null)) costo.push(`los gastos anotados a cada animal, promediados en ${DIAS_GASTOS} días`);
  partes.push(costo.length ? `Costo por día: ${costo.join(', y ')}.` : 'Ninguno tiene costos anotados: el costo de tenerlos se cuenta en ₡0.');
  partes.push('Es un estimado: el precio real se sabe el día de la subasta.');
  return partes.join(' ');
}

/** Vender o seguir engordando: compara vender hoy contra quedarse 15, 30, 45 o 60 días. Solo para quien ve plata. */
export function registrarHerramientasVenderOEngordar(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'vender_o_engordar', {
    description: '¿Vender ya o seguir engordando? Compara lo que deja un animal si se vende hoy contra quedarse '
      + `${PLAZOS.join(', ')} días más (y el día en que llega al peso de venta, y el último día antes de pasar a un rango de subasta que se paga menos): `
      + 'el peso que tendría a su ritmo de engorde, el ₡/kg del rango de ese peso (subasta de su categoría; el precio fijado a mano gana), '
      + 'menos la comisión y el flete, y menos lo que cuesta tenerlo esos días (alimento del estabulado y gastos anotados al animal). '
      + 'Da el mejor plazo y una recomendación con su razón. Supone que el precio de hoy se mantiene. '
      + 'Sin zona ni aretes: resumen por zona y los animales en el peso de venta o cerca.',
    inputSchema: {
      aretes: z.array(z.string().min(1)).min(1).max(50).optional().describe('Aretes de los animales a revisar'),
      zona: z.string().min(1).optional().describe('Nombre de la zona para ver sus animales uno por uno'),
      precioKg: z.number().positive().max(20000).optional().describe('Para preguntar «¿y si me pagan tanto?»: ₡/kg para todos los pesos'),
      dias: z.array(z.number().int().min(1).max(180)).min(1).max(6).optional().describe(`Plazos a comparar en días (por defecto ${PLAZOS.join(', ')})`),
    },
    annotations: LECTURA,
  }, async (args: { aretes?: string[]; zona?: string; precioKg?: number; dias?: number[] }, tx) => {
    const hoy = ctx.hoy();
    const datos = await datosVentaDeEmpresa(tx, empresaId, hoy);
    const plazos = args.dias ? [...new Set(args.dias)] : undefined;
    const decidir = (a: AnimalVenta): Fila => ({
      ...a,
      decision: decidirVenta({
        pesoHoyKg: a.pesoHoyKg, kgDia: a.tendencia.kgDia, motivoPeso: a.tendencia.motivo, pesoVentaKg: a.pesoVenta?.pesoKg ?? null,
        categoria: a.categoria, subastas: datos.subastas, precioFijadoKg: a.precioFijadoKg, precioConsultaKg: args.precioKg ?? null,
        costoDia: a.costo.porDia, comisionPct: datos.comisionPct, flete: datos.flete, hoy, plazos,
      }),
    });
    const parametros = { comisionPct: datos.comisionPct, flete: datos.flete, alimentoDia: datos.alimentoDia, precioConsultaKg: args.precioKg ?? null };

    if (args.aretes || args.zona) {
      let lista: AnimalVenta[];
      const faltan: string[] = [];
      let titulo = '';
      if (args.aretes) {
        lista = [];
        for (const arete of args.aretes) {
          let b;
          try {
            b = await buscarAnimalPorArete(tx, empresaId, arete);
          } catch (e) {
            if (!(e instanceof ErrorFinca)) throw e;
            faltan.push(e.message.replace(/\.$/, ''));
            continue;
          }
          const a = datos.animales.find((x) => x.id === b.id);
          if (a) { if (!lista.includes(a)) lista.push(a); } else faltan.push(`${b.arete} ya no está en la finca`);
        }
      } else {
        const z = await buscarZona(tx, empresaId, args.zona!);
        lista = datos.animales.filter((a) => a.zonaId === z.id);
        titulo = z.nombre;
        if (!lista.length) return { texto: `En ${z.nombre} no hay animales.`, datos: { animales: [], parametros } };
      }
      const filas = lista.map(decidir);
      const cuerpo = filas.length && filas.length <= DETALLE_PLAZOS ? filas.map(detalle).join('\n\n') : filas.length ? tabla(COLUMNAS, filas.map(filaTabla)) : '';
      return {
        texto: [
          ...(titulo && filas.length > DETALLE_PLAZOS ? [`${titulo}: ${cuenta(filas)}.`] : []),
          ...(cuerpo ? [cuerpo] : []),
          ...(faltan.length ? [`No salen: ${faltan.join('; ')}.`] : []),
          ...(filas.length ? [notas(datos, filas, args.precioKg)] : []),
        ].join('\n\n'),
        datos: { animales: filas.map(datoAnimal), noSalen: faltan, parametros },
      };
    }

    if (!datos.animales.length) return { texto: 'No hay animales en finca.', datos: { zonas: [], animales: [], parametros } };
    const filas = datos.animales.map(decidir);
    const grupos = new Map<string, Fila[]>();
    for (const f of filas) grupos.set(f.zona ?? 'Sin zona', [...(grupos.get(f.zona ?? 'Sin zona') ?? []), f]);
    const zonas = [...grupos].sort(([x], [y]) => x.localeCompare(y)).map(([zona, l]) => ({
      zona, cabezas: l.length,
      venderYa: l.filter((f) => f.decision.estado === 'vender_ya').length,
      seguir: l.filter((f) => f.decision.estado === 'seguir').length,
      daIgual: l.filter((f) => f.decision.estado === 'da_igual').length,
      sinDatos: l.filter((f) => f.decision.estado === 'sin_precio' || f.decision.estado === 'sin_ritmo').length,
      dejaDeMas: redondear2(l.filter((f) => f.decision.estado === 'seguir').reduce((s, f) => s + f.decision.mejor!.diferencia!, 0)),
    }));

    // Los que hay que decidir ya: en el peso de venta o a 30 días de llegar; sin peso de venta, los que conviene vender ya.
    const conPeso = datos.pesos.length > 0;
    const cerca = (f: Fila) => {
      if (!f.pesoVenta) return false;
      if (f.pesoHoyKg >= f.pesoVenta.pesoKg) return true;
      const k = f.tendencia.kgDia;
      return k !== null && k > 0 && (f.pesoVenta.pesoKg - f.pesoHoyKg) / k <= DIAS_CERCA;
    };
    const elegidos = (conPeso ? filas.filter(cerca) : filas.filter((f) => f.decision.estado === 'vender_ya'))
      .sort((x, y) => y.pesoHoyKg - x.pesoHoyKg);
    const lista = elegidos.slice(0, MAXIMO_LISTA);
    const texto = [
      tabla(['Zona', 'Cabezas', 'Vender ya', 'Seguir', 'Da casi lo mismo', 'Sin datos', 'Deja de más si esperan'],
        zonas.map((z) => [z.zona, z.cabezas, z.venderYa, z.seguir, z.daIgual, z.sinDatos, z.dejaDeMas ? colones(z.dejaDeMas) : null])),
      ...(lista.length
        ? [`${conPeso ? `En el peso de venta o a ${DIAS_CERCA} días de llegar` : 'Los que conviene vender ya'}`
          + `${elegidos.length > lista.length ? ` (los ${lista.length} más pesados de ${elegidos.length})` : ''}:\n${tabla(COLUMNAS, lista.map(filaTabla))}`]
        : [conPeso ? `Ninguno está en el peso de venta ni a ${DIAS_CERCA} días de llegar.` : 'Ninguno conviene venderlo ya.']),
      ...(conPeso ? [] : ['La finca no tiene peso de venta: con él, aquí salen los que están cerca de venderse (configurar_peso_venta).']),
      notas(datos, filas, args.precioKg),
    ].join('\n\n');
    return { texto, datos: { zonas, animales: lista.map(datoAnimal), parametros } };
  });
}

/** «12 animales: 4 conviene venderlos ya, 6 seguir, 2 sin datos». */
function cuenta(filas: Fila[]): string {
  const n = (e: Decision['estado'][]) => filas.filter((f) => e.includes(f.decision.estado)).length;
  const partes = [
    [n(['vender_ya']), 'conviene venderlos ya'], [n(['seguir']), 'conviene seguir'], [n(['da_igual']), 'da casi lo mismo'],
    [n(['sin_precio', 'sin_ritmo']), 'sin datos para comparar'],
  ].filter(([c]) => (c as number) > 0).map(([c, t]) => `${c} ${t}`);
  return `${filas.length} ${filas.length === 1 ? 'animal' : 'animales'}: ${partes.join(', ')}`;
}
