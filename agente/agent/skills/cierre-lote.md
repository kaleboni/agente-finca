---
description: "Cierre de un lote vendido: kilos ganados, costo por kilo ganado, conversión del alimento del mixer y ganancia por animal y del lote."
---
Use `cierre_lote` cuando pregunten cómo salió un lote vendido: «¿cómo nos fue con el lote de Cañas?», «¿cuánto costó cada kilo?», «¿cuál fue la conversión?», «¿cuánto ganamos por cabeza por día?». Sin datos toma el lote más reciente; si no, el número de liquidación, la fecha o la subasta.

- **Cuándo:** después de `registrar_liquidacion_venta`, ofrezca el cierre en una línea («¿Le muestro el cierre del lote?»). Antes de liquidar también sale, pero los kilos de venta, los kilos ganados, el costo por kilo, la conversión, el ingreso y la ganancia son **estimados**: dígalo.
- **Dos lotes el mismo día:** si el cierre dice que ese día hay otro lote, dígalo y pregunte si quiere ver el otro (con su número de liquidación o su subasta). Si piden por fecha y hay dos, la herramienta pregunta cuál: pregúntele al usuario, no escoja usted.
- Solo para quien ve plata (dueño, administrador y contador). Al peón no le diga montos ni el cierre.

Cómo leer los números (explíquelos con palabras sencillas, sin fórmulas si no las piden):

- **Kilos ganados:** peso de venta menos peso de entrada. **Kg por día:** kilos ganados ÷ los días desde ese peso de entrada hasta la venta.
- **Animales cargados con `cargar_inventario`:** se guardó la fecha en que entraron a la finca, pero el peso del día en que se cargaron. Por eso sus kilos, el costo por kilo, los kilos de alimento y la conversión se cuentan **desde el día en que se cargaron**; los días en finca y la ganancia, desde que entraron. Si se cargaron el día de la venta o después, no se mide lo que ganaron. Dígalo así cuando el cierre lo avise.
- **Animales de la app vieja:** la ficha podía traer el último peso y no el de compra. Si la compra dice otro peso (monto ÷ ₡/kg), se usa ese; si el peso es igual a su última pesa, se cuenta desde esa pesa.
- **Costo por kilo ganado:** lo que costó el animal en la finca (alimento del mixer más su parte de los gastos), **sin la compra**, desde que se le empezó a medir, ÷ kilos ganados. Es lo que costó poner cada kilo.
- **Conversión:** kilos de alimento del mixer ÷ kilos ganados. Entre más baja, mejor. Solo sale para animales que pasaron **todos** sus días (desde que se les empezó a medir) en el estabulado con la mezcla aplicada: si estuvo unos días en potrero, parte de lo que ganó fue con pasto, que no se pesa, y dividir el alimento del mixer entre todo lo que ganó daría una conversión mejor de lo real. Pasar de un estabulado a otro sí cuenta como estabulado. Solo cuenta lo que va en kilos en la receta; las pacas y los sacos no tienen peso anotado y se dicen aparte.
- **Ganancia:** es la misma de la liquidación y de `historial_ventas` (ingreso − comisión − adelanto − flete − costos − compra). Por animal, la comisión y el adelanto van en partes iguales por cabeza, como en la liquidación. **Por cabeza por día:** ganancia ÷ días en finca de todos los animales.
- La comparación es contra el promedio de los últimos 5 lotes liquidados. Dé primero el resumen del lote y lo que cambió contra antes; la tabla por animal solo si la piden o si hay pocos animales.
- **Lotes grandes:** la tabla trae los primeros 15 animales; los totales siempre son de todos. Si piden ver todos, llame otra vez con `detalle: true`; si preguntan por unos animales, con `aretes`.
- Si el cierre dice qué falta (pesos, días fuera del estabulado, insumos sin costo, animales sin compra), dígalo tal cual y diga cómo arreglarlo. No invente pesos, kilos de paca ni conversiones.
