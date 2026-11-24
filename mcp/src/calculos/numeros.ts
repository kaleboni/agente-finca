/** Redondea a 2 decimales como la app vieja: Math.round(n * 100) / 100. */
export function redondear2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** 2026-12-25 → 25/12/2026, como la app vieja. */
export function fechaCR(iso: string): string {
  const [a, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
}
