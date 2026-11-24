import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { tokenVigente, type SesionApp } from '../sesion.js';

export interface Finca {
  empresaId: string;
  nombre: string;
  rol: string;
}

export const PUESTO: Record<string, string> = { dueno: 'dueño', administrador: 'administrador', contador: 'contador', peon: 'peón' };

export function ElegirFinca({ sesion, onElegir, onSalir }: { sesion: SesionApp; onElegir: (f: Finca) => void; onSalir?: () => void }) {
  const [fincas, setFincas] = useState<Finca[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let vivo = true;
    // El token vigente (renovado), no el de cuando entró: con Supabase dura una hora.
    tokenVigente()
      .then((token) => api<{ empresas: Finca[] }>('/yo', { token }))
      .then((yo) => {
        if (!vivo) return;
        if (yo.empresas.length === 1) onElegir(yo.empresas[0]);
        else setFincas(yo.empresas);
      })
      .catch((e: Error) => vivo && setError(e.message));
    return () => {
      vivo = false;
    };
  }, [sesion.token, onElegir]);

  return (
    <main className="pantalla-centro">
      <section className="tarjeta">
        <h1>Elija la finca</h1>
        {error && <p role="alert" className="error">{error}</p>}
        {!error && fincas === null && <p className="suave">Buscando sus fincas…</p>}
        {fincas?.length === 0 && (
          <p>Usted no tiene ninguna finca todavía. Pídale al dueño que lo agregue con el correo {sesion.email}.</p>
        )}
        {fincas && fincas.length > 1 && (
          <ul className="lista-fincas">
            {fincas.map((f) => (
              <li key={f.empresaId}>
                <button type="button" className="fila-finca" onClick={() => onElegir(f)}>
                  <strong>{f.nombre}</strong> <span className="suave">· {PUESTO[f.rol] ?? f.rol}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {onSalir && <button type="button" className="enlace" onClick={onSalir}>Salir</button>}
      </section>
    </main>
  );
}
