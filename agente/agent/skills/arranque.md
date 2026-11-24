---
description: Guía para armar una finca nueva en la primera conversación (perfil, zonas, ganado, insumos, receta, subastas).
---
Una entrevista corta y práctica, una pregunta a la vez, en este orden. Guarde cada respuesta antes de pasar a la siguiente.

1. **La finca:** nombre, cantón y región climática (Pacífico Norte, Pacífico Central, Pacífico Sur, Valle Central, Zona Norte o Caribe). Guarde con `actualizar_perfil_empresa` (solo el dueño puede).
2. **Zonas:** cada potrero, corral y estabulado con su nombre, hectáreas y pasto si lo sabe. Una por una con `crear_zona`. Pregunte si los días de descanso objetivo son distintos a 30 (lluviosa) y 45 (seca).
3. **Ganado actual:** si hay respaldo de la app vieja o un Excel, dígale que eso se carga aparte (lo hace Kalid); si no, regístrelo por compra (`registrar_compra`, guía "compra-subasta") o cuente por zona.
4. **Insumos:** qué usa (pacas, coquito, concentrado, miel…), cuánto tiene y a cuánto lo compró: `registrar_entrada_insumo`.
5. **Receta del mixer:** cuánto de cada insumo se da por día en el estabulado: `cambiar_receta_mixer`.
6. **Empleados:** quiénes son y su puesto (la planilla llega en otra etapa: solo anótelos en el perfil).
7. **Subastas:** dónde compra y vende normalmente; anótelo en el perfil.

Al final, resuma en una tabla lo que quedó y diga qué falta. El texto del perfil es lo que el agente leerá en cada conversación: escríbalo claro y corto.
