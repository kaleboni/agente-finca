/**
 * Íconos de trazo, del mismo grosor, en lugar de emojis (que cambian de un teléfono a otro).
 * Cada uno quiere decir una sola cosa en toda la app: si hace falta otra idea, se dibuja otro ícono.
 */
const TRAZOS = {
  carpeta: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
  balanza: <><path d="M12 3v18M5 21h14M6 7h12" /><path d="M6 7l-3 7a3 3 0 0 0 6 0zM18 7l-3 7a3 3 0 0 0 6 0z" /></>,
  libreta: <><rect x="5" y="4" width="14" height="17" rx="2" /><path d="M9 2.5h6v3H9zM9 11h6M9 15h4" /></>,
  nuevo: <><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z" /></>,
  menu: <path d="M4 7h16M4 12h16M4 17h10" />,
  clip: <path d="M21 11.5l-8.6 8.6a5 5 0 0 1-7.1-7.1l8.6-8.6a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9" />,
  enviar: <path d="M12 19V5M5 12l7-7 7 7" />,
  cerrar: <path d="M6 6l12 12M18 6L6 18" />,
  charla: <path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" />,
  salir: <><path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3" /><path d="M10 17l-5-5 5-5M5 12h11" /></>,
  cambiar: <><path d="M4 9h13l-3-3M20 15H7l3 3" /></>,
  pulso: <path d="M3 12h4l3-7 4 14 3-7h4" />,
  lista: <><path d="M9 6h11M9 12h11M9 18h11" /><path d="M4 6h.01M4 12h.01M4 18h.01" /></>,
  etiqueta: <><path d="M20 13l-7 7-9-9V4h7z" /><circle cx="7.5" cy="7.5" r="1" /></>,
  moneda: <><circle cx="12" cy="12" r="9" /><path d="M14.5 9a2.5 2 0 0 0-2.5-1.5c-1.5 0-2.5.8-2.5 2s1 1.7 2.5 2 2.5.8 2.5 2-1 2-2.5 2a2.5 2 0 0 1-2.5-1.5M12 6v1.5M12 16.5V18" /></>,
  paca: <><rect x="3" y="7" width="18" height="11" rx="2" /><path d="M8 7v11M16 7v11" /></>,
  hoja: <><path d="M5 19c0-8 5-13 14-14-1 9-6 14-14 14z" /><path d="M5 19l7-7" /></>,
  calendario: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M3 10h18M8 3v4M16 3v4" /></>,
  copiar: <><rect x="9" y="9" width="11" height="11" rx="2" /><path d="M5 15V6a2 2 0 0 1 2-2h8" /></>,
  listo: <path d="M5 12l5 5 9-10" />,
  microfono: <><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></>,
  detener: <rect x="7" y="7" width="10" height="10" rx="2" fill="currentColor" />,
  salud: <><path d="M12 21s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 11c0 5.6-7 10-7 10z" /><path d="M12 9v5M9.5 11.5h5" /></>,
  alerta: <><circle cx="12" cy="12" r="9" /><path d="M12 7.5v5.5M12 16.5h.01" /></>,
  reintentar: <><path d="M4 12a8 8 0 0 1 14-5.3L20 9" /><path d="M20 4v5h-5" /><path d="M20 12a8 8 0 0 1-14 5.3L4 15" /><path d="M4 20v-5h5" /></>,
  adelante: <path d="M9 5l7 7-7 7" />,
  mas: <><circle cx="12" cy="12" r="9" /><path d="M8 12h.01M12 12h.01M16 12h.01" /></>,
  pdf: <><path d="M6 3h8l5 5v11a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z" /><path d="M14 3v5h5" /></>,
  foto: <><rect x="3" y="5" width="18" height="15" rx="2" /><circle cx="9" cy="10" r="2" /><path d="M21 16l-5-5-9 9" /></>,
  tabla: <><rect x="3" y="4" width="18" height="16" rx="2" /><path d="M3 10h18M3 15h18M12 4v16" /></>,
  // Factura electrónica (XML de Hacienda): un recibo con el borde cortado.
  factura: <><path d="M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5-2 1.5z" /><path d="M9 8h6M9 12h6M9 16h3" /></>,
  // De frente, con cachos, orejas y hocico: antes parecía el robot de Android.
  vaca: <><path d="M7.6 8.6C9 7.2 15 7.2 16.4 8.6c.5 2.900-.5 5.300-.9 7.300-.4 2.600-1.500 4.600-3.500 4.600s-3.100-2-3.500-4.600c-.4-2-1.400-4.400-.9-7.300z" /><path d="M7.500 9C5.800 7.800 3.500 8.300 2.500 10.300c1.800 1.100 3.900.9 5.100-.4M16.500 9c1.700-1.200 4-.7 5 1.300-1.800 1.100-3.900.9-5.100-.4M8.600 7.600C7.200 6.700 6.700 5.100 7.200 3.500M15.400 7.600c1.400-.9 1.900-2.500 1.400-4.100M8.600 15.700c2-1 4.800-1 6.800 0M10.300 12h.01M13.700 12h.01M11 18.200h.01M13 18.200h.01" /></>,
  ojo: <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z" /><circle cx="12" cy="12" r="3" /></>,
  // Mapa doblado en tres (el mapa de potreros) y la flecha de "mi ubicación".
  mapa: <><path d="M9 4L3 6v14l6-2 6 2 6-2V4l-6 2z" /><path d="M9 4v14M15 6v14" /></>,
  ubicacion: <path d="M20 4L3 11l7 3 3 7z" />,
  campana: <><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>,
  atras: <path d="M15 5l-7 7 7 7" />,
  // Lo que se anota en el campo: aplicar, pasar de un corral a otro, una muerte y algo que recordar.
  // «mover» no lleva una puerta con flecha (eso es Salir) y «baja» no lleva la cara de la vaca (eso es una zona con animales).
  jeringa: <path d="M18 2l4 4M20 4l-4 4M15 6l3 3-9 9H6v-3zM12 9l3 3M9 12l3 3M6 18l-4 4" />,
  mover: <><rect x="2.5" y="13.5" width="7" height="7" rx="1.5" /><rect x="14.5" y="13.5" width="7" height="7" rx="1.5" /><path d="M6 10a6 6 0 0 1 12 0M15 7.5l3 3 3-3" /></>,
  baja: <path d="M6 20.5V9.5a6 6 0 0 1 12 0v11M3 20.5h18M12 7.5v8M9 10.5h6" />,
  nota: <><path d="M5 4h14v10l-6 6H5z" /><path d="M19 14h-6v6M8.5 8.5h7M8.5 12h4" /></>,
  // Borrar para siempre es el basurero; la equis solo cierra o quita de la vista.
  basurero: <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />,
  retroceso: <path d="M9 5h11a1 1 0 0 1 1 1v12a1 1 0 0 1-1 1H9l-6-7zM12 9.5l5 5M17 9.5l-5 5" />,
  compartir: <><path d="M12 15V4M8 7.5L12 3.5l4 4" /><path d="M7 11H6a1.5 1.5 0 0 0-1.5 1.5v6A1.5 1.5 0 0 0 6 20h12a1.5 1.5 0 0 0 1.5-1.5v-6A1.5 1.5 0 0 0 18 11h-1" /></>,
  buscar: <><circle cx="11" cy="11" r="6.5" /><path d="M16 16l4.5 4.5" /></>,
  filtro: <path d="M4 7h16M7 12h10M10 17h4" />,
  descargar: <path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" />,
  // Las ondas de la señal, tachadas: el teléfono no tiene red y lo anotado espera.
  sinsenal: <path d="M4 4l16 16M8.6 13.2a5.5 5.5 0 0 1 3.4-1.2M5 9.7a10.5 10.5 0 0 1 3-1.9M12.5 6.9A10.5 10.5 0 0 1 19 9.7M12 17.5h.01" />,
} as const;

