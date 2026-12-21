import { repartirProporcional, repartirNota, aColones, type LineaRegistrada } from '../calculos/facturas.js';
import { repartir } from '../calculos/dinero.js';
import { redondear2 } from '../calculos/numeros.js';
import { comoSistema } from '../db/sesion.js';
import type { Almacen } from '../documentos/almacen.js';
import { leerXmlHacienda, NOMBRE_TIPO, type Comprobante, type LineaComprobante, type RespuestaHacienda } from '../documentos/hacienda.js';
import { ErrorFinca } from '../errores.js';
import { normalizar } from '../herramientas/comun.js';
import { colones, fecha } from '../herramientas/formato.js';
import type { Identidad, Tx } from '../tipos.js';
import { documentoVisible, MIME_XML } from './documentos.js';

/** Un XML de Hacienda guardado en el catálogo, ya leído. */
export interface XmlLeido<T = Comprobante | RespuestaHacienda> {
  documento: { id: string; nombre: string };
  xml: T;
}

/** Lee el XML de un documento de la finca (visible para quien pregunta). */
export async function leerDocumentoXml(tx: Tx, almacen: Almacen | undefined, empresaId: string, documentoId: string): Promise<XmlLeido> {
  const d = await documentoVisible(tx, empresaId, documentoId);
  if (!d) throw new ErrorFinca('No encontré ese documento.');
  if (d.mime !== MIME_XML) throw new ErrorFinca(`${d.nombre} no es un XML de Hacienda (es una foto o un PDF): léalo como siempre.`);
  if (!almacen) throw new ErrorFinca('Este servidor no tiene dónde guardar archivos.');
  return { documento: { id: d.id, nombre: d.nombre }, xml: leerXmlHacienda(await almacen.leer(d.ruta)) };
}

export async function leerComprobante(tx: Tx, almacen: Almacen | undefined, empresaId: string, documentoId: string): Promise<XmlLeido<Comprobante>> {
  const l = await leerDocumentoXml(tx, almacen, empresaId, documentoId);
  if (l.xml.clase !== 'comprobante') {
    throw new ErrorFinca(`${l.documento.nombre} es la respuesta de Hacienda, no la factura: mande también el XML de la factura. No se guardó nada.`);
  }
  return l as XmlLeido<Comprobante>;
}

/** La línea tal como se guarda en facturas_electronicas.lineas (y como la ven el agente y la app). */
export const lineaGuardada = (l: LineaComprobante) => ({
  numero: l.numero, cabys: l.cabys, descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad,
  precioUnitario: l.precioUnitario, descuento: l.descuento, impuesto: l.impuesto, tarifaIva: l.tarifaIva, total: l.total, cargo: l.cargo,
});

export interface DestinoRegistrado {
  linea: number;
  destino: 'insumo' | 'gasto' | 'compra' | 'omitida' | 'ajuste';
  tabla: string | null;
  registroId: string | null;
  monto: number;
}

export interface FacturaRegistrada {
  id: string;
  tipo: string;
  consecutivo: string;
  emisor: string;
  emisorCedula: string;
  fechaEmision: string;
  registradaEl: string;
  moneda: string;
  tipoCambio: number;
  total: number;
  estadoHacienda: 'aceptado' | 'rechazado' | null;
  detalleHacienda: string | null;
  documentoId: string;
  respuestaDocumentoId: string | null;
  lineas: (ReturnType<typeof lineaGuardada>)[];
  destinos: DestinoRegistrado[];
}

/** La factura ya registrada en esta finca con esa clave, o null. */
export async function facturaPorClave(tx: Tx, empresaId: string, clave: string): Promise<FacturaRegistrada | null> {
  const f = (await tx.query<Omit<FacturaRegistrada, 'destinos'>>(
    `select id, tipo, consecutivo, emisor_nombre as emisor, emisor_cedula as "emisorCedula", to_char(fecha_emision at time zone 'America/Costa_Rica', 'YYYY-MM-DD') as "fechaEmision",
            to_char(creado_en at time zone 'America/Costa_Rica', 'YYYY-MM-DD') as "registradaEl", moneda, tipo_cambio::float8 as "tipoCambio",
            total::float8 as total, estado_hacienda as "estadoHacienda", detalle_hacienda as "detalleHacienda", documento_id as "documentoId",
            respuesta_documento_id as "respuestaDocumentoId", lineas
       from facturas_electronicas where empresa_id = $1 and clave = $2`, [empresaId, clave])).rows[0];
  if (!f) return null;
  const destinos = (await tx.query<DestinoRegistrado>(
    `select linea, destino, registro_tabla as tabla, registro_id as "registroId", monto::float8 as monto
       from facturas_lineas where empresa_id = $1 and factura_id = $2 order by linea, creado_en`, [empresaId, f.id])).rows;
  return { ...f, destinos };
}

