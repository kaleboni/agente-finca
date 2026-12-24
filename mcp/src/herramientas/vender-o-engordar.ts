import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { NOMBRE_CATEGORIA, textoRango } from '../calculos/precios-subasta.js';
import { redondear2 } from '../calculos/numeros.js';
import { decidirVenta, PLAZOS, textoSalto, type Decision, type Escenario } from '../calculos/vender-o-engordar.js';
import { DIAS_MINIMOS_GASTOS, datosVentaDeEmpresa, type AnimalVenta, type DatosVenta } from '../dominio/vender-o-engordar.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, buscarAnimalPorArete, buscarZona, LECTURA } from './comun.js';
import { colones, fecha, kg, numero, tabla } from './formato.js';

/** Sin zona ni aretes, cuántos animales salen uno por uno (los que están en el peso o cerca). */
const MAXIMO_LISTA = 15;
/** Con una zona o unos aretes, cuántos salen en la tabla como mucho (los totales cuentan a todos). */
export const MAXIMO_FILAS = 30;
/** «Cerca del peso de venta»: llegan en estos días o menos. */
const DIAS_CERCA = 30;
/** Con hasta estos animales se muestra cada plazo de cada uno. */
const DETALLE_PLAZOS = 3;

type Fila = AnimalVenta & { decision: Decision };

const conRetiro = (d: Decision, texto: string) => (d.retiro ? `en retiro; ${texto}` : texto);
const CORTO: Record<Decision['estado'], (d: Decision) => string> = {
  vender_ya: () => 'vender ya',
  seguir: (d) => (d.retiro ? `en retiro; tenerlo hasta el ${fecha(d.mejor!.fecha)}` : `seguir ${d.mejor!.dias} días`),
  da_igual: (d) => conRetiro(d, 'da casi lo mismo'),
  sin_costo: (d) => conRetiro(d, 'falta el costo por día'),
  en_retiro: (d) => `en retiro; venderlo el ${fecha(d.mejor?.fecha ?? d.retiro!.libreDesde!)}`,
  retiro_sin_dato: () => 'en retiro: falta el dato de la etiqueta',
  sin_precio: (d) => conRetiro(d, 'no se puede: sin precio'),
  sin_ritmo: (d) => conRetiro(d, 'no se puede: falta pesarlo'),
};

const PRECIO: Record<string, string> = {
  consulta: 'el ₡/kg que usted preguntó', fijado: 'el precio fijado a mano', subasta: 'el de subasta de su categoría y del rango de peso de cada día',
};

/** «Hoy», «15 días», «28 días (llega al peso de venta)», «20 días · en retiro». */
const plazo = (s: Escenario) => `${s.dias === 0 ? 'Hoy' : `${s.dias} días${s.nota ? ` (${s.nota})` : ''}`}${s.enRetiro ? ' · en retiro' : ''}`;

/** El plazo más largo que se compara (0 si no hay). */
const ultimoPlazo = (d: Decision) => d.escenarios[d.escenarios.length - 1]?.dias ?? 0;

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const conSigno = (n: number) => `${n >= 0 ? '+' : '−'}${colones(Math.abs(n))}`;

/** Cada plazo de un animal: peso, rango, ₡/kg, valor neto, costo y la diferencia contra vender hoy. */
function detalle(f: Fila): string {
  const d = f.decision;
  const cabeza = `**${f.arete}** (${f.categoria ? NOMBRE_CATEGORIA[f.categoria] : f.tipo}): ${d.recomendacion}. ${capital(d.motivo)}.`
    + (d.fuentePrecio ? ` ₡/kg: ${d.notaPrecio ?? PRECIO[d.fuentePrecio]}.` : '')
    + (d.salto && d.salto.dias <= ultimoPlazo(d) ? ` ${capital(textoSalto(d.salto))}.` : '')
    + (d.avisos.length ? ` Confianza baja: ${d.avisos.join('; ')}.` : '');
  if (!d.escenarios.length) return cabeza;
  const conRango = d.fuentePrecio === 'subasta';
  const equilibrio = !d.costoCompleto;
  // En retiro se compara contra venderlo el día en que sale, no contra hoy (hoy no se puede).
  const desde = d.retiro ? d.escenarios.find((s) => !s.enRetiro && s.diferencia !== null) ?? null : d.hoy;
  const contra = (s: Escenario) => s.enRetiro ? 'no se puede' : s.diferencia === null || !desde ? null
    : s.dias === desde.dias ? '—' : conSigno(redondear2(s.diferencia - desde.diferencia!));
  return `${cabeza}\n\n${tabla(
    ['Plazo', 'Peso', ...(conRango ? ['Rango'] : []), '₡/kg', 'Valor neto', 'Costo de tenerlo',
      d.retiro && desde ? `Contra venderlo el ${fecha(desde.fecha)}` : 'Contra vender hoy',
      ...(equilibrio ? ['Paga si tenerlo cuesta menos de'] : [])],
    [d.hoy, ...d.escenarios].map((s) => [plazo(s), kg(s.pesoKg), ...(conRango ? [s.rango ? textoRango(s.rango) : 'sin precio'] : []),
      s.precioKg === null ? null : colones(s.precioKg), s.valorNeto === null ? null : colones(s.valorNeto), colones(s.costo),
      contra(s),
      ...(equilibrio ? [s.costoMaxDia === null ? '—' : s.costoMaxDia > 0 ? `${colones(s.costoMaxDia)} al día` : 'no paga'] : [])]),
  )}`;
}

