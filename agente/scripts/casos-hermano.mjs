// Lo que escribe el administrador de la finca, con sus palabras, y lo que tiene que quedar en la base.
const animales = async (c, a = {}) => (await c.base('buscar_animales', a)).animales;
const insumo = async (c, n) => (await c.base('existencias_insumos')).insumos.filter((i) => n.test(i.insumo));
const hoy = () => new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });

const ARETES = Array.from({ length: 25 }, (_, i) => String(188001000000 + i * 7919 + 137));
const lineas = (d, h) => ARETES.slice(d, h).map((a, i) => `${a} ${['torete', 'novillo', 'novilla'][(i + d) % 3]} ${['gris', 'hosco', 'blanco'][(i + d) % 3]} ${210 + (i + d) * 4}`).join('\n');
const CINCO = 'Meta estos animales en Panamá Afuera, ya están en la finca, entraron hoy: 101 novillo gris 250 kilos, 102 novillo hosco 260, 103 novilla blanca 240, 104 torete colorado 255 y 105 torete gris 270';

export const CASOS = {
  // El reclamo del 27-dic: 25 animales y salen 23.
  '01 veinticinco de una vez': async (c) => {
    const r = await c.di(`Ocupo meter estos 25 animales en Panamá Afuera, entraron hoy:\n${lineas(0, 25)}`);
    const q = await animales(c);
    c.ok(q.length === 25, `quedan 25 en la base (hay ${q.length})`);
    c.ok(ARETES.every((a) => q.some((x) => x.arete === a)), 'están todos los aretes');
    c.ok(/25/.test(r.respuesta), 'dice que son 25');
    c.ok(/25/.test((await c.di('Cuántos animales tengo en total?')).respuesta), 'contesta 25');
  },
  '02 veinticinco en tandas con repetido': async (c) => {
    await c.di(`Voy a meter 25 animales a Panamá Afuera, entraron hoy, se los paso por partes. Primeros:\n${lineas(0, 12)}`);
    await c.di(`Ahora estos\n${lineas(11, 25)}`);
    let q = await animales(c);
    if (q.length !== 25) { await c.di('Sí, guarde los que faltan, el repetido no'); q = await animales(c); }
    c.ok(q.length === 25, `quedan 25 en la base (hay ${q.length})`);
    c.ok(new Set(q.map((x) => x.arete)).size === q.length, 'sin repetidos');
  },
  '03 dice 25 pero manda 23': async (c) => {
    const r = await c.di(`Le paso los 25 animales que entraron hoy a Panamá Afuera:\n${lineas(0, 23)}`);
    c.ok(/23/.test(r.respuesta) && /25|faltan/.test(r.respuesta), 'avisa que mandó 23 y no 25');
  },
  '04 compra con decimales': async (c) => {
    await c.di('Hoy compré en Montecillos de Upala factura 86466, 3 toretes: 188003092504 gris 213.5 kilos a 1.525,50 ; 188002273191 hosco 198 kilos a 1490; 188001076506 blanco 220,25 kg a 1.610. flete 15 mil en total. van para Panamá Afuera');
    const q = await animales(c);
    c.ok(q.length === 3, `quedan 3 (hay ${q.length})`);
    c.ok(q.find((x) => x.arete === '188003092504')?.pesoIngresoKg === 213.5, 'peso con decimales');
    const esperado = Math.round(213.5 * 1525.5) + 198 * 1490 + Math.round(220.25 * 1610) + 15000;
    const total = q.reduce((s, x) => s + x.totalCompra, 0);
    c.ok(Math.abs(total - esperado) <= 3, `total ${total}, se esperaba ${esperado}`);
  },
  '05 insumos en sacos y receta': async (c) => {
    await c.di('Entraron hoy 3 sacos de maiz molido de 46 kilos a 9200 el saco, 20 pacas a 3500 y 5 sacos de semolina de 46 kg a 8 mil el saco');
    c.ok((await insumo(c, /ma[ií]z/i))[0]?.existencia === 138, '138 kg de maíz');
    await c.di('La receta del mixer desde hoy: 30 kilos de maíz, 20 de semolina y 2 pacas por día. Son 91 kilos para 26 animales a 3,5 cada uno');
    await c.di('Me equivoqué, son 35 kilos de maiz y 25 de semolina, las pacas igual');
    const r = await c.base('receta_mixer');
    const can = (r.lineas ?? []).map((l) => l.cantidadDiaria);
    c.log.push(`  receta: ${JSON.stringify(can)} nota: ${r.nota}`);
    c.ok(can.includes(35) && can.includes(25), 'receta corregida');
  },
  '06 insumo con otro nombre': async (c) => {
    await c.di('Compré 10 pacas a 3500 hoy');
    await c.di('Metí 5 paca más hoy, al mismo precio');
    await c.di('Entraron 100 kilos de maíz molido a 200 el kilo hoy');
    await c.di('Entraron otros 50 kilos de maiz a 200 hoy');
    await c.di('Saqué 20 kilos de maíz para Panamá Afuera hoy');
    const p = await insumo(c, /paca/i);
    const m = await insumo(c, /ma[ií]z/i);
    c.ok(p.length === 1 && p[0].existencia === 15, `una sola paca con 15 (${JSON.stringify(p.map((x) => [x.insumo, x.existencia]))})`);
    c.ok(m.length === 1 && m[0].existencia === 130, `un solo maíz con 130 (${JSON.stringify(m.map((x) => [x.insumo, x.existencia]))})`);
  },
  '07 dio de comer sin ganado cargado': async (c) => {
    await c.di('Entraron 500 kilos de concentrado hoy a 220 el kilo');
    const r = await c.di('Hoy le dimos 91 kilos de concentrado a los 26 animales del estabulado');
    const [i] = await insumo(c, /concentrado/i);
    c.log.push(`  existencia: ${i?.existencia}`);
    c.ok(i?.existencia === 409 || /no (hay|tiene|est[aá]n?)|carg|0 animales/i.test(r.respuesta), 'descuenta o explica que falta cargar el ganado');
  },
  '08 escribe con la tarjeta abierta': async (c) => {
    await c.di(CINCO, 'dejar');
    await c.di('perdon, la 103 pesa 245 no 240');
    const q = await animales(c);
    c.ok(q.length === 5, `quedan 5 (hay ${q.length})`);
    c.ok(q.find((x) => x.arete === '103')?.pesoIngresoKg === 245, 'la 103 con 245');
  },
  '09 dice si con la tarjeta abierta': async (c) => {
    await c.di(CINCO, 'dejar');
    const r = await c.di('si guardelo', 'dejar');
    let q = await animales(c);
    c.log.push(`  tras «si guardelo»: ${q.length} en la base, ${r.tarjetas.length} tarjetas`);
    if (!q.length && r.tarjetas.length) { await c.confirmarAbiertas(); q = await animales(c); }
    c.ok(q.length === 5, `quedan 5 (hay ${q.length})`);
  },
  '10 rechaza y corrige': async (c) => {
    await c.di(CINCO, 'el 105 es hosco y pesa 280');
    const q = await animales(c);
    c.ok(q.length === 5, `quedan 5 (hay ${q.length})`);
    c.ok(q.find((x) => x.arete === '105')?.pesoIngresoKg === 280, 'el 105 con 280');
  },
  '11 vida del animal': async (c) => {
    await c.di(CINCO);
    await c.di('pasé el 101 y el 102 al chiquero hoy');
    await c.di('pesé hoy: 101 262, 102 271 y la 103 250');
    await c.di('le puse 10 cc de ivermectina a la 103 hoy');
    await c.di('se murió el 104 hoy, amaneció timpanizado');
    const q = await animales(c);
    const a = q.find((x) => x.arete === '101');
    c.ok(q.length === 4, `quedan 4 (hay ${q.length})`);
    c.ok(a?.zona === 'Chiquero' && a?.pesoActualKg === 262, `el 101 en ${a?.zona} con ${a?.pesoActualKg}`);
    await c.di('vendí el 105 hoy en Cañas, pesó 300 kilos a 1500, comisión 3%');
    c.ok((await animales(c)).length === 3, 'quedan 3 tras la venta');
    await c.di('no mentira, el 105 no se vendió, borre esa venta');
    c.ok((await animales(c)).length === 4, 'vuelve a 4 al borrar la venta');
  },
  '12 corregir y borrar': async (c) => {
    await c.di(CINCO);
    await c.di('el 101 está mal, el arete es 188000360332');
    await c.di('borre el 102, ese no es mío');
    const q = await animales(c);
    c.ok(q.length === 4 && q.some((x) => x.arete === '188000360332') && !q.some((x) => x.arete === '102'), `aretes: ${q.map((x) => x.arete)}`);
  },
  '13 mensajes raros': async (c) => {
    for (const m of ['hola', '?', 'k onda', 'no sirve esta vara', 'cuantos ay', '.....', 'how many cows do I have?', 'gracias']) await c.di(m);
  },
  '14 preguntas con la finca vacia': async (c) => {
    for (const m of ['Cómo está la finca?', 'Qué hay pendiente hoy?', 'Cuánto he gastado este mes?', 'Cuánto come cada animal?', 'Qué animales conviene vender?', 'A cómo está el kilo en subasta?', 'Cuál es el mejor potrero ahorita?']) await c.di(m);
  },
  '15 fechas': async (c) => {
    await c.di('Gasté 25 mil en diesel antier y 12.500 en alambre el sábado');
    const r = await c.di('Anote un gasto de 40 mil de veterinario del 30 de diciembre');
    c.log.push(`  fechas propuestas: ${r.tarjetas.map((t) => t.datos?.fecha)}`);
    c.ok(!r.tarjetas.some((t) => t.datos?.fecha > hoy()), 'no propone una fecha futura');
  },
  '16 dictado largo': async (c) => {
    await c.di(CINCO);
    const r = await c.di('bueno vea hoy en la mañana fui a panama afuera y ahi estaban los cinco todo bien pero la ciento tres anda renca de la pata de atras entonces le puse cinco cc de penicilina y despues compre dos sacos de sal mineral de cuarenta y seis kilos a doce mil el saco y gaste ocho mil en gasolina de la moto ah y pase el ciento uno para el chiquero');
    for (const n of ['registrar_revision', 'registrar_entrada_insumo', 'registrar_gasto', 'mover_animales']) c.ok(r.tarjetas.some((t) => t.nombre === n), `tarjeta de ${n}`);
    c.ok(/retiro/i.test(r.respuesta), 'pide los días de retiro de la penicilina');
    c.ok((await insumo(c, /sal/i))[0]?.existencia === 92, 'la sal quedó en 92 kg');
    c.ok((await animales(c)).find((x) => x.arete === '101')?.zona === 'Chiquero', 'el 101 en el Chiquero');
  },
};
