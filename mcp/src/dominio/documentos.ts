import { comoSistema } from '../db/sesion.js';
import type { Almacen } from '../documentos/almacen.js';
import { ErrorFinca } from '../errores.js';
import { colones } from '../herramientas/formato.js';
import type { Identidad, Tx } from '../tipos.js';

export interface DocumentoResumen {
  id: string;
  nombre: string;
  tipo: string;
  origen: 'subido' | 'generado';
  mime: string;
  tamano: number;
  creadoEn: string;
  subidoPor: string;
  propio: boolean;
  recibido: boolean;
  conMiniatura: boolean;
  conversacion: string | null;
}

export type Pestana = 'documentos' | 'fotos' | 'generados' | 'recibidos';

export const MIME_XML = 'application/xml';

export const TIPOS_SUBIDA = ['foto', 'otro', 'guia', 'factura_compra', 'factura_insumo', 'factura_gasto', 'liquidacion_venta'] as const;

// Todas las consultas corren como el usuario: la RLS decide qué documentos ve. Además se limita a la finca activa.
const COLUMNAS = `d.id, d.nombre, d.tipo, d.origen, d.mime, d.tamano, d.creado_en as "creadoEn", d.creado_por as "subidoPor",
  d.creado_por = auth.uid() as propio,
  exists (select 1 from documento_envios e where e.documento_id = d.id and e.para = auth.uid()) as recibido,
  d.ruta_miniatura is not null as "conMiniatura", d.conversacion`;

const SIN_TILDES = (expr: string) => `translate(lower(${expr}), 'áéíóúüñ', 'aeiouun')`;

export async function listarDocumentos(tx: Tx, empresaId: string, f: { pestana?: Pestana; tipo?: string; desde?: string; hasta?: string; texto?: string; limite?: number } = {}): Promise<DocumentoResumen[]> {
  const donde = ['d.empresa_id = $1'];
  const params: unknown[] = [empresaId];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  if (f.pestana === 'fotos') donde.push(`d.origen = 'subido' and d.mime like 'image/%'`);
  if (f.pestana === 'documentos') donde.push(`d.origen = 'subido' and d.mime not like 'image/%'`);
  if (f.pestana === 'generados') donde.push(`d.origen = 'generado'`);
  if (f.pestana === 'recibidos') donde.push(`exists (select 1 from documento_envios e where e.documento_id = d.id and e.para = auth.uid())`);
  if (f.tipo) donde.push(`d.tipo = ${p(f.tipo)}`);
  if (f.desde) donde.push(`(d.creado_en at time zone 'America/Costa_Rica')::date >= ${p(f.desde)}::date`);
  if (f.hasta) donde.push(`(d.creado_en at time zone 'America/Costa_Rica')::date <= ${p(f.hasta)}::date`);
  if (f.texto?.trim()) {
    const t = p(`%${f.texto.trim()}%`);
    donde.push(`(${SIN_TILDES('d.nombre')} like ${SIN_TILDES(t)} or ${SIN_TILDES("coalesce(d.nota, '')")} like ${SIN_TILDES(t)})`);
  }
  const limite = Math.min(Math.max(f.limite ?? 100, 1), 200);
  return (await tx.query<DocumentoResumen>(
    `select ${COLUMNAS} from documentos d where ${donde.join(' and ')} order by d.creado_en desc limit ${limite}`, params)).rows;
}

interface FilaDocumento extends DocumentoResumen {
  ruta: string;
  rutaMiniatura: string | null;
  nota: string | null;
}

/** El documento si este usuario lo puede ver en esta finca; null si no (las rutas responden 404). */
export async function documentoVisible(tx: Tx, empresaId: string, id: string): Promise<FilaDocumento | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  return (await tx.query<FilaDocumento>(
    `select ${COLUMNAS}, d.ruta, d.ruta_miniatura as "rutaMiniatura", d.nota from documentos d where d.empresa_id = $1 and d.id = $2`,
    [empresaId, id])).rows[0] ?? null;
}

