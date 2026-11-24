import { eveChannel } from 'eve/channels/eve';
import { fincaAuth } from '../lib/identidad.js';

// El canal web solo acepta usuarios con token y una finca propia (sin localDev: el agente siempre necesita una finca).
export default eveChannel({ auth: [fincaAuth()] });
