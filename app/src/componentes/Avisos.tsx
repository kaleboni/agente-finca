import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { avisosNuevos, notificarSistema, pedirPermisoNotificar } from '../notificar.js';
import { tokenVigente } from '../sesion.js';
import { Hoja } from './Hoja.js';
import { Icono, type NombreIcono } from './Iconos.js';

export interface Aviso {
  id: string;
  tipo: string;
  texto: string;
  creadoEn: string;
  leida: boolean;
}

const CADA_MS = 60_000;
const fecha = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: '2-digit', year: 'numeric' });

/** El dibujo de lo que trata el aviso (los tipos salen de mcp/src/dominio). Uno que no se conozca lleva la campana. */
export function iconoDeAviso(tipo: string): NombreIcono {
  if (/pesa|peso|engorda/.test(tipo)) return 'balanza';
  if (/insumo|paca|existencia/.test(tipo)) return 'paca';
  if (/retiro|tratamiento|sanitari|hallazgo|salud/.test(tipo)) return 'salud';
  if (/ndvi|potrero|zona|pasto/.test(tipo)) return 'hoja';
  if (/precio|perdida|venta|vender|gasto|consumo/.test(tipo)) return 'moneda';
  if (/planilla|ccss|aguinaldo/.test(tipo)) return 'calendario';
  if (/resumen/.test(tipo)) return 'pulso';
  return /documento|factura/.test(tipo) ? 'carpeta' : 'campana';
}

/**
 * Campana con los avisos de la finca (recordatorios de pesa, insumos, potreros, resumen del lunes, consumo de IA).
 * Como pestaña de la barra de abajo, con su número de sin leer; los avisos se abren en una hoja de iOS y tocar
 * uno lo pregunta en el chat (onPreguntar). El inicio muestra el primero sin leer: lo recibe por `onSinLeer` y, al
 * tocarlo, abre esta misma hoja cambiando `pedido`.
 */
export function Avisos({ empresaId, comoPestana = false, onPreguntar, onSinLeer, pedido = 0 }: {
  empresaId: string; comoPestana?: boolean; onPreguntar?(texto: string): void; onSinLeer?(avisos: Aviso[]): void; pedido?: number;
}) {
  const [avisos, setAvisos] = useState<Aviso[]>([]);
  const [abierto, setAbierto] = useState(false);
  const vistos = useRef<string[] | null>(null);

  const cargar = useCallback(async () => {
    try {
      const { notificaciones } = await api<{ notificaciones: Aviso[] }>('/notificaciones', { token: await tokenVigente(), empresaId });
      const nuevos = new Set(avisosNuevos(vistos.current, notificaciones));
      if (nuevos.size) notificarSistema(notificaciones.filter((n) => nuevos.has(n.id)).map((n) => n.texto));
      vistos.current = notificaciones.map((n) => n.id);
      setAvisos(notificaciones);
    } catch {
      // Sin señal o sesión vencida: la campana se queda como estaba; el chat avisa si la sesión venció.
    }
  }, [empresaId]);

  useEffect(() => {
    void cargar();
    const reloj = setInterval(() => {
      if (document.visibilityState === 'visible') void cargar();
    }, CADA_MS);
    const alVolver = () => {
      if (document.visibilityState === 'visible') void cargar();
    };
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      clearInterval(reloj);
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [cargar]);

  async function abrir() {
    const abrirAhora = !abierto;
    setAbierto(abrirAhora);
    if (!abrirAhora) return;
    pedirPermisoNotificar();
    const sinLeer = avisos.filter((a) => !a.leida);
    if (!sinLeer.length) return;
    try {
      const token = await tokenVigente();
      await Promise.all(sinLeer.map((a) => api(`/notificaciones/${encodeURIComponent(a.id)}/leida`, { token, empresaId, method: 'POST' })));
      setAvisos((lista) => lista.map((a) => ({ ...a, leida: true })));
    } catch {
      // se marcan la próxima vez
    }
  }

  const sinLeer = avisos.filter((a) => !a.leida).length;
  useEffect(() => { onSinLeer?.(avisos.filter((a) => !a.leida)); }, [avisos, onSinLeer]);
  useEffect(() => {
    if (pedido && !abierto) void abrir();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pedido]);

  return (
    <div className={comoPestana ? 'avisos pestana-avisos' : 'avisos'}>
      <button type="button" className={comoPestana ? 'pestana' : 'campana'} aria-expanded={abierto} aria-label={`Avisos: ${sinLeer} sin leer`} onClick={() => void abrir()}>
        <span className="pestana-icono"><Icono nombre="campana" tam={24} />{sinLeer > 0 && <span className="contador">{sinLeer}</span>}</span>
        {comoPestana && <span className="pestana-nombre" aria-hidden="true">Avisos</span>}
      </button>
      {abierto && (
        <Hoja titulo="Avisos" onCerrar={() => setAbierto(false)}>
          {avisos.length === 0 && <p className="suave vacio">No hay avisos.</p>}
          {avisos.length > 0 && (
            <ul className="grupo lista-avisos">
              {avisos.map((a) => {
                const contenido = (
                  <>
                    <span className={a.leida ? 'punto-aviso leido' : 'punto-aviso'} aria-hidden="true" />
                    <span className="texto-aviso">
                      <span>{a.texto}</span>
                      <time className="suave" dateTime={a.creadoEn}>{fecha.format(new Date(a.creadoEn))}</time>
                    </span>
                  </>
                );
                return (
                  <li key={a.id} className={a.leida ? '' : 'sin-leer'}>
                    {onPreguntar ? (
                      <button type="button" className="fila-aviso" onClick={() => { setAbierto(false); onPreguntar(a.texto); }}>
                        {contenido}<Icono nombre="adelante" tam={16} />
                      </button>
                    ) : <div className="fila-aviso">{contenido}</div>}
                  </li>
                );
              })}
            </ul>
          )}
          {onPreguntar && avisos.length > 0 && <p className="suave pie-grupo">Toque un aviso para preguntarle al agente qué hacer.</p>}
        </Hoja>
      )}
    </div>
  );
}