export async function detalleDocumento(tx: Tx, quien: Identidad, id: string) {
  const d = await documentoVisible(tx, quien.empresaId, id);
  if (!d) return null;
  // Registros vinculados que este usuario puede ver (la RLS esconde los de plata al peón).
  const vinculos = (await tx.query<{ tabla: string; id: string; texto: string }>(
    `select 'compras' as tabla, id, 'Compra en ' || subasta || ' del ' || to_char(fecha, 'DD/MM/YYYY') || coalesce(' (factura ' || numero_factura || ')', '') as texto
       from compras where empresa_id = $1 and documento_id = $2
     union all
     select 'gastos', id, 'Gasto de ' || categoria || ' del ' || to_char(fecha, 'DD/MM/YYYY') || ': ' || monto::text
       from gastos where empresa_id = $1 and documento_id = $2
     union all
     select 'insumo_compras', id, 'Compra de insumo' || coalesce(' (factura ' || numero_factura || ')', '')
       from insumo_compras where empresa_id = $1 and documento_id = $2
     union all
     select 'ventas_lotes', id, 'Venta en ' || coalesce(subasta, 'subasta') || ' del ' || to_char(fecha, 'DD/MM/YYYY')
       from ventas_lotes where empresa_id = $1 and documento_id = $2`, [quien.empresaId, id])).rows
    .map((v) => (v.tabla === 'gastos' ? { ...v, texto: v.texto.replace(/: ([\d.]+)$/, (_, m: string) => `: ${colones(Number(m))}`) } : v));
  const enviadosA = (await tx.query<{ para: string; creadoEn: string }>(
    `select para, creado_en as "creadoEn" from documento_envios where documento_id = $1 and creado_por = auth.uid() order by creado_en`, [id])).rows;
  const correos = await correosDe(tx, quien, enviadosA.map((e) => e.para));
  const { ruta: _r, rutaMiniatura: _m, ...resto } = d;
  return { ...resto, vinculos, envios: enviadosA.map((e) => ({ ...e, email: correos.get(e.para) ?? '' })) };
}

/** Correos de usuarios de la finca activa (se leen como el sistema: auth.users no es visible para los usuarios). */
async function correosDe(tx: Tx, quien: Identidad, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const filas = await comoSistema(tx, quien, async () => (await tx.query<{ id: string; email: string }>(
    `select u.id, u.email from auth.users u join miembros m on m.usuario_id = u.id and m.empresa_id = $1 where u.id = any($2::uuid[])`,
    [quien.empresaId, ids])).rows);
  return new Map(filas.map((f) => [f.id, f.email]));
}

/** Los demás miembros de la finca activa, para elegir a quién mandarle un documento. */
export async function miembrosParaEnviar(tx: Tx, quien: Identidad): Promise<{ usuarioId: string; email: string; rol: string }[]> {
  return comoSistema(tx, quien, async () => (await tx.query<{ usuarioId: string; email: string; rol: string }>(
    `select m.usuario_id as "usuarioId", coalesce(u.email, '') as email, m.rol from miembros m left join auth.users u on u.id = m.usuario_id
      where m.empresa_id = $1 and m.usuario_id <> $2 order by m.rol, u.email`, [quien.empresaId, quien.usuarioId])).rows);
}

/**
 * Guarda un documento: primero la fila (la RLS decide si puede y la base fija la ruta finca/id) y después los bytes.
 * Si guardar los bytes falla, la transacción se deshace y no queda fila.
 */
export async function guardarDocumento(tx: Tx, almacen: Almacen, d: {
  empresaId: string; origen: 'subido' | 'generado'; tipo: string; nombre: string; bytes: Uint8Array; mime: string;
  miniatura?: Uint8Array; dinero: boolean; conversacion?: string | null; nota?: string | null;
}): Promise<DocumentoResumen> {
  const fila = (await tx.query<{ id: string; ruta: string; rutaMiniatura: string | null }>(
    `insert into documentos (empresa_id, origen, tipo, nombre, mime, tamano, ruta, ruta_miniatura, dinero, conversacion, nota)
     values ($1, $2, $3, $4, $5, $6, 'pendiente', $7, $8, $9, $10) returning id, ruta, ruta_miniatura as "rutaMiniatura"`,
    [d.empresaId, d.origen, d.tipo, d.nombre.slice(0, 200), d.mime, d.bytes.length, d.miniatura ? 'pendiente' : null, d.dinero,
      d.conversacion?.slice(0, 200) ?? null, d.nota?.trim().slice(0, 500) || null])).rows[0];
  await almacen.guardar(fila.ruta, d.bytes, d.mime);
  if (d.miniatura && fila.rutaMiniatura) await almacen.guardar(fila.rutaMiniatura, d.miniatura, 'image/jpeg');
  const r = await documentoVisible(tx, d.empresaId, fila.id);
  const { ruta: _r, rutaMiniatura: _m, nota: _n, ...resumen } = r!;
  return resumen;
}