const DESTINO_LEGIBLE: Record<string, string> = { insumo: 'entrada de insumo', gasto: 'gasto', compra: 'compra de ganado', ajuste: 'ajuste', omitida: 'omitida' };

/** "2 gastos y 1 entrada de insumo" para decir a dónde fue una factura. */
export function resumenDestinos(destinos: DestinoRegistrado[]): string {
  const cuenta = new Map<string, Set<string>>();
  for (const d of destinos) {
    if (!d.registroId) continue;
    cuenta.set(d.destino, (cuenta.get(d.destino) ?? new Set()).add(d.registroId));
  }
  const partes = [...cuenta].map(([destino, ids]) => {
    const n = ids.size;
    const nombre = DESTINO_LEGIBLE[destino] ?? destino;
    return `${n} ${n === 1 ? nombre : nombre === 'entrada de insumo' ? 'entradas de insumo' : nombre === 'compra de ganado' ? 'compras de ganado' : `${nombre}s`}`;
  });
  return partes.length ? partes.join(' y ') : 'sin registros';
}

/** Si ya está registrada, el error que lo dice (y no se guarda nada). */
export function exigirNoRegistrada(ya: FacturaRegistrada | null, c: Comprobante): void {
  if (!ya) return;
  throw new ErrorFinca(`${NOMBRE_TIPO[c.tipo]} ${c.consecutivo} de ${c.emisor.nombre} ya se registró el ${fecha(ya.registradaEl)} `
    + `(${resumenDestinos(ya.destinos)}). No se guardó nada.`);
}

/** Facturas viejas (anotadas a mano o con foto) con el mismo número: puede ser la misma factura. */
export async function posiblesDuplicados(tx: Tx, empresaId: string, consecutivo: string): Promise<string[]> {
  const secuencia = consecutivo.slice(10);
  const numeros = [...new Set([consecutivo, secuencia, secuencia.replace(/^0+/, '')].filter(Boolean))];
  const filas = (await tx.query<{ que: string; fecha: string; numero: string }>(
    `select 'compra de ganado' as que, to_char(fecha, 'YYYY-MM-DD') as fecha, numero_factura as numero from compras
      where empresa_id = $1 and numero_factura = any($2) and id not in (select registro_id from facturas_lineas where empresa_id = $1 and registro_id is not null)
     union all
     select 'entrada de ' || i.nombre, to_char(m.fecha, 'YYYY-MM-DD'), c.numero_factura from insumo_compras c
       join insumo_movimientos m on m.id = c.movimiento_id join insumos i on i.id = m.insumo_id
      where c.empresa_id = $1 and c.numero_factura = any($2)
        and m.id not in (select registro_id from facturas_lineas where empresa_id = $1 and registro_id is not null)`,
    [empresaId, numeros])).rows;
  return filas.map((f) => `${f.que} del ${fecha(f.fecha)} con la factura ${f.numero}`);
}

/** La llave con la que se recuerda una línea de un proveedor: su CABYS o, si no trae, la descripción. */
export const codigoLinea = (l: { cabys: string | null; descripcion: string }): string =>
  l.cabys ?? `detalle:${normalizar(l.descripcion)}`.slice(0, 120);

export interface Sugerencia {
  destino: 'insumo' | 'gasto';
  insumo: string | null;
  unidad: string | null;
  categoria: string | null;
  /** 'proveedor': lo mismo de este proveedor; 'otro_proveedor': el mismo CABYS de otro proveedor. */
  por: 'proveedor' | 'otro_proveedor';
}

