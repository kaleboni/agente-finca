import { session as sesionDe, showsActivity } from 'eve/events';
import { useEveAgent, type EveMessage, type EveToolPart } from 'eve/react';
import { Fragment, lazy, Suspense, useEffect, useRef, useState } from 'react';
import { tokenVigente } from '../sesion.js';
import { Actividad, estaCorriendo } from './Actividad.js';
import { LoDeAntes } from './LoDeAntes.js';
import { anotarContinuacion, guardarPorSeguir, porSeguir, traerMensajes, type MensajeGuardado } from '../memoria.js';
import { Horizonte, momentoDe, saludoDe } from './Horizonte.js';
import { Icono, LogoApp, MarcaAgente, type NombreIcono } from './Iconos.js';
import { separarSiguientes } from '../siguientes.js';
import { Avisos, iconoDeAviso, type Aviso } from './Avisos.js';
import { guardarConversacion, listaConversaciones, tituloDe, type Conversacion } from '../conversaciones.js';
import { Catalogo } from './Catalogo.js';
import { Conversaciones } from './Conversaciones.js';
import { Compositor, type Envio } from './Compositor.js';
import { DocumentoChip } from './DocumentoChip.js';
import { Confirmacion, datosDeLlamada, esBorrado, nombreLegible } from './Confirmacion.js';
import { Consumo } from './Consumo.js';
import { PUESTO, type Finca } from './ElegirFinca.js';
import { Campo } from './Campo.js';
import { Hoja } from './Hoja.js';
import { Manga } from './Manga.js';
import { Mensaje } from './Mensaje.js';
import { mensajeGuardado, ReciboDeTarjeta, TarjetaYRecibo } from './Recibo.js';
import { abrirCola, avisosVigentes, programarReintentos, sincronizar, sumarAvisos, type AvisoCampo, type Cola, type Pendiente, type RegistroPendiente } from '../manga/cola.js';
import { RegistrosRechazados } from './RegistrosRechazados.js';
import { mandarPendiente } from '../manga/enviar.js';
import { useSenal } from '../senal.js';
import { mensajeDeError, sesionMuerta } from '../sesion-muerta.js';
import { esAfirmacion } from '../afirmacion.js';

// El mapa (Leaflet) se baja solo cuando alguien lo abre: no le pesa a la entrada de la app.
const Mapa = lazy(() => import('./Mapa.js'));

type CursorSesion = NonNullable<Parameters<typeof useEveAgent>[0]>['initialSession'];

/** Lo que queda por mandar del campo: solo pesas, como antes; con registros sin señal, todo junto. */
export function textoPendientes({ pesas, otros }: { pesas: number; otros: number }): string {
  if (!otros) return `${pesas === 1 ? '1 pesa pendiente de mandar' : `${pesas} pesas pendientes de mandar`}: se manda sola cuando haya señal.`;
  const n = pesas + otros;
  return `${n === 1 ? '1 registro del campo pendiente de mandar' : `${n} registros del campo pendientes de mandar`}: se mandan solos cuando haya señal.`;
}

/** La conversación guardada es de un usuario en una finca; salir() borra todas (prefijo finca.chat.). */
export const claveChat = (usuarioId: string, empresaId: string) => `finca.chat.${usuarioId}.${empresaId}`;

function cursorGuardado(clave: string): CursorSesion | undefined {
  try {
    const v = localStorage.getItem(clave);
    return v ? (JSON.parse(v) as CursorSesion) : undefined;
  } catch {
    return undefined;
  }
}

function guardarCursor(clave: string, cursor: CursorSesion | undefined) {
  try {
    if (cursor) localStorage.setItem(clave, JSON.stringify(cursor));
    else localStorage.removeItem(clave);
  } catch {
    // sin almacenamiento: la conversación no sobrevive a la recarga
  }
}

/**
 * La herramienta de verdad y sus datos. Solo se desenvuelve la llamada de eve (eve__tool) cuando trae
 * exactamente { name, arguments }; cualquier otra forma se muestra entera, tal como se va a ejecutar.
 */
export function llamadaVisible(p: EveToolPart): { nombre: string; datos: unknown } {
  const entrada = 'input' in p ? p.input : undefined;
  if (p.name === 'eve__tool' && entrada && typeof entrada === 'object' && !Array.isArray(entrada)) {
    const e = entrada as Record<string, unknown>;
    const llaves = Object.keys(e).sort().join(',');
    if (typeof e.name === 'string' && (llaves === 'arguments,name' || llaves === 'name')) {
      return { nombre: e.name, datos: e.arguments ?? {} };
    }
  }
  return { nombre: p.name, datos: datosDeLlamada(entrada) };
}

interface Sugerencia { icono: NombreIcono; titulo: string; detalle: string; pregunta: string }