function filaTabla(f: Fila): (string | number | null)[] {
  const d = f.decision;
  return [
    f.arete, f.zona, kg(f.pesoHoyKg), f.tendencia.kgDia === null ? '—' : `${numero(f.tendencia.kgDia)} kg/día`,
    d.hoy.precioKg === null ? null : colones(d.hoy.precioKg), d.hoy.valorNeto === null ? null : colones(d.hoy.valorNeto),
    CORTO[d.estado](d), d.ganaEsperar && (d.estado === 'seguir' || d.estado === 'da_igual') ? colones(d.ganaEsperar) : null,
    d.confianza === 'alta' ? 'alta' : `baja: ${d.avisos[0] ?? d.motivo}`,
  ];
}
const COLUMNAS = ['Arete', 'Zona', 'Peso hoy (estimado)', 'Engorda', '₡/kg hoy', 'Valor neto hoy', 'Conviene', 'Deja de más', 'Confianza'];

function datoAnimal(f: Fila) {
  return {
    arete: f.arete, tipo: f.tipo, zona: f.zona, categoria: f.categoria, pesoHoyKg: f.pesoHoyKg, kgDia: f.tendencia.kgDia,
    pesoVentaKg: f.pesoVenta?.pesoKg ?? null, costoFalta: f.decision.costoCompleto ? null : f.costo.falta, ...f.decision,
  };
}

/** De dónde salen la comisión y el flete: de las ventas liquidadas o, si no hay, los de por defecto. */
function textoComision(d: DatosVenta): string {
  const comision = `la comisión (${numero(d.comisionPct)} %${d.comisionDeVentas ? '' : ', la de por defecto: ninguna venta liquidada la trae'})`;
  const flete = `el flete (${colones(d.flete)} por cabeza${d.fleteDeVentas ? '' : ', por defecto: no hay ventas liquidadas'})`;
  const deVentas = d.comisionDeVentas && d.fleteDeVentas ? ', de las últimas ventas liquidadas' : '';
  return `Valor neto: kilos × ₡/kg, menos ${comision} y ${flete}${deVentas}.`;
}

/** Las notas de siempre: de dónde sale cada número y que es un estimado. `resumida`: sin el detalle de cada animal. */
function notas(d: DatosVenta, filas: Fila[], args: { precioKg?: number; costoDia?: number }, resumida: boolean): string {
  const partes = [
    textoComision(d),
    args.precioKg !== undefined
      ? `Con ${colones(args.precioKg)}/kg para todos los pesos, como usted preguntó.`
      : 'Supone que el ₡/kg de hoy se mantiene en todo el plazo (no adivina precios); con subasta cambia solo si el animal pasa a otro rango de peso.',
  ];
  if (resumida && args.precioKg === undefined) {
    if (filas.some((f) => f.decision.fuentePrecio === 'fijado')) partes.push('Con el precio fijado a mano no se ve si el kilo cambia al pasar de rango de peso.');
    if (filas.some((f) => f.decision.fuentePrecio === 'subasta' && f.precioFijadoKg !== null)) {
      partes.push('A los que tienen un precio fijado a mano de hace más de 3 semanas se les usaron los rangos de subasta.');
    }
  }
  if (args.costoDia !== undefined) {
    partes.push(`Costo por día: ${colones(args.costoDia)} por cabeza para todos, como usted preguntó.`);
  } else {
    const costo: string[] = [];
    if (filas.some((f) => f.costo.alimento !== null)) costo.push(`en el estabulado, el alimento: ${colones(d.alimentoDia!)} por cabeza al día (últimos 7 días)`);
    if (filas.some((f) => f.costo.gastos !== null)) {
      costo.push(`los gastos anotados a cada animal, repartidos en los días que lleva en la finca (al menos ${DIAS_MINIMOS_GASTOS}), porque son de una sola vez`);
    }
    partes.push(costo.length ? `Costo por día: ${costo.join(', y ')}. La planilla y el alquiler no entran.` : 'Ninguno tiene costos por día anotados.');
    if (filas.some((f) => !f.decision.costoCompleto)) {
      partes.push('Sin el costo por día completo (en potrero no se anotan el pasto, la planilla ni el alquiler) no se recomienda esperar: '
        + 'se dice hasta qué costo por día pagaría. Si usted sabe cuánto le cuesta tenerlo al día, pregúnteme con ese monto.');
    }
  }
  if (filas.some((f) => f.decision.retiro)) {
    partes.push('Los que están en retiro no se pueden vender antes del día en que salen: se compara esperar más contra venderlos ese día.');
  }
  partes.push('Es un estimado: el precio real se sabe el día de la subasta.');
  return partes.join(' ');
}

