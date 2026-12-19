import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { veDinero } from '../auth/permisos.js';
import { DIAS_PESA_VIEJA, mismoTipo, resumenGrupo, textoLlegada, type Pronostico } from '../calculos/pronosticos.js';
import { redondear2 } from '../calculos/numeros.js';
import { costoCabezaDiaEstabulado } from '../dominio/estabulado.js';
import { pronosticosDeEmpresa, type AnimalConZona } from '../dominio/pronosticos.js';
import { ErrorFinca } from '../errores.js';
import type { Contexto } from '../servidor.js';
import { agregar, buscarAnimalPorArete, buscarZona, LECTURA, normalizar, REGISTRO } from './comun.js';
import { colones, fecha, kg, numero, tabla } from './formato.js';

/** Orden de una lista de animales: los que ya están, luego por fecha de llegada, y al final los que no tienen fecha. */
const orden = (p: Pronostico): string => (p.estado === 'listo' ? '0' : p.fecha ? `1${p.fecha}` : p.estado === 'no_engorda' ? '2' : '3');

const FALTA_PESO = 'La finca todavía no tiene peso de venta, y sin él no se puede calcular cuándo llegan. Pregunte a cuántos kilos vende '
  + '(uno para toda la finca y, si cambia, uno por tipo de animal). Lo guarda el dueño o el administrador.';

