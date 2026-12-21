// Prueba de punta a punta de las facturas electrónicas (Fase 5) contra el MCP de desarrollo, sin IA:
//   1. El dueño sube el XML de una factura (como el 📎 del chat): queda en el catálogo con el resumen de Hacienda.
//      Un XML que no es de Hacienda, uno con DOCTYPE y uno alterado no entran; el peón no sube facturas.
//   2. El archivo se descarga (no se abre en el navegador) y con una política que no deja correr nada.
//   3. leer_factura_electronica trae los datos exactos; registrar_factura_electronica la registra en una tarjeta
//      (concentrado a bodega, desparasitante a gasto); la misma factura otra vez no entra.
//   4. La respuesta de Hacienda subida después queda guardada con la factura.
//   5. La segunda factura del mismo proveedor llega clasificada («La vez pasada»).
//   6. Una nota de crédito por 2 sacos baja el costo del concentrado.
//   7. Una factura en dólares se registra en colones con el tipo de cambio de la factura.
//   8. El contador lee pero no registra; el peón ni ve las herramientas.
// Uso (con el MCP corriendo): node scripts/probar-facturas-xml.mjs
// Variable: MCP_URL (http://127.0.0.1:3100). No gasta IA. Deja facturas, una entrada de concentrado y dos gastos en la
// base de desarrollo; cada corrida usa números de factura nuevos. Sale con 1 si algún paso no se cumple.
// Los proveedores y las cédulas son inventados.

const MCP = (process.env.MCP_URL ?? 'http://127.0.0.1:3100').replace(/\/$/, '');
const CEDULA = '3101999999';
const EMISOR = 'Agroveterinaria La Prueba S.A.';

let malos = 0;
function revisar(bien, que) {
  console.log(`  ${bien ? '✔' : '✘'} ${que}`);
  if (!bien) malos++;
}

async function entrar(correo) {
  const r = await fetch(`${MCP}/dev/entrar`, { method: 'POST', body: JSON.stringify({ email: correo }) });
  if (!r.ok) throw new Error(`Entrar ${correo}: ${r.status}`);
  const { token } = await r.json();
  const yo = await (await fetch(`${MCP}/yo`, { headers: { Authorization: `Bearer ${token}` } })).json();
  return { correo, cabeceras: { Authorization: `Bearer ${token}`, 'X-Empresa': yo.empresas[0].empresaId } };
}

// ---- XML como los de Hacienda (anexo 4.4), con datos inventados ----
const r5 = (n) => (Math.round(n * 1e5) / 1e5).toFixed(5);
const COD = { factura: '01', nota_credito: '03' };
const RAIZ = { factura: ['FacturaElectronica', 'facturaElectronica'], nota_credito: ['NotaCreditoElectronica', 'notaCreditoElectronica'] };
const hoy = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
const consecutivo = (tipo, n) => `00100001${COD[tipo]}${String(n).padStart(10, '0')}`;
const clave = (tipo, n) => `506${hoy.slice(8, 10)}${hoy.slice(5, 7)}${hoy.slice(2, 4)}${CEDULA.padStart(12, '0')}${consecutivo(tipo, n)}112345678`;

