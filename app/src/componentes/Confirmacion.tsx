import { useState } from 'react';

/** `registrar_compra` → "registrar compra"; quita el prefijo de la conexión (`finca__`). */
export function nombreLegible(nombre: string): string {
  const sinPrefijo = nombre.includes('__') ? nombre.slice(nombre.lastIndexOf('__') + 2) : nombre;
  return sinPrefijo.replace(/_/g, ' ').trim();
}

const ETIQUETAS: Record<string, string> = {
  pesoKg: 'peso (kg)', precioKg: 'precio por kg', fleteCrc: 'flete (₡)', montoCrc: 'monto (₡)', costoCrc: 'costo (₡)',
  zonaId: 'zona', zonaDestino: 'zona de destino', insumoId: 'insumo', animalId: 'animal', cd: 'condición (CD)', iv: 'ivermectina (IV)',
  retiroDias: 'retiro carne (días)', motivoRetiro: 'vender en retiro: motivo', documentoId: 'factura o foto',
  avisoDias: 'avisar con (días de anticipación)', respuestaId: 'respuesta de Hacienda', linea: 'línea', descripcion: 'descripción',
  categoria: 'categoría', asignacion: 'asignación',
};

/** `pesoKg` → "peso (kg)"; `numeroFactura` → "numero factura". */
export function etiqueta(clave: string): string {
  if (ETIQUETAS[clave]) return ETIQUETAS[clave];
  const palabras = clave.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return palabras.replace(/ kg$/, ' (kg)').replace(/ crc$/, ' (₡)');
}

/** El valor de un dato tal como lo lee la persona. Con la llave se reconocen los que no se muestran tal cual. */
function valor(v: unknown, clave?: string): string {
  if (v === null || v === undefined || v === '') return '—';
  // El documento va por su código, que no le dice nada a nadie: basta con saber que queda adjunto (el servidor revisa que sea de la finca).
  if ((clave === 'documentoId' || clave === 'respuestaId') && typeof v === 'string') return 'queda adjunta';
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  if (typeof v === 'number' || typeof v === 'string') return String(v);
  if (Array.isArray(v)) return v.map((x) => valor(x, clave)).join(', ');
  // Un producto aplicado ({ producto, cantidad, unidad }) se lee como en la libreta: "Vitamina 10 cc".
  // Si trae días de retiro se muestran siempre: es lo que decide desde cuándo se puede vender.
  if (typeof v === 'object' && typeof (v as { producto?: unknown }).producto === 'string') {
    const { producto, cantidad, unidad, retiroDias } = v as { producto: string; cantidad?: number; unidad?: string; retiroDias?: number };
    const base = cantidad === undefined || cantidad === null ? producto : `${producto} ${cantidad} ${unidad ?? 'cc'}`;
    if (typeof retiroDias !== 'number') return base;
    return `${base} · ${retiroDias === 0 ? 'sin retiro' : `retiro ${retiroDias} ${retiroDias === 1 ? 'día' : 'días'}`}`;
  }
  if (typeof v === 'object') return Object.entries(v as Record<string, unknown>).map(([k, x]) => `${etiqueta(k)}: ${valor(x, k)}`).join(' · ');
  return String(v);
}

const esFilaDeTabla = (v: unknown): v is Record<string, unknown>[] =>
  Array.isArray(v) && v.length > 0 && v.every((x) => x !== null && typeof x === 'object' && !Array.isArray(x));

/**
 * Lo que el agente quiere guardar. Solo se desenvuelve cuando el envoltorio ({ arguments }, { input } o { args })
 * es la única llave: si viene algo más, se muestra todo, para que la tarjeta sea exactamente lo que se ejecuta.
 */
export function datosDeLlamada(input: unknown): unknown {
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const o = input as Record<string, unknown>;
    const llaves = Object.keys(o);
    const k = llaves[0];
    if (llaves.length === 1 && ['arguments', 'input', 'args'].includes(k) && o[k] && typeof o[k] === 'object') return o[k];
  }
  return input;
}

function Tabla({ filas }: { filas: Record<string, unknown>[] }) {
  const columnas = [...new Set(filas.flatMap((f) => Object.keys(f)))];
  return (
    <div className="tabla-scroll" style={{ overflowX: 'auto' }}>
      <table>
        <thead>
          <tr>{columnas.map((c) => <th key={c}>{etiqueta(c)}</th>)}</tr>
        </thead>
        <tbody>
          {filas.map((f, i) => (
            <tr key={i}>{columnas.map((c) => <td key={c}>{valor(f[c], c)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Confirmacion(p: { titulo: string; datos: unknown; onConfirmar(): void; onCorregir(texto: string): void; deshabilitado?: boolean }) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [texto, setTexto] = useState('');
  const [enviado, setEnviado] = useState<'' | 'confirmado' | 'corregido'>('');
  const bloqueado = Boolean(p.deshabilitado || enviado);
  const datos = p.datos && typeof p.datos === 'object' && !Array.isArray(p.datos) ? (p.datos as Record<string, unknown>) : { dato: p.datos };
  const simples = Object.entries(datos).filter(([, v]) => !esFilaDeTabla(v));
  const tablas = Object.entries(datos).filter(([, v]) => esFilaDeTabla(v)) as [string, Record<string, unknown>[]][];

  return (
    <section className="confirmacion" aria-label={`Confirmar: ${p.titulo}`}>
      <p className="confirmacion-titulo"><span className="suave">¿Lo guardo?</span> <strong>{p.titulo}</strong></p>
      {simples.length > 0 && (
        <dl className="filas">
          {simples.map(([k, v]) => (
            <div key={k} className="fila">
              <dt>{etiqueta(k)}</dt>
              <dd>{valor(v, k)}</dd>
            </div>
          ))}
        </dl>
      )}
      {tablas.map(([k, filas]) => (
        <div key={k}>
          <p className="suave tabla-nombre">{etiqueta(k)} ({filas.length})</p>
          <Tabla filas={filas} />
        </div>
      ))}
      {corrigiendo && !enviado && (
        <form
          className="corregir"
          onSubmit={(e) => {
            e.preventDefault();
            if (!texto.trim()) return;
            setEnviado('corregido');
            p.onCorregir(texto.trim());
          }}
        >
          <label htmlFor="correccion">¿Qué hay que corregir?</label>
          <textarea id="correccion" rows={2} value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus />
          <button type="submit" className="boton" disabled={!texto.trim()}>Mandar corrección</button>
        </form>
      )}
      {!corrigiendo && !enviado && (
        <div className="acciones">
          <button type="button" className="boton" disabled={bloqueado} onClick={() => { setEnviado('confirmado'); p.onConfirmar(); }}>Confirmar</button>
          <button type="button" className="boton secundario" disabled={bloqueado} onClick={() => setCorrigiendo(true)}>Corregir</button>
        </div>
      )}
      {enviado && <p className="suave">{enviado === 'confirmado' ? 'Confirmado. Guardando…' : 'Corrección enviada.'}</p>}
    </section>
  );
}
