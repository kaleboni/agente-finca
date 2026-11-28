// Presentación: El agente de la finca (PIBER · IDCF · PACT). node deck.js <salida.pptx>
const pptxgen = require('pptxgenjs');
const { applyTheme } = require('C:/Users/kalid/.claude/skills/synced/57be797c-4532-42f8-9f88-6081d2b6f218_ca91b35f-fae0-4bda-9d15-403e07f6af8a/pptx/scripts/apply_theme.js');

const SALIDA = process.argv[2] || 'deck.pptx';
const THEME = {
  name: 'Finca',
  headFontFace: 'Cambria',
  bodyFontFace: 'Calibri',
  colors: {
    dk1: '1F2A22', lt1: 'FFFFFF', dk2: '2F5D3A', lt2: 'EEF3EC',
    accent1: '2F5D3A', accent2: 'C9852B', accent3: '7FA66B', accent4: 'B4432F', accent5: '5E655F', accent6: 'D7EFC4',
    hlink: '2F5D3A', folHlink: '5E655F',
  },
};
const HEX = THEME.colors;

const pres = new pptxgen();
pres.layout = 'LAYOUT_WIDE'; // 13.33 x 7.5
pres.title = 'El agente de la finca';
pres.author = 'Kalid';
pres.theme = { headFontFace: THEME.headFontFace, bodyFontFace: THEME.bodyFontFace };
const C = pres.SchemeColor;

const W = 13.333;
const M = 0.6;

pres.defineSlideMaster({
  title: 'PORTADA',
  background: { color: HEX.dk2 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: M, y: 2.2, w: W - 2 * M, h: 1.6, fontSize: 50, bold: true, color: C.background1, valign: 'bottom', align: 'left', margin: 0 }, text: '' } },
    { placeholder: { options: { name: 'body', type: 'body', x: M, y: 3.95, w: W - 2 * M, h: 1.2, fontSize: 22, color: C.accent6, valign: 'top', margin: 0 }, text: '' } },
  ],
});
pres.defineSlideMaster({
  title: 'CONTENIDO',
  background: { color: HEX.lt1 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: M, y: 0.4, w: W - 2 * M, h: 0.9, fontSize: 36, bold: true, color: C.text2, valign: 'middle', align: 'left', margin: 0 }, text: '' } },
  ],
  slideNumber: { x: W - 1.0, y: 7.0, w: 0.5, h: 0.3, fontSize: 10, color: C.accent5, align: 'right' },
});
pres.defineSlideMaster({
  title: 'SECCION',
  background: { color: HEX.lt2 },
  objects: [
    { placeholder: { options: { name: 'title', type: 'title', x: M, y: 2.6, w: W - 2 * M, h: 1.2, fontSize: 44, bold: true, color: C.text2, valign: 'bottom', align: 'left', margin: 0 }, text: '' } },
    { placeholder: { options: { name: 'body', type: 'body', x: M, y: 3.9, w: W - 2 * M, h: 1.0, fontSize: 20, color: C.accent5, valign: 'top', margin: 0 }, text: '' } },
  ],
});

// ── Piezas repetidas (el motivo: tarjetas redondeadas con un círculo numerado) ──
const sombra = () => ({ type: 'outer', color: '000000', blur: 6, offset: 2, angle: 90, opacity: 0.12 });
function tarjeta(s, x, y, w, h, nombre, fill = C.background2) {
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12, fill: { color: fill }, line: { color: fill }, shadow: sombra(), objectName: nombre });
}
function circulo(s, x, y, d, texto, nombre, fill = C.accent1, color = C.background1) {
  s.addShape(pres.shapes.OVAL, { x, y, w: d, h: d, fill: { color: fill }, line: { color: fill }, objectName: nombre });
  s.addText(texto, { x, y, w: d, h: d, align: 'center', valign: 'middle', fontSize: d > 0.7 ? 22 : 16, bold: true, color, margin: 0, isTextBox: true, objectName: `${nombre} texto` });
}
const txt = (s, t, o) => s.addText(t, { isTextBox: true, margin: 0, color: C.text1, fontSize: 16, valign: 'top', ...o });

