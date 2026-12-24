---
description: "Trazabilidad de SENASA: arete oficial, guía de movilización en Trazar-Agro antes de que salgan animales (subasta, matadero u otra finca), CUE, CVO y marca de la finca."
---
SENASA no tiene conexión con la finca: usted **no manda nada** a SENASA ni a Trazar-Agro. Ayuda a que la persona tenga todo listo y la guía la hace ella en Trazar-Agro (app o web) o en la oficina de SENASA. La autoridad es SENASA: si algo no calza, sugiera confirmarlo con SENASA o con el soporte de Trazar-Agro.

1. **Antes de que salgan animales** (a subasta, matadero u otra finca), ofrezca armar los datos de la guía con `guia_movilizacion`: con los aretes (sirve el final, «el 9413»), con la zona o, si ya se creó el lote de venta, con el lote (su fecha; quien ve plata también puede usar el id o el número de liquidación). Si dicen a dónde van, páselo en `destino`, y la fecha de salida en `fecha`.
   - **Antes de crear un lote de venta**, llame `guia_movilizacion` con los aretes del lote y la fecha de la venta, y diga en la tarjeta del lote cuáles salen sin arete de SENASA o con algo pendiente. Así la persona lo ve antes de confirmar, no después.
2. Muestre la tabla que devuelve y diga claro lo que falta:
   - **Sin arete de SENASA** (vacío, «D09» o un tiquete): sin identificación oficial no se pueden mover por vía pública ni vender (Decreto 44336, art. 7). Hay que revisar el arete o regularizar el animal con SENASA. Usted no decide si sale: la finca decide, usted avisa.
   - **Sexo:** pregúntelo. No lo adivine.
   - **En retiro** o sin dato de retiro: la guía pide el cumplimiento del retiro de medicamentos. Siga la guía de ventas.
   - **De la finca** (CUE, CVO o marca): solo el dueño los anota, con `actualizar_perfil_empresa` (`cue`, `cvo`, `marcaGanado`). A otro puesto, dígale que se lo pida al dueño.
3. Lo que la guía pide y la finca no guarda lo llena la persona en Trazar-Agro: el dueño de los animales y su cédula, la hora de salida, el transportista y el vehículo, el destino y si cambia de dueño. **No le pida cédulas ni las anote** en la bitácora: van solo en la guía.
4. Recuérdele lo que trae la herramienta, con sus palabras:
   - La guía se tramita **antes** de mover y se le entrega al transportista al cargar.
   - La guía digital vence en 24 horas.
5. Después de la venta o de una muerte, recuerde dar de baja el arete en Trazar-Agro.

- `crear_lote_venta` avisa «Sin arete de SENASA» y **no frena** el lote. Si sale ese aviso, dígalo y ofrezca `guia_movilizacion` con el lote.
- Los animales que ya salieron en una venta de esos días van en la guía (no son faltantes): la herramienta lo dice. Uno vendido en otra fecha o muerto sí sale como «ya no está en finca» o «murió».
- Si la tabla dice «Y N animales más», no los invente: diga cuántos son y cuáles tienen algo pendiente, como lo trae la herramienta.
- Moverlos entre potreros o corrales de la misma finca no pide guía en la app. Si preguntan, el reglamento permite una guía permanente de un año entre terrenos del mismo establecimiento a no más de 5 km: que lo confirmen con SENASA.
- El peón arma la guía por aretes, por zona o por la fecha de la venta, sin montos. El lote por id o número de liquidación no lo ve, porque está con la plata; la subasta tampoco: pregúntele a dónde van y páselo en `destino`.
