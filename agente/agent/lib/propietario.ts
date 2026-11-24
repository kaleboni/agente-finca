import { defineState } from 'eve/context';

export interface Propietario {
  principalId: string;
  empresaId: string;
}

/** Quién abrió la conversación: el primer turno la reclama y nadie más puede seguirla. */
export const propietarioSesion = defineState<Propietario | null>('finca.propietario', () => null);

/** ¿Quien escribe es el mismo usuario, en la misma finca, que abrió la conversación? */
export function mismoPropietario(guardado: Propietario | null, actual: Propietario | null): boolean {
  if (!actual) return false;
  if (!guardado) return true;
  return guardado.principalId === actual.principalId && guardado.empresaId === actual.empresaId;
}
