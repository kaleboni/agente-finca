/**
 * El potrero visto a la hora que es en Costa Rica: el cielo cambia de madrugada a noche, con el volcán al fondo,
 * las lomas, el ganado, el árbol de guanacaste y la cerca. Es lo único "de adorno" de la app: aparece al abrir
 * el chat y al entrar. Es un SVG dibujado aquí (no una foto): pesa poco y se ve nítido en cualquier pantalla.
 *
 * Cómo se recorta: el dibujo es de 400 × 200 y se ancla abajo al centro. Al entrar (alto) se cortan los lados,
 * y la tarjeta tapa lo de abajo de y = 160; en el chat (ancho) se corta un poco de cielo, y el saludo va arriba
 * a la izquierda. Por eso lo importante vive entre x = 50 y x = 350, el astro a la derecha y lo de abajo es cerca y pasto.
 */
export type Momento = 'madrugada' | 'dia' | 'tarde' | 'noche';

export function momentoDe(fecha = new Date()): Momento {
  const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Costa_Rica', hour: 'numeric', hourCycle: 'h23' }).format(fecha));
  if (h >= 5 && h < 8) return 'madrugada';
  if (h >= 8 && h < 16) return 'dia';
  if (h >= 16 && h < 19) return 'tarde';
  return 'noche';
}

export function saludoDe(m: Momento): string {
  return m === 'madrugada' || m === 'dia' ? 'Buenos días' : m === 'tarde' ? 'Buenas tardes' : 'Buenas noches';
}

type Paleta = {
  arriba: string; medio: string; horizonte: string;
  astro: string; halo: string; haloFuerza: number; astroX: number; astroY: number;
  nube: string; nubeSombra: string; nubeFuerza: number;
  volcan: string; volcanLuz: string; lejos: string; niebla: string; nieblaFuerza: number;
  loma: string; lomaLuz: string; cerca: string; cercaLuz: string; frente: string;
  silueta: string; copaLuz: string; ganado: string; ganadoSombra: string;
};

const CIELO: Record<Momento, Paleta> = {
  madrugada: {
    arriba: '#7FA6C9', medio: '#C9C3C8', horizonte: '#F7C98E',
    astro: '#FFF1C9', halo: '#FFD9A0', haloFuerza: 0.75, astroX: 318, astroY: 122,
    nube: '#FBE3D2', nubeSombra: '#C9A9B4', nubeFuerza: 0.9,
    volcan: '#8A97A8', volcanLuz: '#B7AFB4', lejos: '#7E9387', niebla: '#FFF3E6', nieblaFuerza: 0.75,
    loma: '#5E7F62', lomaLuz: '#9AAF86', cerca: '#3F6B4C', cercaLuz: '#6F9065', frente: '#2C4E37',
    silueta: '#22402E', copaLuz: '#4E7552', ganado: '#E9E2D8', ganadoSombra: '#A99F95',
  },
  dia: {
    arriba: '#8EC3E6', medio: '#B9DCEF', horizonte: '#E6F3F7',
    astro: '#FFFBEA', halo: '#FFF6D2', haloFuerza: 0.85, astroX: 312, astroY: 44,
    nube: '#FFFFFF', nubeSombra: '#C6DCEA', nubeFuerza: 1,
    volcan: '#8FA9B8', volcanLuz: '#B5CAD3', lejos: '#86A68C', niebla: '#F4FAFC', nieblaFuerza: 0.45,
    loma: '#5F9466', lomaLuz: '#A2C27E', cerca: '#3F7A4C', cercaLuz: '#79A85E', frente: '#2D5E3A',
    silueta: '#244A31', copaLuz: '#4F8A4E', ganado: '#F6F2EA', ganadoSombra: '#B8AE9F',
  },
  tarde: {
    arriba: '#5E7FB0', medio: '#C69A9A', horizonte: '#F6B36E',
    astro: '#FFE3A1', halo: '#FFB86B', haloFuerza: 0.85, astroX: 322, astroY: 112,
    nube: '#FFC9A3', nubeSombra: '#9C7C9A', nubeFuerza: 0.95,
    volcan: '#7C6F86', volcanLuz: '#B68C8A', lejos: '#6E7468', niebla: '#FFD2A8', nieblaFuerza: 0.5,
    loma: '#4E6A4C', lomaLuz: '#B39A62', cerca: '#3B5A40', cercaLuz: '#8C8A52', frente: '#26402C',
    silueta: '#1F3526', copaLuz: '#5C6B3E', ganado: '#F1D9C2', ganadoSombra: '#9E8571',
  },
  noche: {
    arriba: '#0F1B33', medio: '#1D2D4C', horizonte: '#34496B',
    astro: '#EEF2FA', halo: '#9FB4D9', haloFuerza: 0.35, astroX: 318, astroY: 46,
    nube: '#3A4C6E', nubeSombra: '#1A2742', nubeFuerza: 0.7,
    volcan: '#26344C', volcanLuz: '#3A4B66', lejos: '#22333A', niebla: '#8FA3C4', nieblaFuerza: 0.18,
    loma: '#1D2E2A', lomaLuz: '#34494A', cerca: '#16241F', cercaLuz: '#2A3D3A', frente: '#0F1A15',
    silueta: '#0B1410', copaLuz: '#1E3029', ganado: '#9AA3B4', ganadoSombra: '#5A6478',
  },
};

