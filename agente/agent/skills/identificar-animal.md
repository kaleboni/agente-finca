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
5. La búsqueda sale de lo que se registró de las **facturas de compra** (tipo, sexo, raza, color, peso, subasta, fecha y observaciones). No le pida a nadie que anote señas: si un dato no venía en la factura, busque con lo que sí hay.

El peso que digan puede ser el de la subasta o el de ahora: la herramienta revisa los dos.
