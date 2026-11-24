import { defineMcpClientConnection } from 'eve/connections';
import { encabezadosFinca, politicaAprobacion } from '../lib/aprobacion.js';
import { mcpUrl } from '../lib/mcp.js';
import { firmarTokenAgente } from '../lib/token.js';

/**
 * La conexión a la finca: cada llamada va con un token corto del usuario que escribe (nunca uno de servicio),
 * así el MCP aplica sus permisos de puesto. Lo que escribe pide confirmación en la app.
 */
export default defineMcpClientConnection({
  url: `${mcpUrl()}/mcp`,
  description: 'La finca: ganado, zonas, pesas, insumos, estabulado, gastos, precios, ventas, avisos y perfil.',
  auth: (ctx) => ({
    principalType: 'user',
    getToken: () => {
      const quien = ctx.session.auth.current;
      if (!quien) throw new Error('La conversación no tiene usuario.');
      return firmarTokenAgente(quien.principalId);
    },
  }),
  headers: (ctx) => encabezadosFinca(ctx.session),
  approval: politicaAprobacion,
});
