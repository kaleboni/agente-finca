import type { ReactNode } from 'react';
import { listaCorta } from '../campo/armar.js';
import { fmt } from '../manga/enviar.js';
import { Icono, type NombreIcono } from './Iconos.js';

/** Una etiqueta en palabras: verde, bien; dorada, falta algo; roja, falló o se borra; gris, solo informa. */
export function Pastilla({ tono = 'verde', icono, children }: { tono?: 'verde' | 'dorado' | 'rojo' | 'gris'; icono?: NombreIcono; children: ReactNode }) {
  return <span className={`pastilla ${tono}`}>{icono && <Icono nombre={icono} tam={16} />}{children}</span>;
}

/** La forma de una lista mientras baja: así no brinca cuando llega. Quien no ve la pantalla oye qué se está buscando. */
export function Esqueleto({ filas = 3, texto }: { filas?: number; texto: string }) {
  return (
    <div className="lista-docs esqueleto" role="status">
      <span className="oculto">{texto}</span>
      {Array.from({ length: filas }, (_, i) => (
        <div key={i} className="fila-doc" aria-hidden="true"><i className="hueco cuadro" /><span className="fila-texto"><i className="hueco" style={{ width: `${[46, 58, 40][i % 3]}%` }} /><i className="hueco corto" /></span></div>
      ))}
    </div>
  );
}

export interface Aplicacion {
  aretes?: string[]; zona?: string; motivo?: string; obs?: string;
  productos: { producto: string; cantidad?: number; unidad?: string; retiroDias?: number }[];
}

/** Si los datos son los de registrar_tratamiento y nada más: así la tarjeta especial nunca esconde un dato que no conoce. */
export function aplicacionesDe(v: unknown): Aplicacion[] | null {
  const solo = (o: unknown, llaves: string[]) => o !== null && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).every((k) => llaves.includes(k));
  if (!Array.isArray(v) || !v.length) return null;
  const sirve = v.every((a) => solo(a, ['aretes', 'zona', 'motivo', 'obs', 'productos'])
    && Array.isArray(a.productos) && a.productos.length > 0
    && a.productos.every((p: unknown) => solo(p, ['producto', 'cantidad', 'unidad', 'retiroDias']) && typeof (p as { producto: unknown }).producto === 'string')
    && (a.aretes === undefined || (Array.isArray(a.aretes) && a.aretes.every((x: unknown) => typeof x === 'string')))
    && [a.zona, a.motivo, a.obs].every((x) => x === undefined || typeof x === 'string')
    && (a.aretes?.length || a.zona));
  return sirve ? (v as Aplicacion[]) : null;
}

const quienes = (a: Aplicacion) => [a.aretes?.length ? listaCorta(a.aretes) : '', a.zona ? `todos los de ${a.zona}` : ''].filter(Boolean).join(' y ');

/** "Tratamiento a D09". Con varios grupos no cabe en el título: cada uno lo dice arriba de sus productos. */
export const tituloTratamiento = (as: Aplicacion[]): string => (as.length === 1 ? `Tratamiento a ${quienes(as[0])}` : `Tratamiento a ${as.length} grupos`);

export const enDias = (n: number) => `${n} ${n === 1 ? 'día' : 'días'}`;

/** Un renglón por producto, con su retiro al lado: es lo que decide desde cuándo se puede vender. */
export function LineasTratamiento({ aplicaciones, retiroDe }: { aplicaciones: Aplicacion[]; retiroDe?: (producto: string) => number | undefined }) {
  return (
    <>
      {aplicaciones.map((a, i) => (
        <div key={i} className="lineas">
          {aplicaciones.length > 1 && <p className="linea-grupo">{`A ${quienes(a)}`}</p>}
          {a.productos.map((p, j) => {
            const dias = p.retiroDias ?? retiroDe?.(p.producto);
            return (
              <div key={j} className="linea">
                <span className="linea-texto"><strong>{p.producto}</strong>{typeof p.cantidad === 'number' && <>{' '}<small>{fmt(p.cantidad)} {p.unidad ?? 'cc'}</small></>}</span>
                {dias === undefined ? null : dias > 0 ? <Pastilla tono="dorado">{enDias(dias)} de retiro</Pastilla> : <small>Sin retiro</small>}
              </div>
            );
          })}
          {/* Más de cinco no caben en el título: se dicen todos, uno por uno, porque es lo que se va a guardar. */}
          {(a.aretes?.length ?? 0) > 5 && <Linea nombre="Aretes" valor={a.aretes!.join(', ')} />}
          {a.motivo && <Linea nombre="Motivo" valor={a.motivo} />}
          {a.obs && <Linea nombre="Observaciones" valor={a.obs} />}
        </div>
      ))}
    </>
  );
}

export function Linea({ nombre, valor }: { nombre: string; valor: string }) {
  return <div className="linea"><small>{nombre}</small>{' '}<strong>{valor}</strong></div>;
}

/** Hasta cuándo no se puede vender. */
export function AvisoRetiro({ hasta, dias }: { hasta?: string; dias: number }) {
  return (
    <p className="aviso-retiro" role="note">
      <Icono nombre="calendario" />
      <span>Con retiro: {hasta ? <>no se puede vender hasta el <strong>{hasta}</strong>.</> : <>no se puede vender por <strong>{enDias(dias)}</strong>.</>}</span>
    </p>
  );
}

const CERCA = (
  <svg className="nada-dibujo" aria-hidden="true" viewBox="0 0 190 92" fill="none">
    <ellipse cx="95" cy="82" rx="88" ry="7" fill="var(--brote)" />
    <path d="M62 78c1-14 1-22 0-34" stroke="var(--pasto)" strokeWidth="5" strokeLinecap="round" />
    <path d="M18 40c0-9 11-12 18-9 5-11 20-12 27-4 8-7 24-4 26 6 9-2 16 4 13 11-25 5-62 5-84-4z" fill="var(--pasto)" opacity=".9" />
    <path d="M112 80V56M138 80V54M164 80V56" stroke="var(--sabana)" strokeWidth="4.5" strokeLinecap="round" />
    <path d="M106 62c22 3 42 3 66 0M106 71c22 3 42 3 66 0" stroke="var(--suave)" strokeWidth="1.6" />
  </svg>
);

/** Una pantalla sin nada todavía, o que no se pudo traer: qué pasa y el paso que sigue, no un renglón gris. */
export function Nada({ titulo, children, boton, onBoton, fallo = false }: { titulo: string; children: ReactNode; boton?: string; onBoton?(): void; fallo?: boolean }) {
  return (
    <div className="nada" role={fallo ? 'alert' : undefined}>
      {fallo ? <span className="icono-doc rojo" aria-hidden="true"><Icono nombre="alerta" tam={24} /></span> : CERCA}
      <h3>{titulo}</h3>
      <p>{children}</p>
      {boton && <button type="button" className={fallo ? 'boton secundario con-dibujo' : 'boton'} onClick={onBoton}>{fallo && <Icono nombre="reintentar" />}{boton}</button>}
    </div>
  );
}
