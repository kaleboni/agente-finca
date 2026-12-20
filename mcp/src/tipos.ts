export type Rol = 'dueno' | 'administrador' | 'contador' | 'peon';
/** Por dónde llegó un registro. 'sin_senal': anotado en el campo sin señal y mandado al volver (ruta /sin-senal). */
export type Canal = 'app' | 'whatsapp' | 'prueba' | 'sistema' | 'sin_senal';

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