// 1 · Portada
pres.addSection({ title: 'Portada' });
let s = pres.addSlide({ masterName: 'PORTADA', sectionTitle: 'Portada' });
s.addText('Un mandador que lleva las cuentas', { placeholder: 'title' });
s.addText('El agente de la finca: su finca en un chat, y cada cabeza con su costo y su ganancia al día', { placeholder: 'body' });
txt(s, 'Noviembre 2026 · Las cifras son de una finca de ejemplo', { x: M, y: 6.5, w: 8, h: 0.4, fontSize: 14, color: C.accent3, objectName: 'Pie portada' });
s.addNotes('Idea en una frase: un mandador que lleva las cuentas. Esta presentación sigue el método de Juan Guerrero: primero el problema, después el insight y al final cómo se construye.');

// 2 · El problema: el 2 %
pres.addSection({ title: 'El problema' });
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'El problema' });
s.addText('El engorde vive de un margen que no se ve', { placeholder: 'title' });
tarjeta(s, M, 1.6, 5.4, 4.9, 'Tarjeta cifra', C.text2);
txt(s, '2 %', { x: M + 0.4, y: 1.9, w: 4.6, h: 1.9, fontSize: 110, bold: true, color: C.background1, fontFace: 'Cambria', objectName: 'Cifra 2%' });
txt(s, 'de ganancia neta sobre lo vendido', { x: M + 0.4, y: 3.9, w: 4.6, h: 0.5, fontSize: 20, color: C.accent6, objectName: 'Cifra etiqueta' });
txt(s, 'Finca de ejemplo con números típicos', { x: M + 0.4, y: 5.8, w: 4.6, h: 0.4, fontSize: 12, color: C.accent3, objectName: 'Cifra fuente' });
const filas = [
  ['60', 'animales vendidos en un año'],
  ['₡30 000 000', 'vendidos en subasta'],
  ['₡600 000', 'de ganancia neta en total'],
];
filas.forEach(([n, et], i) => {
  const y = 1.75 + i * 1.25;
  txt(s, n, { x: 6.6, y, w: 6.1, h: 0.65, fontSize: 34, bold: true, color: C.text2, fontFace: 'Cambria', objectName: `Dato ${i + 1}` });
  txt(s, et, { x: 6.6, y: y + 0.65, w: 6.1, h: 0.4, fontSize: 16, color: C.accent5, objectName: `Dato ${i + 1} etiqueta` });
});
txt(s, 'Un animal que come de más, un potrero mal rotado o una comisión mal sacada se comen esa ganancia. Y el finquero se entera cuando la liquidación de la subasta ya llegó.',
  { x: 6.6, y: 5.5, w: 6.1, h: 1.1, fontSize: 16, objectName: 'Consecuencia' });
s.addNotes('Ejemplo ficticio: 60 animales vendidos por 30 millones dejan 600 mil de ganancia, el 2 %. Con ese margen, cualquier error de costo se come la ganancia.');

// 3 · Cómo se lleva hoy
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'El problema' });
s.addText('Hoy la finca se lleva en tres lugares que no se hablan', { placeholder: 'title' });
const hoy = [
  ['1', 'Cuaderno y libreta', 'Las pesas y los movimientos se anotan en la manga, a mano.'],
  ['2', 'Excel o la app', 'Alguien tiene que pasar todo después, dando clics y llenando campos.'],
  ['3', 'La liquidación', 'La plata real llega días después, cuando el lote ya se vendió.'],
];
hoy.forEach(([n, t, d], i) => {
  const x = M + i * 4.1;
  tarjeta(s, x, 1.8, 3.8, 3.6, `Paso hoy ${n}`);
  circulo(s, x + 0.35, 2.15, 0.8, n, `Número hoy ${n}`);
  txt(s, t, { x: x + 0.35, y: 3.15, w: 3.1, h: 0.6, fontSize: 22, bold: true, color: C.text2, fontFace: 'Cambria', objectName: `Título hoy ${n}` });
  txt(s, d, { x: x + 0.35, y: 3.8, w: 3.1, h: 1.4, fontSize: 16, objectName: `Texto hoy ${n}` });
});
txt(s, 'Resultado: el costo por cabeza se conoce tarde, o nunca.', { x: M, y: 5.9, w: W - 2 * M, h: 0.6, fontSize: 22, bold: true, color: C.accent2, fontFace: 'Cambria', objectName: 'Remate hoy' });

