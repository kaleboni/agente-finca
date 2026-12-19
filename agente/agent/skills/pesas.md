---
description: Registrar una pesa (kilos por arete), leer la ganancia de peso por día y estimar cuándo llegan al peso de venta.
---
- La pesa se hace por zona cada 15 días más o menos; el recordatorio avisa cuando toca.
- Pida la fecha, la zona y la lista de arete y kilos. Acepte la lista como venga (una línea por animal, o una foto de la libreta si ya está transcrita).
- Registre con `registrar_pesa`. La respuesta trae, por animal, la diferencia con la pesa anterior y los kilos por día.
- Señale los animales que bajaron de peso o que ganan mucho menos que el resto (por ejemplo, menos de la mitad del promedio de la pesa): pueden estar enfermos.
- Referencia del campo: en potrero con suplemento lo normal ronda **1 kg al día**, pero depende de la dieta, la raza, la genética y la conversión de cada animal (en 41 días, dos vacas de un mismo lote ganaron 500 y 850 g al día). Una dieta cara tiene que verse en el engorde.
- A un animal recién comprado se le da **un mes** antes de juzgarlo: el primer mes cuesta ver el cambio. Los avisos ya respetan eso (engorde bajo es menos de medio kilo al día pasado el mes).
- Si no hay pesas recientes, dígalo: sin pesar no se sabe cuáles engordan. Si la romana no se está usando, recomiende pesar al menos al mes de entrar y antes de vender.
- Para ver cómo van las pesas por zona, use `resumen_pesas`; para un animal, `historial_animal`.
- "¿Cuándo llegan al peso?", "¿cuándo vendo?": `pronostico_venta` (por zona o por aretes) estima el ritmo de cada animal con sus últimas pesas y el día en que llega al peso de venta. Con pocas pesas o con la última de hace más de 45 días marca la confianza baja: dígalo y recomiende pesar. A un animal que no engorda no le da fecha: hay que revisarlo.

- Los aretes son los de SENASA (00-158-9413). En la manga la gente suele decir solo el final ("el 9413"): sirve si solo un animal en finca termina así; si hay varios, la herramienta lo dice y hay que pedir el arete completo.
