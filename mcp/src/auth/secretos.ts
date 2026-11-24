/** Un secreto de ejemplo ("cambie-este-…") o corto no protege nada: cualquiera podría firmar tokens con él. */
export const secretoDebil = (s: string): boolean => s.startsWith('cambie-este') || s.length < 24;

/** Revisa los secretos configurados antes de arrancar; devuelve los problemas (vacío = todo bien). */
export function revisarSecretos(env: Record<string, string | undefined>): string[] {
  return ['AGENTE_MCP_SECRETO', 'TAREAS_SECRETO', 'JWT_SECRET']
    .filter((k) => env[k] !== undefined && env[k] !== '' && secretoDebil(env[k]!))
    .map((k) => `${k} es el de ejemplo o muy corto (mínimo 24 caracteres). Corra node scripts/preparar-env.mjs.`);
}