/** El color de arriba del cielo de este momento: tiñe la parte de arriba del chat (lo único que brilla). */
export function tonoCielo(m: Momento): string {
  return CIELO[m].arriba;
}

/** Estrellas fijas (siempre las mismas): posición, tamaño y brillo. */
const ESTRELLAS: [number, number, number, number][] = (() => {
  let s = 7;
  const azar = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  return Array.from({ length: 46 }, () => [azar() * 400, azar() * 105, 0.35 + azar() * 0.75, 0.35 + azar() * 0.6]);
})();

/** Una vaca brahman (giba, orejas caídas y papada), mirando a la izquierda; `come` baja la cabeza al pasto. */
function Vaca({ x, y, tam = 1, come = false, voltea = false, c }: { x: number; y: number; tam?: number; come?: boolean; voltea?: boolean; c: Paleta }) {
  // Dibujada en 24 × 16 con las patas en y = 16; (x, y) es el punto entre las patas, en el suelo.
  const k = 0.6 * tam;
  const cabeza = come
    ? 'C5.6 3.8 4.4 5.6 3.8 8 L2.5 8.7 L3.4 9.4 L2.7 13.6 C2.6 14.5 3.7 14.7 4 14 L5.3 10.4 C6 10.7 7 10.5 7.6 10.3'
    : 'C6 3.4 5 3.8 4.2 4.6 L2.6 4.4 L3.6 5.5 L2.2 8.2 C2 9 2.8 9.4 3.4 9 L5 7.1 C5.6 8.8 6.6 10 7.6 10.2';
  return (
    <g transform={`translate(${x} ${y}) scale(${voltea ? -k : k} ${k}) translate(-13 -16)`}>
      <ellipse cx="13" cy="16" rx="9" ry="0.9" fill={c.frente} opacity="0.35" />
      <g fill={c.ganadoSombra}>
        <path d="M9.7 10.6 L10.1 16 L11 16 L11.2 10.8 Z" />
        <path d="M16 10.7 L15.9 16 L16.8 16 L17.4 10.6 Z" />
      </g>
      <path d="M21.1 5 C22.2 7 22.3 9.4 21.8 11.6" fill="none" stroke={c.ganadoSombra} strokeWidth="0.7" strokeLinecap="round" />
      <path fill={c.ganado}
        d={`M21 4.5 C17 4 13 4.2 10 3.6 C9.5 1.8 7.6 1.6 7 3.2 ${cabeza} L7.6 16 L8.8 16 L9.2 10.8 C11 11.4 15 11.4 17 10.8 L17.4 16 L18.6 16 L19.4 10.4 C20.4 9.6 21 8.5 21.2 7 C21.4 6 21.4 5 21 4.5 Z`} />
      <path fill={c.ganadoSombra} opacity="0.45" d="M9.2 10.8 C11 11.4 15 11.4 17 10.8 C15.5 9.8 11 9.8 9.2 10.8 Z" />
    </g>
  );
}

/** Una nube: bultos redondos con la panza plana, más clara arriba. */
function Nube({ x, y, ancho, id, c }: { x: number; y: number; ancho: number; id: string; c: Paleta }) {
  const k = ancho / 100;
  return (
    <g transform={`translate(${x} ${y}) scale(${k})`} opacity={c.nubeFuerza}>
      <path fill={`url(#${id}-nube)`}
        d="M4 30 C0 30 0 22 7 21 C7 13 18 10 24 15 C27 5 42 2 49 11 C55 4 70 6 72 16 C80 12 92 17 90 25 C98 25 99 30 94 30 Z" />
    </g>
  );
}