/** Lo que la finca ya decidió antes para cada línea (por proveedor y CABYS; si no, el mismo CABYS de otro proveedor). */
export async function sugerencias(tx: Tx, empresaId: string, c: Comprobante): Promise<Map<number, Sugerencia>> {
  const codigos = [...new Set(c.lineas.map(codigoLinea))];
  const filas = (await tx.query<{ codigo: string; cedula: string; destino: 'insumo' | 'gasto'; insumo: string | null; unidad: string | null; categoria: string | null }>(
    `select c.codigo, c.emisor_cedula as cedula, c.destino, i.nombre as insumo, i.unidad, c.categoria
       from clasificacion_proveedor c left join insumos i on i.id = c.insumo_id
      where c.empresa_id = $1 and c.codigo = any($2) order by c.creado_en desc`, [empresaId, codigos])).rows;
  const r = new Map<number, Sugerencia>();
  for (const l of c.lineas) {
    const codigo = codigoLinea(l);
    const propia = filas.find((f) => f.codigo === codigo && f.cedula === c.emisor.cedula);
    const ajena = l.cabys ? filas.find((f) => f.codigo === codigo) : undefined;
    const f = propia ?? ajena;
    if (f) r.set(l.numero, { destino: f.destino, insumo: f.insumo, unidad: f.unidad, categoria: f.categoria, por: propia ? 'proveedor' : 'otro_proveedor' });
  }
  return r;
}

/** Recuerda a dónde fue la línea de este proveedor, para que la próxima factura llegue clasificada. */
export async function recordarClasificacion(tx: Tx, empresaId: string, cedula: string, l: LineaComprobante,
  d: { destino: 'insumo'; insumoId: string } | { destino: 'gasto'; categoria: string }): Promise<void> {
  await tx.query(
    `insert into clasificacion_proveedor (empresa_id, emisor_cedula, codigo, destino, insumo_id, categoria) values ($1, $2, $3, $4, $5, $6)
     on conflict (empresa_id, emisor_cedula, codigo) do update set destino = excluded.destino, insumo_id = excluded.insumo_id, categoria = excluded.categoria`,
    [empresaId, cedula, codigoLinea(l), d.destino, d.destino === 'insumo' ? d.insumoId : null, d.destino === 'gasto' ? d.categoria : null]);
}

/** Guarda la factura (la clave única por finca frena una segunda vez) y devuelve su id. */
export async function guardarFactura(tx: Tx, empresaId: string, c: Comprobante, documentoId: string,
  respuesta?: { xml: RespuestaHacienda; documentoId: string }): Promise<string> {
  const referencia = c.referencias.find((r) => r.numero)?.numero?.slice(0, 50) ?? null;
  return (await tx.query<{ id: string }>(
    `insert into facturas_electronicas (empresa_id, clave, tipo, version, consecutivo, fecha_emision, emisor_nombre, emisor_cedula, moneda, tipo_cambio,
       total, total_impuesto, lineas, referencia_clave, documento_id, estado_hacienda, detalle_hacienda, respuesta_documento_id)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18) returning id`,
    [empresaId, c.clave, c.tipo, c.version, c.consecutivo, c.fechaEmision, c.emisor.nombre.slice(0, 200), c.emisor.cedula.slice(0, 20), c.moneda,
      c.tipoCambio, c.totales.comprobante, c.totales.impuesto, JSON.stringify(c.lineas.map(lineaGuardada)), referencia, documentoId,
      respuesta?.xml.estado ?? null, respuesta?.xml.detalle || null, respuesta?.documentoId ?? null])).rows[0].id;
}

export async function guardarDestinos(tx: Tx, empresaId: string, facturaId: string, destinos: DestinoRegistrado[]): Promise<void> {
  for (const d of destinos) {
    await tx.query(
      `insert into facturas_lineas (empresa_id, factura_id, linea, destino, registro_tabla, registro_id, monto) values ($1, $2, $3, $4, $5, $6, $7)`,
      [empresaId, facturaId, d.linea, d.destino, d.tabla, d.registroId, d.monto]);
  }
}

/**
 * La respuesta de Hacienda para una factura ya registrada: guarda si fue aceptada o rechazada.
 * Corre como quien sube el XML (la RLS deja solo al dueño y al administrador). Devuelve el consecutivo si la encontró.
 */
