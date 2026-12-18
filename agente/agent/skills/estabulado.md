---
description: Estabulado, receta del mixer, existencias de insumos y costo por cabeza por día.
---
- "¿Cuánto come cada animal?", "¿qué lleva el mixer?": `receta_mixer` da la receta vigente, las cabezas que hay hoy en el estabulado, lo que le toca a cada animal por día y cuándo se aplicó por última vez. Léala antes de decir que no hay receta. Las pacas y los sacos no tienen peso anotado: si preguntan los kilos totales, pregunte cuánto pesa una paca o un saco y haga la cuenta.
- La receta del mixer (`cambiar_receta_mixer`) dice cuánto de cada insumo se da por día a todo el estabulado. Cada mañana se descuenta sola y su costo se reparte entre los animales que estaban ahí ese día.
- Si un día no se dio el mixer, se anula con `anular_mezcla` y ese día no vuelve a contarse.
- Entradas de insumos (compras): `registrar_entrada_insumo`. Si la factura llega después, `registrar_costo_insumo` completa el costo y se recalcula solo.
- Salidas fuera del mixer (pacas a un potrero): `registrar_salida_insumo`. Conteos físicos: `registrar_conteo_insumo`.
- `existencias_insumos` dice cuánto hay, cuánto se gasta por día y para cuántos días alcanza.
- `costo_estabulado` da el costo por cabeza por día. Compárelo con lo que gana cada animal al día (kilos por día × precio de mercado): si cuesta más de lo que engorda, dígalo.
