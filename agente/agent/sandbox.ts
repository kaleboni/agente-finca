import { DefaultSandbox, defineSandbox } from 'eve/sandbox';

// El agente no usa sandbox: no tiene bash ni archivos (defaultTools: false) y sus guías son un solo .md.
// Sin esto, `eve dev` instala just-bash en el proyecto por su cuenta.
export const environment = DefaultSandbox.environment({ justBash: { autoInstall: false } });

export default defineSandbox(() => environment.open());