/** Pronóstico de venta y los umbrales de aviso (peso de venta y días de insumo). Sin IA: todo sale de las pesas y la bodega. */
export function registrarHerramientasPronosticos(server: McpServer, ctx: Contexto): void {
  const { empresaId, rol } = ctx.identidad;
  const dinero = veDinero(rol);

  agregar(server, ctx, 'pronostico_venta', {
    description: 'Cuándo llegan los animales al peso de venta, con lo que engordan por día según sus últimas pesas. '
      + 'Sin zona ni aretes da el resumen por zona; con zona o aretes, animal por animal. La confianza es baja con pocas pesas '
      + `o si la última tiene más de ${DIAS_PESA_VIEJA} días.`
      + (dinero ? ' En el estabulado suma lo que costaría alimentarlos hasta la venta.' : ''),
    inputSchema: {
      zona: z.string().min(1).optional().describe('Nombre de la zona para ver sus animales uno por uno'),
      aretes: z.array(z.string().min(1)).min(1).max(50).optional().describe('Aretes de los animales a revisar'),
    },
    annotations: LECTURA,
  }, async (args: { zona?: string; aretes?: string[] }, tx) => {
    const hoy = ctx.hoy();
    const { pesos, animales, sinPeso } = await pronosticosDeEmpresa(tx, empresaId, hoy);
    if (!pesos.length) return { texto: FALTA_PESO, datos: { faltaPesoVenta: true } };

    // Costo de alimentar hasta la venta: solo en el estabulado (es lo único con costo diario) y solo para quien ve plata.
    const estabulado = new Set((await tx.query<{ id: string }>(
      `select id from zonas where empresa_id = $1 and tipo = 'estabulado'`, [empresaId])).rows.map((z) => z.id));
    const costoDia = dinero && animales.some((a) => a.zonaId && estabulado.has(a.zonaId)) ? await costoCabezaDiaEstabulado(tx, empresaId, hoy) : null;
    const alimento = (a: AnimalConZona): number | null =>
      costoDia !== null && a.zonaId && estabulado.has(a.zonaId) && a.pronostico.dias !== null ? redondear2(costoDia * a.pronostico.dias) : null;

    const pesosTexto = pesos.map((p) => `${p.tipo ?? 'toda la finca'} ${kg(p.pesoKg)}`).join('; ');
    const notas: string[] = [`Peso de venta: ${pesosTexto}.`];
    if (sinPeso.length) notas.push(`Sin peso de venta (no salen): ${sinPeso.join(', ')}.`);
    if (costoDia !== null) notas.push(`Alimento del estabulado: ${colones(costoDia)} por cabeza al día (últimos 7 días).`);

    const fila = (a: AnimalConZona) => {
      const p = a.pronostico;
      return [
        a.arete, a.tipo, a.zona, kg(p.pesoHoyKg), p.tendencia.kgDia === null ? '—' : `${numero(p.tendencia.kgDia)} kg/día`, kg(p.pesoVentaKg),
        textoLlegada(p), p.tendencia.confianza === 'alta' ? 'alta' : `baja: ${p.tendencia.motivo}`,
        ...(costoDia !== null ? [alimento(a) === null ? null : colones(alimento(a)!)] : []),
      ];
    };
    const columnas = ['Arete', 'Tipo', 'Zona', 'Peso hoy (estimado)', 'Engorda', 'Peso de venta', 'Llega', 'Confianza',
      ...(costoDia !== null ? ['Alimento hasta la venta'] : [])];
    const datoAnimal = (a: AnimalConZona) => ({
      arete: a.arete, tipo: a.tipo, zona: a.zona, ...a.pronostico, ...(costoDia !== null ? { alimentoHastaVenta: alimento(a) } : {}),
    });

    if (args.aretes || args.zona) {
      let lista: AnimalConZona[];
      const faltan: string[] = [];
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
          const a = animales.find((x) => x.id === b.id);
          if (a) lista.push(a);
          else faltan.push(b.estado !== 'en_finca' ? `${b.arete} ya no está en la finca` : `${b.arete} (${b.tipo}) no tiene peso de venta`);
        }
      } else {
        const z = await buscarZona(tx, empresaId, args.zona!);
        lista = animales.filter((a) => a.zonaId === z.id);
        if (!lista.length) return { texto: `En ${z.nombre} no hay animales con peso de venta. ${notas.join(' ')}`, datos: { animales: [] } };
      }
      lista.sort((x, y) => orden(x.pronostico).localeCompare(orden(y.pronostico)) || x.arete.localeCompare(y.arete, 'es', { numeric: true }));
      return {
        texto: [tabla(columnas, lista.map(fila)), ...(faltan.length ? [`No salen: ${faltan.join('; ')}.`] : []), notas.join(' ')].join('\n\n'),
        datos: { pesosVenta: pesos, animales: lista.map(datoAnimal), noSalen: faltan },
      };
    }

    if (!animales.length) return { texto: `No hay animales en finca con peso de venta. ${notas.join(' ')}`, datos: { zonas: [] } };
    const grupos = new Map<string, AnimalConZona[]>();
    for (const a of animales) grupos.set(a.zona ?? 'Sin zona', [...(grupos.get(a.zona ?? 'Sin zona') ?? []), a]);
    const ventanas = [...new Set(animales.map((a) => a.avisoDias))];
    const zonas = [...grupos].sort(([x], [y]) => x.localeCompare(y)).map(([zona, lista]) => {
      const costos = lista.map(alimento).filter((c): c is number => c !== null);
      return { zona, ...resumenGrupo(lista), ...(costoDia !== null ? { alimentoHastaVenta: costos.length ? redondear2(costos.reduce((s, c) => s + c, 0)) : null } : {}) };
    });
    const proximos = animales.filter((a) => a.pronostico.estado === 'en_camino')
      .sort((x, y) => x.pronostico.fecha!.localeCompare(y.pronostico.fecha!)).slice(0, 10);
    const texto = [
      tabla(['Zona', 'Cabezas', 'Engorda (kg/día)', 'Ya en el peso', ventanas.length === 1 ? `Llegan en ${ventanas[0]} días` : 'Llegan pronto', 'Llega la mitad', 'Llega el último',
        'Sin pesas', 'No engordan', ...(costoDia !== null ? ['Alimento hasta la venta'] : [])],
      zonas.map((z) => [z.zona, z.cabezas, z.kgDia ? `${numero(z.kgDia.promedio)} (de ${numero(z.kgDia.minimo)} a ${numero(z.kgDia.maximo)})` : '—', z.listos, z.pronto, z.mitad ? fecha(z.mitad) : '—', z.ultimo ? fecha(z.ultimo) : '—', z.sinRitmo, z.noEngordan,
        ...(costoDia !== null ? [z.alimentoHastaVenta == null ? null : colones(z.alimentoHastaVenta)] : [])])),
      ...(proximos.length ? [`Los próximos en llegar:\n${tabla(columnas, proximos.map(fila))}`] : []),
      notas.join(' '),
    ].join('\n\n');
    return { texto, datos: { pesosVenta: pesos, zonas, proximos: proximos.map(datoAnimal) } };
  });

  agregar(server, ctx, 'configurar_peso_venta', {
    description: 'Guarda a cuántos kilos vende la finca (sin tipo) o un tipo de animal que se vende a otro peso (novillas, toros...), '
      + 'y con cuántos días de anticipación avisar que llegan (15 si no se dice). Si ya había uno, lo cambia.',
    inputSchema: {
      pesoKg: z.number().min(100).max(1500).describe('Peso de venta en kilos'),
      tipo: z.string().min(1).max(40).optional().describe('Tipo de animal como lo usa la finca; sin tipo, es el peso de toda la finca'),
      avisoDias: z.number().int().min(1).max(90).optional().describe('Días de anticipación del aviso de las 6 a. m.'),
    },
    annotations: REGISTRO,
  }, async (args: { pesoKg: number; tipo?: string; avisoDias?: number }, tx) => {
    let tipo: string | null = null;
    if (args.tipo) {
      const tipos = (await tx.query<{ tipo: string }>(
        `select tipo from animales where empresa_id = $1 group by tipo order by count(*) desc`, [empresaId])).rows.map((t) => t.tipo);
      tipo = tipos.find((t) => mismoTipo(t, args.tipo!)) ?? null;
      if (!tipo) {
        throw new ErrorFinca(`No hay animales de tipo ${args.tipo.trim()}, así que no guardé nada.`
          + (tipos.length ? ` Tipos en la finca: ${[...new Set(tipos.map((t) => t.trim()))].join(', ')}.` : ''));
      }
    }
    const fila = (await tx.query<{ peso_kg: number; aviso_dias: number }>(
      `insert into pesos_venta (empresa_id, tipo, clave, peso_kg, aviso_dias) values ($1, $2, $3, $4, coalesce($5::int, 15))
       on conflict (empresa_id, clave) do update set tipo = excluded.tipo, peso_kg = excluded.peso_kg,
         aviso_dias = coalesce($5::int, pesos_venta.aviso_dias)
       returning peso_kg, aviso_dias`,
      [empresaId, tipo, tipo ? normalizar(tipo) : '', args.pesoKg, args.avisoDias ?? null])).rows[0];
    const quien = tipo ? `los animales de tipo ${tipo} se venden` : 'la finca vende';
    return {
      texto: `Listo: ${quien} a ${kg(Number(fila.peso_kg))}. El aviso de las 6 a. m. sale ${fila.aviso_dias} días antes de que lleguen.`,
      datos: { tipo, pesoKg: Number(fila.peso_kg), avisoDias: fila.aviso_dias },
    };
  });

  agregar(server, ctx, 'configurar_aviso_insumo', {
    description: 'Cambia con cuántos días de anticipación avisar que un insumo se acaba (7 si nunca se cambió). '
      + 'Sin insumo, cambia todos los que hay.',
    inputSchema: {
      avisoDias: z.number().int().min(1).max(90).describe('Avisar cuando el insumo alcance para menos de estos días'),
      insumo: z.string().min(1).optional().describe('El insumo; sin insumo, todos'),
    },
    annotations: REGISTRO,
  }, async (args: { avisoDias: number; insumo?: string }, tx) => {
    const insumos = (await tx.query<{ id: string; nombre: string }>(`select id, nombre from insumos where empresa_id = $1 order by nombre`, [empresaId])).rows;
    if (!insumos.length) throw new ErrorFinca('La finca no tiene insumos anotados todavía, así que no guardé nada.');
    let cambiar = insumos;
    if (args.insumo) {
      const i = insumos.find((x) => normalizar(x.nombre) === normalizar(args.insumo!));
      if (!i) throw new ErrorFinca(`No encontré el insumo ${args.insumo.trim()}, así que no guardé nada. Insumos: ${insumos.map((x) => x.nombre).join(', ')}.`);
      cambiar = [i];
    }
    await tx.query(`update insumos set aviso_dias = $2 where empresa_id = $1 and id = any($3::uuid[])`, [empresaId, args.avisoDias, cambiar.map((i) => i.id)]);
    return {
      texto: `Listo: el aviso sale cuando ${cambiar.length === 1 ? `${cambiar[0].nombre} alcance` : 'cada insumo alcance'} para menos de ${args.avisoDias} días.`
        + (args.insumo ? '' : ' Los insumos nuevos empiezan con 7 días.'),
      datos: { avisoDias: args.avisoDias, insumos: cambiar.map((i) => i.nombre) },
    };
  });
}
