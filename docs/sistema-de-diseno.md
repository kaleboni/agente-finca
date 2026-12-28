# Sistema de diseño de la app

Todo vive en `app/src/estilos.css`. Las medidas están arriba, en `:root`; después vienen las piezas que se repiten y,
por último, lo propio de cada pantalla. **Una medida suelta (`0.55rem`, `13px`) es un error:** use la variable que
corresponde o, si de verdad falta una, agréguela aquí y allá.

Las reglas salen de dos libros. De Norman, *La psicología de los objetos cotidianos*: que se vea qué se puede tocar, qué
pasó y qué falta. De Krug, *No me hagas pensar*: lo que hace lo mismo se ve igual, y en cada pantalla se nota cuál es el
paso principal.

## Espacio

Pasos de 4, en px. No van en rem a propósito: cuando la persona agranda la letra del teléfono crece el texto, no el aire,
y así cabe más.

| Variable | Mide | Para qué |
| --- | --- | --- |
| `--esp-1` | 4 | Una etiqueta y su campo, un nombre y su dato |
| `--esp-2` | 8 | Piezas del mismo grupo: botones de una fila, renglones de una tarjeta |
| `--esp-3` | 12 | Relleno de avisos, campos y filas (arriba y abajo) |
| `--esp-4` | 16 | Relleno de tarjetas; entre un campo y el siguiente |
| `--esp-5` | 20 | Entre un turno del chat y el otro |
| `--esp-6` | 24 | Entre secciones |
| `--esp-8` | 32 | El aire al final de una pantalla |
| `--orilla` | 16 | La orilla izquierda y derecha de toda pantalla |

- Adentro de un grupo se separa menos que entre grupos. Si dos espacios vecinos miden igual, no se sabe qué va con qué.
- **Una pieza no trae margen de afuera.** El espacio lo pone quien la contiene, con `gap`. Por eso `.boton` y `label` no
  tienen margen.
- Si un botón de ícono queda en la orilla, el contenedor resta el aire que el botón ya trae.

## Bordes

Cada línea dice una sola cosa.

| Variable | Es | Dice |
| --- | --- | --- |
| `--contorno-control` | 1 px, gris de 3 a 1 | Aquí se escribe o se elige |
| `--contorno` | 1 px, gris suave | Una tabla, o un grupo de campos |
| `--separador` | 0,5 px, gris suave | Otra fila de la misma lista |
| `--marcado` | 2 px, verde | Esta es la pestaña elegida |
| `--franja` | 4 px, de color, a la izquierda | Espera una decisión (dorado), borra (rojo) o es la fila elegida (verde) |

Una superficie (lista, tarjeta, hoja) no lleva línea: se distingue por su color. La excepción es papel sobre papel, como la
lista de fincas dentro de su tarjeta.

## Radios

| Variable | Mide | Para qué |
| --- | --- | --- |
| `--radio-minimo` | 4 | Muestras de color, código, la punta de la burbuja |
| `--radio-chico` | 8 | Cuadritos de ícono |
| `--radio-medio` | 12 | Botones, campos, avisos y listas |
| `--radio-grande` | 16 | Tarjetas, hojas, menús y el paisaje |
| `--radio-pastilla` | 999 | Pastillas y barras de avance |

## Altos de lo que se toca

| Variable | Mide | Para qué |
| --- | --- | --- |
| `--alto-toque` | 44 | Lo mínimo para el dedo: íconos, pastillas, enlaces |
| `--alto-control` | 52 | Botones y campos: quedan parejos uno al lado del otro |
| `--alto-fila` | 56 | Filas de una lista |
| `--alto-tecla` | 64 | El teclado de la manga, con guantes |

## Piezas

- **Lista** (`.grupo`, `.lista-docs`, `.lista-fincas`, `.sugerencias`, `.mapa-lista`, `.menu-adjuntar`): una
  superficie con filas y un separador entre ellas.
- **Fila** (`.fila-doc`, `.fila-finca`, `.fila-aviso`, `.opcion-menu`, `.sugerencia`, `.mapa-fila`): se toca entera, 56 de alto.
- **Tarjeta** (`.tarjeta`, `.confirmacion`, `.confirmacion-campo`, `.mapa-tarjeta`): 16 de relleno, radio grande y sombra.
  Confirmar se ve igual en el chat y al anotar en el campo, porque es lo mismo.
- **Aviso** (`.nota`, `.aviso-*`, `.fallo-turno`, `.mapa-instruccion`, `.mapa-estado`): un recuadro de 12 de relleno.
- **Franja** (`.avisos-manga`, `.aviso-pendiente`, `.consumo`): un aviso de lado a lado.
- **Hoja de acciones** (`HojaAcciones`): una pregunta antes de borrar o una lista corta para elegir. Sale encima de la
  pantalla, con «Cancelar» aparte. Nunca al final de la página: ahí queda fuera de la vista y parece que no pasó nada.