const SUGERENCIAS: Record<'peon' | 'administrador' | 'dueno' | 'contador', Sugerencia[]> = {
  peon: [
    { icono: 'calendario', titulo: 'Lo de hoy', detalle: 'Qué toca hacer', pregunta: '¿Qué hay pendiente hoy?' },
    { icono: 'ojo', titulo: 'Por atender', detalle: 'Cojos, heridos, vampiro', pregunta: '¿Qué animales hay que atender?' },
    { icono: 'paca', titulo: 'Pacas', detalle: 'Cuántas quedan', pregunta: '¿Cuántas pacas quedan?' },
    { icono: 'hoja', titulo: 'Potreros', detalle: 'Cuáles están listos', pregunta: '¿Qué potreros están listos?' },
  ],
  administrador: [
    { icono: 'lista', titulo: 'Lo pendiente', detalle: 'Avisos y tareas de hoy', pregunta: '¿Qué hay pendiente hoy?' },
    { icono: 'ojo', titulo: 'Revisé un potrero', detalle: 'Conteo y lo que vio', pregunta: 'Quiero anotar la revisión de un potrero.' },
    { icono: 'jeringa', titulo: 'Tratamientos', detalle: 'Vitaminas, desparasitante…', pregunta: 'Quiero anotar lo que se le aplicó al ganado.' },
    { icono: 'carpeta', titulo: 'Carpeta del mes', detalle: 'Para la contadora', pregunta: 'Prepáreme la carpeta de compras y ventas del mes pasado para la contadora.' },
  ],
  dueno: [
    { icono: 'pulso', titulo: 'Cómo va la finca', detalle: 'Ganado y plata, en corto', pregunta: '¿Cómo está la finca?' },
    { icono: 'lista', titulo: 'Lo pendiente', detalle: 'Avisos y tareas', pregunta: '¿Qué hay pendiente hoy?' },
    { icono: 'salud', titulo: 'Salud del ganado', detalle: 'Tratamientos y por atender', pregunta: '¿Cómo está el ganado de salud? ¿Qué hay por atender?' },
    { icono: 'etiqueta', titulo: 'Para vender', detalle: 'Los animales listos', pregunta: '¿Qué animales conviene vender?' },
  ],
  contador: [
    { icono: 'carpeta', titulo: 'Carpeta del mes', detalle: 'Compras y ventas con facturas', pregunta: 'Prepáreme la carpeta de compras y ventas del mes pasado.' },
    { icono: 'moneda', titulo: 'Gastos del mes', detalle: 'Por categoría', pregunta: '¿Cuánto se gastó este mes y en qué?' },
    { icono: 'etiqueta', titulo: 'Ventas', detalle: 'Liquidaciones', pregunta: '¿Qué ventas hubo este mes?' },
    { icono: 'pulso', titulo: 'Cómo va la finca', detalle: 'En corto', pregunta: '¿Cómo está la finca?' },
  ],
};

/** Si el mensaje ya trae texto: mientras no haya, la firma del agente va con los puntos de «pensando». */
const conTexto = (m: EveMessage) => m.parts.some((p) => p.type === 'text' && Boolean((p as { text?: string }).text?.trim()));

/** Un envío fallido con archivo: eve solo guarda «[file: nombre]» en el texto, así que reintentarlo mandaría el texto sin el archivo. */
const conArchivo = (m: EveMessage) => m.parts.some((p) => p.type === 'text' && /\[file: .+\]/.test((p as { text: string }).text));

const CERRADA = 'La conversación anterior se cerró. Seguimos en una nueva: lo que está guardado en la finca no se pierde.';
const CERRADA_CON_MEMORIA = 'La conversación se había cerrado, pero aquí está lo que hablaron. Siga donde quedó: el agente lo tiene presente.';

export default Chat;