// 4 · Insight contrario
pres.addSection({ title: 'La idea' });
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'La idea' });
s.addText('El insight: el finquero sí registra, pero hablando', { placeholder: 'title' });
tarjeta(s, M, 1.7, 5.8, 3.7, 'Consenso', C.background2);
txt(s, 'LO QUE TODOS DICEN', { x: M + 0.4, y: 2.0, w: 5.0, h: 0.4, fontSize: 14, bold: true, color: C.accent5, objectName: 'Consenso etiqueta' });
txt(s, '«El finquero no usa tecnología. Hay que darle una app más simple.»', { x: M + 0.4, y: 2.5, w: 5.0, h: 2.0, fontSize: 26, italic: true, color: C.text1, fontFace: 'Cambria', objectName: 'Consenso frase' });
tarjeta(s, 6.93, 1.7, 5.8, 3.7, 'Apuesta', C.text2);
txt(s, 'NUESTRA APUESTA', { x: 7.33, y: 2.0, w: 5.0, h: 0.4, fontSize: 14, bold: true, color: C.accent6, objectName: 'Apuesta etiqueta' });
txt(s, 'Ya registra todo: con el mandador, por WhatsApp, con la foto de la factura. No le falta disciplina: le sobran pantallas.', { x: 7.33, y: 2.5, w: 5.0, h: 2.6, fontSize: 24, color: C.background1, fontFace: 'Cambria', objectName: 'Apuesta frase' });
txt(s, 'Si registrar cuesta lo mismo que mandar un mensaje, la finca queda registrada sola.', { x: M, y: 5.8, w: W - 2 * M, h: 0.5, fontSize: 20, bold: true, color: C.accent2, objectName: 'Remate insight' });

