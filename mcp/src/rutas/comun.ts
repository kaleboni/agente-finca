import type { Pedir } from '../precios/fuentes.js';
import type { Satelite } from '../satelite/sentinel.js';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Almacen } from '../documentos/almacen.js';
import { resolverIdentidad } from '../auth/identidad.js';
import type { Verificador } from '../auth/token.js';
import { ErrorToken } from '../errores.js';
import type { Canal, Db, Identidad } from '../tipos.js';

const CANALES: readonly Canal[] = ['app', 'whatsapp', 'prueba', 'sistema'];
const MAX_CUERPO = 1_000_000;

/** Lo que reciben todas las rutas HTTP del MCP. */
export interface OpcionesApp {
  db: Db;
  verificar: Verificador;
  hoy?: () => string;
  /** Entrada de desarrollo (POST /dev/entrar): solo con base local y DEV_LOGIN=1. */
  devLogin?: { secreto: string };
  /** Secreto de las rutas de servicio (tareas programadas, consumo de IA). */
  tareasSecreto?: string;
  /** Dónde se guardan los archivos de los documentos. */
  almacen?: Almacen;
  /** Cómo se piden las páginas de precios de subasta (en las pruebas, páginas guardadas). */
  pedirPagina?: Pedir;
  /** Cómo se llega a las imágenes del satélite (en las pruebas, un catálogo y GeoTIFF guardados). */
  satelite?: Satelite;
  /** Llave de ArcGIS para el fondo satelital de Esri en el mapa (ARCGIS_LLAVE). Sin llave, el fondo es la foto de Sentinel-2. */
  llaveMapa?: string;
}

export class ErrorPedido extends Error {
  constructor(public estado: number, mensaje: string) {
    super(mensaje);
  }
}

export function responder(res: ServerResponse, estado: number, cuerpo?: unknown, extra: Record<string, string> = {}): void {
  if (cuerpo === undefined) {
    res.writeHead(estado, extra);
    res.end();
    return;
  }
  res.writeHead(estado, { 'Content-Type': 'application/json; charset=utf-8', ...extra });
  res.end(JSON.stringify(cuerpo));
}

export async function leerJson(req: IncomingMessage, vacioPermitido = false): Promise<unknown> {
  const partes: Buffer[] = [];
  let largo = 0;
  for await (const parte of req) {
    largo += (parte as Buffer).length;
    if (largo > MAX_CUERPO) throw new ErrorPedido(413, 'El mensaje es demasiado grande.');
    partes.push(parte as Buffer);
  }
  const texto = Buffer.concat(partes).toString('utf8');
  if (!texto.trim() && vacioPermitido) return {};
  try {
    return JSON.parse(texto);
  } catch {
    throw new ErrorPedido(400, 'El cuerpo no es JSON válido.');
  }
}

export const encabezado = (req: IncomingMessage, nombre: string): string | undefined => {
  const v = req.headers[nombre];
  return Array.isArray(v) ? v[0] : v;
};

/** El usuario del token `Authorization: Bearer`. ErrorToken (401) si falta o no sirve. */
export async function usuarioDePedido(req: IncomingMessage, verificar: Verificador) {
  const auth = /^Bearer\s+(.+)$/i.exec(encabezado(req, 'authorization') ?? '');
  if (!auth) throw new ErrorToken('Falta el token de sesión.');
  return verificar(auth[1].trim());
}

/** Quién es el usuario en la finca del encabezado X-Empresa, por qué canal llega y de qué conversación. */
export async function identidadDePedido(req: IncomingMessage, o: Pick<OpcionesApp, 'db' | 'verificar'>): Promise<Identidad> {
  const { usuarioId } = await usuarioDePedido(req, o.verificar);
  const empresa = encabezado(req, 'x-empresa');
  if (!empresa) throw new ErrorPedido(400, 'Falta la finca (encabezado X-Empresa).');
  const canal = (encabezado(req, 'x-canal') ?? 'app') as Canal;
  if (!CANALES.includes(canal)) throw new ErrorPedido(400, `Canal no válido: ${canal}.`);
  const identidad = await resolverIdentidad(o.db, usuarioId, empresa, canal);
  const conversacion = encabezado(req, 'x-conversacion')?.trim().slice(0, 200);
  if (conversacion) identidad.conversacion = conversacion;
  return identidad;
}
