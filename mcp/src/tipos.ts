export type Rol = 'dueno' | 'administrador' | 'contador' | 'peon';
export type Canal = 'app' | 'whatsapp' | 'prueba' | 'sistema';

export interface Identidad {
  usuarioId: string;
  empresaId: string;
  rol: Rol;
  canal: Canal;
  /** Conversación del agente de donde sale el pedido (queda en la huella). */
  conversacion?: string;
  /** Ve la planilla: dueño, contador o administrador con ve_planilla (lo decide la base). */
  vePlanilla?: boolean;
}

export interface Tx {
  query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }>;
  /** Corre un guion con varias sentencias (migraciones). */
  exec(sql: string): Promise<void>;
}

export interface Db {
  transaccion<T>(fn: (tx: Tx) => Promise<T>): Promise<T>;
  cerrar(): Promise<void>;
}