// 5 · Cómo se ve
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'La idea' });
s.addText('Escribirle como a un mandador', { placeholder: 'title' });
// teléfono
s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: M, y: 1.5, w: 4.2, h: 5.5, rectRadius: 0.35, fill: { color: C.text1 }, line: { color: C.text1 }, objectName: 'Teléfono' });
s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: M + 0.15, y: 1.65, w: 3.9, h: 5.2, rectRadius: 0.25, fill: { color: C.background2 }, line: { color: C.background2 }, objectName: 'Pantalla' });
const burbuja = (x, y, w, h, t, mia, n) => {
  s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x, y, w, h, rectRadius: 0.12, fill: { color: mia ? C.accent6 : C.background1 }, line: { color: mia ? C.accent6 : C.background1 }, objectName: `Burbuja ${n}` });
  txt(s, t, { x: x + 0.12, y: y + 0.08, w: w - 0.24, h: h - 0.16, fontSize: 12, valign: 'middle', objectName: `Burbuja ${n} texto` });
};
burbuja(M + 1.05, 1.95, 2.85, 0.75, 'Compré 5 novillos en la subasta (foto de la factura)', true, 1);
burbuja(M + 0.3, 2.9, 3.5, 1.55, '¿Lo guardo? Compra de 5 animales\n101 · 102 · 103 · 104 · 105\nTotal ₡1 250 000 (flete incluido)', false, 2);
s.addShape(pres.shapes.ROUNDED_RECTANGLE, { x: M + 0.45, y: 4.6, w: 1.6, h: 0.42, rectRadius: 0.1, fill: { color: C.accent1 }, line: { color: C.accent1 }, objectName: 'Botón confirmar' });
txt(s, 'Confirmar', { x: M + 0.45, y: 4.6, w: 1.6, h: 0.42, fontSize: 12, bold: true, color: C.background1, align: 'center', valign: 'middle', objectName: 'Botón confirmar texto' });
burbuja(M + 1.05, 5.25, 2.85, 0.5, '¿Cómo está la finca?', true, 3);
burbuja(M + 0.3, 5.9, 3.5, 0.75, '40 animales · ₡12 M invertidos · ganancia neta ₡600 000', false, 4);
// a la derecha: tres puntos
const como = [
  ['Una línea y una foto', 'El agente lee la factura y arma la compra completa.'],
  ['Una persona confirma', 'Nada se guarda sin que alguien toque Confirmar.'],
  ['Los números no se inventan', 'Todo cálculo lo hace el sistema de la finca, no la IA.'],
];
como.forEach(([t, d], i) => {
  const y = 1.7 + i * 1.65;
  circulo(s, 5.6, y, 0.7, String(i + 1), `Punto ${i + 1}`);
  txt(s, t, { x: 6.55, y: y - 0.05, w: 6.2, h: 0.5, fontSize: 22, bold: true, color: C.text2, fontFace: 'Cambria', objectName: `Punto ${i + 1} título` });
  txt(s, d, { x: 6.55, y: y + 0.5, w: 6.2, h: 0.8, fontSize: 16, objectName: `Punto ${i + 1} texto` });
});
s.addNotes('Conversación de ejemplo con datos ficticios.');

// 6 · Tesis de diseño
pres.addSection({ title: 'Cómo se construye' });
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'Cómo se construye' });
s.addText('Seis tesis de diseño: cada función responde a una', { placeholder: 'title' });
const tesis = [
  ['Un mensaje y una confirmación', 'Registrar nunca es un formulario.'],
  ['Números de código', 'Ninguna cifra sale del modelo; todas cuadran.'],
  ['El margen sin preguntar', 'Avisos: en pérdida, +90 días, potrero listo, resumen del lunes.'],
  ['Cada quien lo suyo', 'Permisos en la base: el peón mira, el dueño ve la plata.'],
  ['Donde está el ganado', 'La manga pesa sin señal y manda sola después.'],
  ['Donde ya se habla', 'Hoy en la app; WhatsApp es el canal natural.'],
];
tesis.forEach(([t, d], i) => {
  const col = i % 3; const fila = Math.floor(i / 3);
  const x = M + col * 4.1; const y = 1.65 + fila * 2.6;
  tarjeta(s, x, y, 3.85, 2.35, `Tesis ${i + 1}`);
  circulo(s, x + 0.3, y + 0.3, 0.6, `T${i + 1}`, `Tesis ${i + 1} número`);
  txt(s, t, { x: x + 1.05, y: y + 0.3, w: 2.6, h: 0.65, fontSize: 18, bold: true, color: C.text2, fontFace: 'Cambria', valign: 'middle', objectName: `Tesis ${i + 1} título` });
  txt(s, d, { x: x + 0.3, y: y + 1.1, w: 3.3, h: 1.1, fontSize: 15, objectName: `Tesis ${i + 1} texto` });
});
s.addNotes('Si una función no responde a una tesis, es ruido (Juan). La planilla y el puesto de contador quedan, pero sin inversión nueva hasta que alguien los pida.');