export async function anotarRespuesta(tx: Tx, empresaId: string, r: RespuestaHacienda, documentoId: string): Promise<string | null> {
  return (await tx.query<{ consecutivo: string }>(
    `update facturas_electronicas set estado_hacienda = $3, detalle_hacienda = $4, respuesta_documento_id = $5
      where empresa_id = $1 and clave = $2 returning consecutivo`, [empresaId, r.clave, r.estado, r.detalle || null, documentoId])).rows[0]?.consecutivo ?? null;
}

/**
 * Al eliminar un registro que salió de una factura electrónica: se suelta de la factura, y si la factura se queda sin
 * registros se borra, para poder registrarla de nuevo. Devuelve los consecutivos de las facturas que quedaron libres.
 */
export async function soltarDeFactura(tx: Tx, empresaId: string, registroId: string): Promise<string[]> {
  const facturas = (await tx.query<{ factura_id: string }>(
    `delete from facturas_lineas where empresa_id = $1 and registro_id = $2 returning factura_id`, [empresaId, registroId])).rows.map((f) => f.factura_id);
  if (!facturas.length) return [];
  return (await tx.query<{ consecutivo: string }>(
    `delete from facturas_electronicas f where f.empresa_id = $1 and f.id = any($2::uuid[])
        and not exists (select 1 from facturas_lineas l where l.empresa_id = $1 and l.factura_id = f.id and l.registro_id is not null)
      returning f.consecutivo`, [empresaId, [...new Set(facturas)]])).rows.map((f) => f.consecutivo);
}