function xmlFactura({ tipo = 'factura', numero, lineas, moneda = 'CRC', tipoCambio = 1, referencia }) {
  let venta = 0;
  let imp = 0;
  const detalle = lineas.map((l, i) => {
    const sub = l.cantidad * l.precio;
    const iva = l.iva ? sub * l.iva / 100 : 0;
    venta += sub;
    imp += iva;
    return `<LineaDetalle><NumeroLinea>${i + 1}</NumeroLinea><CodigoCABYS>${l.cabys}</CodigoCABYS><Cantidad>${r5(l.cantidad)}</Cantidad>`
      + `<UnidadMedida>Unid</UnidadMedida><Detalle>${l.detalle}</Detalle><PrecioUnitario>${r5(l.precio)}</PrecioUnitario><MontoTotal>${r5(sub)}</MontoTotal>`
      + `<SubTotal>${r5(sub)}</SubTotal>${iva ? `<Impuesto><Codigo>01</Codigo><Tarifa>${r5(l.iva)}</Tarifa><Monto>${r5(iva)}</Monto></Impuesto><ImpuestoNeto>${r5(iva)}</ImpuestoNeto>` : ''}`
      + `<MontoTotalLinea>${r5(sub + iva)}</MontoTotalLinea></LineaDetalle>`;
  }).join('');
  const [raiz, ns] = RAIZ[tipo];
  return `<?xml version="1.0" encoding="utf-8"?>
<${raiz} xmlns="https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/${ns}">
<Clave>${clave(tipo, numero)}</Clave><NumeroConsecutivo>${consecutivo(tipo, numero)}</NumeroConsecutivo><FechaEmision>${hoy}T09:15:00-06:00</FechaEmision>
<Emisor><Nombre>${EMISOR}</Nombre><Identificacion><Tipo>02</Tipo><Numero>${CEDULA}</Numero></Identificacion></Emisor>
<DetalleServicio>${detalle}</DetalleServicio>
<ResumenFactura><CodigoTipoMoneda><CodigoMoneda>${moneda}</CodigoMoneda><TipoCambio>${r5(tipoCambio)}</TipoCambio></CodigoTipoMoneda>
<TotalVenta>${r5(venta)}</TotalVenta><TotalImpuesto>${r5(imp)}</TotalImpuesto><TotalComprobante>${r5(venta + imp)}</TotalComprobante></ResumenFactura>
${referencia ? `<InformacionReferencia><TipoDocIR>01</TipoDocIR><Numero>${referencia}</Numero><FechaEmisionIR>${hoy}T09:15:00-06:00</FechaEmisionIR><Codigo>01</Codigo><Razon>Devolución</Razon></InformacionReferencia>` : ''}
</${raiz}>`;
}

const xmlRespuesta = (c) => `<?xml version="1.0" encoding="UTF-8"?>
<MensajeHacienda xmlns="https://cdn.comprobanteselectronicos.go.cr/xml-schemas/v4.4/mensajeHacienda">
<Clave>${c}</Clave><NombreEmisor>${EMISOR}</NombreEmisor><NumeroCedulaEmisor>${CEDULA}</NumeroCedulaEmisor>
<Mensaje>1</Mensaje><EstadoMensaje>Aceptado</EstadoMensaje><DetalleMensaje>Aceptado (prueba).</DetalleMensaje><TotalFactura>176360.00000</TotalFactura>
</MensajeHacienda>`;

const CONCENTRADO = { detalle: 'Concentrado para ganado 46 kg', cabys: '2399100000100', cantidad: 10, precio: 15000, iva: 1 };
const DESPARASITANTE = { detalle: 'Desparasitante inyectable 500 ml', cabys: '3004909900200', cantidad: 1, precio: 22000, iva: 13 };

// ---- El catálogo y las herramientas, como los usan la app y el agente ----
async function subir(quien, texto, nombre) {
  const fd = new FormData();
  fd.append('archivo', new Blob([texto]), nombre);
  const r = await fetch(`${MCP}/documentos`, { method: 'POST', headers: quien.cabeceras, body: fd });
  return { estado: r.status, cuerpo: await r.json().catch(() => ({})) };
}

let idRpc = 0;
async function rpc(quien, method, params) {
  const r = await fetch(`${MCP}/mcp`, {
    method: 'POST',
    headers: { ...quien.cabeceras, 'Content-Type': 'application/json', Accept: 'application/json, text/event-stream' },
    body: JSON.stringify({ jsonrpc: '2.0', id: ++idRpc, method, params }),
  });
  const cuerpo = await r.json();
  if (cuerpo.error) throw new Error(`${method}: ${cuerpo.error.message}`);
  return cuerpo.result;
}
const herramientas = async (quien) => (await rpc(quien, 'tools/list', {})).tools.map((t) => t.name);
async function llamar(quien, name, args) {
  const r = await rpc(quien, 'tools/call', { name, arguments: args });
  return { texto: r.content.map((c) => c.text ?? '').join('\n'), datos: r.structuredContent, error: r.isError === true };
}

