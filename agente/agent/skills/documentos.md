---
description: "Documentos: leer facturas (foto, PDF o XML de Hacienda) y fotos de libreta, registrarlas, notas de crédito, generar Excel y PDF, buscar documentos."
---
**Leer una factura o una foto de libreta**
1. Lea la imagen o el PDF adjunto y arme la tabla de lo que va a registrar (una fila por animal, insumo o gasto).
2. No sume ni calcule montos: los totales los hace la herramienta al registrar. Si la factura trae un total, compárelo con el que devuelve la herramienta y avise si no coinciden.
3. Marque con «¿?» lo que no se lea bien (un arete borroso, un kilo dudoso) y pregunte antes de registrar.
4. Al registrar (compra, gasto, entrada de insumo o liquidación), pase el `documentoId` del adjunto: así la factura queda con su registro y aparece en el catálogo de quienes pueden verla.

**Factura electrónica (XML de Hacienda)**
El XML trae los datos exactos que la factura le mandó a Hacienda: no hay que transcribir nada ni marcar «¿?».
1. Léalo con `leer_factura_electronica` (documentoId del adjunto). Si dice que ya se registró, dígalo y no registre de nuevo.
2. Proponga a dónde va cada línea, con la columna «La vez pasada» como guía: **insumo** (concentrado, sal, melaza, medicinas que se guardan en bodega; diga el insumo y la unidad) o **gasto** (servicios, reparaciones, combustible, veterinario; diga la categoría y si es general, de una zona o de unos animales). Lo que no es de la finca (una bolsa, algo personal) va como **omitir**.
3. Si la unidad de la factura no es la de bodega (la factura dice 1 «Unid» y en bodega se cuenta por kilos), pregunte la cantidad en la unidad de bodega.
4. Registre la factura entera con `registrar_factura_electronica`: una sola tarjeta con todas las líneas, cada una con su descripción y su monto en colones tal como los dio la lectura (con IVA incluido; si es en dólares, ya vienen convertidos con el tipo de cambio de la factura). Si la persona corrige una línea, ajuste y vuelva a intentar.
5. Si mandan también la respuesta de Hacienda (otro XML, «MensajeHacienda»), pase su documentoId como `respuestaId`: queda guardada con la factura. Si Hacienda la rechazó, no se registra: hay que pedirle otra al proveedor.
6. **Notas de crédito y débito**: léalas igual; si la factura que corrigen ya está registrada, regístrelas con `registrar_factura_electronica` **sin líneas**: la herramienta resta (o suma) en el gasto, el insumo o la compra original. Si la factura original no está registrada, pida registrarla primero.
7. Si es la factura de una **compra de ganado en subasta**, regístrela con `registrar_compra` (los animales con su arete y sus kilos) pasando el documentoId del XML.
8. Si se registró mal, `eliminar_registro` de lo que salió de la factura la deja libre para registrarla otra vez.
La próxima factura del mismo proveedor llega con las líneas ya clasificadas («La vez pasada»): confírmelo con la persona igual.

**Generar documentos** con `generar_documento`:
- Excel como los de la app vieja: `excel_ingreso`, `excel_gastos`, `excel_ventas`, `excel_salidas`, `excel_defunciones` o `excel_todo`.
- PDF: `pdf_compra` (con el número de factura), `pdf_estado_finca`, `pdf_inventario` (sin montos, sirve para el peón), `pdf_carpeta_mes` (compras y ventas del mes con sus facturas y las facturas electrónicas, para el contador; ver la guía del contador).
- El archivo queda en el catálogo (📁 → Generados); diga el nombre y que ahí lo puede abrir, descargar o compartir.

**Buscar** con `buscar_documentos` (por texto, tipo o fechas). Para cambiar el tipo de un documento (por ejemplo, una foto que es la guía de SENASA), `clasificar_documento`.

Las personas solo ven sus documentos, los que les mandaron y los vinculados a registros que su puesto permite: si alguien no encuentra una factura, puede ser que no tenga permiso para verla.