// 7 · Rentar vs construir
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'Cómo se construye' });
s.addText('Se renta el mecanismo, la política es nuestra', { placeholder: 'title' });
tarjeta(s, M, 1.65, 5.8, 4.0, 'Mecanismo', C.background2);
txt(s, 'SE RENTA', { x: M + 0.4, y: 1.95, w: 5.0, h: 0.4, fontSize: 14, bold: true, color: C.accent5, objectName: 'Mecanismo etiqueta' });
txt(s, [
  { text: 'El modelo de IA (Claude)', options: { bullet: true, breakLine: true } },
  { text: 'El motor del agente (eve, código abierto)', options: { bullet: true, breakLine: true } },
  { text: 'Login, base de datos y archivos (Supabase)', options: { bullet: true, breakLine: true } },
  { text: 'Mensajería (WhatsApp de Meta)', options: { bullet: true } },
], { x: M + 0.4, y: 2.45, w: 5.0, h: 3.4, fontSize: 18, paraSpaceAfter: 10, objectName: 'Mecanismo lista' });
tarjeta(s, 6.93, 1.65, 5.8, 4.0, 'Política', C.text2);
txt(s, 'ES NUESTRO (LA BARRERA)', { x: 7.33, y: 1.95, w: 5.0, h: 0.4, fontSize: 14, bold: true, color: C.accent6, objectName: 'Política etiqueta' });
txt(s, [
  { text: 'Costo por cabeza por día del mixer', options: { bullet: true, breakLine: true } },
  { text: 'Descanso de potreros según región y época', options: { bullet: true, breakLine: true } },
  { text: 'Liquidación de subasta con comisión y adelanto', options: { bullet: true, breakLine: true } },
  { text: 'Planilla con CCSS e INS de Costa Rica', options: { bullet: true, breakLine: true } },
  { text: 'El idioma del finquero: paca, coquito, CD, IV', options: { bullet: true } },
], { x: 7.33, y: 2.45, w: 5.0, h: 3.6, fontSize: 18, color: C.background1, paraSpaceAfter: 10, objectName: 'Política lista' });
txt(s, 'Si mañana sale un modelo mejor, la política sigue siendo nuestra.', { x: M, y: 6.0, w: W - 2 * M, h: 0.5, fontSize: 20, bold: true, color: C.accent2, objectName: 'Remate rentar' });

// 8 · Lo que ya está hecho
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'Cómo se construye' });
s.addText('La fase 1 ya está construida y probada', { placeholder: 'title' });
const hechos = [
  ['520', 'pruebas automáticas', 'Sistema de la finca, app y agente'],
  ['100 %', 'cuadra con la app vieja', 'Animales, kilos, inversión, gastos y ventas coinciden al pasar los datos'],
  ['0', 'pesas perdidas', 'La manga guarda sin señal y manda sola, sin duplicar'],
];
hechos.forEach(([n, t, d], i) => {
  const x = M + i * 4.1;
  tarjeta(s, x, 1.7, 3.8, 3.3, `Hecho ${i + 1}`);
  txt(s, n, { x: x + 0.35, y: 1.95, w: 3.1, h: 1.2, fontSize: 60, bold: true, color: C.text2, fontFace: 'Cambria', objectName: `Hecho ${i + 1} cifra` });
  txt(s, t, { x: x + 0.35, y: 3.15, w: 3.1, h: 0.45, fontSize: 18, bold: true, color: C.accent2, objectName: `Hecho ${i + 1} etiqueta` });
  txt(s, d, { x: x + 0.35, y: 3.65, w: 3.1, h: 1.2, fontSize: 15, objectName: `Hecho ${i + 1} texto` });
});
txt(s, 'Falta para probarlo de verdad: el servidor en internet, la llave de la IA y evaluaciones del agente con conversaciones reales.',
  { x: M, y: 5.5, w: W - 2 * M, h: 0.9, fontSize: 18, color: C.text1, objectName: 'Falta' });
s.addNotes('384 pruebas del servidor, 88 de la app y 48 del agente. Al pasar los datos de la app vieja todo cuadra; la única diferencia es de redondeo en la comisión.');

// 9 · Sección: lo que hay que validar
pres.addSection({ title: 'Lo que sigue' });
s = pres.addSlide({ masterName: 'SECCION', sectionTitle: 'Lo que sigue' });
s.addText('Antes de construir más: validar', { placeholder: 'title' });
s.addText('Tres preguntas que todavía no tienen respuesta, y cómo contestarlas', { placeholder: 'body' });

