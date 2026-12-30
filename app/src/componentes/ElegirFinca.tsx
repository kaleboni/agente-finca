import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { tokenVigente, type SesionApp } from '../sesion.js';
import { Horizonte, momentoDe } from './Horizonte.js';
import { Icono, MarcaAgente } from './Iconos.js';
import { Esqueleto, Nada } from './Piezas.js';

export interface Finca {
  empresaId: string;
  nombre: string;
  rol: string;
}

export const PUESTO: Record<string, string> = { dueno: 'dueño', administrador: 'administrador', contador: 'contador', peon: 'peón' };

export function ElegirFinca({ sesion, onElegir, onSalir }: { sesion: SesionApp; onElegir: (f: Finca) => void; onSalir?: () => void }) {
  const [fincas, setFincas] = useState<Finca[] | null>(null);
  const [error, setError] = useState('');
  const [vuelta, setVuelta] = useState(0);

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
  }, [sesion.token, onElegir, vuelta]);

  return (
    <main className="pantalla-entrada">
      <div className="portada">
        <Horizonte momento={momentoDe()} alto="100%" />
      </div>
      <section className="sobre">
        <h1 className="titulo-app">Elija la finca</h1>
        {error && <Nada fallo titulo="No se pudieron traer sus fincas" boton="Intentar de nuevo" onBoton={() => { setError(''); setVuelta((v) => v + 1); }}>{error}</Nada>}
        {!error && fincas === null && <Esqueleto texto="Buscando sus fincas…" />}
        {fincas?.length === 0 && (
          <Nada titulo="Usted no tiene ninguna finca todavía">Pídale al dueño que lo agregue con el correo {sesion.email}.</Nada>
        )}
        {fincas && fincas.length > 1 && (
          <ul className="lista-docs">
            {fincas.map((f) => (
              <li key={f.empresaId}>
                <button type="button" className="fila-doc" onClick={() => onElegir(f)}>
                  <MarcaAgente tam={40} />
                  <span className="fila-texto"><span className="nombre-doc">{f.nombre}</span>{' '}<span className="suave meta-doc">{PUESTO[f.rol] ?? f.rol}</span></span>
                  <span className="fila-ir"><Icono nombre="adelante" tam={16} /></span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {onSalir && <button type="button" className="boton texto peligro" onClick={onSalir}>Salir</button>}
      </section>
    </main>
  );
}
