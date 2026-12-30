import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { tokenVigente } from '../sesion.js';

interface EstadoConsumo {
  costoMes: number;
  topeUsd: number | null;
  porcentaje: number | null;
  nivel: 'normal' | 'aviso' | 'tope';
}

const dolares = (n: number) => `US$ ${n.toFixed(2).replace('.', ',')}`;
const numero = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2).replace('.', ','));

/**
 * Solo el dueño: cuánto lleva gastado la finca en IA este mes contra su tope. Con `soloAlerta`, es la franja de
 * arriba del chat y solo aparece cerca del tope; sin él, es la línea del menú.
 */
export function Consumo({ empresaId, rol, soloAlerta = false }: { empresaId: string; rol: string; soloAlerta?: boolean }) {
  const [estado, setEstado] = useState<EstadoConsumo | null>(null);
  const esDueno = rol === 'dueno';

  useEffect(() => {
    if (!esDueno) return;
    let vivo = true;
    tokenVigente()
      .then((token) => api<EstadoConsumo>('/consumo/mio', { token, empresaId }))
      .then((e) => vivo && setEstado(e))
      .catch(() => undefined);
    return () => {
      vivo = false;
    };
  }, [empresaId, esDueno]);

  if (!esDueno || !estado) return null;
  if (soloAlerta && estado.nivel === 'normal') return null;
  const tope = estado.topeUsd !== null ? ` de ${numero(estado.topeUsd)} (${String(estado.porcentaje).replace('.', ',')} %)` : ' (sin tope)';
  return (
    <div className={`consumo ${estado.nivel}${soloAlerta ? ' franja' : ''}`}>
      <p className="consumo-linea"><strong>IA este mes</strong>{' '}<span>{dolares(estado.costoMes)}{tope}</span></p>
      {!soloAlerta && estado.porcentaje !== null && (
        <div className="barra-consumo" aria-hidden="true"><span style={{ width: `${Math.min(100, estado.porcentaje)}%` }} /></div>
      )}
      {estado.nivel === 'tope' && (
        <p className="frase-tope">Se alcanzó el tope del mes: el agente responde más breve y con un modelo más barato hasta el próximo mes.</p>
      )}
    </div>
  );
}