/** Una nota de crédito (resta) o de débito (suma) sobre los registros de la factura original. */
export async function aplicarNota(tx: Tx, identidad: Identidad, nota: Comprobante): Promise<{ destinos: DestinoRegistrado[]; texto: string[]; recalcularDesde: string | null; original: FacturaRegistrada }> {
  const { empresaId } = identidad;
  const clave = nota.referencias.map((r) => r.numero).find((n): n is string => !!n && /^\d{50}$/.test(n));
  if (!clave) throw new ErrorFinca('La nota no trae la clave de la factura que corrige: anote el ajuste a mano. No se guardó nada.');
  const original = await facturaPorClave(tx, empresaId, clave);
  if (!original) {
    throw new ErrorFinca(`La nota corrige la factura ${clave.slice(21, 41)}, que no está registrada aquí: registre primero esa factura. No se guardó nada.`);
  }
  if (original.tipo === 'nota_credito' || original.tipo === 'nota_debito') throw new ErrorFinca('La nota corrige otra nota: anote el ajuste a mano. No se guardó nada.');
  // Hacienda solo deja que una nota corrija facturas del mismo emisor: una nota de otro proveedor que cite esta clave
  // no puede bajarle el costo a lo que se le compró a este.
  if (original.emisorCedula !== nota.emisor.cedula) {
    throw new ErrorFinca(`La nota es de ${nota.emisor.nombre} (cédula ${nota.emisor.cedula}) y la factura ${original.consecutivo} es de ${original.emisor} (cédula ${original.emisorCedula}): una nota solo corrige facturas del mismo proveedor. No se guardó nada.`);
  }
  const signo = nota.tipo === 'nota_credito' ? -1 : 1;
  const originales: LineaRegistrada[] = original.destinos
    .filter((d) => d.registroId && d.tabla && d.destino !== 'ajuste' && d.destino !== 'omitida')
    .map((d) => {
      const l = original.lineas.find((x) => x.numero === d.linea);
      return { cabys: l?.cabys ?? null, descripcion: l?.descripcion ?? '', registroId: d.registroId!, tabla: d.tabla!, monto: d.monto };
    });
  if (!originales.length) throw new ErrorFinca('La factura original no tiene registros (todas sus líneas quedaron omitidas): no hay nada que corregir. No se guardó nada.');
  const reparto = repartirNota(nota.lineas.map((l) => ({ cabys: l.cabys, descripcion: l.descripcion, monto: aColones(l.total, nota.tipoCambio) })), originales);

  const destinos: DestinoRegistrado[] = [];
  const texto: string[] = [];
  let recalcularDesde: string | null = null;
  let linea = 1;
  for (const r of reparto) {
    const cambio = redondear2(signo * r.monto);
    if (r.tabla === 'gastos') {
      const g = (await tx.query<{ monto: number; fecha: string; categoria: string }>(
        `select monto::float8 as monto, to_char(fecha, 'YYYY-MM-DD') as fecha, categoria from gastos where empresa_id = $1 and id = $2`, [empresaId, r.registroId])).rows[0];
      if (!g) throw new ErrorFinca('Un gasto de la factura original ya no existe: anote el ajuste a mano. No se guardó nada.');
      const nuevo = redondear2(g.monto + cambio);
      if (nuevo < 0) throw new ErrorFinca(`La nota resta más (${colones(-cambio)}) de lo que tiene el gasto de ${g.categoria} (${colones(g.monto)}). No se guardó nada.`);
      const animales = (await tx.query<{ id: string }>(`select id from costos_animal where empresa_id = $1 and gasto_id = $2`, [empresaId, r.registroId])).rows;
      if (nuevo === 0) {
        // Anulada completa: el gasto se borra con su reparto (el reparto lo escribe y lo borra el sistema).
        // La línea de la factura original queda como historia (apunta a un gasto que ya no está).
        await comoSistema(tx, identidad, () => tx.query(`delete from costos_animal where empresa_id = $1 and gasto_id = $2`, [empresaId, r.registroId]));
        await tx.query(`delete from gastos where empresa_id = $1 and id = $2`, [empresaId, r.registroId]);
        texto.push(`El gasto de ${g.categoria} del ${fecha(g.fecha)} (${colones(g.monto)}) queda anulado: se borró.`);
      } else {
        await tx.query(`update gastos set monto = $3 where empresa_id = $1 and id = $2`, [empresaId, r.registroId, nuevo]);
        if (animales.length) {
          await comoSistema(tx, identidad, () => tx.query(`update costos_animal set monto = $3 where empresa_id = $1 and gasto_id = $2`,
            [empresaId, r.registroId, repartir(nuevo, animales.length)]));
        }
        texto.push(`Gasto de ${g.categoria} del ${fecha(g.fecha)}: de ${colones(g.monto)} a ${colones(nuevo)}.`);
      }
    } else if (r.tabla === 'insumo_movimientos') {
      const e = (await tx.query<{ cantidad: number; costo: number | null; fecha: string; insumo: string }>(
        `select m.cantidad::float8 as cantidad, c.costo_unitario::float8 as costo, to_char(m.fecha, 'YYYY-MM-DD') as fecha, i.nombre as insumo
           from insumo_movimientos m join insumos i on i.id = m.insumo_id left join insumo_compras c on c.movimiento_id = m.id
          where m.empresa_id = $1 and m.id = $2`, [empresaId, r.registroId])).rows[0];
      if (!e || e.costo === null) throw new ErrorFinca('Una entrada de insumo de la factura original ya no existe o no tiene costo: anote el ajuste a mano. No se guardó nada.');
      const totalNuevo = redondear2(e.cantidad * e.costo + cambio);
      if (totalNuevo <= 0) {
        throw new ErrorFinca(`La nota anula la compra de ${e.insumo} del ${fecha(e.fecha)}: si devolvió el insumo, elimine esa entrada con eliminar_registro. No se guardó nada.`);
      }
      const costo = redondear2(totalNuevo / e.cantidad);
      await tx.query(`update insumo_compras set costo_unitario = $3 where empresa_id = $1 and movimiento_id = $2`, [empresaId, r.registroId, costo]);
      if (!recalcularDesde || e.fecha < recalcularDesde) recalcularDesde = e.fecha;
      texto.push(`${e.insumo} del ${fecha(e.fecha)}: de ${colones(e.costo)} a ${colones(costo)} cada unidad.`);
    } else if (r.tabla === 'compras') {
      const lineas = (await tx.query<{ id: string; monto: number; total: number; peso: number; arete: string }>(
        `select cl.id, cl.monto::float8 as monto, cl.total_compra::float8 as total, a.peso_ingreso_kg::float8 as peso, a.arete
           from compra_lineas cl join animales a on a.id = cl.animal_id where a.empresa_id = $1 and a.compra_id = $2 order by a.creado_en`,
        [empresaId, r.registroId])).rows;
      if (!lineas.length) throw new ErrorFinca('La compra de la factura original ya no tiene animales: anote el ajuste a mano. No se guardó nada.');
      const partes = repartirProporcional(cambio, lineas.map((l) => l.total));
      for (const [i, l] of lineas.entries()) {
        const monto = redondear2(l.monto + partes[i]);
        if (monto <= 0) throw new ErrorFinca(`La nota deja en cero o menos la compra del animal ${l.arete || 'sin arete'}: corríjala a mano. No se guardó nada.`);
        await tx.query(`update compra_lineas set monto = $2, total_compra = $3, precio_kg = $4 where id = $1`,
          [l.id, monto, redondear2(l.total + partes[i]), redondear2(monto / l.peso)]);
      }
      texto.push(`Compra de ganado: ${signo < 0 ? 'se restaron' : 'se sumaron'} ${colones(Math.abs(cambio))}, repartidos entre ${lineas.length} animales según lo que costó cada uno.`);
    } else {
      continue;
    }
    destinos.push({ linea: linea++, destino: 'ajuste', tabla: r.tabla, registroId: r.registroId, monto: cambio });
  }
  return { destinos, texto, recalcularDesde, original };
}

