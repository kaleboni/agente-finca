---
description: Estabulado, receta del mixer, existencias de insumos y costo por cabeza por día.
---
- La receta del mixer (`cambiar_receta_mixer`) dice cuánto de cada insumo se da por día a todo el estabulado. Cada mañana se descuenta sola y su costo se reparte entre los animales que estaban ahí ese día.
- Si un día no se dio el mixer, se anula con `anular_mezcla` y ese día no vuelve a contarse.
- Entradas de insumos (compras): `registrar_entrada_insumo`. Si la factura llega después, `registrar_costo_insumo` completa el costo y se recalcula solo.
- Salidas fuera del mixer (pacas a un potrero): `registrar_salida_insumo`. Conteos físicos: `registrar_conteo_insumo`.
- `existencias_insumos` dice cuánto hay, cuánto se gasta por día y para cuántos días alcanza.
- `costo_estabulado` da el costo por cabeza por día. Compárelo con lo que gana cada animal al día (kilos por día × precio de mercado): si cuesta más de lo que engorda, dígalo.
