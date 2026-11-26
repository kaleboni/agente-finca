import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { ElegirFinca, type Finca } from './componentes/ElegirFinca.js';
import { Entrar } from './componentes/Entrar.js';
import { salir, sesionGuardada, type SesionApp } from './sesion.js';

// El chat (cliente de eve y markdown) se baja aparte: la pantalla de entrar abre rápido aun con poca señal.
const Chat = lazy(() => import('./componentes/Chat.js'));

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
  // Cambia para volver a montar el chat con otra conversación.
  const [vuelta, setVuelta] = useState(0);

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

  // Si una llamada cierra la sesión (venció), volver a la pantalla de entrar.
  useEffect(() => {
    const alCerrar = () => { setSesion(null); setFinca(null); };
    window.addEventListener('finca:sesion-cerrada', alCerrar);
    return () => window.removeEventListener('finca:sesion-cerrada', alCerrar);
  }, []);

  if (!sesion) return <Entrar onEntrar={setSesion} />;
  if (!finca) return <ElegirFinca sesion={sesion} onElegir={elegir} onSalir={cerrar} />;
  return (
    <Suspense fallback={<main className="pantalla-centro"><p className="suave">Abriendo el chat…</p></main>}>
    <Chat
      key={`${sesion.usuarioId}.${finca.empresaId}.${vuelta}`}
      onReiniciar={() => setVuelta((v) => v + 1)}
      usuarioId={sesion.usuarioId}
      finca={finca}
      puedeCambiar
      onSalir={cerrar}
      onCambiarFinca={() => {
        try {
          localStorage.removeItem(CLAVE_FINCA);
        } catch {
          // nada
        }
        setFinca(null);
      }}
    />
    </Suspense>
  );
}