const dueno = await entrar('dueno@demo.local');
const peon = await entrar('peon@demo.local');
const contador = await entrar('contador@demo.local');
const base = Math.floor(Date.now() / 1000) % 1_000_000_000;

console.log('\n1. Subir el XML de la factura');
const xml1 = xmlFactura({ numero: base, lineas: [CONCENTRADO, DESPARASITANTE] });
const s1 = await subir(dueno, xml1, `FE-${base}.xml`);
console.log(`  → ${s1.estado} ${s1.cuerpo.hacienda ? `${s1.cuerpo.hacienda.tipo} ${s1.cuerpo.hacienda.consecutivo}, total ₡${s1.cuerpo.hacienda.totalCrc}` : s1.cuerpo.error}`);
revisar(s1.estado === 201 && s1.cuerpo.mime === 'application/xml' && s1.cuerpo.hacienda?.totalCrc === 176360, 'entra al catálogo con el resumen de Hacienda (₡176 360)');
const otro = await subir(dueno, '<?xml version="1.0"?><Pedido/>', 'pedido.xml');
revisar(otro.estado === 415, `un XML que no es de Hacienda no entra (${otro.cuerpo.error})`);
const bomba = await subir(dueno, '<?xml version="1.0"?><!DOCTYPE a [<!ENTITY b "c">]><FacturaElectronica>&b;</FacturaElectronica>', 'b.xml');
revisar(bomba.estado === 415, 'uno con DOCTYPE (bomba de entidades) no entra');
const alterado = await subir(dueno, xml1.replace(`<NumeroConsecutivo>${consecutivo('factura', base)}`, `<NumeroConsecutivo>${consecutivo('factura', base + 1)}`), 'alterado.xml');
revisar(alterado.estado === 415, `uno alterado no entra (${alterado.cuerpo.error})`);
const delPeon = await subir(peon, xml1, 'f.xml');
revisar(delPeon.estado === 403, `el peón no sube facturas (${delPeon.cuerpo.error})`);

console.log('\n2. Descargar el archivo');
const archivo = await fetch(`${MCP}/documentos/${s1.cuerpo.id}/archivo`, { headers: dueno.cabeceras });
revisar(/^attachment;/.test(archivo.headers.get('content-disposition') ?? '') && archivo.headers.get('content-security-policy') === "sandbox; default-src 'none'",
  'se descarga como archivo y con política sandbox (no corre nada en el navegador)');
revisar((await archivo.text()) === xml1, 'el archivo es el XML tal cual');

console.log('\n3. Leer y registrar en una tarjeta');
const leida = await llamar(dueno, 'leer_factura_electronica', { documentoId: s1.cuerpo.id });
console.log(leida.texto.split('\n').map((l) => `    ${l}`).join('\n'));
revisar(!leida.error && leida.datos.lineas.length === 2 && leida.datos.totalCrc === 176360, 'leída: 2 líneas y el total exacto');
const insumo = `Concentrado prueba XML`;
const registro = {
  documentoId: s1.cuerpo.id, proveedor: EMISOR, totalCrc: 176360,
  lineas: [
    { linea: 1, descripcion: CONCENTRADO.detalle, montoCrc: 151500, destino: 'insumo', insumo, unidad: 'saco' },
    { linea: 2, descripcion: DESPARASITANTE.detalle, montoCrc: 24860, destino: 'gasto', categoria: 'veterinario' },
  ],
};
const r1 = await llamar(dueno, 'registrar_factura_electronica', registro);
console.log(`  → ${r1.texto}`);
revisar(!r1.error && r1.datos.destinos.length === 2, 'registrada: una entrada de bodega y un gasto');
const repetida = await subir(dueno, xml1, `FE-${base}-reenviada.xml`);
const r2 = await llamar(dueno, 'registrar_factura_electronica', { ...registro, documentoId: repetida.cuerpo.id });
revisar(r2.error && /ya se registró/.test(r2.texto), `la misma factura reenviada no entra: «${r2.texto}»`);

