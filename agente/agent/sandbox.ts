import { defineSandbox } from 'eve/sandbox';
import { AlmacenSandbox } from './lib/sandbox-almacen.js';

// La sandbox solo guarda los adjuntos que eve le pasa al modelo (fotos y PDF de facturas), y los guarda en el almacén de
// la finca por el MCP: en Vercel no hay disco que dure entre un paso y otro (ver lib/sandbox-almacen.ts).
// El modelo no tiene bash ni archivos (defaultTools: false): no ejecuta nada ahí.
export const environment = AlmacenSandbox.environment();

export default defineSandbox(() => environment.open());
