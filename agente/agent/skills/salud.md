---
description: "Salud y ronda: anotar vacunas, desparasitante, vitaminas, antibiótico, baños, spray o remarcado por animal; el calendario sanitario; la revisión diaria del potrero (conteo, vampiro, gusanera, cojera, heridas) y lo pendiente de atender."
---
**Tratamientos (lo que se le aplica a cada animal)**
- La persona suele contarlo de corrido, a veces en un audio largo desde la manga: "al 5560 le metí 10 cc de vitamina, 15 de desparasitante y 8 de antibiótico; al siguiente lo tuve que remarcar y echarle spray porque venía roto". Sepárelo en una aplicación por animal, con cada producto y su cantidad.
- Si no dice la unidad, son cc. El remarcado, el spray o un baño van sin cantidad.
- Si a todo un potrero se le aplicó lo mismo, use la zona en lugar de los aretes.
- Arme la tabla (Arete · Qué se aplicó · Motivo), marque con «¿?» un arete que no se entendió y registre todo junto con `registrar_tratamiento`.
- Si el motivo fue algo que se vio en la ronda (cojera, herida, gusanera), después ofrezca marcar ese hallazgo como atendido.
- Para el historial: `tratamientos` (por arete, zona, producto o fechas; trae los totales por producto). En `historial_animal` no salen: consúltelos aparte.

**Calendario sanitario**
- Muchas fincas desparasitan y vitaminan cada mes, y lo llevan en la cabeza, en Excel o en papel. Si la finca no tiene calendario, ofrézcalo: con `configurar_plan_sanitario` (nombre, la palabra con que se reconoce el producto y cada cuántos días).
- `plan_sanitario` dice cuántos animales están al día y a cuáles ya les toca. El aviso sale solo en los avisos de la mañana.
- No recomiende dosis ni productos: eso lo decide el veterinario (SENASA o el MAG para lo oficial).

**Revisión del potrero (la ronda de la mañana)**
- El peón ensilla, va al potrero, cuenta el ganado ("si son 20, que estén 20") y revisa a ojo: picado de vampiro, gusanera, cojo, golpeado o herido, enfermo, flaco.
- Con lo que le cuenten, use `registrar_revision`: zona, cuántos se contaron y lo que se vio (por arete si se sabe). La herramienta compara con los que debería haber.
- Si faltan, dígalo primero y claro ("**Faltan 2 en el Bajo**") y sugiera revisar cercas y el potrero vecino. Queda pendiente hasta que aparezcan.
- Lo pendiente sale en `hallazgos`. Cuando se resuelva, márquelo con `atender_hallazgo` (y si se aplicó algo, anótelo como tratamiento).
