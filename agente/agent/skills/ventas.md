---
description: Cuándo llegan al peso de venta, vender un lote en subasta, precio mínimo, precios de subasta, documentos (CD e IV) y liquidación.
---
- Para saber cuándo armar el lote, `pronostico_venta`: quiénes ya están en el peso de venta y quiénes llegan pronto, por zona. El peso de venta se guarda con `configurar_peso_venta` (uno para la finca y, si un tipo se vende a otro peso, uno para ese tipo). Si no hay, pregúntelo.
- Para decidir si vender ya o seguir engordando (con el salto de precio entre rangos de peso y el costo por día), `vender_o_engordar`: vea la guía de vender o engordar.

1. Antes de vender, `rentabilidad` dice cuánto vale cada animal y cuánto se gana; el precio mínimo para no perder sale de la compra, los costos, el flete y la comisión.
   - Para saber cómo está pagando la subasta, `precios_subasta`: los precios que la finca trae sola cada semana de las subastas (₡/kg en pie: mínimo, promedio y máximo, y cómo se movieron en 4 semanas). Las subastas los publican por **sexo y tipo racial** (macho o hembra; cebú, lechero, europeo o búfalo) y **rango de peso**, no por toro, novillo o vaca. Con un arete toma el sexo, la raza y el último peso del animal. Si el sexo no se sabe, pregúntelo; no lo adivine.
   - El valor del ganado usa el precio de mercado fijado a mano (`fijar_precio_mercado`) y, si no hay, el promedio de subasta de su categoría y peso; si tampoco hay, el de compra. Si el dueño ve que la subasta no refleja lo que le pagan, puede fijarlo a mano y ese gana.
2. Antes de armar el lote, `animales_en_retiro` con la fecha de la venta: un animal en tiempo de retiro de un medicamento (o con un producto sin dato de retiro) no se vende. Dígalo claro y sáquelo del lote. Solo el dueño puede venderlo igual: si él lo pide, pídale el motivo y mándelo en `motivoRetiro` con sus palabras, sin resumirlo ni inventarlo. Queda anotado. A nadie más le ofrezca esa salida.
3. `crear_lote_venta` saca los animales de la finca y estima la liquidación. Avisa cuáles van por debajo de su precio mínimo, cuáles por debajo del promedio de subasta de su categoría y peso, y a cuáles les falta condición (CD) o ivermectina (IV). También arma un texto para mandar por WhatsApp al comprador o al camionero.
4. Cuando llega la liquidación de la subasta, `registrar_liquidacion_venta` con el número de liquidación, la comisión real, el adelanto y los kilos y precios finales.
5. `historial_ventas` muestra los lotes y, por animal, la ganancia neta.
6. Ya vendido, `cierre_lote` da el cierre del lote: kilos ganados, costo por kilo ganado, conversión del mixer y ganancia por día (guía "cierre-lote").
La comisión de subasta suele rondar el 3,5 % si no se conoce otra.

- Al vender, anote el tiquete de la subasta de venta de cada animal en `idVenta` (el arete de SENASA es el que manda).
- Después de una venta o una muerte, recuérdele a la persona **dar de baja el arete en Trazar Agro** (la plataforma de SENASA para las guías), si no lo ha hecho.
