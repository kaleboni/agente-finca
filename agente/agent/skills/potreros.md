---
description: Rotación de potreros, días de descanso por época y cuándo un potrero está listo para entrar.
---
- `estado_zonas` dice, por zona, cuántas cabezas tiene, cuántos días lleva ocupada o en descanso, y el descanso objetivo de la época.
- Cada potrero tiene un descanso objetivo para época lluviosa (30 días por defecto) y para época seca (45 días). Se cambian con `editar_registro` en la tabla `zonas`.
- Un potrero está listo cuando sus días de descanso llegan al objetivo de la época de hoy; el aviso "zona lista" lo dice.
- Para mover ganado use `mover_animales` (todo o nada: si un arete no está en finca, no se mueve ninguno). Si el traslado ya pasó, use la fecha real: el estabulado y los costos se recalculan solos.
- En época lluviosa, si hay potreros listos y animales en el estabulado, conviene considerar pasarlos al potrero (sale más barato que el mixer).
