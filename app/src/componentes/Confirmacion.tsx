import { useState } from 'react';
import { conMayuscula, diaLargo, esFecha, fechaLegible } from '../fechas.js';
import { Icono } from './Iconos.js';
import { aplicacionesDe, AvisoRetiro, LineasTratamiento, Pastilla, tituloTratamiento } from './Piezas.js';

export { fechaLegible };

/** `registrar_compra` → "registrar compra"; quita el prefijo de la conexión (`finca__`). */
export function nombreLegible(nombre: string): string {
  const sinPrefijo = nombre.includes('__') ? nombre.slice(nombre.lastIndexOf('__') + 2) : nombre;
  return sinPrefijo.replace(/_/g, ' ').trim();
}

/** Las tablas que se pueden editar o borrar, dichas como en la finca. */
const TABLAS: Record<string, string> = {
  animales: 'un animal', compra_lineas: 'una línea de compra', compras: 'una compra', movimientos: 'un movimiento',
  pesaje_lineas: 'una pesa de un animal', pesajes: 'una pesa', insumo_movimientos: 'un movimiento de insumo',
  insumo_compras: 'una compra de insumo', gastos: 'un gasto', precios_mercado: 'un precio de mercado', ventas: 'una venta',
  ventas_lotes: 'un lote de venta', zonas: 'una zona', defunciones: 'una muerte', tratamientos: 'un tratamiento',
  plan_sanitario: 'un plan sanitario', tandas: 'una tanda del mixer (sus insumos vuelven a bodega)',
};

/** Borrar no es guardar: la tarjeta lo dice en rojo y avisa que no se deshace. */
export const esBorrado = (nombre: string) => /^(eliminar|borrar|anular)_/.test(nombreLegible(nombre).replace(/ /g, '_'));

const ETIQUETAS: Record<string, string> = {
  pesoKg: 'peso (kg)', precioKg: 'precio por kg', fleteCrc: 'flete (₡)', montoCrc: 'monto (₡)', costoCrc: 'costo (₡)',
  zonaId: 'zona', zonaDestino: 'zona de destino', insumoId: 'insumo', animalId: 'animal', cd: 'condición (CD)', iv: 'ivermectina (IV)',
  retiroDias: 'retiro carne (días)', motivoRetiro: 'vender en retiro: motivo', documentoId: 'factura o foto',
  avisoDias: 'avisar con (días de anticipación)',
  cantidadDiaria: 'por día', sobranteKg: 'mezcla que había sobrado (kg)',
  tabla: 'qué', id: 'código', ids: 'códigos',
  respuestaId: 'respuesta de Hacienda', fechaIngreso: 'fecha de ingreso', vigenteDesde: 'desde', linea: 'línea', descripcion: 'descripción', categoria: 'categoría', asignacion: 'asignación',
};

/** Las llaves que en otras tarjetas quieren decir otra cosa (los días de una tanda no son los de unas vacaciones). */
const PROPIAS: Record<string, Record<string, string>> = {
  'registrar tanda mixer': { fecha: 'se preparó', dias: 'para cuántos días', cabezas: 'animales', lineas: 'lo que se rebaja de bodega', cantidad: 'en total', esOtraTanda: 'otra tanda igual ese día' },
  'ajustar receta mixer': { porcentaje: 'cambio (%)', kgPorDiaAntes: 'hoy son (kg por día)', kgPorDiaDespues: 'queda en (kg por día)' },
  'cambiar receta mixer': { lineas: 'lo que lleva' },
};

/** El título dicho como en la finca, cuando el nombre de la herramienta no se entiende solo. */
const TITULOS: Record<string, string> = {
  'registrar tanda mixer': 'Rebajar la tanda de bodega',
  'ajustar receta mixer': 'Subir o bajar la dieta',
  'cambiar receta mixer': 'Guardar la dieta del mixer',
};

