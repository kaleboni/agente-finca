import { useCallback, useState } from 'react';
import { ElegirFinca, PUESTO, type Finca } from './componentes/ElegirFinca.js';
import { Entrar } from './componentes/Entrar.js';
import { salir, sesionGuardada, type SesionApp } from './sesion.js';

const CLAVE_FINCA = 'finca.empresa';

function fincaGuardada(): Finca | null {
  try {
    const v = localStorage.getItem(CLAVE_FINCA);
    return v ? (JSON.parse(v) as Finca) : null;
  } catch {
    return null;
  }
}

export function App() {
  const [sesion, setSesion] = useState<SesionApp | null>(sesionGuardada);
  const [finca, setFinca] = useState<Finca | null>(() => (sesionGuardada() ? fincaGuardada() : null));

  const elegir = useCallback((f: Finca) => {
    try {
      localStorage.setItem(CLAVE_FINCA, JSON.stringify(f));
    } catch {
      // sin almacenamiento: se vuelve a elegir al recargar
    }
    setFinca(f);
  }, []);

  const cerrar = useCallback(() => {
    salir();
    setSesion(null);
    setFinca(null);
  }, []);

  if (!sesion) return <Entrar onEntrar={setSesion} />;
  if (!finca) return <ElegirFinca sesion={sesion} onElegir={elegir} onSalir={cerrar} />;
  return (
    <main className="pantalla-centro">
      <section className="tarjeta">
        <h1>{finca.nombre}</h1>
        <p className="suave">Entró como {PUESTO[finca.rol] ?? finca.rol}. El chat llega en el siguiente paso.</p>
        <button type="button" className="enlace" onClick={cerrar}>Salir</button>
      </section>
    </main>
  );
}
