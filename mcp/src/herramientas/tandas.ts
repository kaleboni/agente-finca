import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { existencias } from '../calculos/insumos.js';
import { redondear2 } from '../calculos/numeros.js';
import { cuentaDeTanda, escalar, kilosDe } from '../calculos/tandas.js';
import { notaRecalculo, recalcularSiHaceFalta } from '../dominio/estabulado.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, LECTURA, REGISTRO, zFecha } from './comun.js';
import { fecha, numero, tabla } from './formato.js';
import { despuesDeCambiar, exigirInsumo, guardarReceta, movimientosInsumo, recetasDe, type Insumo } from './insumos.js';

const plural = (n: number, uno: string, varios: string) => `${numero(n)} ${n === 1 ? uno : varios}`;

/** La mezcla se prepara por tanda (de una vez para varios días) y la dieta se sube o baja por porcentaje. */
export function registrarHerramientasTandas(server: McpServer, ctx: Contexto): void {
  const { empresaId } = ctx.identidad;

  agregar(server, ctx, 'calcular_tanda', {
    description: 'Cuánto de cada insumo hay que echarle al mixer para preparar la comida de varios días con la dieta vigente, cuánto hay en bodega, '
      + 'cuánto quedaría y qué falta comprar. No guarda nada. Úsela para «¿cuánto le echo para 3 días?», «¿para cuántos días me alcanza?» o '
      + '«¿qué compro?», y siempre antes de registrar_tanda_mixer.',
    inputSchema: {
      dias: z.number().int().min(1).max(31).describe('Para cuántos días es la tanda, contando el día en que se hace'),
      cabezas: z.number().int().positive().optional().describe('Cuántos animales van a comer, si lo dijeron'),
      kgPorCabeza: z.number().positive().max(60).optional().describe('Kilos de mezcla por animal por día, solo si pidieron otra cantidad que la de la dieta (hace falta cabezas)'),
      sobranteKg: z.number().min(0).optional().describe('Kilos de mezcla ya hecha que sobraron y se van a usar primero'),
      fecha: zFecha.optional().describe('Con la dieta de qué día; por defecto, la de hoy'),
    },
    annotations: LECTURA,
  }, async (args: { dias: number; cabezas?: number; kgPorCabeza?: number; sobranteKg?: number; fecha?: string }, tx) => {
    if (args.kgPorCabeza && !args.cabezas) throw new ErrorFinca('Para calcular por animal hace falta saber cuántos animales van a comer.');
    const dia = args.fecha ?? ctx.hoy();
    const receta = (await recetasDe(tx, empresaId)).find((r) => r.vigenteDesde <= dia);
    if (!receta) throw new ErrorFinca('La finca no tiene dieta del mixer guardada. Diga qué lleva por día y se guarda con cambiar_receta_mixer.');
    const kgDieta = kilosDe(receta.lineas);
    if (!kgDieta && (args.kgPorCabeza || args.sobranteKg)) throw new ErrorFinca('La dieta no tiene nada en kilos: no se puede calcular por kilos de mezcla.');
    const cuenta = cuentaDeTanda(receta.lineas, {
      dias: args.dias, sobranteKg: args.sobranteKg,
      kgPorDia: args.kgPorCabeza ? redondear2(args.kgPorCabeza * args.cabezas!) : undefined,
    });
    const lineas = [];
    for (const [i, l] of cuenta.lineas.entries()) {
      const insumo = await exigirInsumo(tx, empresaId, l.insumo);
      const hay = existencias(await movimientosInsumo(tx, empresaId, insumo.id), ctx.hoy());
      const falta = redondear2(Math.max(0, l.cantidad - hay));
      lineas.push({ insumo: l.insumo, unidad: l.unidad, porDia: receta.lineas[i].cantidad, cantidad: l.cantidad, hay, queda: redondear2(hay - l.cantidad), falta });
    }
    const faltan = lineas.filter((l) => l.falta > 0);
    const porCabeza = args.cabezas && cuenta.kgPorDia ? redondear2(cuenta.kgPorDia / args.cabezas) : null;
    const texto = [
      `Tanda para ${plural(args.dias, 'día', 'días')} con la dieta del ${fecha(receta.vigenteDesde)}: ${numero(cuenta.kgPorDia)} kg por día`
        + (porCabeza ? ` (${numero(porCabeza)} kg por cabeza con ${args.cabezas} animales)` : '') + `, ${numero(cuenta.kgNecesarios)} kg en total.`
        + (args.sobranteKg ? ` Con ${numero(args.sobranteKg)} kg de mezcla que ya hay, se preparan ${numero(cuenta.kgAMezclar)} kg.` : ''),
      ...(kgDieta && cuenta.kgPorDia !== kgDieta ? [`Ojo: la dieta guardada es de ${numero(kgDieta)} kg por día.`] : []),
      '',
      tabla(['Insumo', 'Echar en la tanda', 'Hay en bodega', 'Quedaría', 'Falta'], lineas.map((l) => [
        l.insumo, `${numero(l.cantidad)} ${l.unidad}`, numero(l.hay), l.falta > 0 ? '0' : numero(l.queda), l.falta > 0 ? `${numero(l.falta)} ${l.unidad}` : '—'])),
      '',
      faltan.length ? `No alcanza: falta ${faltan.map((l) => `${numero(l.falta)} ${l.unidad} de ${l.insumo}`).join(', ')}.` : 'Alcanza con lo que hay en bodega.',
      'Todavía no se ha rebajado nada: se rebaja con registrar_tanda_mixer cuando se prepare.',
    ].join('\n');
    return {
      texto,
      datos: { dias: args.dias, cabezas: args.cabezas ?? null, kgPorCabeza: porCabeza, kgPorDia: cuenta.kgPorDia, kgNecesarios: cuenta.kgNecesarios,
        kgAMezclar: cuenta.kgAMezclar, dietaDesde: receta.vigenteDesde, lineas, alcanza: !faltan.length },
    };
  });

  agregar(server, ctx, 'registrar_tanda_mixer', {
    description: 'Anota que se preparó una tanda en el mixer y rebaja de bodega, de una vez, todo lo que se le echó. Es la forma normal de descontar la comida: '
      + 'una sola tarjeta con todos los insumos. Si la persona no dijo cantidades, sáquelas de calcular_tanda; si dijo lo que de verdad echó, use eso.',
    inputSchema: {
      fecha: zFecha.describe('El día en que se preparó'),
      dias: z.number().int().min(1).max(31).describe('Para cuántos días alcanza, contando el día en que se preparó (sábado, domingo y lunes = 3)'),
      cabezas: z.number().int().positive().optional().describe('Cuántos animales comen de esta tanda, si lo dijeron'),
      lineas: z.array(z.object({ insumo: z.string().min(1).max(120), cantidad: z.number().positive() })).min(1).max(40)
        .describe('Lo que se le echó en total a la tanda (no por día), en la unidad de cada insumo'),
      sobranteKg: z.number().min(0).optional().describe('Kilos de mezcla ya hecha que sobraron de antes y se usan con esta tanda'),
      nota: z.string().max(500).optional(),
      esOtraTanda: z.boolean().optional().describe('Solo si ese día ya hay una tanda igual y la persona confirmó que hizo otra más'),
    },
    annotations: REGISTRO,
  }, async (args: { fecha: string; dias: number; cabezas?: number; lineas: { insumo: string; cantidad: number }[]; sobranteKg?: number; nota?: string; esOtraTanda?: boolean }, tx) => {
    const lineas: { insumo: Insumo; cantidad: number }[] = [];
    for (const l of args.lineas) {
      const insumo = await exigirInsumo(tx, empresaId, l.insumo);
      if (lineas.some((x) => x.insumo.id === insumo.id)) throw new ErrorFinca(`${insumo.nombre} viene dos veces en la tanda. No se guardó nada: ponga una sola línea con el total.`);
      lineas.push({ insumo, cantidad: redondear2(l.cantidad) });
    }
    // Lo mismo, el mismo día, ya rebajado: casi siempre es que lo están anotando por segunda vez.
    if (!args.esOtraTanda) {
      const delDia = (await tx.query<{ insumo_id: string; cantidad: number }>(
        `select insumo_id, cantidad from insumo_movimientos where empresa_id = $1 and fecha = $2 and tipo = 'salida' and mezcla_id is null`, [empresaId, args.fecha])).rows;
      if (lineas.every((l) => delDia.some((m) => m.insumo_id === l.insumo.id && Math.abs(Number(m.cantidad) - l.cantidad) < 0.01))) {
        throw new ErrorFinca(`No se guardó nada: el ${fecha(args.fecha)} ya se rebajaron de bodega esas mismas cantidades. Si de verdad hizo otra tanda igual ese día, dígalo y se anota aparte.`);
      }
    }
    const tandaId = (await tx.query<{ id: string }>(
      `insert into tandas (empresa_id, fecha, dias, cabezas, sobrante_kg, nota) values ($1, $2, $3, $4, $5, $6) returning id`,
      [empresaId, args.fecha, args.dias, args.cabezas ?? null, args.sobranteKg ?? null, args.nota?.trim() || null])).rows[0].id;
    const filas = [];
    for (const l of lineas) {
      await tx.query(`insert into insumo_movimientos (empresa_id, insumo_id, fecha, tipo, cantidad, tanda_id) values ($1, $2, $3, 'salida', $4, $5)`,
        [empresaId, l.insumo.id, args.fecha, l.cantidad, tandaId]);
    }
    // Los días que cubre la tanda ya no se descuentan solos con la receta: se rehacen los que ya se habían aplicado.
    const recalculo = notaRecalculo(await recalcularSiHaceFalta(tx, ctx.identidad, args.fecha), args.fecha);
    for (const l of lineas) {
      const queda = existencias(await movimientosInsumo(tx, empresaId, l.insumo.id));
      filas.push({ insumo: l.insumo.nombre, unidad: l.insumo.unidad, cantidad: l.cantidad, queda });
    }
    const kg = redondear2(kilosDe(filas) + (args.sobranteKg ?? 0));
    const negativos = filas.filter((f) => f.queda < 0);
    return {
      texto: `Tanda del ${fecha(args.fecha)} guardada, para ${plural(args.dias, 'día', 'días')}: ${numero(kilosDe(filas))} kg rebajados de bodega`
        + (args.sobranteKg ? `, más ${numero(args.sobranteKg)} kg de mezcla que ya había` : '')
        + (args.cabezas && kg ? ` (${numero(redondear2(kg / args.dias / args.cabezas))} kg por cabeza por día)` : '') + '.\n\n'
        + tabla(['Insumo', 'Se echó', 'Queda en bodega'], filas.map((f) => [f.insumo, `${numero(f.cantidad)} ${f.unidad}`, `${numero(f.queda)} ${f.unidad}`]))
        + (negativos.length ? `\n\nOjo: ${negativos.map((f) => f.insumo).join(', ')} ${negativos.length === 1 ? 'quedó' : 'quedaron'} en negativo: falta anotar una compra o hacer un conteo.` : '')
        + recalculo,
      datos: { tandaId, fecha: args.fecha, dias: args.dias, lineas: filas },
    };
  });

  agregar(server, ctx, 'ajustar_receta_mixer', {
    description: 'Sube o baja la dieta del mixer entera por un porcentaje (por ejemplo 10 % más porque el ganado quiere más comida), con la misma proporción. '
      + 'La cuenta la hace la herramienta y la dieta de antes queda guardada. Mire primero receta_mixer: el porcentaje va sobre la dieta que está vigente ahora, '
      + 'así que si la vigente ya tiene ese aumento no se vuelve a aplicar.',
    inputSchema: {
      porcentaje: z.number().min(-90).max(200).refine((n) => n !== 0, 'El porcentaje no puede ser 0').describe('10 = 10 % más; -10 = 10 % menos'),
      kgPorDiaAntes: z.number().positive().describe('Cuántos kilos por día suma la dieta vigente, según receta_mixer'),
      kgPorDiaDespues: z.number().positive().describe('Cuántos kilos por día va a sumar con el ajuste'),
      vigenteDesde: zFecha.describe('Desde qué día se da la dieta nueva; si no lo dijeron, hoy'),
      nota: z.string().max(300).optional().describe('Por qué se cambió, sin kilos ni totales'),
    },
    annotations: REGISTRO,
  }, async (args: { porcentaje: number; kgPorDiaAntes: number; kgPorDiaDespues: number; vigenteDesde: string; nota?: string }, tx) => {
    const actual = (await recetasDe(tx, empresaId)).find((r) => r.vigenteDesde <= args.vigenteDesde);
    if (!actual) throw new ErrorFinca('No hay una dieta guardada para ajustar. Diga qué lleva por día y se guarda con cambiar_receta_mixer.');
    const antes = kilosDe(actual.lineas);
    const lineas = escalar(actual.lineas, 1 + args.porcentaje / 100);
    const despues = kilosDe(lineas);
    // Lo que la persona leyó en la tarjeta tiene que ser lo que se guarda: si no, alguien aplicaría el 10 % dos veces.
    const cerca = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.5, b * 0.005);
    if (antes && (!cerca(args.kgPorDiaAntes, antes) || !cerca(args.kgPorDiaDespues, despues))) {
      throw new ErrorFinca(`No se cambió nada: la dieta vigente suma ${numero(antes)} kg por día y con ${numero(args.porcentaje)} % quedaría en ${numero(despues)} kg, no de ${numero(args.kgPorDiaAntes)} a ${numero(args.kgPorDiaDespues)}. Aclare con la persona a cuántos kilos quiere llegar.`);
    }
    if (lineas.some((l) => l.cantidad <= 0)) throw new ErrorFinca('Con ese porcentaje algún insumo queda en cero. No se cambió nada.');
    const nuevas = [];
    for (const l of lineas) nuevas.push({ insumoId: (await exigirInsumo(tx, empresaId, l.insumo)).id, cantidad: l.cantidad });
    const cambio = `${numero(Math.abs(args.porcentaje))} % ${args.porcentaje > 0 ? 'más' : 'menos'} que la dieta anterior`;
    const recetaId = await guardarReceta(tx, empresaId, {
      vigenteDesde: args.vigenteDesde, nota: args.nota?.trim() ? `${cambio}. ${args.nota.trim()}` : cambio, lineas: nuevas,
    });
    const { recalculo, ojo } = await despuesDeCambiar(tx, ctx, args.vigenteDesde);
    return {
      texto: `Dieta con ${cambio}, desde el ${fecha(args.vigenteDesde)}${antes ? `: pasa de ${numero(antes)} a ${numero(despues)} kg por día` : ''}.\n\n`
        + tabla(['Insumo', 'Antes por día', 'Ahora por día'], lineas.map((l, i) => [l.insumo, `${numero(actual.lineas[i].cantidad)} ${l.unidad}`, `${numero(l.cantidad)} ${l.unidad}`]))
        + recalculo + (ojo ? `\n\n${ojo}` : ''),
      datos: { recetaId, vigenteDesde: args.vigenteDesde, kgPorDiaAntes: antes, kgPorDia: despues, lineas },
    };
  });
}
