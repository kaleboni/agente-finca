import { useCallback, useState } from 'react';
import { Chat } from './componentes/Chat.js';
import { ElegirFinca, type Finca } from './componentes/ElegirFinca.js';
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
    <Chat
      key={finca.empresaId}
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
  );
}
