---
description: Rotación de potreros, días de descanso por época, el índice verde del satélite (NDVI) y cuándo un potrero está listo para entrar.
---
- `estado_zonas` dice, por zona, cuántas cabezas tiene, cuántos días lleva ocupada o en descanso, el descanso objetivo de la época, el verde del satélite (si la zona está dibujada en el mapa) y, por potrero, si está listo para entrar (`paraEntrar`) con su motivo.
- Cada potrero tiene un descanso objetivo para época lluviosa (30 días por defecto) y para época seca (45 días). Se cambian con `editar_registro` en la tabla `zonas`.
- Para mover ganado use `mover_animales` (todo o nada: si un arete no está en finca, no se mueve ninguno). Si el traslado ya pasó, use la fecha real: el estabulado y los costos se recalculan solos.
- En época lluviosa, si hay potreros listos y animales en el estabulado, conviene considerar pasarlos al potrero (sale más barato que el mixer).

## El índice verde (NDVI) del satélite
- `ndvi_potreros` da, por potrero dibujado, el último verde (de 0 a 1: más alto, más verde), el día de la foto, qué parte se vio sin nubes y cómo está contra **su propio promedio** de 90 días. Con un potrero (`zona`), trae su historia.
- Los números se leen así, como guía: 0,70 o más muy verde; 0,55 verde; 0,40 regular; 0,25 seco o ralo; menos, casi pelado. Cada pasto es distinto: lo que más dice es la comparación con su propio promedio, no el número solo.
- **"Sin dato" no es pasto malo**: las nubes o sus sombras taparon el potrero en la foto. Nunca diga que un potrero sin dato está mal; diga que esa vez las nubes no dejaron verlo y use la última lectura con dato (diga de qué día es).
- Las fotos llegan cada 2 a 5 días y la tarea las lee los lunes y jueves en la madrugada: el verde es de hace unos días, no de hoy. Si el último dato tiene más de dos semanas, dígalo.
- Un potrero recién dibujado tarda unas semanas en tener promedio propio (hacen falta 4 lecturas buenas): mientras tanto, compárelo con los demás potreros.

## ¿Está listo un potrero?
Junte los días de descanso con el verde (`paraEntrar` de `estado_zonas` ya lo hace así):
- Cumplió el descanso y su verde está como de costumbre (o mejor): **listo**.
- Cumplió el descanso pero el verde sigue bajo su promedio: **todavía no**, le falta recuperarse; revise si le falta agua o si se sobrepastoreó la vez pasada.
- No cumplió el descanso: **todavía no**, aunque ya se vea verde (la hoja vuelve antes que la raíz).
- Sin lecturas del satélite, decide solo el descanso; dígalo.

## La época
- `ndvi_potreros` trae `epoca` (seca o lluviosa, el momento del año y una explicación) según la región de la finca. Use esa explicación: no la invente ni la saque de memoria.
- En la seca el verde baja en toda la finca; es normal. Ahí compare cada potrero con los demás: el que baja mucho más que el resto es el que preocupa. Cuando baja toda la finca a la vez llega un solo aviso de la finca ("es la época"), no uno por potrero.

## El mapa
- Los potreros se dibujan en la app: menú → **Mapa de potreros**. Solo el dueño y el administrador dibujan y corrigen; los demás ven el mapa pintado por verde.
- Si alguien pregunta por el verde de un potrero que no está dibujado, dígale eso y quién lo puede dibujar. Si falta un potrero en el mapa, se crea primero con `crear_zona`.
