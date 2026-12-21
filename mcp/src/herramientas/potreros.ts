import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { areaHa } from '../calculos/geometria.js';
import { explicarEpoca } from '../calculos/ganado.js';
import { DIAS_PROMEDIO, nivelVerde, textoNdvi, verdeDeZona, type VerdeDeZona } from '../calculos/ndvi.js';
import { sumarDias } from '../calculos/retiro.js';
import { lecturasDe, zonasDibujadas } from '../dominio/ndvi.js';
import type { Contexto } from '../servidor.js';
import { agregar, buscarZona, LECTURA } from './comun.js';
import { fecha, numero, tabla } from './formato.js';
import { regionDe } from './ganado.js';

const COMPARADO: Record<VerdeDeZona['comparado'], string> = {
  como_siempre: 'como siempre', mas_verde: 'más verde que de costumbre', menos_verde: 'menos verde que de costumbre',
  mucho_menos_verde: 'mucho menos verde que de costumbre', sin_historia: 'sin historia todavía',
};

const AVISO_NUBES = 'Un potrero "sin dato" es que las nubes o sus sombras lo taparon en la foto del satélite: no quiere decir pasto malo.';

/** Herramientas del mapa de potreros: el índice verde (NDVI) de cada uno, de las imágenes del satélite Sentinel-2. */
export function registrarHerramientasPotreros(server: McpServer, ctx: Contexto): void {
  const empresaId = ctx.identidad.empresaId;

  agregar(server, ctx, 'ndvi_potreros', {
    description: 'Índice verde (NDVI) de cada potrero dibujado en el mapa, de las imágenes del satélite: el último valor y su día, '
      + 'qué parte se vio sin nubes, y cómo está contra su propio promedio de 90 días; también la época según la región. '
      + 'Con un potrero, trae su historia.',
    inputSchema: {
      zona: z.string().min(1).optional().describe('Nombre del potrero para ver su historia (si falta, todos los dibujados)'),
      dias: z.number().int().min(7).max(180).optional().describe('Días de historia del potrero (por defecto 60)'),
    },
    annotations: LECTURA,
  }, async (args: { zona?: string; dias?: number }, tx) => {
    const hoy = ctx.hoy();
    const ep = explicarEpoca(await regionDe(tx, empresaId), hoy);
    const dibujadas = await zonasDibujadas(tx, empresaId);
    const sinDibujo = (await tx.query<{ n: number }>(
      `select count(*)::int as n from zonas where empresa_id = $1 and activa and tipo = 'potrero' and geometria is null`, [empresaId])).rows[0].n;
    const epoca = { epoca: ep.epoca, momento: ep.momento, explicacion: ep.texto };

    if (args.zona) {
      const zona = await buscarZona(tx, empresaId, args.zona);
      const dibujo = dibujadas.find((d) => d.id === zona.id);
      if (!dibujo) {
        return {
          texto: `${zona.nombre} todavía no está dibujado en el mapa: el dueño o el administrador lo dibuja en la app (menú → Mapa de potreros).`,
          datos: { zona: zona.nombre, dibujada: false, lecturas: [], epoca },
        };
      }
      const dias = args.dias ?? 60;
      const todas = (await lecturasDe(tx, empresaId, sumarDias(hoy, -Math.max(dias, DIAS_PROMEDIO + 20)), hoy)).get(zona.id) ?? [];
      const verde = verdeDeZona(todas);
      const lecturas = todas.filter((l) => l.fecha >= sumarDias(hoy, -dias)).sort((a, b) => b.fecha.localeCompare(a.fecha));
      const texto = [
        `${zona.nombre} · ${numero(areaHa(dibujo.geometria))} ha dibujadas · época: ${ep.momento}`,
        verde.ultima ? `Último verde: ${textoNdvi(verde.ultima.ndvi)} (${nivelVerde(verde.ultima.ndvi)}) el ${fecha(verde.ultima.fecha)}`
          + (verde.promedio !== null ? `; su promedio es ${textoNdvi(verde.promedio)}: ${COMPARADO[verde.comparado]}.` : '.')
          : 'Todavía no hay una lectura con dato de este potrero.',
        '',
        tabla(['Día', 'Verde', 'Se vio', 'Estado'], lecturas.map((l) => [
          fecha(l.fecha), l.ndvi === null ? null : textoNdvi(l.ndvi), `${numero(l.pctValido)} %`, l.estado === 'ok' ? 'ok' : 'sin dato (nubes)'])),
        '', ep.texto, AVISO_NUBES,
      ].join('\n');
      return { texto, datos: { zona: zona.nombre, dibujada: true, areaHa: areaHa(dibujo.geometria), verde, lecturas, epoca } };
    }

    if (!dibujadas.length) {
      return {
        texto: 'Todavía no hay zonas dibujadas en el mapa, así que no hay índice verde. El dueño o el administrador las dibuja en la app '
          + '(menú → Mapa de potreros); después, el satélite las lee los lunes y jueves en la madrugada.',
        datos: { zonas: [], sinDibujo, epoca },
      };
    }
    const por = await lecturasDe(tx, empresaId, sumarDias(hoy, -(DIAS_PROMEDIO + 20)), hoy);
    const zonas = dibujadas.map((d) => {
      const verde = verdeDeZona(por.get(d.id) ?? []);
      return { id: d.id, zona: d.nombre, tipo: d.tipo, areaHa: areaHa(d.geometria), ...verde };
    });
    const hayLecturas = zonas.some((x) => x.ultimaImagen);
    const texto = [
      `Índice verde del satélite (NDVI, de 0 a 1: más alto es más verde) · época: ${ep.momento}`,
      '',
      tabla(['Zona', 'Ha', 'Verde', 'Día', 'Contra su promedio', 'Última imagen'], zonas.map((x) => [
        x.zona, numero(x.areaHa),
        x.ultima ? `${textoNdvi(x.ultima.ndvi)} ${nivelVerde(x.ultima.ndvi)}` : null,
        x.ultima ? fecha(x.ultima.fecha) : null,
        x.cambio === null ? COMPARADO.sin_historia : `${x.cambio > 0 ? '+' : ''}${textoNdvi(x.cambio)} (${COMPARADO[x.comparado]})`,
        x.ultimaImagen ? `${fecha(x.ultimaImagen.fecha)}${x.ultimaImagen.estado === 'sin_dato' ? ' sin dato (nubes)' : ''}` : null,
      ])),
      ...(sinDibujo ? ['', `${sinDibujo} ${sinDibujo === 1 ? 'potrero no está dibujado' : 'potreros no están dibujados'} todavía.`] : []),
      ...(!hayLecturas ? ['', 'Todavía no se ha leído ninguna imagen: el satélite las lee los lunes y jueves en la madrugada.'] : []),
      '', ep.texto, AVISO_NUBES,
    ].join('\n');
    return { texto, datos: { zonas, sinDibujo, epoca } };
  });
}
