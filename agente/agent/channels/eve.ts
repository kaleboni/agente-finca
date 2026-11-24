import { defaultEveAuth, eveChannel } from 'eve/channels/eve';
import { contextoDeAdjuntos } from '../lib/adjuntos.js';
import { fincaAuth } from '../lib/identidad.js';

// El canal web solo acepta usuarios con token y una finca propia (sin localDev: el agente siempre necesita una finca).
// Adjuntos para el modelo: fotos (JPG, PNG, WebP) y PDF de hasta 4 MB (eve los reenvía en cada llamada de la conversación).
// Los más grandes la app los guarda solo en el catálogo (20 MB) y el agente pide los datos.
// El id de cada documento adjunto (que la app manda en clientContext) queda guardado en la conversación.
export default eveChannel({
  auth: [fincaAuth()],
  uploadPolicy: { maxBytes: 4 * 1024 * 1024, allowedMediaTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] },
  onMessage(ctx) {
    return { auth: defaultEveAuth(ctx), context: contextoDeAdjuntos(ctx.eve.clientContext), clientContext: [] };
  },
});
