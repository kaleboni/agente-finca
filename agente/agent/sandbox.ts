import { defineSandbox } from 'eve/sandbox';
import { JustBashSandbox } from 'eve/sandbox/just-bash';

// La sandbox solo guarda los adjuntos que eve le pasa al modelo (fotos y PDF de facturas).
// just-bash elegido a mano: funciona igual en desarrollo y en el servidor, sin Docker ni procesos nativos.
// El modelo no tiene bash ni archivos (defaultTools: false): no ejecuta nada ahí.
export const environment = JustBashSandbox.environment({ autoInstall: false });

export default defineSandbox(() => environment.open());