console.log('\n4. La respuesta de Hacienda, subida después');
const resp = await subir(dueno, xmlRespuesta(clave('factura', base)), `MH-${base}.xml`);
revisar(resp.estado === 201 && resp.cuerpo.hacienda?.estadoHacienda === 'aceptado' && resp.cuerpo.hacienda?.registrada, 'queda guardada con la factura registrada (aceptada)');
const detalle = await (await fetch(`${MCP}/documentos/${s1.cuerpo.id}`, { headers: dueno.cabeceras })).json();
revisar(detalle.hacienda?.estadoHacienda === 'aceptado', 'el visor de la factura ya dice «Aceptada por Hacienda»');

console.log('\n5. La segunda factura del mismo proveedor');
const s2 = await subir(dueno, xmlFactura({ numero: base + 1, lineas: [CONCENTRADO, DESPARASITANTE] }), `FE-${base + 1}.xml`);
const leida2 = await llamar(dueno, 'leer_factura_electronica', { documentoId: s2.cuerpo.id });
const sug = leida2.datos.lineas.map((l) => l.sugerencia);
revisar(sug[0]?.insumo === insumo && sug[1]?.categoria === 'veterinario', `llega clasificada: ${sug.map((x) => x?.insumo ?? x?.categoria).join(' y ')}`);

console.log('\n6. Nota de crédito por 2 sacos');
const nc = await subir(dueno, xmlFactura({ tipo: 'nota_credito', numero: base, referencia: clave('factura', base), lineas: [{ ...CONCENTRADO, cantidad: 2 }] }), `NC-${base}.xml`);
const rn = await llamar(dueno, 'registrar_factura_electronica', { documentoId: nc.cuerpo.id, proveedor: EMISOR, totalCrc: 30300 });
console.log(`  → ${rn.texto}`);
revisar(!rn.error && /15\s?150.*12\s?120/s.test(rn.texto), 'el costo del saco baja de ₡15 150 a ₡12 120');

console.log('\n7. Factura en dólares');
const usd = await subir(dueno, xmlFactura({ numero: base + 2, moneda: 'USD', tipoCambio: 506.25, lineas: [{ detalle: 'Bomba de mochila', cabys: '8424810000100', cantidad: 1, precio: 100, iva: 13 }] }), `FE-${base + 2}.xml`);
const leidaUsd = await llamar(dueno, 'leer_factura_electronica', { documentoId: usd.cuerpo.id });
revisar(leidaUsd.datos.totalCrc === 57206.25, `$113 con tipo de cambio 506,25 = ₡${leidaUsd.datos.totalCrc}`);
const ru = await llamar(dueno, 'registrar_factura_electronica', {
  documentoId: usd.cuerpo.id, proveedor: EMISOR, totalCrc: 57206.25,
  lineas: [{ linea: 1, descripcion: 'Bomba de mochila', montoCrc: 57206.25, destino: 'gasto', categoria: 'mantenimiento' }],
});
revisar(!ru.error, 'registrada en colones');

console.log('\n8. Puestos');
const deContador = await herramientas(contador);
revisar(deContador.includes('leer_factura_electronica') && !deContador.includes('registrar_factura_electronica'), 'el contador lee pero no registra');
const delPeonH = await herramientas(peon);
revisar(!delPeonH.some((h) => h.includes('factura_electronica')), 'el peón no ve las herramientas de facturas');

console.log(malos ? `\n✘ ${malos} paso(s) no se cumplieron.` : '\n✔ Todo bien.');
process.exit(malos ? 1 : 0);