export function Chat({ usuarioId, finca, onCambiarFinca, onSalir, puedeCambiar, onReiniciar }: { usuarioId: string; finca: Finca; onCambiarFinca(): void; onSalir(): void; puedeCambiar: boolean; onReiniciar(): void }) {
  const clave = claveChat(usuarioId, finca.empresaId);
  const [inicial] = useState(() => cursorGuardado(clave));
  const agente = useEveAgent({
    auth: { bearer: () => tokenVigente() },
    headers: { 'X-Empresa': finca.empresaId },
    initialSession: inicial,
    resume: Boolean(inicial),
    onSessionChange: (s) => guardarCursor(clave, s),
    onError: (e) => {
      if (/venció|401|authentication_required/i.test(e.message)) onSalir();
    },
  });
  const [errorEnvio, setErrorEnvio] = useState('');
  const [avisoCaida, setAvisoCaida] = useState('');
  // La memoria: lo que se habló en la conversación que se cerró. `sigueA` va con el primer mensaje de la nueva, para que
  // el agente también lo tenga; cuando ya salió, queda por anotar en el servidor cuál siguió a cuál (`porAnotar`).
  const [antes, setAntes] = useState<MensajeGuardado[]>([]);
  const sigueA = useRef<string | undefined>(inicial ? undefined : porSeguir(usuarioId, finca.empresaId));
  const porAnotar = useRef<string | undefined>(undefined);
  const ultimaSesion = useRef<string | undefined>(inicial?.sessionId);
  if (agente.session?.sessionId) ultimaSesion.current = agente.session.sessionId;
  const pedidoAntes = useRef(0);
  /** Trae lo hablado en esa conversación. `entera`: también sus propios mensajes (porque se cerró y eve ya no los tiene). */
  async function mostrarLoDeAntes(id: string, entera: boolean): Promise<void> {
    const pedido = ++pedidoAntes.current;
    const r = await traerMensajes(id, finca.empresaId).catch(() => null);
    if (!r || pedido !== pedidoAntes.current) return;
    const mensajes = entera ? [...r.anteriores, ...r.mensajes] : r.anteriores;
    setAntes(mensajes);
    if (entera && mensajes.length) {
      setAvisoCaida((a) => (a ? a.replace(CERRADA, CERRADA_CON_MEMORIA) : a));
    }
  }
  useEffect(() => {
    if (inicial?.sessionId) void mostrarLoDeAntes(inicial.sessionId, false);
    else if (sigueA.current) void mostrarLoDeAntes(sigueA.current, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const [avisoTarjeta, setAvisoTarjeta] = useState('');
  const [catalogo, setCatalogo] = useState<{ abrirId?: string } | null>(null);
  const [yaSubidos, setYaSubidos] = useState<{ id: string; nombre: string; xml?: boolean }[]>([]);
  const [verConversaciones, setVerConversaciones] = useState(false);
  const [manga, setManga] = useState(false);
  // Anotar en el campo (tratamientos, movimientos, muertes y notas); con `editar`, para corregir un rechazado.
  const [campo, setCampo] = useState<{ editar?: RegistroPendiente } | null>(null);
  const [mapa, setMapa] = useState(false);
  const [cola, setCola] = useState<Cola | null>(null);
  const [avisosManga, setAvisosManga] = useState<AvisoCampo[]>([]);
  const [pendientes, setPendientes] = useState<{ pesas: number; otros: number }>({ pesas: 0, otros: 0 });
  /** Las claves de lo anotado en este teléfono que todavía no llega a la finca (ni lo rechazó). */
  const [esperando, setEsperando] = useState<string[]>([]);
  const [menu, setMenu] = useState(false);
  // El inicio enseña el primer aviso sin leer; tocarlo abre la misma hoja de la pestaña (un número nuevo cada vez).
  const [sinLeer, setSinLeer] = useState<Aviso[]>([]);
  const [verAvisos, setVerAvisos] = useState(0);
  const [momento] = useState(() => momentoDe());
  const senal = useSenal();

  // Lo anotado en el campo (pesas de la manga y registros sin señal): se manda en orden al abrir, cada minuto, al volver
  // a la app y cuando vuelve la red. Un solo envío a la vez, para no adelantar un tratamiento al movimiento que lo precede.
  const [rechazadas, setRechazadas] = useState<Pendiente[]>([]);
  const [ajenas, setAjenas] = useState(0);
  const reintentar = useRef<() => void>(() => undefined);
  useEffect(() => {
    let vivo = true;
    let c: Cola | null = null;
    let enCurso = false;
    let otraVez = false;
    const mia = (p: Pendiente) => p.usuarioId === usuarioId && p.empresaId === finca.empresaId;
    const mandarPendientes = async () => {
      if (!c) return;
      if (enCurso) {
        // Se anotó algo mientras se mandaba lo anterior: al terminar se revisa otra vez, para que el aviso diga lo que es.
        otraVez = true;
        return;
      }
      enCurso = true;
      try {
        const hechas: AvisoCampo[] = [];
        const cola = c;
        await sincronizar(cola, async (p) => { hechas.push(await mandarPendiente(p, cola)); }, mia).catch(() => undefined);
        const todas = await c.pendientes();
        const quedan = todas.filter(mia);
        if (!vivo) return;
        setAjenas(todas.length - quedan.length);
        const sinMandar = quedan.filter((p) => !p.error);
        const pesas = sinMandar.filter((p) => p.tipo === undefined || p.tipo === 'pesa').length;
        setPendientes({ pesas, otros: sinMandar.length - pesas });
        setRechazadas(quedan.filter((p) => p.error));
        const claves = sinMandar.map((p) => p.clave);
        setEsperando(claves);
        setAvisosManga((a) => sumarAvisos(avisosVigentes(a, claves), hechas));
      } finally {
        enCurso = false;
        if (otraVez && vivo) {
          otraVez = false;
          void mandarPendientes();
        }
      }
    };
    reintentar.current = () => void mandarPendientes();
    abrirCola().then((x) => { c = x; if (vivo) setCola(x); return mandarPendientes(); }).catch(() => undefined);
    const parar = programarReintentos(() => void mandarPendientes());
    return () => { vivo = false; parar(); };
  }, [usuarioId, finca.empresaId]);
  /** Un aviso de lo que se acaba de anotar en el campo o en la manga; después intenta mandarlo. */
  function avisarCampo(aviso: AvisoCampo | null) {
    if (aviso) {
      if (aviso.espera) setEsperando((e) => [...e, aviso.espera!]);
      setAvisosManga((a) => sumarAvisos(a, [aviso]));
    }
    reintentar.current();
  }
  const quedan = pendientes.pesas + pendientes.otros;
  const enEspera = avisosManga.filter((a) => a.espera);
  const llegados = avisosManga.filter((a) => !a.espera);
  // eve deja los envíos que fallaron siempre al final de la lista y nunca los quita. Aquí se quitan cuando después entra
  // otro mensaje (se compara con cuántos habían entrado cuando se vio el fallo) o cuando la persona toca «Quitar».
  const [quitados, setQuitados] = useState<string[]>([]);
  const entradosAlFallar = useRef(new Map<string, number>());
  const entrados = agente.messages.filter((m) => m.role === 'user' && m.metadata?.status === 'complete').length;
  const mensajes = agente.messages.filter((m) => {
    if (m.metadata?.status !== 'failed') return true;
    if (!entradosAlFallar.current.has(m.id)) entradosAlFallar.current.set(m.id, entrados);
    return !quitados.includes(m.id) && entrados <= entradosAlFallar.current.get(m.id)!;
  });
  // Las tarjetas que esperan «Guardar»: lo que traen todavía NO está en la finca.
  const abiertas = mensajes.flatMap((m) => m.parts.flatMap((p) => {
    if (p.type !== 'tool' || p.kind === 'control' || p.interaction?.status !== 'open' || p.interaction.request.kind !== 'approval') return [];
    return [{ id: p.interaction.interactionId, nombre: llamadaVisible(p).nombre }];
  }));
  const sinGuardar = abiertas.length ? ` Ojo: no se guardó lo que estaba en la tarjeta (${abiertas.map((a) => nombreLegible(a.nombre)).join(', ')}). Dígaselo otra vez al agente.` : '';
  const fin = useRef<HTMLDivElement>(null);
  const ocupado = agente.status === 'busy';
  const reanudando = agente.status === 'resuming';

  // Con algo hablado, siempre lo último a la vista. En el inicio no: empieza arriba, por el potrero.
  // Una tarjeta por confirmar que no cabe entera se abre por su título, que dice a qué animal es. Eso, una sola vez por tarjeta:
  // después no se le mueve a quien ya la está leyendo, hasta que haya otro mensaje.
  const tarjetaVista = useRef({ id: '', mensajes: 0 });
  useEffect(() => {
    if (!agente.messages.length && !antes.length) return;
    const corre = fin.current?.parentElement;
    const tarjeta = corre?.querySelector<HTMLElement>('[data-por-confirmar]');
    if (corre && tarjeta && abiertas.length) {
      const techo = corre.querySelector<HTMLElement>('.chat-techo')?.offsetHeight ?? 0;
      const pie = corre.querySelector<HTMLElement>('.chat-pie')?.offsetHeight ?? 0;
      if (tarjeta.offsetHeight > corre.clientHeight - techo - pie) {
        const vista = tarjetaVista.current;
        if (vista.id !== abiertas[0].id) {
          tarjetaVista.current = { id: abiertas[0].id, mensajes: agente.messages.length };
          corre.scrollTop += tarjeta.getBoundingClientRect().top - corre.getBoundingClientRect().top - techo - 8;
          return;
        }
        if (vista.mensajes === agente.messages.length) return;
      }
    }
    fin.current?.scrollIntoView?.({ block: 'end' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agente.messages, antes]);

  // Cada conversación con mensajes queda en la lista (título: el primer mensaje del usuario).
  const sesionId = agente.session?.sessionId;
  const primerMensaje = agente.messages.find((m) => m.role === 'user')?.parts.find((p) => p.type === 'text') as { text?: string } | undefined;
  useEffect(() => {
    if (!sesionId || !primerMensaje?.text) return;
    guardarConversacion(usuarioId, finca.empresaId, {
      id: sesionId, cursor: agente.session, titulo: tituloDe(primerMensaje.text), actualizada: new Date().toISOString(),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sesionId, primerMensaje?.text, agente.messages.length, usuarioId, finca.empresaId]);

  /** Retoma otra conversación: deja su cursor como el actual y vuelve a montar el chat. */
  function abrirConversacion(c: Conversacion) {
    guardarPorSeguir(usuarioId, finca.empresaId, undefined);
    guardarCursor(clave, c.cursor as CursorSesion);
    onReiniciar();
  }

  // Cuando la conversación nueva ya existe en el servidor, se anota a cuál siguió (si falla, se intenta en el próximo cambio).
  useEffect(() => {
    const de = porAnotar.current;
    if (!de || !sesionId || ocupado || sesionId === de) return;
    porAnotar.current = undefined;
    anotarContinuacion(sesionId, de, finca.empresaId).catch(() => { porAnotar.current ??= de; });
  }, [sesionId, ocupado, agente.messages.length, finca.empresaId]);

  /**
   * La conversación murió en el servidor (caducó, se cerró o quedó varada): se abre otra que la sigue, sin que la persona
   * haga nada. Lo que hablaron se ve arriba y el agente lo recibe con el primer mensaje.
   */
  function abrirOtraPorCaida() {
    const muerta = ultimaSesion.current;
    guardarCursor(clave, undefined);
    agente.newSession();
    if (muerta) {
      sigueA.current = muerta;
      guardarPorSeguir(usuarioId, finca.empresaId, muerta);
      void mostrarLoDeAntes(muerta, true);
    }
    setAvisoCaida(`${CERRADA}${sinGuardar}`);
  }

  // Al abrir la app con una conversación vieja que ya caducó (410) o se cerró: abrir otra, sin mostrar el error en inglés.
  useEffect(() => {
    if (agente.error && sesionMuerta(agente.error)) abrirOtraPorCaida();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agente.error]);

  /**
   * Manda al agente: solo texto, o texto con archivos (que el modelo ve) y sus ids de documento en el contexto.
   * Si la conversación ya no sirve, abre otra y manda el mismo mensaje ahí (una sola vez).
   */
  async function mandarEnvio({ partes, documentos }: Envio, reintento = false, escrito = false): Promise<void> {
    if (reanudando && !reintento) return;
    setErrorEnvio('');
    setAvisoTarjeta('');
    // Un «sí, guárdelo» escrito con la tarjeta abierta es tocar «Guardar»: antes el agente la retiraba y sacaba otra igual, sin guardar nada.
    // Solo lo que la persona escribió: un botón de sugerencia o un aviso trae texto del agente y nunca confirma.
    if (escrito && abiertas.length && partes.length === 1 && !documentos.length && partes[0].type === 'text' && esAfirmacion(partes[0].text)) {
      if (abiertas.length === 1 && !esBorrado(abiertas[0].nombre)) return responder(abiertas[0].id, true);
      setAvisoTarjeta(abiertas.length > 1 ? 'Hay varias tarjetas: toque el botón de cada una para guardarla.' : 'Para borrar, toque el botón de la tarjeta.');
      return;
    }
    if (!reintento && agente.session && sesionDe(agente.view).status === 'ended') abrirOtraPorCaida();
    try {
      const soloTexto = partes.length === 1 && partes[0].type === 'text';
      const continuarDe = sigueA.current;
      const contexto = { ...(documentos.length ? { documentos } : {}), ...(continuarDe ? { continuarDe } : {}) };
      await agente.send(soloTexto ? (partes[0] as { text: string }).text : partes, Object.keys(contexto).length ? { clientContext: contexto } : undefined);
      if (continuarDe && sigueA.current === continuarDe) {
        sigueA.current = undefined;
        porAnotar.current = continuarDe;
        guardarPorSeguir(usuarioId, finca.empresaId, undefined);
      }
    } catch (e) {
      if (!reintento && sesionMuerta(e)) {
        abrirOtraPorCaida();
        return mandarEnvio({ partes, documentos }, true);
      }
      setErrorEnvio(mensajeDeError(e));
      throw e;
    }
  }

  /** «Intentar de nuevo» en un mensaje que no se pudo responder: lo manda otra vez (en una conversación nueva si hace falta). */
  function reintentarMensaje(m: EveMessage) {
    const texto = m.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n').trim();
    if (!texto) return;
    void mandarEnvio({ partes: [{ type: 'text', text: texto }], documentos: [] }).catch(() => undefined);
  }

  const mandar = (texto: string) => mandarEnvio({ partes: [{ type: 'text', text: texto }], documentos: [] }).catch(() => undefined);

  /** Contesta una tarjeta. Si no llega, lanza el error para que la tarjeta se pueda tocar otra vez. */
  async function responder(interactionId: string, aprobar: boolean, correccion?: string): Promise<void> {
    const respuesta = aprobar ? { interactionId, optionId: 'approve' } : { interactionId, optionId: 'deny', text: correccion };
    setErrorEnvio('');
    setAvisoTarjeta('');
    try {
      await agente.respond([respuesta]);
    } catch (e) {
      if (sesionMuerta(e)) {
        abrirOtraPorCaida();
        return;
      }
      setErrorEnvio(mensajeDeError(e));
      throw e;
    }
  }

  function nuevaConversacion() {
    setAvisoCaida(sinGuardar.trim());
    setErrorEnvio('');
    guardarCursor(clave, undefined);
    olvidarLoDeAntes();
    agente.newSession();
  }

  /** Una conversación nueva de verdad (la pidió la persona): no sigue a ninguna. */
  function olvidarLoDeAntes() {
    pedidoAntes.current++;
    sigueA.current = undefined;
    porAnotar.current = undefined;
    ultimaSesion.current = undefined;
    guardarPorSeguir(usuarioId, finca.empresaId, undefined);
    setAntes([]);
  }

  const partesDe = (m: EveMessage) => m.parts.map((p, i) => {
    if (p.type !== 'tool') return null;
    if (p.kind === 'control' || !showsActivity(p)) return null;
    const { nombre, datos } = llamadaVisible(p);
    const pedido = p.interaction;
    const porConfirmar = pedido?.request.kind === 'approval' && pedido.status === 'open';
    // Aceptada pero sin respuesta de la finca: aceptar no es guardar, así que la tarjeta sigue ahí hasta saberlo.
    const guardando = pedido?.request.kind === 'approval' && pedido.status === 'settled' && pedido.outcome === 'accepted' && (estaCorriendo(p.state) || p.state === 'approval');
    if (pedido && (porConfirmar || guardando)) {
      return (
        <TarjetaYRecibo key={p.callId ?? i} porConfirmar={porConfirmar} tarjeta={(
          <Confirmacion
            key={pedido.interactionId}
            titulo={nombreLegible(nombre)}
            herramienta={nombre}
            datos={datos}
            deshabilitado={reanudando}
            guardando={guardando}
            onConfirmar={() => responder(pedido.interactionId, true)}
            onCorregir={(t) => responder(pedido.interactionId, false, t)}
            onRechazar={() => responder(pedido.interactionId, false, 'No lo guarde. No hace falta corregir nada.')}
          />
        )} />
      );
    }
    if (p.state === 'rejected') return <p key={p.callId ?? i} className="actividad hecho">No se guardó: {nombreLegible(nombre)}</p>;
    const salida = 'output' in p ? p.output : undefined;
    if (p.state === 'completed' && salida) {
      const guardado = mensajeGuardado(p);
      return (
        <TarjetaYRecibo key={p.callId ?? i} recibo={guardado && <ReciboDeTarjeta nombre={nombre} datos={datos} mensaje={guardado} />}>
          <DocumentoChip salida={salida} onAbrir={(id) => setCatalogo({ abrirId: id })} />
        </TarjetaYRecibo>
      );
    }
    return <Actividad key={p.callId ?? i} nombre={nombre} estado={p.state} />;
  });

  const sugerencias = SUGERENCIAS[finca.rol as keyof typeof SUGERENCIAS] ?? SUGERENCIAS.dueno;
  const puedeManga = Boolean(cola) && (finca.rol === 'dueno' || finca.rol === 'administrador');

  // Los siguientes pasos que propuso el agente en su última respuesta: botones debajo, mientras no esté ocupado.
  const ultimo = mensajes.at(-1);
  const siguientes = !ocupado && !abiertas.length && ultimo?.role === 'assistant'
    ? separarSiguientes(ultimo.parts.filter((p) => p.type === 'text').map((p) => (p as { text: string }).text).join('\n')).siguientes
    : [];
  const herramientaCorriendo = ultimo?.role === 'assistant' && ultimo.parts.some((p) => p.type === 'tool' && 'state' in p && estaCorriendo(String(p.state)));

  // La pestaña de abajo que está abierta: Manga y Documentos se abren encima del chat, con la barra a la vista.
  const pestana = campo ? 'campo' : manga ? 'manga' : catalogo ? 'documentos' : 'agente';
  const irA = (p: 'agente' | 'campo' | 'manga' | 'documentos') => {
    setVerConversaciones(false);
    setMapa(false);
    setCampo(p === 'campo' ? {} : null);
    setManga(p === 'manga');
    setCatalogo(p === 'documentos' ? {} : null);
  };
  // El agente va siempre en el centro: con cinco pestañas quedan dos a cada lado; el peón y el contador tienen tres.
  const pestanaDe = (p: 'campo' | 'manga' | 'documentos', nombre: string, icono: NombreIcono, etiqueta?: string) => (
    <button type="button" className="pestana" aria-label={etiqueta} aria-current={pestana === p ? 'page' : undefined} onClick={() => irA(p)}>
      <span className="pestana-icono"><Icono nombre={icono} tam={24} /></span><span className="pestana-nombre">{nombre}</span>
    </button>
  );
  /** Tocar un aviso lo pregunta en el chat. */
  const preguntarAviso = (texto: string) => {
    irA('agente');
    void mandar(`Sobre este aviso: «${texto}» ¿Qué hago?`);
  };

  // El inicio: sin nada hablado todavía. El potrero va de orilla a orilla debajo de la cabeza y lo demás en una hoja.
  const enCasa = agente.messages.length === 0 && !reanudando && antes.length === 0;
  const caida = avisoCaida && (
    <div className="aviso-caida" role="status">
      <Icono nombre="charla" />
      <p>{avisoCaida}</p>
      <button type="button" className="boton-icono" aria-label="Cerrar aviso" onClick={() => setAvisoCaida('')}><Icono nombre="cerrar" /></button>
    </div>
  );
  const firma = <p className="firma" aria-hidden="true"><MarcaAgente tam={24} />Agente</p>;
  /** Lo que la finca no aceptó, lo que falta mandar y lo que ya llegó: en el inicio va en la hoja y en el chat, bajo la cabeza. */
  const franjas = (
    <>
      <Consumo empresaId={finca.empresaId} rol={finca.rol} soloAlerta />
      {cola && <RegistrosRechazados cola={cola} rechazados={rechazadas} ajenas={ajenas} onCambio={() => reintentar.current()} onCorregir={(p) => setCampo({ editar: p })} />}
      {/* Lo que falta mandar va en dorado; lo que ya está en la finca, en verde. */}
      {(quedan > 0 || enEspera.length > 0) && (
        <div className="avisos-manga espera" role="status">
          {quedan > 0 && <p className="con-icono"><Icono nombre={pendientes.otros ? 'libreta' : 'balanza'} /><span>{textoPendientes(pendientes)}</span></p>}
          {enEspera.map((a) => <p key={a.texto} className="con-icono"><Icono nombre={a.icono} /><span>{a.texto}</span></p>)}
          {enEspera.length > 0 && <button type="button" className="enlace" onClick={() => setAvisosManga(llegados)}>Listo</button>}
        </div>
      )}
      {llegados.length > 0 && (
        <div className="avisos-manga" role="status">
          {llegados.map((a) => <p key={a.texto} className="con-icono"><Icono nombre={a.icono} /><span>{a.texto}</span></p>)}
          <button type="button" className="enlace" onClick={() => setAvisosManga(enEspera)}>Listo</button>
        </div>
      )}
    </>
  );

  const delMenu = (accion: () => void) => () => { setMenu(false); accion(); };

  return (
    <div className="chat">
      <div className={enCasa ? 'chat-corre casa' : 'chat-corre'}>
        <div className="chat-techo">
          <header className="chat-cabeza">
            <button type="button" className="finca-nombre vidrio" aria-expanded={menu} onClick={() => setMenu(true)}>
              <MarcaAgente tam={32} />
              <span>
                <strong>{finca.nombre}</strong>{' '}
                {senal ? <small>{PUESTO[finca.rol] ?? finca.rol}</small> : <small className="sin-senal">Sin señal</small>}
              </span>
            </button>
            <div className="chat-iconos vidrio">
              <button type="button" className="boton-icono" aria-label="Nueva conversación" title="Nueva conversación" onClick={nuevaConversacion}><Icono nombre="nuevo" tam={24} /></button>
              <button type="button" className="boton-icono" aria-label="Menú" aria-expanded={menu} onClick={() => setMenu(true)}><Icono nombre="mas" tam={24} /></button>
            </div>
          </header>
          {!enCasa && franjas}
        </div>

        {enCasa && (
          <>
            <div className="portada">
              <Horizonte momento={momento} alto="100%" />
              <h1><small>{saludoDe(momento)}</small>{' '}¿Qué hacemos hoy?</h1>
            </div>
            <div className="sobre">
              {caida}
              {franjas}
              {sinLeer.length > 0 && (
                <div className="lista-docs">
                  <button type="button" className="fila-doc" onClick={() => setVerAvisos((n) => n + 1)}>
                    <span className="icono-doc dorado" aria-hidden="true"><Icono nombre={iconoDeAviso(sinLeer[0].tipo)} /></span>
                    <span className="fila-texto"><span className="nombre-doc">{sinLeer[0].texto}</span>{' '}<span className="suave meta-doc">{sinLeer.length === 1 ? 'Aviso de la finca' : sinLeer.length === 2 ? 'Y 1 aviso más' : `Y ${sinLeer.length - 1} avisos más`}</span></span>
                    <span className="fila-ir"><Icono nombre="adelante" tam={16} /></span>
                  </button>
                </div>
              )}
              <div className="sugerencias">
                {sugerencias.map((s) => (
                  <button key={s.titulo} type="button" className="sugerencia" onClick={() => void mandar(s.pregunta)}>
                    <span className="icono-doc" aria-hidden="true"><Icono nombre={s.icono} /></span>
                    <span className="fila-texto"><span className="nombre-doc">{s.titulo}</span>{' '}<span className="suave meta-doc">{s.detalle}</span></span>
                    <span className="fila-ir"><Icono nombre="adelante" tam={16} /></span>
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        <div className="chat-mensajes" aria-live="polite">
          <LoDeAntes mensajes={antes} />
          {!enCasa && caida}
          {mensajes.map((m, i) => (
            <article key={m.id} className={m.role === 'user' ? 'turno usuario' : 'turno agente'}>
              {m.role === 'assistant' && mensajes[i - 1]?.role !== 'assistant' && firma}
              <div className="turno-cuerpo">
                <Mensaje partes={m.parts} deUsuario={m.role === 'user'} />
                {m.role === 'assistant' && partesDe(m)}
                {m.metadata?.status === 'failed' && (
                  <div className="fallo-turno" role="alert">
                    <p className="aviso-chat con-icono"><Icono nombre="alerta" /><span><strong>No se pudo responder este mensaje.</strong> {conArchivo(m) ? <span>Mande el archivo otra vez.</span> : 'Aquí sigue, no se perdió.'}</span></p>
                    <button type="button" className="siguiente gris" onClick={() => setQuitados((q) => [...q, m.id])}>Quitar</button>
                    {m.role === 'user' && !ocupado && !conArchivo(m) && (
                      <button type="button" className="siguiente" onClick={() => reintentarMensaje(m)}><Icono nombre="reintentar" tam={16} />Intentar de nuevo</button>
                    )}
                  </div>
                )}
              </div>
            </article>
          ))}
          {ocupado && !herramientaCorriendo && (
            <div className="pensando" role="status">
              {ultimo?.role === 'assistant' && conTexto(ultimo) ? null : firma}
              <span className="puntos" aria-hidden="true"><i /><i /><i /></span>
              <span className="oculto">Pensando…</span>
            </div>
          )}
          {siguientes.length > 0 && (
            <div className="siguientes" aria-label="Siguientes pasos">
              {siguientes.map((t) => (
                <button key={t} type="button" className="siguiente" onClick={() => void mandar(t)}>{t}</button>
              ))}
            </div>
          )}
          {agente.error && !sesionMuerta(agente.error) && <p role="alert" className="aviso-chat error">{mensajeDeError(agente.error)}</p>}
          {errorEnvio && <p role="alert" className="aviso-chat error">{errorEnvio}</p>}
        </div>

        <div className="chat-pie">
          {abiertas.length > 0 && (
            <p className="aviso-pendiente" role="status">
              <Icono nombre="alerta" />
              <span>{avisoTarjeta || (abiertas.length === 1
                ? <><strong>Todavía no está guardado:</strong> revise la tarjeta y toque el botón.</>
                : <><strong>{abiertas.length} tarjetas sin guardar:</strong> revise cada una y toque su botón.</>)}</span>
            </p>
          )}
          <Compositor empresaId={finca.empresaId} conversacion={agente.session?.sessionId} deshabilitado={reanudando} onMandar={(e) => mandarEnvio(e, false, true)}
            yaSubidos={yaSubidos} onQuitarYaSubido={(id) => setYaSubidos((l) => l.filter((d) => d.id !== id))} />
        </div>
        <div ref={fin} />
      </div>
      <nav className="pestanas-app" aria-label="Secciones">
        <div className={puedeManga ? 'barra-pestanas vidrio' : 'barra-pestanas pocas vidrio'}>
          {puedeManga && pestanaDe('campo', 'Anotar', 'libreta', 'Anotar en el campo')}
          {puedeManga && pestanaDe('manga', 'Manga', 'balanza')}
          {!puedeManga && pestanaDe('documentos', 'Documentos', 'carpeta')}
          <button type="button" className="pestana pestana-centro" aria-current={pestana === 'agente' ? 'page' : undefined} onClick={() => irA('agente')}>
            <span className="pestana-icono"><LogoApp /></span><span className="pestana-nombre">Agente</span>
          </button>
          {puedeManga && pestanaDe('documentos', 'Documentos', 'carpeta')}
          <Avisos empresaId={finca.empresaId} comoPestana onPreguntar={preguntarAviso} onSinLeer={setSinLeer} pedido={verAvisos} />
        </div>
      </nav>
      {menu && (
        <Hoja etiqueta={finca.nombre} onCerrar={() => setMenu(false)} titulo={(
          <span className="menu-finca"><MarcaAgente tam={48} /><span><strong>{finca.nombre}</strong><small className="suave">{PUESTO[finca.rol] ?? finca.rol}</small></span></span>
        )}>
          <nav className="grupo" aria-label="Menú">
            <button type="button" className="opcion-menu" onClick={delMenu(nuevaConversacion)}><Icono nombre="nuevo" />Nueva conversación</button>
            <button type="button" className="opcion-menu" onClick={delMenu(() => setVerConversaciones(true))}><Icono nombre="charla" />Conversaciones</button>
            <button type="button" className="opcion-menu" onClick={delMenu(() => setMapa(true))}><Icono nombre="mapa" />Mapa de potreros</button>
            {puedeCambiar && <button type="button" className="opcion-menu" onClick={delMenu(onCambiarFinca)}><Icono nombre="cambiar" />Cambiar finca</button>}
          </nav>
          <Consumo empresaId={finca.empresaId} rol={finca.rol} />
          <button type="button" className="boton texto peligro" onClick={delMenu(onSalir)}>Salir</button>
        </Hoja>
      )}
      {verConversaciones && (
        <div className="capa-catalogo">
          <Conversaciones usuarioId={usuarioId} empresaId={finca.empresaId} actual={sesionId}
            onElegir={(c) => (c.id === sesionId ? setVerConversaciones(false) : abrirConversacion(c))}
            onNueva={() => { setVerConversaciones(false); nuevaConversacion(); }} onCerrar={() => setVerConversaciones(false)} />
        </div>
      )}
      {manga && cola && (
        <Manga usuarioId={usuarioId} empresaId={finca.empresaId} cola={cola} hoy={new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' })}
          onCerrar={() => setManga(false)}
          onResultado={avisarCampo} />
      )}
      {campo && cola && (
        <Campo key={campo.editar?.clave ?? 'nuevo'} usuarioId={usuarioId} empresaId={finca.empresaId} cola={cola} editar={campo.editar}
          estadoDe={(k) => (rechazadas.some((p) => p.clave === k) ? 'rechazado' : esperando.includes(k) ? 'espera' : 'enviado')}
          onCerrar={() => setCampo(null)} onGuardado={avisarCampo} />
      )}
      {mapa && (
        <div className="capa-mapa">
          <Suspense fallback={<p className="suave pantalla-centro">Abriendo el mapa…</p>}>
            <Mapa empresaId={finca.empresaId} onCerrar={() => setMapa(false)} onPreguntar={(t) => { irA('agente'); void mandar(t); }} />
          </Suspense>
        </div>
      )}
      {catalogo && (
        <div className="capa-catalogo">
          <Catalogo empresaId={finca.empresaId} abrirId={catalogo.abrirId} onCerrar={() => setCatalogo(null)}
            puedeIrA={(id) => listaConversaciones(usuarioId, finca.empresaId).some((c) => c.id === id)}
            onIrA={(id) => { const c = listaConversaciones(usuarioId, finca.empresaId).find((x) => x.id === id); if (c) abrirConversacion(c); }}
            onUsarEnChat={(d) => setYaSubidos((l) => (l.some((x) => x.id === d.id) ? l : [...l, d]))} />
        </div>
      )}
    </div>
  );
}
