// El recorrido de la memoria con un modelo simulado (sin gastar IA): revisa lo que queda guardado y lo que recibe el agente al
// seguir una conversación cerrada. Necesita un agente con mockModel («HERRAMIENTA nombre {json}» la llama; «ECO» devuelve lo que ve).
const HOY = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Costa_Rica' });
export const CASOS = {
  '01 recorrido completo': async (c) => {
    await c.di(`HERRAMIENTA registrar_entrada_insumo {"insumo":"Maíz","unidad":"kg","fecha":"${HOY}","cantidad":200,"costoUnitario":210}`);
    await c.di(`HERRAMIENTA cambiar_receta_mixer {"vigenteDesde":"${HOY}","lineas":[{"insumo":"Maíz","cantidadDiaria":47.34}]}`);
    await c.di(`HERRAMIENTA registrar_tanda_mixer {"fecha":"${HOY}","dias":3,"lineas":[{"insumo":"Maíz","cantidad":142.02}]}`);
    await c.di(`HERRAMIENTA ajustar_receta_mixer {"porcentaje":10,"kgPorDiaAntes":47.34,"kgPorDiaDespues":52.07,"vigenteDesde":"${HOY}"}`, false);
    await c.di('HERRAMIENTA existencias_insumos {}');
    const { conversaciones } = await c.app('/conversaciones');
    const { mensajes } = await c.app(`/conversaciones/${conversaciones[0].id}`);
    const de = (rol) => mensajes.filter((m) => m.rol === rol).map((m) => m.texto);
    c.log.push(`  guardados: ${JSON.stringify(de('registro').map((t) => t.split('\n')[0]))}`);
    c.ok(de('persona').length === 5, `los 5 mensajes de la persona (${de('persona').length})`);
    c.ok(de('agente').length >= 5, `las respuestas del agente (${de('agente').length})`);
    c.ok(de('registro').length === 3 && /Tanda del/.test(de('registro')[2]), 'solo las 3 tarjetas confirmadas quedan como guardadas (ni la rechazada ni la consulta)');
    await c.cerrar({ seguir: true });
    const eco = await c.di('ECO qué hablamos?');
    c.log.push(`  contexto: ${(/<conversacion_anterior>[\s\S]*?<\/conversacion_anterior>/.exec(eco.respuesta)?.[0] ?? "no está").slice(0, 1800)}`, `  lo último: ${(/Lo último de la finca al empezar[\s\S]{0,900}/.exec(eco.respuesta)?.[0] ?? "no está")}`);
    c.ok(/<conversacion_anterior>[\s\S]*Guardado en la finca: Tanda del[\s\S]*<\/conversacion_anterior>/.test(eco.respuesta), 'la nueva recibe lo hablado y lo guardado');
    c.ok(/Dieta del mixer vigente desde/.test(eco.respuesta) && /Última tanda del mixer/.test(eco.respuesta), 'sabe la dieta y la última tanda al empezar');
    const otra = await c.di('ECO y ahora?');
    c.ok((otra.respuesta.match(/Esta conversación sigue a otra/g) ?? []).length <= 2, 'lo de antes entra una sola vez');
    const b = await c.di('HERRAMIENTA buscar_conversaciones {"texto":"tanda"}');
    c.ok(/Tanda del/.test(b.respuesta), 'la búsqueda encuentra la conversación cerrada');
  },
};
