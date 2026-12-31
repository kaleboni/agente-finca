import { useEffect, useRef, useState, type FormEvent } from 'react';
import { conSupabase, entrar, type SesionApp } from '../sesion.js';
import { Horizonte, momentoDe } from './Horizonte.js';
import { Icono } from './Iconos.js';

export function Entrar({ onEntrar }: { onEntrar: (s: SesionApp) => void }) {
  const [correo, setCorreo] = useState('');
  const [clave, setClave] = useState('');
  const [verClave, setVerClave] = useState(false);
  const [error, setError] = useState('');
  const [entrando, setEntrando] = useState(false);
  const desarrollo = !conSupabase();
  // Con el teclado abierto y la letra grande el error quedaba cortado abajo.
  const aviso = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) aviso.current?.scrollIntoView?.({ block: 'center' }); }, [error]);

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

  // Al corregir se quita el rojo: lo que se está escribiendo todavía no está mal.
  const al = (poner: (v: string) => void) => (e: { target: { value: string } }) => { setError(''); poner(e.target.value); };

  return (
    <main className="pantalla-entrada">
      <div className="portada">
        <Horizonte momento={momentoDe()} alto="100%" />
      </div>
      <form className="sobre" onSubmit={enviar}>
        <div>
          <h1 className="titulo-app">La finca</h1>
          <p className="suave">Ganado, potreros, insumos y plata, desde el teléfono.</p>
        </div>
        <div className={error ? 'grupo-campos mal' : 'grupo-campos'}>
          <label className="campo-alto"><span>Correo</span>
            <input id="correo" type="email" autoComplete="email" inputMode="email" placeholder="usted@correo.com" value={correo} onChange={al(setCorreo)} aria-invalid={Boolean(error)} required />
          </label>
          <div className="campo-alto con-boton">
            <label><span>Clave</span>
              <input id="clave" type={verClave ? 'text' : 'password'} autoComplete="current-password" value={clave} onChange={al(setClave)} aria-invalid={Boolean(error)} />
            </label>
            <button type="button" className="boton-icono" aria-label={verClave ? 'Esconder lo escrito' : 'Ver lo escrito'} aria-pressed={verClave} onClick={() => setVerClave((v) => !v)}><Icono nombre="ojo" tam={24} /></button>
          </div>
        </div>
        {error && <p ref={aviso} role="alert" className="aviso-chat error con-icono"><Icono nombre="alerta" /><span>{error}</span></p>}
        {desarrollo && (
          <p className="nota">
            En desarrollo la clave no se usa: entre con el correo de un usuario de prueba
            (dueno@demo.local, admin@demo.local, contador@demo.local o peon@demo.local).
          </p>
        )}
        <button type="submit" className="boton" disabled={entrando}>{entrando ? 'Entrando…' : 'Entrar'}</button>
      </form>
    </main>
  );
}