/** Manda el documento a otro miembro. La base revisa que el que recibe pueda ver ese tipo. */
export async function enviarDocumento(tx: Tx, quien: Identidad, id: string, para: string): Promise<'enviado' | 'no_existe'> {
  const d = await documentoVisible(tx, quien.empresaId, id);
  if (!d) return 'no_existe';
  const puede = (await tx.query<{ ok: boolean }>(`select puede_recibir($1, $2) as ok`, [id, para])).rows[0].ok;
  if (!puede) throw new ErrorFinca('Esa persona no puede ver ese tipo de documento.');
  await tx.query(
    `insert into documento_envios (empresa_id, documento_id, para) values ($1, $2, $3) on conflict (documento_id, para) do nothing`,
    [quien.empresaId, id, para]);
  const envio = (await tx.query<{ id: string }>(
    `select id from documento_envios where documento_id = $1 and para = $2`, [id, para])).rows[0];
  const correo = (await correosDe(tx, quien, [quien.usuarioId])).get(quien.usuarioId) || 'Alguien de la finca';
  await comoSistema(tx, quien, () => tx.query(
    `insert into notificaciones (empresa_id, usuario_id, tipo, clave, texto, dinero)
     values ($1, $2, 'documento', $3, $4, $5) on conflict (usuario_id, clave) do nothing`,
    [quien.empresaId, para, `documento:${envio.id}`, `${correo} le mandó ${d.nombre}.`, false]));
  return 'enviado';
}

export type TipoVinculo = 'factura_compra' | 'factura_insumo' | 'factura_gasto' | 'liquidacion_venta';

/**
 * Deja el documento como la factura (o liquidación) de un registro: tipo y vinculado (la base deduce la plata del tipo).
 * Tiene que ser de esta finca y visible para quien registra; si no, no se guarda nada.
 */
export async function vincularDocumento(tx: Tx, empresaId: string, documentoId: string, tipo: TipoVinculo, opciones: { xml?: boolean } = {}): Promise<void> {
  const d = await documentoVisible(tx, empresaId, documentoId);
  if (!d) throw new ErrorFinca('No encontré ese documento.');
  // Una factura electrónica (XML) entra solo por registrar_factura_electronica o registrar_compra: así se revisa que no esté ya registrada.
  if (d.mime === MIME_XML && !opciones.xml) {
    throw new ErrorFinca('Ese documento es una factura electrónica (XML): regístrela con registrar_factura_electronica (o registrar_compra si es de una subasta), así no se registra dos veces. No se guardó nada.');
  }
  const n = (await tx.query(`update documentos set tipo = $3, vinculado = true where empresa_id = $1 and id = $2 returning id`,
    [empresaId, documentoId, tipo])).rows.length;
  if (!n) throw new ErrorFinca('No puede vincular ese documento: no es suyo.');
}

/** Borra la fila (si la RLS deja) y devuelve las rutas para borrar los bytes después de confirmar. */
export async function borrarDocumento(tx: Tx, quien: Identidad, id: string): Promise<{ rutas: string[] } | 'no_existe' | 'sin_permiso'> {
  const d = await documentoVisible(tx, quien.empresaId, id);
  if (!d) return 'no_existe';
  const borrado = (await tx.query(`delete from documentos where empresa_id = $1 and id = $2 returning id`, [quien.empresaId, id])).rows.length;
  if (!borrado) return 'sin_permiso';
  return { rutas: [d.ruta, ...(d.rutaMiniatura ? [d.rutaMiniatura] : [])] };
}
