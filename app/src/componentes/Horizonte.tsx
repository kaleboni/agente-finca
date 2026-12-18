/**
 * El potrero visto a la hora que es en Costa Rica: el cielo cambia de madrugada a noche, con el árbol
 * de guanacaste y la cerca. Es lo único "de adorno" de la app: aparece al abrir el chat y al entrar.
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

const CIELO: Record<Momento, { arriba: string; abajo: string; astro: string; astroX: number; astroY: number; lomaLejos: string; lomaCerca: string; silueta: string }> = {
  madrugada: { arriba: '#7FA6C9', abajo: '#F6C98B', astro: '#FFE3A3', astroX: 70, astroY: 112, lomaLejos: '#6F8F7A', lomaCerca: '#3F6B4E', silueta: '#22402E' },
  dia: { arriba: '#8EC3E6', abajo: '#DDEFF5', astro: '#FFF4C7', astroX: 300, astroY: 44, lomaLejos: '#86A88C', lomaCerca: '#4C7F58', silueta: '#284A33' },
  tarde: { arriba: '#5E7FB0', abajo: '#F2A766', astro: '#FFD27A', astroX: 330, astroY: 104, lomaLejos: '#6E7F6A', lomaCerca: '#3D5C43', silueta: '#1F3526' },
  noche: { arriba: '#0F1B33', abajo: '#2B3E5C', astro: '#E9EEF7', astroX: 320, astroY: 40, lomaLejos: '#2C3E3A', lomaCerca: '#1C2C25', silueta: '#0F1914' },
};

/** El color de arriba del cielo de este momento: tiñe la parte de arriba del chat (lo único que brilla). */
export function tonoCielo(m: Momento): string {
  return CIELO[m].arriba;
}

export function Horizonte({ momento, alto = 150 }: { momento: Momento; alto?: number }) {
  const c = CIELO[momento];
  const id = `cielo-${momento}`;
  return (
    <svg className="horizonte" viewBox="0 0 400 160" preserveAspectRatio="xMidYMax slice" style={{ height: alto }} aria-hidden="true">
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor={c.arriba} />
          <stop offset="1" stopColor={c.abajo} />
        </linearGradient>
      </defs>
      <rect width="400" height="160" fill={`url(#${id})`} />
      {momento === 'noche' && (
        <g fill="#fff" opacity="0.8">
          <circle cx="40" cy="30" r="1" /><circle cx="110" cy="18" r="1.2" /><circle cx="180" cy="40" r="0.9" />
          <circle cx="230" cy="22" r="1.1" /><circle cx="370" cy="70" r="0.9" /><circle cx="140" cy="62" r="0.8" />
        </g>
      )}
      <circle cx={c.astroX} cy={c.astroY} r={momento === 'noche' ? 11 : 16} fill={c.astro} />
      {momento === 'noche' && <circle cx={c.astroX + 5} cy={c.astroY - 3} r="10" fill={c.arriba} />}
      <path d="M0 118 C60 96 110 104 160 110 S260 92 320 100 S380 108 400 104 V160 H0Z" fill={c.lomaLejos} />
      <path d="M0 132 C80 120 140 126 210 130 S330 120 400 126 V160 H0Z" fill={c.lomaCerca} />
      {/* Guanacaste: copa ancha y plana sobre un tronco corto. */}
      <g fill={c.silueta}>
        <path d="M268 131 l3 -20 h4 l2 20z" />
        <path d="M273 112 l-10 -6 M273 112 l12 -7" stroke={c.silueta} strokeWidth="2.5" />
        <ellipse cx="274" cy="102" rx="42" ry="9" />
        <ellipse cx="258" cy="96" rx="20" ry="7" />
        <ellipse cx="290" cy="95" rx="22" ry="7.5" />
        <ellipse cx="274" cy="92" rx="16" ry="6" />
      </g>
      {/* La cerca. */}
      <g stroke={c.silueta} strokeLinecap="round">
        <path d="M20 146 L190 138" strokeWidth="1" />
        <path d="M20 152 L190 144" strokeWidth="1" />
        {[20, 62, 104, 146, 188].map((x, i) => <path key={x} d={`M${x} ${155 - i * 2} v-16`} strokeWidth="3" />)}
      </g>
    </svg>
  );
}
