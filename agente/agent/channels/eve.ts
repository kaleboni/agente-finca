import { defaultEveAuth, eveChannel } from 'eve/channels/eve';
import { contextoDeAdjuntos } from '../lib/adjuntos.js';
import { fincaAuth } from '../lib/identidad.js';

// El canal web solo acepta usuarios con token y una finca propia (sin localDev: el agente siempre necesita una finca).
// Adjuntos: fotos (JPG, PNG, WebP) y PDF de hasta 20 MB, como el catálogo del MCP.
// El id de cada documento adjunto (que la app manda en clientContext) queda guardado en la conversación.
export default eveChannel({
  auth: [fincaAuth()],
  uploadPolicy: { maxBytes: 20 * 1024 * 1024, allowedMediaTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] },
  onMessage(ctx) {
    return { auth: defaultEveAuth(ctx), context: contextoDeAdjuntos(ctx.eve.clientContext), clientContext: [] };
  },
});
