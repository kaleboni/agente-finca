import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import type { Almacen } from '../../src/documentos/almacen.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { resolverIdentidad } from '../../src/auth/identidad.js';
import { crearServidor } from '../../src/servidor.js';
import type { Db } from '../../src/tipos.js';
import { IDS } from './db.js';

export const HOY = '2026-11-23';

export type Usuario = Exclude<keyof typeof IDS, 'biv' | 'otra'>;

/** Cliente MCP en memoria, como ese usuario (en BIV; dueno2 en OTRA). */
export async function clienteComo(db: Db, usuario: Usuario, hoy: string = HOY, almacen?: Almacen): Promise<Client> {
  const empresa = usuario === 'dueno2' ? IDS.otra : IDS.biv;
  const identidad = await resolverIdentidad(db, IDS[usuario], empresa, 'prueba');
  const servidor = crearServidor({ db, identidad, hoy: () => hoy, almacen });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await servidor.connect(a);
  const cliente = new Client({ name: 'prueba', version: '0' });
  await cliente.connect(b);
  return cliente;
}

export interface Resultado {
  texto: string;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  datos: any;
  /** Lo que el agente lee además de los datos (eve no le pasa el texto). */
  mensaje: string;
  error: boolean;
}

/** Llama una herramienta como ese usuario y devuelve texto, datos y si fue error. */
export async function llamar(db: Db, usuario: Usuario, herramienta: string, args: Record<string, unknown> = {}, hoy: string = HOY): Promise<Resultado> {
  const c = await clienteComo(db, usuario, hoy);
  try {
    const r = await c.callTool({ name: herramienta, arguments: args });
    const contenido = r.content as { type: string; text?: string }[];
    const { mensaje, ...datos } = (r.structuredContent ?? {}) as { mensaje?: string };
    return { texto: contenido.map((x) => x.text ?? '').join('\n'), datos: r.structuredContent && datos, mensaje: mensaje ?? '', error: r.isError === true };
  } finally {
    await c.close();
  }
}

export async function herramientasDe(db: Db, usuario: Usuario): Promise<string[]> {
  const c = await clienteComo(db, usuario);
  try {
    return (await c.listTools()).tools.map((t) => t.name).sort();
  } finally {
    await c.close();
  }
}