/** Lo que la app muestra de un XML de Hacienda en el catálogo (en vez del archivo crudo). */
export interface ResumenXml {
  clase: 'comprobante' | 'respuesta';
  tipo: string;
  consecutivo: string;
  fecha: string | null;
  emisor: string | null;
  moneda: string | null;
  total: number | null;
  totalCrc: number | null;
  lineas: { numero: number; descripcion: string; cantidad: number; unidad: string; total: number }[];
  estadoHacienda: 'aceptado' | 'rechazado' | null;
  detalleHacienda: string | null;
  registrada: { el: string; como: string } | null;
}

export function resumenDeXml(xml: Comprobante | RespuestaHacienda, ya: FacturaRegistrada | null): ResumenXml {
  const registrada = ya ? { el: fecha(ya.registradaEl), como: resumenDestinos(ya.destinos) } : null;
  if (xml.clase === 'respuesta') {
    return {
      clase: 'respuesta', tipo: 'Respuesta de Hacienda', consecutivo: xml.clave.slice(21, 41), fecha: null, emisor: xml.emisorNombre,
      moneda: null, total: xml.total, totalCrc: null, lineas: [], estadoHacienda: xml.estado, detalleHacienda: xml.detalle || null, registrada,
    };
  }
  return {
    clase: 'comprobante', tipo: NOMBRE_TIPO[xml.tipo], consecutivo: xml.consecutivo, fecha: xml.fecha, emisor: xml.emisor.nombre,
    moneda: xml.moneda, total: xml.totales.comprobante, totalCrc: aColones(xml.totales.comprobante, xml.tipoCambio),
    lineas: xml.lineas.map((l) => ({ numero: l.numero, descripcion: l.descripcion, cantidad: l.cantidad, unidad: l.unidad, total: l.total })),
    estadoHacienda: ya?.estadoHacienda ?? null, detalleHacienda: ya?.detalleHacienda ?? null, registrada,
  };
}

/** El resumen de un XML del catálogo; null si el archivo ya no se puede leer como XML de Hacienda. */
export async function resumenXmlDocumento(tx: Tx, almacen: Almacen, empresaId: string, documentoId: string): Promise<ResumenXml | null> {
  try {
    const { xml } = await leerDocumentoXml(tx, almacen, empresaId, documentoId);
    return resumenDeXml(xml, await facturaPorClave(tx, empresaId, xml.clave));
  } catch (e) {
    if (e instanceof ErrorFinca) return null;
    throw e;
  }
}

/** La nota que queda en el catálogo para encontrar el XML buscando por proveedor o número. */
export function notaDeXml(xml: Comprobante | RespuestaHacienda): string {
  if (xml.clase === 'respuesta') {
    return `Respuesta de Hacienda (${xml.estado === 'aceptado' ? 'aceptada' : 'rechazada'}) a la factura ${xml.clave.slice(21, 41)}${xml.emisorNombre ? ` de ${xml.emisorNombre}` : ''}`;
  }
  return `${NOMBRE_TIPO[xml.tipo]} ${xml.consecutivo} de ${xml.emisor.nombre}`;
}
