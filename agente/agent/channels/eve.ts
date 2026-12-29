import { defaultEveAuth, eveChannel } from 'eve/channels/eve';
import { contextoDeAdjuntos } from '../lib/adjuntos.js';
import { fincaAuth } from '../lib/identidad.js';
import { contextoParaSeguir } from '../lib/memoria.js';
import { lineaDeHoy } from '../lib/perfil.js';

// El canal web solo acepta usuarios con token y una finca propia (sin localDev: el agente siempre necesita una finca).
// Adjuntos para el modelo: fotos (JPG, PNG, WebP) y PDF (eve los reenvía en cada llamada de la conversación). La app manda
// hasta 3 MB por mensaje (Vercel corta los pedidos de más de 4,5 MB y el archivo va en base64); lo más grande lo guarda solo
// en el catálogo (20 MB) y el agente pide los datos. eve los guarda en la sandbox del almacén (sandbox.ts).
// El id de cada documento adjunto (que la app manda en clientContext) queda guardado en la conversación.
// Si la conversación anterior se cerró, la app manda cuál era y aquí entra lo que hablaron (lib/memoria.ts).
// La fecha de hoy va en cada mensaje y no en las instrucciones: así una conversación puede seguir al otro día.
export default eveChannel({
  auth: [fincaAuth()],
  uploadPolicy: { maxBytes: 4 * 1024 * 1024, allowedMediaTypes: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] },
  async onMessage(ctx) {
    const auth = defaultEveAuth(ctx);
    const anterior = await contextoParaSeguir(ctx.eve.clientContext, auth);
    return { auth, context: [...anterior, lineaDeHoy(), ...contextoDeAdjuntos(ctx.eve.clientContext)], clientContext: [] };
  },
});