export function Horizonte({ momento, alto = 150 }: { momento: Momento; alto?: number }) {
  const c = CIELO[momento];
  const id = `hz-${momento}`;
  const noche = momento === 'noche';
  const bajo = c.astroY > 90; // el sol está saliendo o poniéndose: queda medio escondido tras las lomas
  return (
    <svg className="horizonte" viewBox="0 0 400 200" preserveAspectRatio="xMidYMax slice" style={{ height: alto }} aria-hidden="true">
      <defs>
        <linearGradient id={`${id}-cielo`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.arriba} />
          <stop offset="0.5" stopColor={c.medio} />
          <stop offset="0.66" stopColor={c.horizonte} />
        </linearGradient>
        <radialGradient id={`${id}-halo`} cx={c.astroX} cy={c.astroY} r={bajo ? 170 : 120} gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor={c.halo} stopOpacity={c.haloFuerza} />
          <stop offset="0.25" stopColor={c.halo} stopOpacity={c.haloFuerza * 0.4} />
          <stop offset="1" stopColor={c.halo} stopOpacity="0" />
        </radialGradient>
        <radialGradient id={`${id}-astro`} cx="0.4" cy="0.4" r="0.6">
          <stop offset="0" stopColor="#FFFFFF" />
          <stop offset="1" stopColor={c.astro} />
        </radialGradient>
        <linearGradient id={`${id}-nube`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0.2" stopColor={c.nube} />
          <stop offset="1" stopColor={c.nubeSombra} />
        </linearGradient>
        <linearGradient id={`${id}-volcan`} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0.35" stopColor={c.volcan} />
          <stop offset="0.62" stopColor={c.volcanLuz} />
        </linearGradient>
        <linearGradient id={`${id}-niebla`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.niebla} stopOpacity="0" />
          <stop offset="0.55" stopColor={c.niebla} stopOpacity={c.nieblaFuerza} />
          <stop offset="1" stopColor={c.niebla} stopOpacity="0" />
        </linearGradient>
        <linearGradient id={`${id}-loma`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.lomaLuz} />
          <stop offset="0.45" stopColor={c.loma} />
        </linearGradient>
        <linearGradient id={`${id}-cerca`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.cercaLuz} />
          <stop offset="0.35" stopColor={c.cerca} />
          <stop offset="1" stopColor={c.frente} />
        </linearGradient>
        <linearGradient id={`${id}-copa`} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.copaLuz} />
          <stop offset="0.7" stopColor={c.silueta} />
        </linearGradient>
        <mask id={`${id}-luna`}>
          <rect width="400" height="200" fill="#fff" />
          <circle cx={c.astroX + 5} cy={c.astroY - 3} r="10" fill="#000" />
        </mask>
      </defs>

      {/* Cielo, resplandor del astro y estrellas. */}
      <rect width="400" height="200" fill={`url(#${id}-cielo)`} />
      <rect width="400" height="200" fill={`url(#${id}-halo)`} />
      {noche && (
        <g fill="#fff">
          {ESTRELLAS.map(([x, y, r, o], i) => <circle key={i} cx={x.toFixed(1)} cy={y.toFixed(1)} r={(r * 0.6).toFixed(2)} opacity={o.toFixed(2)} />)}
        </g>
      )}
      {noche
        ? <circle cx={c.astroX} cy={c.astroY} r="11" fill={c.astro} mask={`url(#${id}-luna)`} />
        : <circle cx={c.astroX} cy={c.astroY} r={bajo ? 17 : 14} fill={`url(#${id}-astro)`} />}

      {/* Nubes altas, lejos del saludo. */}
      <Nube x={196} y={30} ancho={70} id={id} c={c} />
      <Nube x={346} y={76} ancho={46} id={id} c={c} />
      <Nube x={20} y={92} ancho={38} id={id} c={c} />

      {/* Pájaros (de día y de tarde). */}
      {!noche && momento !== 'madrugada' && (
        <g fill="none" stroke={c.silueta} strokeWidth="0.9" strokeLinecap="round" opacity="0.7">
          <path d="M236 66 q3 -2.4 5 0 q2 -2.4 5 0" />
          <path d="M252 58 q2.4 -2 4 0 q1.6 -2 4 0" />
          <path d="M226 74 q2 -1.6 3.4 0 q1.4 -1.6 3.4 0" />
        </g>
      )}

      {/* El volcán al fondo, con su penacho de nube. */}
      <path fill={`url(#${id}-volcan)`}
        d="M58 132 C96 124 128 108 150 96 C156 92 160 90 163 90 L171 90 C175 90 180 93 186 97 C210 110 246 124 290 132 Z" />
      <g fill="none" stroke={c.volcanLuz} strokeWidth="0.5" strokeLinecap="round" opacity="0.35">
        <path d="M168 92 C166 104 160 116 150 128" /><path d="M175 93 C180 106 190 118 204 129" /><path d="M164 92 C156 102 140 114 118 126" />
      </g>
      <path fill={c.nube} opacity={0.55 * c.nubeFuerza} d="M160 88 C164 84 170 85 172 88 C178 85 186 87 184 91 C176 92 166 92 160 88 Z" />

      {/* Fila lejana de lomas y la neblina del valle. */}
      <path fill={c.lejos} d="M0 128 C40 120 78 124 118 128 C168 133 210 122 258 124 C300 126 340 118 400 122 V200 H0 Z" />
      <g fill={c.lejos}>
        {[[30, 123], [44, 122], [96, 125], [228, 124], [236, 123.5], [352, 120], [366, 120.5]].map(([x, y]) => (
          <ellipse key={x} cx={x} cy={y} rx="3.2" ry="2.4" />
        ))}
      </g>
      <rect y="112" width="400" height="34" fill={`url(#${id}-niebla)`} />

      {/* La loma del medio, con árboles sueltos, la cerca viva y el ganado pastando. */}
      <path fill={`url(#${id}-loma)`} d="M0 142 C50 132 104 134 150 139 C196 144 236 136 280 133 C330 130 366 136 400 134 V200 H0 Z" />
      <g fill={c.silueta} opacity="0.75">
        <ellipse cx="62" cy="134.5" rx="6" ry="3.4" /><rect x="61.3" y="135" width="1.4" height="4" />
        <ellipse cx="74" cy="135.5" rx="4" ry="2.6" /><rect x="73.4" y="136" width="1.2" height="3" />
        <ellipse cx="372" cy="131" rx="5" ry="3" /><rect x="371.4" y="131.5" width="1.2" height="3.5" />
      </g>
      <g stroke={c.silueta} strokeWidth="0.6" opacity="0.5">
        {[96, 108, 120, 132, 144, 156].map((x, i) => <path key={x} d={`M${x} ${137 + i * 0.5} v-3`} />)}
      </g>
      <Vaca x={150} y={145.5} come c={c} />
      <Vaca x={171} y={145.2} tam={0.95} c={c} voltea />
      <Vaca x={198} y={142.8} tam={0.88} come c={c} voltea />
      <Vaca x={126} y={144} tam={0.8} come c={c} />

      {/* La loma de cerca con el guanacaste y su sombra. */}
      <path fill={`url(#${id}-cerca)`} d="M0 166 C60 154 130 158 190 160 C240 162 290 150 340 150 C368 150 386 153 400 155 V200 H0 Z" />
      <ellipse cx="298" cy="155.5" rx="46" ry="3.6" fill={c.frente} opacity="0.55" />
      <g>
        <path fill={c.silueta} d="M294 156 C295 148 295.5 140 294 132 L299 132 C298.4 140 299.5 148 302 156 Z" />
        <path stroke={c.silueta} strokeWidth="2.2" strokeLinecap="round" fill="none" d="M296 134 C292 130 286 128 279 127 M297 133 C301 129 308 127 316 126 M296 136 C296 131 297 128 299 125" />
        <path fill={c.silueta}
          d="M246 128 C244 124 250 121 256 121 C256 116 264 114 270 116 C274 110 284 110 289 114 C294 109 305 109 310 114 C316 111 326 113 327 118 C334 116 344 119 344 124 C350 124 352 128 347 129 C320 131 274 131 246 128 Z" />
        <path fill={`url(#${id}-copa)`} opacity="0.9"
          d="M262 119 C263 116 268 115 271 117 C275 112 283 112 287 115 C292 111 302 111 307 115 C313 113 322 115 322 119 C308 121 280 121 262 119 Z" />
      </g>

      {/* Primer plano: pasto y la cerca de alambre de púas. */}
      <path fill={c.frente} d="M0 182 C70 172 140 176 220 180 C290 184 350 176 400 178 V200 H0 Z" />
      <g stroke={c.frente} strokeWidth="0.8" strokeLinecap="round" fill="none">
        {[[208, 180.5], [226, 181.2], [251, 182.2], [322, 179.6], [347, 178.6], [383, 178.2]].map(([x, y]) => (
          <path key={x} d={`M${x} ${y} q-1.8 -2.6 -3 -4.6 M${x} ${y} q0.2 -3.2 -0.2 -6 M${x} ${y} q1.6 -2.4 3.2 -4`} />
        ))}
      </g>
      <g stroke={c.silueta} strokeLinecap="round" fill="none">
        <path d="M12 175 Q44 178 74 172 Q106 175 136 169 Q160 171 182 167" strokeWidth="0.7" opacity="0.85" />
        <path d="M12 183 Q44 186 74 180 Q106 183 136 177 Q160 179 182 175" strokeWidth="0.7" opacity="0.85" />
        {[[12, 190, 20], [74, 186, 19], [136, 182, 17], [182, 177, 13]].map(([x, y, h]) => (
          <path key={x} d={`M${x} ${y} l0.6 -${h}`} strokeWidth="2.6" />
        ))}
      </g>
    </svg>
  );
}
