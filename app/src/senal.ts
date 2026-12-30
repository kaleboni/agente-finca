import { useEffect, useState } from 'react';

/** Si el teléfono tiene red. No promete que la finca conteste: eso lo dice cada pantalla cuando pide algo. */
export function useSenal(): boolean {
  const [senal, setSenal] = useState(() => navigator.onLine !== false);
  useEffect(() => {
    const cambiar = () => setSenal(navigator.onLine !== false);
    window.addEventListener('online', cambiar);
    window.addEventListener('offline', cambiar);
    return () => {
      window.removeEventListener('online', cambiar);
      window.removeEventListener('offline', cambiar);
    };
  }, []);
  return senal;
}