// 10 · Por validar
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'Lo que sigue' });
s.addText('Tres preguntas abiertas', { placeholder: 'title' });
const preguntas = [
  ['¿Lo usan de verdad?', 'Dos semanas en BIV: ¿el hermano deja la app vieja y registra todo por el chat? ¿El papá pregunta números sin ayuda?'],
  ['¿Quién paga y cuánto?', 'Una cuota mensual por finca. La prueba: tres finqueros fuera de BIV que la pagarían hoy.'],
  ['¿Cómo llega el segundo cliente?', 'Por donde los finqueros ya coinciden: la subasta, el veterinario o el proveedor de insumos, y un contacto compartido por WhatsApp.'],
];
preguntas.forEach(([t, d], i) => {
  const y = 1.6 + i * 1.75;
  tarjeta(s, M, y, W - 2 * M, 1.5, `Pregunta ${i + 1}`);
  circulo(s, M + 0.35, y + 0.35, 0.8, '?', `Pregunta ${i + 1} marca`, C.accent2);
  txt(s, t, { x: M + 1.45, y: y + 0.22, w: 10.4, h: 0.5, fontSize: 22, bold: true, color: C.text2, fontFace: 'Cambria', objectName: `Pregunta ${i + 1} título` });
  txt(s, d, { x: M + 1.45, y: y + 0.75, w: 10.4, h: 0.65, fontSize: 16, objectName: `Pregunta ${i + 1} texto` });
});

// 11 · Decisiones
s = pres.addSlide({ masterName: 'CONTENIDO', sectionTitle: 'Lo que sigue' });
s.addText('Siguiente paso', { placeholder: 'title' });
const pasos = [
  ['Esta semana', 'Poner la app en internet (Google Cloud y Supabase, capa gratis) y crear la finca BIV vacía con su gente.'],
  ['Dos semanas', 'Uso real en BIV y medir: registros por chat, preguntas del papá, horas ahorradas.'],
  ['En paralelo', 'Hablar con tres finqueros fuera de BIV y arrancar el trámite de WhatsApp con Meta.'],
];
pasos.forEach(([t, d], i) => {
  const x = M + i * 4.1;
  circulo(s, x, 1.75, 0.9, String(i + 1), `Paso ${i + 1}`);
  if (i < 2) s.addShape(pres.shapes.LINE, { x: x + 1.05, y: 2.2, w: 2.9, h: 0, line: { color: C.accent3, width: 2, dashType: 'dash' }, objectName: `Flecha ${i + 1}` });
  txt(s, t, { x, y: 2.95, w: 3.7, h: 0.55, fontSize: 22, bold: true, color: C.text2, fontFace: 'Cambria', objectName: `Paso ${i + 1} título` });
  txt(s, d, { x, y: 3.55, w: 3.7, h: 1.9, fontSize: 16, objectName: `Paso ${i + 1} texto` });
});
tarjeta(s, M, 5.6, W - 2 * M, 1.1, 'Resultado buscado', C.background2);
txt(s, 'La cifra que vamos a mover: que el dueño sepa cuánto gana o pierde cada cabeza el mismo día del gasto, no el día que vende.',
  { x: M + 0.4, y: 5.72, w: W - 2 * M - 0.8, h: 0.86, fontSize: 17, bold: true, color: C.text2, valign: 'middle', objectName: 'Resultado texto' });

// 12 · Cierre
pres.addSection({ title: 'Cierre' });
s = pres.addSlide({ masterName: 'PORTADA', sectionTitle: 'Cierre' });
s.addText('Escríbale como a un mandador', { placeholder: 'title' });
s.addText('Él lleva las cuentas.', { placeholder: 'body' });

(async () => {
  await pres.writeFile({ fileName: SALIDA });
  await applyTheme(SALIDA, THEME);
  console.log('listo', SALIDA);
})();
