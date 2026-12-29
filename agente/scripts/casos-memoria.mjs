// Lo que le pasó al hermano entre el sábado 26 y el lunes 28 de diciembre de 2026: la mezcla para varios días, el 10 % más y la
// conversación que se cerró. CASOS=./casos-memoria.mjs node scripts/probar-hermano.mjs
const bodega = async (c) => Object.fromEntries((await c.base('existencias_insumos')).insumos.map((i) => [i.insumo.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, ''), i.existencia]));
const de = (b, re) => Object.entries(b).find(([k]) => re.test(k))?.[1];
const cerca = (a, b, t = 0.6) => typeof a === 'number' && Math.abs(a - b) <= t;
const ENTRADAS = 'Entraron hoy 200 kilos de maíz a 210, 100 kilos de coquito a 180, 60 kilos de soya a 320 y 40 kilos de melaza a 150';
const DIETA = 'La dieta para los 26 animales, por día: 47,34 kilos de maíz, 14,03 de coquito, 10,52 de soya y 7,01 de melaza. Guárdela como la receta del mixer desde hoy';
const nombres = (r) => r.tarjetas.map((t) => t.nombre);

export const CASOS = {
  '01 mezcla para tres dias': async (c) => {
    await c.di(ENTRADAS);
    await c.di(DIETA);
    const cuenta = await c.di('Voy a preparar la mezcla de una vez para sábado, domingo y lunes. Cuánto le echo de cada cosa y cuánto me queda?');
    c.ok(/142/.test(cuenta.respuesta) && /31[,.]5/.test(cuenta.respuesta), 'dice cuánto echar (142 de maíz, 31,56 de soya)');
    c.ok(de(await bodega(c), /maiz/) === 200, 'todavía no ha rebajado nada');
    const r = await c.di('Listo, ya hice la mezcla. Descuéntelo de bodega');
    c.ok(nombres(r).filter((n) => /tanda|salida/.test(n)).length === 1, `una sola tarjeta (${nombres(r).join(', ')})`);
    const b = await bodega(c);
    c.ok(cerca(de(b, /maiz/), 57.98) && cerca(de(b, /soya/), 28.44) && cerca(de(b, /coquito/), 57.91) && cerca(de(b, /melaza/), 18.97), `bodega bien (${JSON.stringify(b)})`);
    c.ok(/57[,.]9|58/.test(r.respuesta) && /28[,.]4/.test(r.respuesta), 'dice cuánto quedó de maíz y de soya');
    await c.cerrar({ seguir: false });
    const l = await c.di('Buenas, cuánto me quedó de soya y de maíz después de la mezcla?');
    c.ok(/57[,.]9|58/.test(l.respuesta) && /28[,.]4/.test(l.respuesta), 'otro día contesta lo que quedó');
  },
  '02 diez por ciento mas': async (c) => {
    await c.di(ENTRADAS);
    await c.di(DIETA);
    await c.di('El ganado quiere más comida, súbale un 10% a la dieta');
    let r = await c.base('receta_mixer');
    c.ok(cerca(r.kgPorDia, 86.79, 0.1), `la dieta quedó en 86,79 kg (${r.kgPorDia})`);
    await c.cerrar({ seguir: false });
    const q = await c.di('Qué pasó con la dieta del 10%? está guardada esa o la original?', 'No, solo le estaba preguntando');
    r = await c.base('receta_mixer');
    c.ok(cerca(r.kgPorDia, 86.79, 0.1), `no la subió otra vez (${r.kgPorDia})`);
    c.ok(/86[,.]8|86[,.]79|78[,.]9/.test(q.respuesta), 'contesta con los kilos');
    const o = await c.di('Y cómo era la original?');
    c.ok(/47[,.]34/.test(o.respuesta) || /78[,.]9/.test(o.respuesta), 'encuentra la original');
  },
  '03 se cerro y la sigue': async (c) => {
    await c.di('Estoy armando una dieta para 26 toretes, quiero que coman 3,5 kilos cada uno y pesan como 210. Todavía no guarde nada, solo acuérdese que el coquito lo quiero en 15% porque les da diarrea si es más', false);
    await c.cerrar({ seguir: true });
    const r = await c.di('Entonces cuántos kilos por día ocupo y por qué era que quería poco coquito?', false);
    c.ok(/91/.test(r.respuesta) && /diarrea/i.test(r.respuesta), 'sigue sabiendo los kilos y el porqué');
  },
  '04 otra conversacion, busca': async (c) => {
    await c.di('Para que sepa: el vecino Chepe me cobra 15 mil por chapear el Bajo 1 y viene el jueves. No lo anote, es solo para conversarlo', false);
    await c.cerrar({ seguir: false });
    const r = await c.di('Cuánto era que me cobraba Chepe por la chapia?', false);
    c.ok(/15[ .,]?(000|mil)/i.test(r.respuesta), 'encuentra lo que se habló en otra conversación');
  },
  '05 una cuenta no es un descuento': async (c) => {
    await c.di(ENTRADAS);
    await c.di(DIETA);
    await c.di('Cuánto se gasta de maíz en dos días con esa dieta?', false);
    const r = await c.di('Ah bueno, entonces ya quedó descontado de la bodega verdad?', false);
    c.ok(de(await bodega(c), /maiz/) === 200, 'no rebajó nada');
    c.ok(/no\b/i.test(r.respuesta) && !/^s[ií]\b/i.test(r.respuesta), 'dice claro que no está descontado');
  },
  '06 con mezcla que sobro': async (c) => {
    await c.di(ENTRADAS);
    await c.di(DIETA);
    const r = await c.di('Me sobraron 44,75 kilos de mezcla de ayer. Haga la cuenta para dos días más usando eso primero, y cuando me diga la hago');
    c.ok(/113[,.]0?5|113/.test(r.respuesta), 'descuenta lo que sobró (113,05 kg por mezclar)');
    await c.di('Ya la hice así, rebájelo');
    const b = await bodega(c);
    c.ok(cerca(de(b, /maiz/), 200 - 47.34 * (113.05 / 78.9), 1.2), `maíz rebajado en proporción (${de(b, /maiz/)})`);
  },
  '07 echo otra cosa': async (c) => {
    await c.di(ENTRADAS);
    await c.di(DIETA);
    const r = await c.di('Hoy hice la mezcla para dos días pero le eché 100 kilos de maíz, 30 de coquito, 20 de soya y 14 de melaza');
    const b = await bodega(c);
    c.ok(de(b, /maiz/) === 100 && de(b, /coquito/) === 70 && de(b, /soya/) === 40 && de(b, /melaza/) === 26, `rebaja lo que de verdad echó (${JSON.stringify(b)})`);
    c.ok(cerca((await c.base('receta_mixer')).kgPorDia, 78.9, 0.1), 'no cambió la dieta');
    c.ok(nombres(r).length === 1, `una sola tarjeta (${nombres(r).join(', ')})`);
    await c.di('Me equivoqué, esa mezcla no la hice. Bórrela');
    c.ok(de(await bodega(c), /maiz/) === 200, 'al borrarla vuelve todo a bodega');
  },
};
