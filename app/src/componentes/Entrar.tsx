import { useState, type FormEvent } from 'react';
import { conSupabase, entrar, type SesionApp } from '../sesion.js';
import { Horizonte, momentoDe } from './Horizonte.js';

export function Entrar({ onEntrar }: { onEntrar: (s: SesionApp) => void }) {
  const [correo, setCorreo] = useState('');
  const [clave, setClave] = useState('');
  const [error, setError] = useState('');
  const [entrando, setEntrando] = useState(false);
  const desarrollo = !conSupabase();

  async function enviar(e: FormEvent) {
    e.preventDefault();
    setError('');
    setEntrando(true);
    try {
      onEntrar(await entrar(correo, clave));
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEntrando(false);
    }
  }

  return (
    <main className="pantalla-entrar">
      <div className="entrar-cielo">
        <Horizonte momento={momentoDe()} alto={240} />
      </div>
      <form className="tarjeta tarjeta-entrar" onSubmit={enviar}>
        <h1 className="titulo-app">La finca</h1>
        <p className="suave">El agente que lleva su finca con usted: ganado, potreros, insumos y plata, desde el teléfono.</p>
        <label htmlFor="correo">Correo</label>
        <input id="correo" type="email" autoComplete="email" inputMode="email" value={correo} onChange={(e) => setCorreo(e.target.value)} required />
        <label htmlFor="clave">Clave</label>
        <input id="clave" type="password" autoComplete="current-password" value={clave} onChange={(e) => setClave(e.target.value)} />
        {desarrollo && (
          <p className="nota">
            En desarrollo la clave no se usa: entre con el correo de un usuario de prueba
            (dueno@demo.local, admin@demo.local, contador@demo.local o peon@demo.local).
          </p>
        )}
        {error && <p role="alert" className="error">{error}</p>}
        <button type="submit" className="boton" disabled={entrando}>{entrando ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </main>
  );
}
