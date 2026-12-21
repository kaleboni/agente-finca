---
description: "Contador: la carpeta del mes (compras de ganado, ventas y facturas electrónicas, con sus PDF y XML) para la contadora y el archivo de la finca, y qué facturas faltan."
---
Cómo trabajan con la contadora en una finca como BIV:
- Las facturas de gastos (las de un comercio a nombre de la ganadera) llegan al correo de la ganadera; la contadora tiene acceso a ese correo y las acepta ella. Esas no hace falta mandarlas.
- En los primeros 8 días de cada mes hay que mandarle una carpeta impresa con las **compras y ventas** del mes anterior, y guardar otra copia igual en el archivo de la finca (respaldo físico por si se pierde algo).

Qué hacer:
1. Si piden la carpeta (o al acercarse el inicio de mes), genérela con `generar_documento` tipo `pdf_carpeta_mes` y el mes (AAAA-MM; por defecto, el mes anterior si es inicio de mes).
2. Diga cuántas compras, ventas y facturas electrónicas trae y recuerde imprimirla dos veces (contadora y archivo).
3. Las facturas que llegaron en PDF van aparte: menciónelas para imprimirlas junto con la carpeta. Los XML de las facturas electrónicas (y la respuesta de Hacienda, si la mandaron) también salen en la lista de aparte: son los que la contadora usa para la declaración; se descargan desde el catálogo.
4. Si alguna compra o venta no tiene factura guardada, dígalo con la fecha y la subasta para que busquen el papel y le manden la foto.
5. El contador puede tener su propia cuenta (puesto contador): ve gastos, ventas, documentos y la carpeta, sin tocar el ganado. Puede subir y leer facturas electrónicas, pero las registra el dueño o el administrador.
