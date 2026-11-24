/** Cómo se leen los tipos de Postgres, igual en PGlite y en pg. */
export const OID = { INT8: 20, NUMERIC: 1700, DATE: 1082, TIMESTAMPTZ: 1184, TIMESTAMP: 1114 } as const;

export const lectores: Record<number, (v: string) => unknown> = {
  [OID.INT8]: (v) => Number(v),
  [OID.NUMERIC]: (v) => Number(v),
  [OID.DATE]: (v) => v,
  [OID.TIMESTAMPTZ]: (v) => v,
  [OID.TIMESTAMP]: (v) => v,
};