/** "un gasto" → "este gasto"; "una tanda del mixer (sus insumos…)" → "esta tanda del mixer". */
const esteDe = (tabla: unknown) => (typeof tabla === 'string' ? (TABLAS[tabla] ?? '') : '').replace(/ \(.*$/, '').replace(/^un /, 'este ').replace(/^una /, 'esta ');

/** `pesoKg` → "peso (kg)"; `numeroFactura` → "numero factura". */
export function etiqueta(clave: string): string {
  if (ETIQUETAS[clave]) return ETIQUETAS[clave];
  const palabras = clave.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return palabras.replace(/ kg$/, ' (kg)').replace(/ crc$/, ' (₡)');
}

const POR_UNIDAD: Record<string, { cantidad: string; costo: string }> = {
  kg: { cantidad: 'cantidad (kg)', costo: 'costo por kilo (₡)' },
  saco: { cantidad: 'cantidad de sacos', costo: 'costo por saco (₡)' },
  paca: { cantidad: 'cantidad (pacas)', costo: 'costo por paca (₡)' },
  litro: { cantidad: 'cantidad (litros)', costo: 'costo por litro (₡)' },
};

/**
 * Las filas de una entrada de insumo. «138» solo no dice si son kilos o sacos: la cantidad y el costo llevan su unidad y,
 * si vino en sacos, van juntos cuántos fueron y cuánto costó cada uno. El costo por saco se calcula aquí con los datos que
 * se van a guardar (al colón: el costo por kilo viene redondeado a dos decimales).
 */
function filasEntradaInsumo(datos: Record<string, unknown>): [string, string][] {
  const { cantidad, sacos, costoUnitario, unidad } = datos;
  const enSacos = typeof sacos === 'number' && sacos > 0;
  // Los sacos solo se anotan en lo que se lleva en kilos (el servidor lo revisa).
  const nombres = POR_UNIDAD[enSacos ? 'kg' : String(unidad)] ?? { cantidad: etiqueta('cantidad'), costo: etiqueta('costoUnitario') };
  const juntas: [string, string][] = [[nombres.cantidad, valor(cantidad)]];
  if (enSacos) juntas.push(['cantidad de sacos', valor(sacos)]);
  if (costoUnitario !== undefined) juntas.push([nombres.costo, valor(costoUnitario)]);
  if (enSacos && typeof cantidad === 'number' && typeof costoUnitario === 'number') {
    juntas.push(['costo por saco (₡)', valor(Math.round((cantidad * costoUnitario) / sacos))]);
  }
  return Object.entries(datos)
    .filter(([k]) => k !== 'sacos' && k !== 'costoUnitario')
    .flatMap(([k, v]): [string, string][] => (k === 'cantidad' ? juntas : [[etiqueta(k), valor(v, k)]]));
}

/** Al borrar o corregir, primero qué registro es en palabras (las escribe el agente; el servidor revisa arete y monto). El código sigue a la vista. */
function ordenarRegistro(filas: [string, unknown][]): [string, unknown][] {
  const d = filas.find(([k, v]) => k === 'descripcion' && v);
  if (!d || !filas.some(([k]) => k === 'tabla')) return filas;
  return [d, ...filas.filter(([k]) => k !== 'descripcion')];
}

/** El valor de un dato tal como lo lee la persona. Con la llave se reconocen los que no se muestran tal cual. */
function valor(v: unknown, clave?: string): string {
  if (v === null || v === undefined || v === '') return '—';
  // El documento va por su código, que no le dice nada a nadie: basta con saber que queda adjunto (el servidor revisa que sea de la finca).
  if ((clave === 'documentoId' || clave === 'respuestaId') && typeof v === 'string') return 'queda adjunta';
  // Lo que se borra o edita, dicho en palabras; el código largo solo en corto, para comparar si hace falta.
  if (clave === 'tabla' && typeof v === 'string') return TABLAS[v] ?? v.replace(/_/g, ' ');
  if ((clave === 'id' || clave === 'ids') && typeof v === 'string') return v.length > 12 ? `${v.slice(0, 8)}…` : v;
  if (typeof v === 'boolean') return v ? 'sí' : 'no';
  if (typeof v === 'number') return v.toLocaleString('es-CR', { maximumFractionDigits: 2 });
  if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) return fechaLegible(v);
  if (typeof v === 'string') return v;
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

/** El retiro más largo entre los productos que se van a guardar (en cualquier nivel de los datos). */
export function retiroMasLargo(v: unknown): number {
  if (Array.isArray(v)) return Math.max(0, ...v.map(retiroMasLargo));
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const propio = typeof o.retiroDias === 'number' ? o.retiroDias : 0;
    return Math.max(propio, ...Object.values(o).map(retiroMasLargo));
  }
  return 0;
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

function Tabla({ filas, nombre = etiqueta }: { filas: Record<string, unknown>[]; nombre?: (clave: string) => string }) {
  const columnas = [...new Set(filas.flatMap((f) => Object.keys(f)))];
  return (
    <div className="tabla-scroll" style={{ overflowX: 'auto' }}>
      <table>
        <thead>
          <tr>{columnas.map((c) => <th key={c}>{nombre(c)}</th>)}</tr>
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

/** El título de la tarjeta, dicho como en la finca. El recibo de lo ya guardado usa el mismo, para que se reconozca. */
export function tituloTarjeta(nombre: string, datos: unknown): string {
  const d = datos && typeof datos === 'object' && !Array.isArray(datos) ? (datos as Record<string, unknown>) : {};
  const legible = nombreLegible(nombre);
  if (esBorrado(nombre)) return `Borrar ${esteDe(d.tabla) || 'esto'}`;
  const aplicaciones = legible === 'registrar tratamiento' ? aplicacionesDe(d.aplicaciones) : null;
  return aplicaciones ? tituloTratamiento(aplicaciones) : (TITULOS[legible] ?? conMayuscula(legible));
}

export function Confirmacion(p: {
  titulo: string; datos: unknown;
  /** Si devuelve una promesa que falla (sin señal), la tarjeta se vuelve a abrir para intentar otra vez. */
  onConfirmar(): void | Promise<unknown>; onCorregir(texto: string): void | Promise<unknown>;
  /** «No guardar»: rechaza sin pedir texto. */
  onRechazar?(): void | Promise<unknown>;
  /** El nombre de la herramienta: decide si la tarjeta es de guardar o de borrar. */
  herramienta?: string;
  deshabilitado?: boolean;
  /** Ya se aceptó y la finca todavía no contesta: la tarjeta se queda, sin botones, hasta que llegue el recibo. */
  guardando?: boolean;
}) {
  const [corrigiendo, setCorrigiendo] = useState(false);
  const [texto, setTexto] = useState('');
  const [tocado, setEnviado] = useState<'' | 'confirmado' | 'corregido' | 'rechazado'>('');
  const enviado = p.guardando ? 'confirmado' : tocado;
  const [noLlego, setNoLlego] = useState(false);
  const bloqueado = Boolean(p.deshabilitado || enviado);
  const mandar = (que: 'confirmado' | 'corregido' | 'rechazado', accion: () => void | Promise<unknown>) => {
    setNoLlego(false);
    setEnviado(que);
    Promise.resolve(accion()).catch(() => { setEnviado(''); setNoLlego(true); });
  };
  const datos = p.datos && typeof p.datos === 'object' && !Array.isArray(p.datos) ? (p.datos as Record<string, unknown>) : { dato: p.datos };
  // Un tratamiento tiene su propia forma: a quién en el título y un renglón por producto. Lo demás que venga se ve igual en filas.
  const aplicaciones = nombreLegible(p.herramienta ?? p.titulo) === 'registrar tratamiento' ? aplicacionesDe(datos.aplicaciones) : null;
  const fecha = esFecha(datos.fecha) ? datos.fecha : null;
  const yaDicho = (k: string) => Boolean(aplicaciones) && (k === 'aplicaciones' || (k === 'fecha' && fecha !== null));
  const simples = ordenarRegistro(Object.entries(datos).filter(([k, v]) => !esFilaDeTabla(v) && !yaDicho(k)));
  const tablas = Object.entries(datos).filter(([k, v]) => esFilaDeTabla(v) && !yaDicho(k)) as [string, Record<string, unknown>[]][];
  const propias = PROPIAS[nombreLegible(p.herramienta ?? p.titulo)] ?? {};
  const nombre = (k: string) => propias[k] ?? etiqueta(k);
  const filas = nombreLegible(p.herramienta ?? p.titulo) === 'registrar entrada insumo' && 'cantidad' in datos
    ? filasEntradaInsumo(datos)
    : simples.map(([k, v]): [string, string] => [nombre(k), valor(v, k)]);
  const borra = esBorrado(p.herramienta ?? p.titulo);
  const retiro = borra ? 0 : retiroMasLargo(datos);
  const este = borra ? esteDe(datos.tabla) : '';
  const titulo = borra ? (este ? `¿Borrar ${este}?` : '¿Borrar esto?') : aplicaciones ? tituloTratamiento(aplicaciones) : TITULOS[nombreLegible(p.herramienta ?? p.titulo)] ?? conMayuscula(p.titulo);
  // «Borrar gasto» y no solo «Borrar»: el botón dice qué se va a ir.
  const verbo = borra ? `Borrar${este ? ` ${este.replace(/^est[ea] /, '')}` : ''}` : 'Guardar';

  return (
    <section className={borra ? 'confirmacion borra' : 'confirmacion'} aria-label={`${borra ? 'Confirmar borrado' : 'Confirmar'}: ${p.titulo}`}>
      <div className="confirmacion-cabeza">
        <div>
          <h3 className="confirmacion-titulo">{titulo}</h3>
          <p className="suave confirmacion-sub">{borra ? 'No se puede deshacer: revise que sea este.' : aplicaciones && fecha ? conMayuscula(fechaLegible(fecha)) : 'Revise antes de guardar.'}</p>
        </div>
        {!enviado && <Pastilla tono={borra ? 'rojo' : 'dorado'}>{borra ? 'Sin borrar' : 'Sin guardar'}</Pastilla>}
      </div>
      {aplicaciones && <LineasTratamiento aplicaciones={aplicaciones} />}
      {filas.length > 0 && (
        <dl className="filas">
          {filas.map(([k, v]) => (
            <div key={k} className="fila">
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
      {tablas.map(([k, filas]) => (
        <div key={k}>
          <p className="suave tabla-nombre">{nombre(k)} ({filas.length})</p>
          <Tabla filas={filas} nombre={nombre} />
        </div>
      ))}
      {retiro > 0 && <AvisoRetiro dias={retiro} hasta={fecha ? diaLargo(fecha, retiro) : undefined} />}
      {borra && datos.tabla === 'animales' && (
        <p className="aviso-retiro peligro" role="note"><Icono nombre="alerta" /><span>Borrar un animal borra también sus pesas, movimientos, compra, costos y venta.</span></p>
      )}
      {noLlego && <p role="alert" className="aviso-chat error">No llegó al agente: revise la señal y toque el botón otra vez.</p>}
      {corrigiendo && !enviado && (
        <form
          className="corregir"
          onSubmit={(e) => {
            e.preventDefault();
            if (!texto.trim()) return;
            mandar('corregido', () => p.onCorregir(texto.trim()));
          }}
        >
          <label htmlFor="correccion">¿Qué hay que corregir?</label>
          <textarea id="correccion" rows={2} value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus />
          <div className="acciones">
            <button type="button" className="boton secundario" onClick={() => { setCorrigiendo(false); setTexto(''); }}>Cancelar</button>
            <button type="submit" className="boton" disabled={!texto.trim()}>Mandar corrección</button>
          </div>
        </form>
      )}
      {!corrigiendo && !enviado && (
        <div className="acciones-confirmar">
          <button type="button" className={borra ? 'boton peligro-lleno' : 'boton'} disabled={bloqueado} onClick={() => mandar('confirmado', p.onConfirmar)}>{verbo}</button>
          {/* Cada uno en su renglón: «No guardar» bota el registro con un toque, y va de último para no darle por error. */}
          <button type="button" className="boton texto" disabled={bloqueado} onClick={() => setCorrigiendo(true)}>Corregir</button>
          {p.onRechazar && (
            <button type="button" className={borra ? 'boton texto' : 'boton texto peligro'} disabled={bloqueado} onClick={() => mandar('rechazado', () => p.onRechazar?.())}>{borra ? 'No borrar' : 'No guardar'}</button>
          )}
        </div>
      )}
      {enviado && (
        <p className="suave">{enviado === 'confirmado' ? (borra ? 'Borrando…' : 'Guardando…') : enviado === 'rechazado' ? (borra ? 'No se borró.' : 'No se guardó.') : 'Corrección enviada.'}</p>
      )}
    </section>
  );
}
