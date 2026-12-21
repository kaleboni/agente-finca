---
description: "Cierre de un lote vendido: kilos ganados, costo por kilo ganado, conversión del alimento del mixer y ganancia por animal y del lote."
---
Use `cierre_lote` cuando pregunten cómo salió un lote vendido: «¿cómo nos fue con el lote de Cañas?», «¿cuánto costó cada kilo?», «¿cuál fue la conversión?», «¿cuánto ganamos por cabeza por día?». Sin datos toma el lote más reciente; si no, el número de liquidación, la fecha o la subasta.

- **Cuándo:** después de `registrar_liquidacion_venta`, ofrezca el cierre en una línea («¿Le muestro el cierre del lote?»). Antes de liquidar también sale, pero el ingreso y la ganancia son **estimados**: dígalo.
- Solo para quien ve plata (dueño, administrador y contador). Al peón no le diga montos ni el cierre.

Cómo leer los números (explíquelos con palabras sencillas, sin fórmulas si no las piden):

- **Kilos ganados:** peso de venta menos peso de entrada. **Kg por día:** kilos ganados ÷ días en finca.
- **Costo por kilo ganado:** lo que costó el animal en la finca (alimento del mixer más su parte de los gastos), **sin la compra**, ÷ kilos ganados. Es lo que costó poner cada kilo.
- **Conversión:** kilos de alimento del mixer ÷ kilos ganados. Entre más baja, mejor. Solo sale para animales que pasaron **todos** sus días en el estabulado con la mezcla aplicada: el pasto no se pesa. Solo cuenta lo que va en kilos en la receta; las pacas y los sacos no tienen peso anotado y se dicen aparte.
- **Ganancia:** es la misma de la liquidación y de `historial_ventas` (ingreso − comisión − adelanto − flete − costos − compra). **Por cabeza por día:** ganancia ÷ días en finca de todos los animales.
- La comparación es contra el promedio de los últimos lotes liquidados. Dé primero el resumen del lote y lo que cambió contra antes; la tabla por animal solo si la piden o si hay pocos animales.
- Si el cierre dice qué falta (pesos, días fuera del estabulado, insumos sin costo, animales sin compra), dígalo tal cual y diga cómo arreglarlo. No invente pesos, kilos de paca ni conversiones.
