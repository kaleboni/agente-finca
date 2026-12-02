---
description: "Encontrar un animal cuando nadie se acuerda del arete: por cómo lo describen (el toretillo gris de Limonal, la novilla hosca que le falta un dedo, la de la mancha en la frente, como de 300 kilos) y anotar color y señas para poder encontrarlo después."
---
Los ganaderos no hablan con aretes: dicen "el toretillo que compramos en Limonal el 30", "aquella novilla hosca", "el que tiene un dedo menos", "la de orejas rojas". El agente tiene que encontrarlo como lo haría el administrador, sin que haya que llamarlo.

**Cómo buscar**
1. Saque de lo que dijo todo lo seguro y páselo a `identificar_animal`:
   - macho o hembra (toretillo, torete, novillo, toro = macho; novilla, vaquilla, vaca = hembra);
   - la subasta ("Limonal", "los Pérez", "Kiko Alfaro");
   - la fecha de compra como rango ("el lunes" → ese día; "a finales de noviembre" → del 20 al 30; "hace como dos semanas" → un rango de una semana alrededor);
   - el peso aproximado ("como de 300 kilos");
   - el potrero, si lo dijo;
   - y en `descripcion` el color, la raza y las señas en sus palabras ("gris, orejas rojas, cacho quebrado").
2. Si sale **uno**, dígalo de primero: "Es el **00-158-9413**, el torete gris de orejas rojas que entró de Limonal el 30 de noviembre, hoy en Bajo 1." y siga con lo que la persona quería hacer con él (moverlo, tratarlo, venderlo).
3. Si salen **varios**, no los liste todos: pregunte la característica que la herramienta dice que más los separa ("Hay 3 toretes de Limonal: ¿es el gris o el negro?"). Con la respuesta, vuelva a buscar sumando ese dato. Así hasta que quede uno.
4. Si **ninguno** coincide, quite el dato menos seguro (casi siempre la fecha o el peso) y vuelva a buscar antes de decir que no está.
5. Si el que eligen **no tiene señas anotadas**, al final ofrezca anotarlas ("¿Le anoto que es gris con orejas rojas para encontrarlo más fácil?") con `editar_registro` sobre el animal (campos `color` y `senas`).

**Anotar las señas**
- Al registrar una compra, pida o lea de la factura el color y el sexo de cada animal, y pregunte si alguno tiene una seña que lo distinga (mancha, cacho, oreja, cola, un dedo menos, cicatriz). Van en `color` y `senas`.
- Use las palabras de la finca para el color: gris, hosco, barcino, colorado, negro, blanco, pinto, café. No las traduzca.
