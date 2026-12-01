import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * Dictado por voz con el reconocimiento del navegador (Chrome en Android, Safari en iPhone): el ganadero habla
 * y el texto cae en el campo de escribir, para revisarlo antes de mandarlo. No graba ni sube audio: el
 * navegador lo pasa a texto. Si el navegador no lo tiene, el botón no aparece (queda el micrófono del teclado).
 */

interface Resultado { isFinal: boolean; 0: { transcript: string } }
interface EventoResultado { resultIndex: number; results: ArrayLike<Resultado> }
interface Reconocedor {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  stop(): void;
  abort(): void;
  onresult: ((e: EventoResultado) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}
type Constructor = new () => Reconocedor;

function constructor(): Constructor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as { SpeechRecognition?: Constructor; webkitSpeechRecognition?: Constructor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

export const hayDictado = (): boolean => constructor() !== null;

/** Junta lo que ya estaba escrito con lo nuevo dictado: un espacio entre medio y mayúscula al empezar. */
export function unirDictado(antes: string, nuevo: string): string {
  const limpio = nuevo.replace(/\s+/g, ' ').trim();
  if (!limpio) return antes;
  const base = antes.replace(/\s+$/, '');
  if (!base) return limpio[0].toLocaleUpperCase('es') + limpio.slice(1);
  const mayuscula = /[.!?]$/.test(base);
  return `${base} ${mayuscula ? limpio[0].toLocaleUpperCase('es') + limpio.slice(1) : limpio}`;
}

const ERRORES: Record<string, string> = {
  'not-allowed': 'Permita el micrófono para esta página (en el candado de la barra de direcciones) y vuelva a intentar.',
  'service-not-allowed': 'Este teléfono no deja dictar aquí: use el micrófono del teclado.',
  'audio-capture': 'No encontré el micrófono.',
  network: 'Sin internet no se puede dictar: escriba o vuelva a intentar con señal.',
};

/**
 * `escuchando`: si está dictando. `oyendo`: lo que va entendiendo y todavía no es definitivo.
 * Cada frase definitiva se entrega con `alTexto`. Sigue escuchando hasta que se toque detener
 * (el navegador corta en los silencios; aquí se vuelve a encender solo).
 */
export function useDictado(alTexto: (frase: string) => void) {
  const [escuchando, setEscuchando] = useState(false);
  const [oyendo, setOyendo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Reconocedor | null>(null);
  const seguir = useRef(false);
  const entregar = useRef(alTexto);
  entregar.current = alTexto;

  const detener = useCallback(() => {
    seguir.current = false;
    rec.current?.stop();
  }, []);

  const empezar = useCallback(() => {
    const C = constructor();
    if (!C) return;
    setError(null);
    const r = new C();
    r.lang = 'es-CR';
    r.continuous = true;
    r.interimResults = true;
    r.onresult = (e) => {
      let interino = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) entregar.current(res[0].transcript);
        else interino += res[0].transcript;
      }
      setOyendo(interino);
    };
    r.onerror = (e) => {
      if (e.error === 'no-speech' || e.error === 'aborted') return;
      seguir.current = false;
      setError(ERRORES[e.error] ?? 'No se pudo dictar. Vuelva a intentar o escriba.');
    };
    r.onend = () => {
      setOyendo('');
      if (seguir.current) {
        try {
          r.start();
          return;
        } catch {
          seguir.current = false;
        }
      }
      setEscuchando(false);
      rec.current = null;
    };
    rec.current = r;
    seguir.current = true;
    try {
      r.start();
      setEscuchando(true);
    } catch {
      seguir.current = false;
      setError('No se pudo encender el micrófono.');
    }
  }, []);

  useEffect(() => () => {
    seguir.current = false;
    rec.current?.abort();
  }, []);

  return { disponible: hayDictado(), escuchando, oyendo, error, empezar, detener, limpiarError: () => setError(null) };
}
