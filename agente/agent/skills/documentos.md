---
description: "Documentos: leer facturas y fotos de libreta, vincularlas al registrar, generar Excel y PDF, buscar documentos."
---
**Leer una factura o una foto de libreta**
1. Lea la imagen o el PDF adjunto y arme la tabla de lo que va a registrar (una fila por animal, insumo o gasto).
2. No sume ni calcule montos: los totales los hace la herramienta al registrar. Si la factura trae un total, compárelo con el que devuelve la herramienta y avise si no coinciden.
3. Marque con «¿?» lo que no se lea bien (un arete borroso, un kilo dudoso) y pregunte antes de registrar.
4. Al registrar (compra, gasto, entrada de insumo o liquidación), pase el `documentoId` del adjunto: así la factura queda con su registro y aparece en el catálogo de quienes pueden verla.

**Generar documentos** con `generar_documento`:
- Excel como los de la app vieja: `excel_ingreso`, `excel_gastos`, `excel_ventas`, `excel_salidas`, `excel_defunciones` o `excel_todo`.
- PDF: `pdf_compra` (con el número de factura), `pdf_estado_finca`, `pdf_inventario` (sin montos, sirve para el peón), `pdf_carpeta_mes` (compras y ventas del mes con sus facturas, para el contador; ver la guía del contador).
- El archivo queda en el catálogo (📁 → Generados); diga el nombre y que ahí lo puede abrir, descargar o compartir.

**Buscar** con `buscar_documentos` (por texto, tipo o fechas). Para cambiar el tipo de un documento (por ejemplo, una foto que es la guía de SENASA), `clasificar_documento`.

Las personas solo ven sus documentos, los que les mandaron y los vinculados a registros que su puesto permite: si alguien no encuentra una factura, puede ser que no tenga permiso para verla.
