import { describe, expect, it } from 'vitest';
import { revisarSecretos } from '../src/auth/secretos.js';

const bueno = 'k3J9xQ2mV8pL1zR7tY4wN6bH0cF5dG2a';

describe('secretos de arranque', () => {
  it('los de ejemplo o muy cortos no sirven', () => {
    expect(revisarSecretos({ AGENTE_MCP_SECRETO: 'cambie-este-secreto-del-agente', TAREAS_SECRETO: 'corto', JWT_SECRET: bueno })).toEqual([
      'AGENTE_MCP_SECRETO es el de ejemplo o muy corto (mínimo 24 caracteres). Corra node scripts/preparar-env.mjs.',
      'TAREAS_SECRETO es el de ejemplo o muy corto (mínimo 24 caracteres). Corra node scripts/preparar-env.mjs.',
    ]);
  });

  it('los que no están configurados no se revisan (esa función queda apagada)', () => {
    expect(revisarSecretos({ JWT_SECRET: bueno })).toEqual([]);
  });

  it('buenos: nada que decir', () => {
    expect(revisarSecretos({ AGENTE_MCP_SECRETO: bueno, TAREAS_SECRETO: `${bueno}x`, JWT_SECRET: bueno })).toEqual([]);
  });
});
