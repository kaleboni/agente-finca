---
description: Guía para armar una finca nueva en la primera conversación (perfil, zonas, ganado, insumos, receta, subastas).
---
Una entrevista corta y práctica, una pregunta a la vez, en este orden. Guarde cada respuesta antes de pasar a la siguiente. El perfil (el paso 1 y lo que se anota en él en los pasos 7 y 8) lo guarda solo el dueño: con el administrador, salte esa parte y dígale que la completa el dueño.

1. **La finca:** nombre, cantón y región climática (Pacífico Norte, Pacífico Central, Pacífico Sur, Valle Central, Zona Norte o Caribe). Guarde con `actualizar_perfil_empresa`.
2. **Zonas:** cada potrero, corral y estabulado con su nombre, hectáreas y pasto si lo sabe. Una por una con `crear_zona`. Pregunte si los días de descanso objetivo son distintos a 30 (lluviosa) y 45 (seca).
3. **Ganado actual:** lo carga la misma persona, aquí en el chat; nunca le diga que lo tiene que hacer otro. Pida la lista como la tenga (foto de la libreta, de las facturas o del Excel, o dictada): arete, tipo, sexo, color, peso y potrero. Si tiene las facturas de compra con precio, use `registrar_compra` (guía "compra-subasta"); si no, `cargar_inventario`, una carga por potrero, con la fecha en que entraron (si no se sabe, hoy). Arme la tabla, marque con «¿?» lo dudoso y registre.
4. **Peso de venta:** a cuántos kilos vende el ganado y si algún tipo se vende a otro peso (novillas, toros…): `configurar_peso_venta`. Con eso el agente calcula cuándo llega cada animal y avisa a las 6 a. m.
5. **Insumos:** qué usa (pacas, coquito, concentrado, miel…), cuánto tiene y a cuánto lo compró: `registrar_entrada_insumo`.
6. **Receta del mixer:** cuánto de cada insumo se da por día en el estabulado: `cambiar_receta_mixer`.
7. **Empleados:** quiénes son y su puesto (la planilla llega en otra etapa: solo anótelos en el perfil).
8. **Subastas:** dónde compra y vende normalmente; anótelo en el perfil.

Al final, resuma en una tabla lo que quedó y diga qué falta. El texto del perfil es lo que el agente leerá en cada conversación: escríbalo claro y corto.
