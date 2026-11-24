/** Genera un Excel de prueba para abrirlo a mano. Uso: npx tsx scripts/prueba-xlsx.ts <archivo.xlsx> */
import { writeFileSync } from 'node:fs';
import { armarXlsx, type Hoja } from '../src/documentos/xlsx.js';

const h: Hoja = {
  nombre: 'Registro Ingreso', titulo: 'Registro de Ingreso', encabezados: ['ID', 'Peso (kg)', 'Obs'], anchos: [8, 11, 20],
  filas: [['T1', 300, 'A & B <₡>'], ['T2', 315.5, '']], totales: ['TOTALES:', 615.5, ''],
};
writeFileSync(process.argv[2] ?? 'prueba.xlsx', armarXlsx([h, { ...h, nombre: 'Gastos Finca' }], 'BIV'));
console.log('escrito');
