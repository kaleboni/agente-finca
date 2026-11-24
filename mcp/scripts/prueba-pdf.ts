/** Genera un PDF de muestra para revisarlo a mano. Uso: npx tsx scripts/prueba-pdf.ts <archivo.pdf> */
import { writeFileSync } from 'node:fs';
import { armarPdf } from '../src/documentos/pdf.js';
import { colones, kg } from '../src/herramientas/formato.js';

const filas = Array.from({ length: 45 }, (_, i) => [`D${String(i + 1).padStart(2, '0')}`, i % 3 ? 'Novillo' : 'Toro', kg(300 + i * 3.5), colones(1450 + i * 5), colones((300 + i * 3.5) * (1450 + i * 5))]);
const bytes = await armarPdf({
  titulo: 'Compra · factura F-100',
  subtitulo: 'BIV · Cañas · 24/11/2026',
  secciones: [
    { titulo: 'Datos', texto: ['Fecha: 24/11/2026', 'Subasta: Cañas', 'Camionero: José Peña'] },
    { titulo: 'Animales (45)', columnas: ['Arete', 'Tipo', 'Kg', '₡/kg', 'Monto'], filas },
  ],
  pie: 'Generado por el agente de la finca con los datos registrados.',
});
writeFileSync(process.argv[2] ?? 'prueba.pdf', bytes);
console.log('escrito');
