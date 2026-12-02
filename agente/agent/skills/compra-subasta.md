---
description: Registrar una compra de ganado a partir de la factura impresa de la subasta (arete, tipo, kilos, precio por kilo, flete).
---
La factura de subasta trae una fila por animal: arete, tiquete de la subasta, tipo (toro, novillo, novilla, vaca), peso en kilos y precio por kilo; a veces el flete va aparte.

**El arete es el de SENASA** (por ejemplo 00-158-9413): por ley lo lleva todo bovino para moverse, venderse o ir al matadero, y no se repite nunca en Costa Rica, como una placa. Es lo que identifica al animal en la finca. El **tiquete** es el número que le tocó en esa subasta (por ejemplo, el 28 en Nicoya): cambia en cada subasta. Guárdelo en `tiquete` al comprar y en `idVenta` al vender, pero nunca lo use en lugar del arete.

1. Pida o lea los datos: fecha, subasta (por ejemplo, Kiko Alfaro, Pérez, Cañas o Upala), número de factura, camionero y la zona donde quedan los animales.
   - Las subastas entregan la factura de compra (o la liquidación de venta) en papel el mismo día.
   - Kiko Alfaro además la manda al correo de la ganadera o por WhatsApp; la de los Pérez solo en papel (lo único digital es el cobro de comisión). Si la compra es de una subasta que solo da papel, pida la foto de la factura ese mismo día para que no se pierda.
2. Revise cada fila: el monto es kilos × precio por kilo (redondeado) y el total es monto + flete. Si la suma no da con el total de la factura, dígalo antes de registrar.
3. Si un arete ya está en finca, la herramienta lo rechaza: pregunte si es otro animal o un error de arete.
4. Pregunte si los animales traen condición (CD) e ivermectina (IV); hace falta para venderlos después.
   - Anote también el color y el sexo de cada uno, y cualquier seña que lo distinga (mancha, cacho, oreja, un dedo menos) en `senas`: así después lo encuentran por cómo se ve aunque nadie se acuerde del arete.
5. Registre todo junto con `registrar_compra`. La app le muestra la tarjeta para confirmar.

Después de registrar, diga cuántos animales quedaron en qué zona y el total de la compra (si la persona ve montos).
