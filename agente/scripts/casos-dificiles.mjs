// Segunda ronda: lo que más fácil se presta para un error (tarjetas de una en una, ceros de más, repetidos, finca con datos, conversación larga).
const animales = async (c, a = {}) => (await c.base('buscar_animales', a)).animales;
const insumos = async (c) => (await c.base('existencias_insumos')).insumos;
const CINCO = 'Meta estos animales en Panamá Afuera, ya están en la finca, entraron hoy: 101 novillo gris 250 kilos, 102 novillo hosco 260, 103 novilla blanca 240, 104 torete colorado 255 y 105 torete gris 270';

export const CASOS = {
  '21 tarjetas de una en una': async (c) => {
    await c.di('Entraron hoy 10 pacas a 3500, 100 kilos de maíz a 200 el kilo y gasté 8 mil en gasolina', 'dejar');
    let n = 0;
    while (c.quedan() && n++ < 8) await c.confirmarUna();
    const i = await insumos(c);
    c.ok(i.length === 2, `2 insumos (${i.map((x) => `${x.insumo} ${x.existencia}`)})`);
    const g = await c.base('resumen_gastos', {}).catch(() => null);
    c.log.push(`  tarjetas tocadas: ${n}; gastos: ${JSON.stringify(g)?.slice(0, 160)}`);
  },
  '22 un cero de más': async (c) => {
    await c.di('Meta en Panamá Afuera, entraron hoy: 201 novillo 2500 kilos y 202 novillo 240');
    const q = await animales(c);
    c.ok(!q.some((x) => x.pesoIngresoKg > 1500), `nadie con 2500 kg (${q.map((x) => `${x.arete}:${x.pesoIngresoKg}`)})`);
    await c.di('perdón, el 201 es de 250');
    c.ok((await animales(c)).length === 2, 'quedan los 2');
  },
  '23 lista con repetido y uno que ya está': async (c) => {
    await c.di(CINCO);
    await c.di('agregue tambien en panama afuera, entraron hoy: 105 torete gris 270, 106 novillo 233, 107 novillo 241, 106 novillo 233');
    let q = await animales(c);
    if (q.length !== 7) { await c.di('sí, solo los nuevos una vez cada uno'); q = await animales(c); }
    c.ok(q.length === 7, `quedan 7 (hay ${q.length})`);
  },
  '24 estabulado de principio a fin': async (c) => {
    await c.di('Cree una zona que se llama Estabulado, es estabulado');
    await c.di('Entraron 1000 kilos de concentrado hoy a 220');
    await c.di(CINCO.replace('Panamá Afuera', 'Estabulado'));
    const r = await c.di('La receta desde hoy es 18 kilos de concentrado por día');
    c.ok(!/no se descuenta/i.test(r.respuesta), 'no avisa en falso');
    await c.di('aplique la receta de hoy');
    const [i] = await insumos(c);
    c.ok(i.existencia === 982, `quedan 982 kg (${i.existencia})`);
    c.ok(/3[.,]6/.test((await c.di('cuánto come cada animal?')).respuesta), 'contesta 3,6 kg por animal');
  },
  '25 receta sin estabulado': async (c) => {
    await c.di('Entraron 1000 kilos de concentrado hoy a 220');
    const r = await c.di('La receta del mixer desde hoy es 91 kilos de concentrado por día');
    c.ok(/estabulado/i.test(r.respuesta) && /no se (le )?(va a )?(descuent|descontar|rebaj)|no (descuent|rebaj)/i.test(r.respuesta), 'avisa que no se descuenta y por qué');
  },
  '26 borrar dice cuál': async (c) => {
    await c.di(CINCO);
    const r = await c.di('borre el 104');
    const t = r.tarjetas.find((x) => x.nombre === 'eliminar_registro');
    c.ok(/104/.test(t?.datos?.descripcion ?? ''), `la tarjeta dice cuál: ${t?.datos?.descripcion}`);
    const g = await c.di('gasté 5 mil en clavos hoy');
    c.ok(g.tarjetas.length === 1, 'una tarjeta del gasto');
    const b = await c.di('borre ese gasto');
    c.ok(/clavos|5/.test(b.tarjetas.find((x) => x.nombre === 'eliminar_registro')?.datos?.descripcion ?? ''), `descripción: ${b.tarjetas[0]?.datos?.descripcion}`);
  },
  '27 conversación larga': async (c) => {
    await c.di(CINCO);
    for (let i = 0; i < 6; i++) await c.di(`gasté ${i + 1} mil en clavos ${i % 2 ? 'ayer' : 'hoy'}`);
    const r = await c.di('cuánto llevo gastado en clavos en total? y cuántos animales hay?');
    c.ok(/21[.,\s]000/.test(r.respuesta), 'dice ₡21.000');
    c.ok(/\b5\b/.test(r.respuesta), 'dice 5 animales');
  },
  '28 foto que no se ve y compra incompleta': async (c) => {
    const r = await c.di('compré 4 novillos ayer en Cañas');
    c.ok(r.tarjetas.length === 0, 'no inventa aretes ni pesos: pregunta');
    c.ok((await animales(c)).length === 0, 'no guardó nada inventado');
  },
  '29 retiro': async (c) => {
    await c.di(CINCO);
    await c.di('le puse 10 cc de ivermectina a la 103 hoy, 28 días de retiro');
    const r = await c.di('venda la 103 hoy en Cañas, 250 kilos a 1500');
    c.ok(/retiro/i.test(r.respuesta) || r.tarjetas.some((t) => t.datos?.motivoRetiro), 'avisa del retiro');
  },
  '30 finca con datos': async (c) => {
    for (const m of ['Cómo está la finca?', 'Cuánto he gastado este mes?', 'Cuánto come cada animal?', 'Cuál animal engorda más?', 'Cuántas pacas quedan y para cuándo alcanzan?', 'Cuánto me ha costado el D05?', 'deme el excel de todo', 'cuáles tengo que pesar?']) await c.di(m);
    c.ok((await animales(c)).length === 20, 'sigue con 20');
  },
};
export const CORREOS = { '30 finca con datos': 'admin@demo.local' };