- **Cabeza de pantalla** (`.catalogo-cabeza`): el título y su botón. Si no caben juntos, el botón sube a su propio renglón.

### Que quepa

En un teléfono de 360 y con la letra grande, nada se corta ni se esconde a un lado: lo que no cabe baja de renglón. La pista
de un campo va en un solo renglón, así que es corta.

Estas piezas se definen con `:where(...)`, que no pesa: cualquier clase propia de una pantalla les gana.

### Qué color lleva un aviso

| Color | Quiere decir |
| --- | --- |
| Verde (`--brote`) | Información, o ya quedó guardado |
| Dorado (`--sabana-suave`) | Todavía falta algo: sin guardar, sin señal, en retiro |
| Rojo (`--rojo-suave`) | Falló, la finca no lo aceptó o se va a borrar |

El color sigue el estado de verdad, y las palabras también. Lo anotado sin señal va en dorado mientras espera, en verde
cuando llega a la finca y en rojo si la finca no lo acepta. Un aviso de «se manda cuando haya señal» lleva la clave de su
registro (`AvisoCampo.espera`) y se quita solo cuando ese registro ya no está por mandarse.

## Botones

- Un solo botón lleno por pantalla o tarjeta: el paso que sigue. Los demás son `secundario`.
- En una fila de botones, el principal va a la derecha y el de volver o cancelar a la izquierda.
- `peligro` es letra roja sobre gris. `peligro-lleno` se usa solo en el último paso de borrar.
- La letra encima de un color lleno sale de `--papel` (verde), `--sobre-sabana` (dorado) o `--sobre-rojo` (rojo): en oscuro
  esos colores son claros y piden letra oscura.
- La letra se lee a 4,5 a 1 o más sobre su fondo, también sobre el gris de los botones (`--relleno`).

## Letra

Ocho tamaños, los mismos de iOS. Van en rem, para que crezcan con la letra que la persona eligió en el teléfono. La letra es
la del teléfono (SF Pro en el iPhone), también en los títulos: no se baja nada, que en la finca la señal es poca.

| Variable | Puntos | Para qué |
| --- | --- | --- |
| `--t-pantalla` | 34 | El título de una pantalla |
| `--t-titulo` | 28 | El título de una tarjeta, el arete y las teclas de la manga |
| `--t-saludo` | 22 | El saludo |
| `--t-campo` | 20 | Lo que se llena en el campo; el encabezado de una sección |
| `--t-cuerpo` | 17 | El texto, los botones y las filas |
| `--t-apoyo` | 15 | Avisos, tablas y etiquetas |
| `--t-chico` | 13 | Fechas y letra chica |
| `--t-pestana` | 11 | Los nombres de las pestañas |

Aparte va `--t-kilos` (56), solo para el peso en la manga, que se lee de lejos.

El título de pantalla y los nombres de las pestañas crecen solo hasta donde caben a lo ancho, como en iOS.

## Íconos

Están dibujados en `app/src/componentes/Iconos.tsx`. Nunca un emoji ni un signo del teclado: cambian de un teléfono a otro.

- **Tres tamaños:** 16 junto a letra chica, 20 en filas y botones con palabra, 24 cuando va solo. La línea mide lo mismo en
  los tres.
- **Cada ícono quiere decir una sola cosa.** Si hace falta otra idea, se dibuja otro.

| Ícono | Quiere decir |
| --- | --- |
| `cerrar` | Cerrar o quitar de la vista. Nunca borrar |
| `basurero` | Borrar para siempre |
| `nuevo` | Conversación nueva |
| `charla` | El agente y sus conversaciones |
| `libreta` / `balanza` | Lo anotado en el campo / las pesas |
| `jeringa` | Tratamiento |
| `mover` | Movimiento: de un corral a otro. No lleva puerta, que eso es `salir` |
| `baja` | Muerte: una lápida. No lleva la cara de la vaca, que eso es una zona con animales |
| `nota` | Nota |
| `cambiar` | Cambiar de finca |
| `hoja` | Potreros |
| `foto`, `pdf`, `factura`, `tabla` | La clase de un archivo (la escoge `iconoDeArchivo`) |
| `carpeta` | Documentos y la carpeta del mes |

El ícono de la app en el teléfono es la vaca, en el mismo verde de la app (`--pasto`).

## La prueba que lo cuida

`app/test/sistema-de-diseno.test.ts` falla si aparece un tamaño de letra, un radio o un espacio en rem escrito a mano en
`estilos.css`, o si un color de letra no se lee sobre su fondo, en claro o en oscuro.