export type NombreIcono = keyof typeof TRAZOS;

/** 16 junto a letra chica, 20 en filas y botones con palabra, 24 cuando el ícono va solo. */
export type TamIcono = 16 | 20 | 24;
/** El grosor de la línea en pantalla: igual en los tres tamaños. */
const LINEA = 1.6;

/** El ícono de un archivo por lo que es: foto, factura de Hacienda, tabla o documento. */
export function iconoDeArchivo(nombre: string, mime = ''): NombreIcono {
  if (mime.startsWith('image/') || /\.(jpe?g|png|webp|heic)$/i.test(nombre)) return 'foto';
  if (mime === 'application/xml' || /\.xml$/i.test(nombre)) return 'factura';
  if (/\.(xlsx?|csv)$/i.test(nombre)) return 'tabla';
  return 'pdf';
}

export function Icono({ nombre, tam = 20 }: { nombre: NombreIcono; tam?: TamIcono }) {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" width={tam} height={tam} fill="none" stroke="currentColor"
      strokeWidth={(LINEA * 24) / tam} strokeLinecap="round" strokeLinejoin="round" className="icono">
      {TRAZOS[nombre]}
    </svg>
  );
}

/** La marca del agente: un brote sobre la línea del potrero. */
export function MarcaAgente({ tam = 30 }: { tam?: number }) {
  return (
    <span className="marca-agente" style={{ width: tam, height: tam }} aria-hidden="true">
      <svg viewBox="0 0 32 32" width={tam * 0.62} height={tam * 0.62} fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
        <path d="M4 25h24" />
        <path d="M16 25V14" />
        <path d="M16 15c0-5 3-8 9-8 0 5-3 8-9 8z" />
        <path d="M16 18c0-4-2.5-6.5-7-6.5 0 4 2.5 6.5 7 6.5z" />
      </svg>
    </span>
  );
}

/** El logo de la app, el mismo dibujo del ícono del teléfono (public/icono.svg), con menos margen para que se lea chiquito. */
export function LogoApp({ tam = 30 }: { tam?: number }) {
  return (
    <svg className="logo-app" viewBox="0 0 512 512" width={tam} height={tam} aria-hidden="true">
      <rect width="512" height="512" fill="#1F5A3B" />
      <g transform="translate(256 256) scale(1.22) translate(-256 -258)" fill="none" stroke="#F3EFE6" strokeWidth="22" strokeLinecap="round" strokeLinejoin="round">
        <path d="M96 352c40-14 80-14 120 0s80 14 120 0 60-14 80-7" />
        <path d="M176 300v-64c0-22 18-40 40-40h80c22 0 40 18 40 40v64" />
        <path d="M200 196l-28-44M312 196l28-44" />
        <g fill="#F3EFE6" stroke="none"><circle cx="230" cy="246" r="11" /><circle cx="282" cy="246" r="11" /></g>
      </g>
    </svg>
  );
}
