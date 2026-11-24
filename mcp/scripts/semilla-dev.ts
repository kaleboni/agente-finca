/**
 * Siembra la "Finca Demo" en la base local de desarrollo: zonas como las de BIV, 20 animales en 3 zonas y el estabulado,
 * receta del mixer con pacas, coquito y miel, un mes de pesas, dos gastos y un precio de mercado.
 * Usa las mismas herramientas del MCP que usará el agente. Si ya está sembrada, no hace nada.
 */
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { crearDbPglite } from '../src/db/pglite.js';
import { hoyCR } from '../src/fechas.js';
import { crearServidor } from '../src/servidor.js';
import { DB_LOCAL, DEMO } from './demo.js';

const ZONAS: [string, string][] = [
  ['Chiquero', 'corral'], ['Centro', 'corral'], ['Chilimate', 'corral'], ['Corral Pequeño', 'corral'], ['Romana', 'corral'],
  ['Corralón', 'corral'], ['Embudo', 'corral'], ['Panamá Afuera', 'potrero'], ['Panamá Adentro', 'potrero'],
  ['Bajo 1', 'potrero'], ['Bajo 2', 'potrero'], ['Estabulado', 'estabulado'],
];

const db = await crearDbPglite(DB_LOCAL);

/** Un usuario de prueba por puesto (para entrar en desarrollo con su correo). Se puede correr las veces que sea. */
async function sembrarUsuarios(): Promise<void> {
  await db.transaccion(async (tx) => {
    for (const u of DEMO.usuarios) {
      await tx.query(`insert into auth.users (id, email) values ($1, $2) on conflict do nothing`, [u.id, u.email]);
      await tx.query(`insert into miembros (empresa_id, usuario_id, rol) values ($1, $2, $3) on conflict do nothing`, [DEMO.empresa, u.id, u.rol]);
    }
  });
}

const yaEsta = await db.transaccion(async (tx) => (await tx.query(`select 1 from empresas where id = $1`, [DEMO.empresa])).rows.length > 0);
if (yaEsta) {
  await sembrarUsuarios();
  console.log(`La Finca Demo ya está sembrada en ${DB_LOCAL}; usuarios de prueba al día: ${DEMO.usuarios.map((u) => u.email).join(', ')}.`);
  await db.cerrar();
  process.exit(0);
}

await db.transaccion(async (tx) => {
  await tx.query(`insert into empresas (id, nombre, region, canton) values ($1, 'Finca Demo', 'pacifico_norte', 'Cañas')`, [DEMO.empresa]);
  for (const [nombre, tipo] of ZONAS) await tx.query(`insert into zonas (empresa_id, nombre, tipo) values ($1, $2, $3)`, [DEMO.empresa, nombre, tipo]);
});
await sembrarUsuarios();

const hoy = hoyCR();
const hace = (n: number) => new Date(Date.parse(`${hoy}T00:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);
const servidor = crearServidor({ db, identidad: { usuarioId: DEMO.dueno, empresaId: DEMO.empresa, rol: 'dueno', canal: 'sistema' }, hoy: () => hoy });
const [a, b] = InMemoryTransport.createLinkedPair();
await servidor.connect(a);
const cliente = new Client({ name: 'semilla', version: '0' });
await cliente.connect(b);

async function llamar(name: string, args: Record<string, unknown>): Promise<void> {
  const r = await cliente.callTool({ name, arguments: args });
  if (r.isError) throw new Error(`${name}: ${(r.content as { text: string }[])[0].text}`);
}

const arete = (i: number) => `D${String(i).padStart(2, '0')}`;
const animales: { arete: string; tipo: string; pesoKg: number; ingreso: number }[] = [];
const compras = [
  { dias: 60, subasta: 'Cañas', zona: 'Bajo 1', tipo: 'Novillo', desde: 1, hasta: 8 },
  { dias: 45, subasta: 'Upala', zona: 'Panamá Afuera', tipo: 'Toro', desde: 9, hasta: 15 },
  { dias: 32, subasta: 'Cañas', zona: 'Corralón', tipo: 'Novilla', desde: 16, hasta: 20 },
];
for (const c of compras) {
  const lote = [];
  for (let i = c.desde; i <= c.hasta; i++) {
    const pesoKg = 280 + ((i * 13) % 50);
    lote.push({ arete: arete(i), tipo: c.tipo, pesoKg, precioKg: 1450 + ((i * 7) % 5) * 10, flete: 4000, cd: true, iv: i % 6 !== 0 });
    animales.push({ arete: arete(i), tipo: c.tipo, pesoKg, ingreso: c.dias });
  }
  await llamar('registrar_compra', { fecha: hace(c.dias), subasta: c.subasta, numeroFactura: `F-${c.dias}`, camionero: 'Transportes Demo', zona: c.zona, animales: lote });
}
await llamar('mover_animales', { aretes: animales.slice(15).map((x) => x.arete), zona: 'Estabulado', fecha: hace(30) });

await llamar('registrar_entrada_insumo', { insumo: 'Paca', unidad: 'paca', fecha: hace(31), cantidad: 300, costoUnitario: 3600, proveedor: 'Henos del Norte' });
await llamar('registrar_entrada_insumo', { insumo: 'Coquito', unidad: 'kg', fecha: hace(31), cantidad: 1000, costoUnitario: 250 });
await llamar('registrar_entrada_insumo', { insumo: 'Miel', unidad: 'litro', fecha: hace(31), cantidad: 200, costoUnitario: 450 });
await llamar('cambiar_receta_mixer', { vigenteDesde: hace(30), lineas: [
  { insumo: 'Paca', cantidadDiaria: 2 }, { insumo: 'Coquito', cantidadDiaria: 25 }, { insumo: 'Miel', cantidadDiaria: 5 }] });
await llamar('aplicar_recetas_pendientes', { hasta: hoy });

for (const dias of [30, 15, 0]) {
  await llamar('registrar_pesa', {
    fecha: hace(dias),
    pesos: animales.map((x, i) => ({ arete: x.arete, pesoKg: Math.round((x.pesoKg + (0.8 + ((i * 37) % 40) / 100) * (x.ingreso - dias)) * 10) / 10 })),
  });
}

await llamar('registrar_gasto', { fecha: hace(20), categoria: 'combustible', monto: 45000, asignacion: 'general', descripcion: 'Diésel del tractor' });
await llamar('registrar_gasto', { fecha: hace(10), categoria: 'veterinario', monto: 24000, asignacion: 'zona', zona: 'Bajo 1', descripcion: 'Desparasitación' });
await llamar('fijar_precio_mercado', { alcance: 'tipo', tipo: 'Novillo', precioKg: 1600, fecha: hace(5) });

await cliente.close();
await db.cerrar();
console.log(`Finca Demo sembrada en ${DB_LOCAL}: ${animales.length} animales, receta del mixer, un mes de pesas y gastos.`);
