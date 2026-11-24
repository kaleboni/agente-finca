import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { avisosNuevos, notificarSistema, pedirPermisoNotificar } from '../notificar.js';
import { tokenVigente } from '../sesion.js';

interface Aviso {
  id: string;
  tipo: string;
  texto: string;
  creadoEn: string;
  leida: boolean;
}

const CADA_MS = 60_000;
const fecha = new Intl.DateTimeFormat('es-CR', { timeZone: 'America/Costa_Rica', day: '2-digit', month: '2-digit', year: 'numeric' });

/** Campana con los avisos de la finca (recordatorios de pesa, insumos, potreros, resumen del lunes, consumo de IA). */
export function Avisos({ empresaId }: { empresaId: string }) {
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

  return (
    <div className="avisos">
      <button type="button" className="campana" aria-expanded={abierto} aria-label={`Avisos: ${sinLeer} sin leer`} onClick={() => void abrir()}>
        <svg aria-hidden="true" viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
          <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
        </svg>
        {sinLeer > 0 && <span className="contador">{sinLeer}</span>}
      </button>
      {abierto && (
        <div className="panel-avisos" role="dialog" aria-label="Avisos">
          {avisos.length === 0 && <p className="suave">No hay avisos.</p>}
          <ul>
            {avisos.map((a) => (
              <li key={a.id} className={a.leida ? '' : 'sin-leer'}>
                <p>{a.texto}</p>
                <time className="suave" dateTime={a.creadoEn}>{fecha.format(new Date(a.creadoEn))}</time>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
