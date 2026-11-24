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

/** Solo el dueño: cuánto lleva gastado la finca en IA este mes contra su tope. */
export function Consumo({ empresaId, rol }: { empresaId: string; rol: string }) {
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
  const tope = estado.topeUsd !== null ? ` de ${numero(estado.topeUsd)} (${String(estado.porcentaje).replace('.', ',')} %)` : ' (sin tope)';
  return (
    <div className={`consumo ${estado.nivel}`}>
      <p>IA este mes: {dolares(estado.costoMes)}{tope}</p>
      {estado.nivel === 'tope' && (
        <p className="frase-tope">Se alcanzó el tope del mes: el agente responde más breve y con un modelo más barato hasta el próximo mes.</p>
      )}
    </div>
  );
}