/** «12 animales: 4 conviene venderlos ya, 6 seguir, 2 sin datos». Cuenta a todos, también a los que no salen en la tabla. */
function cuenta(filas: Fila[]): string {
  const n = (e: Decision['estado'][]) => filas.filter((f) => e.includes(f.decision.estado)).length;
  const partes = [
    [n(['vender_ya']), 'conviene venderlos ya'], [n(['seguir']), 'conviene seguir'], [n(['da_igual']), 'da casi lo mismo'],
    [n(['sin_costo']), 'falta el costo por día'], [n(['en_retiro', 'retiro_sin_dato']), 'en retiro sin más que decidir'],
    [n(['sin_precio', 'sin_ritmo']), 'sin datos para comparar'],
  ].filter(([c]) => (c as number) > 0).map(([c, t]) => `${c} ${t}`);
  const deja = dejaDeMas(filas);
  return `${filas.length} ${filas.length === 1 ? 'animal' : 'animales'}: ${partes.join(', ')}${deja ? `; si esperan los que conviene, dejan ${colones(deja)} más` : ''}`;
}

const dejaDeMas = (l: Fila[]) => redondear2(l.filter((f) => f.decision.estado === 'seguir').reduce((s, f) => s + f.decision.ganaEsperar!, 0));

/** Vender o seguir engordando: compara vender hoy contra quedarse 15, 30, 45 o 60 días. Solo para quien ve plata. */
export function registrarHerramientasVenderOEngordar(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'vender_o_engordar', {
    description: '¿Vender ya o seguir engordando? Compara lo que deja un animal si se vende hoy contra quedarse '
      + `${PLAZOS.join(', ')} días más (y el día en que sale de retiro, el día en que llega al peso de venta y el último día antes de pasar a un rango de subasta que se paga menos): `
      + 'el peso que tendría a su ritmo de engorde, el ₡/kg del rango de ese peso (subasta de su categoría; el precio fijado a mano gana si es de las últimas 3 semanas), '
      + 'menos la comisión y el flete, y menos lo que cuesta tenerlo esos días (alimento del estabulado y gastos anotados al animal). '
      + 'Revisa el tiempo de retiro: a un animal en retiro nunca le dice «vender ya», sino desde qué día se puede. '
      + 'Sin el costo por día (en potrero no se anota el pasto, la planilla ni el alquiler) no recomienda esperar: dice hasta qué costo por día pagaría; '
      + 'con costoDia se pregunta «¿y si me cuesta tanto al día?». Supone que el precio de hoy se mantiene. '
      + 'Sin zona ni aretes: resumen por zona y los animales en el peso de venta o cerca.',
    inputSchema: {
      aretes: z.array(z.string().min(1)).min(1).max(50).optional().describe('Aretes de los animales a revisar'),
      zona: z.string().min(1).optional().describe('Nombre de la zona para ver sus animales uno por uno'),
      precioKg: z.number().positive().max(20000).optional().describe('Para preguntar «¿y si me pagan tanto?»: ₡/kg para todos los pesos'),
      costoDia: z.number().min(0).max(200000).optional()
        .describe('Para preguntar «¿y si me cuesta ₡X al día tenerlo?»: costo por cabeza al día (pasto, planilla, alquiler, alimento…) para todos los animales consultados; reemplaza el anotado'),
      dias: z.array(z.number().int().min(1).max(180)).min(1).max(6).optional().describe(`Plazos a comparar en días (por defecto ${PLAZOS.join(', ')})`),
    },
    annotations: LECTURA,
  }, async (args: { aretes?: string[]; zona?: string; precioKg?: number; costoDia?: number; dias?: number[] }, tx) => {
    const hoy = ctx.hoy();
    const datos = await datosVentaDeEmpresa(tx, empresaId, hoy);
    const plazos = args.dias ? [...new Set(args.dias)] : undefined;
    const decidir = (a: AnimalVenta): Fila => ({
      ...a,
      decision: decidirVenta({
        pesoHoyKg: a.pesoHoyKg, kgDia: a.tendencia.kgDia, motivoPeso: a.tendencia.motivo, pesoVentaKg: a.pesoVenta?.pesoKg ?? null,
        categoria: a.categoria, subastas: datos.subastas, precioFijadoKg: a.precioFijadoKg, precioFijadoDesde: a.precioFijadoDesde,
        precioConsultaKg: args.precioKg ?? null, costoDia: a.costo.porDia, costoFalta: a.costo.falta, costoConsultaDia: args.costoDia ?? null,
        retiro: a.retiro, comisionPct: datos.comisionPct, flete: datos.flete, hoy, plazos,
      }),
    });
    const parametros = {
      comisionPct: datos.comisionPct, comisionDeVentas: datos.comisionDeVentas, flete: datos.flete, fleteDeVentas: datos.fleteDeVentas,
      alimentoDia: datos.alimentoDia, precioConsultaKg: args.precioKg ?? null, costoConsultaDia: args.costoDia ?? null,
    };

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
        // En una zona grande salen primero los más pesados: los que están más cerca de decidirse.
        lista = datos.animales.filter((a) => a.zonaId === z.id).sort((x, y) => y.pesoHoyKg - x.pesoHoyKg);
        titulo = z.nombre;
        if (!lista.length) return { texto: `En ${z.nombre} no hay animales.`, datos: { animales: [], parametros } };
      }
      const filas = lista.map(decidir);
      const vistas = filas.slice(0, MAXIMO_FILAS);
      const sobran = filas.length - vistas.length;
      const cuerpo = !filas.length ? ''
        : filas.length <= DETALLE_PLAZOS ? filas.map(detalle).join('\n\n')
          : tabla(COLUMNAS, vistas.map(filaTabla))
            + (sobran ? `\n\n…y ${sobran} más que no salen en la tabla (${titulo ? 'los más livianos' : 'los últimos aretes pedidos'}): pídalos por arete para verlos.` : '');
      return {
        texto: [
          ...(filas.length > DETALLE_PLAZOS ? [`${titulo || 'Los aretes pedidos'}: ${cuenta(filas)}.`] : []),
          ...(cuerpo ? [cuerpo] : []),
          ...(faltan.length ? [`No salen: ${faltan.join('; ')}.`] : []),
          ...(filas.length ? [notas(datos, filas, args, filas.length > DETALLE_PLAZOS)] : []),
        ].join('\n\n'),
        datos: {
          animales: vistas.map(datoAnimal), total: filas.length, noMostrados: sobran, dejaDeMas: dejaDeMas(filas), noSalen: faltan, parametros,
        },
      };
    }

    if (!datos.animales.length) return { texto: 'No hay animales en finca.', datos: { zonas: [], animales: [], parametros } };
    const filas = datos.animales.map(decidir);
    const grupos = new Map<string, Fila[]>();
    for (const f of filas) grupos.set(f.zona ?? 'Sin zona', [...(grupos.get(f.zona ?? 'Sin zona') ?? []), f]);
    const cuantos = (l: Fila[], e: Decision['estado'][]) => l.filter((f) => e.includes(f.decision.estado)).length;
    const zonas = [...grupos].sort(([x], [y]) => x.localeCompare(y)).map(([zona, l]) => ({
      zona, cabezas: l.length,
      venderYa: cuantos(l, ['vender_ya']), seguir: cuantos(l, ['seguir']), daIgual: cuantos(l, ['da_igual']),
      sinCosto: cuantos(l, ['sin_costo']), enRetiro: l.filter((f) => f.decision.retiro).length,
      sinDatos: cuantos(l, ['sin_precio', 'sin_ritmo']), dejaDeMas: dejaDeMas(l),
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
      tabla(['Zona', 'Cabezas', 'Vender ya', 'Seguir', 'Da casi lo mismo', 'Falta el costo por día', 'En retiro', 'Sin datos', 'Deja de más si esperan'],
        zonas.map((z) => [z.zona, z.cabezas, z.venderYa, z.seguir, z.daIgual, z.sinCosto, z.enRetiro, z.sinDatos, z.dejaDeMas ? colones(z.dejaDeMas) : null])),
      ...(lista.length
        ? [`${conPeso ? `En el peso de venta o a ${DIAS_CERCA} días de llegar` : 'Los que conviene vender ya'}`
          + `${elegidos.length > lista.length ? ` (los ${lista.length} más pesados de ${elegidos.length})` : ''}:\n${tabla(COLUMNAS, lista.map(filaTabla))}`]
        : [conPeso ? `Ninguno está en el peso de venta ni a ${DIAS_CERCA} días de llegar.` : 'Ninguno conviene venderlo ya.']),
      ...(conPeso ? [] : ['La finca no tiene peso de venta: con él, aquí salen los que están cerca de venderse (configurar_peso_venta).']),
      notas(datos, filas, args, true),
    ].join('\n\n');
    return { texto, datos: { zonas, animales: lista.map(datoAnimal), parametros } };
  });
}
