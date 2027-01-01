# Sistema de diseño de la app

Todo vive en `app/src/estilos.css`. Las medidas están arriba, en `:root`; después vienen las piezas que se repiten y,
por último, lo propio de cada pantalla. **Una medida suelta (`0.55rem`, `13px`) es un error:** use la variable que
corresponde o, si de verdad falta una, agréguela aquí y allá.

Las reglas salen de dos libros. De Norman, *La psicología de los objetos cotidianos*: que se vea qué se puede tocar, qué
pasó y qué falta. De Krug, *No me hagas pensar*: lo que hace lo mismo se ve igual, y en cada pantalla se nota cuál es el
paso principal.

## Color

Los blancos, los grises y el casi negro llevan una gota del verde de la finca (`--fondo`, `--papel`, `--tinta`, `--suave`,
`--linea`). El verde, el dorado y el rojo quieren decir lo de siempre (vea «Qué color lleva un aviso»).

**Lo lleno** (`--lleno`, con letra `--sobre-lleno`) es el botón principal, lo elegido y la burbuja de la persona: verde hondo
con letra blanca, igual de día y de noche. `--pasto` es el verde de la letra y los íconos, que en oscuro se aclara para leerse.

## Profundidad

| Variable | Para qué |
| --- | --- |
| `--aro` + `--sombra` | Lo que descansa sobre el fondo: tarjetas y listas |
| `--flota` | Lo que flota encima: la barra de abajo, la cabeza, el cuadro de escribir, las hojas |

**Vidrio** (`.vidrio`) solo en lo que flota: la barra de pestañas, la cabeza del chat, el cuadro de escribir y los botones
redondos sobre el mapa. Nunca en una tarjeta, una lista ni nada que se lee. Si el teléfono no lo dibuja, o la persona pidió
menos transparencia, sale en color entero.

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

La línea entre filas empieza donde empieza el texto (`--sangria`), no debajo del ícono.

Una superficie (lista, tarjeta, hoja) no lleva línea: se distingue por su color. La excepción es papel sobre papel.

## Radios

| Variable | Mide | Para qué |
| --- | --- | --- |
| `--radio-minimo` | 4 | Muestras de color, código, la punta de la burbuja |
| `--radio-chico` | 12 | Cuadritos de ícono |
| `--radio-medio` | 14 | Campos y avisos |
| `--radio-grande` | 22 | Tarjetas, listas y menús |
| `--radio-hoja` | 30 | Lo que sube desde abajo y la hoja del inicio |
| `--radio-pastilla` | 999 | Botones, pastillas y barras |

## Altos de lo que se toca

| Variable | Mide | Para qué |
| --- | --- | --- |
| `--alto-toque` | 44 | Lo mínimo para el dedo: íconos, pastillas, enlaces |
| `--alto-control` | 52 | Botones y campos: quedan parejos uno al lado del otro |
| `--alto-fila` | 60 | Filas de una lista |
| `--alto-tecla` | 64 | El teclado de la manga, con guantes |

## Piezas

- **Lista** (`.grupo`, `.lista-docs`, `.sugerencias`, `.mapa-lista`, `.menu-adjuntar`): una
  superficie con filas y un separador entre ellas.
- **Fila** (`.fila-doc`, `.fila-finca`, `.opcion-menu`, `.sugerencia`, `.mapa-fila`): se toca entera, 60 de alto. El ícono en su cuadrito
  (`.icono-doc`), el nombre y el dato en `.fila-texto`, y la flecha si abre algo. El nombre ocupa hasta dos renglones.
- **Tarjeta** (`.confirmacion`): 16 de relleno, radio grande y sombra.
- **Tarjeta de confirmar** (`.confirmacion`): la misma en el chat y al anotar en el campo, porque es la misma decisión. Arriba
  qué es y a quién («Tratamiento a D09») con su pastilla «Sin guardar»; después un renglón por dato (`.linea`); lo que tiene
  consecuencia (el retiro) en dorado; y de último «Guardar» lleno y «Corregir» en letra. **Todo dato que se va a guardar se
  ve:** si llega uno que la tarjeta no conoce, sale en la tabla de siempre.
- **Pastilla** (`Pastilla`): el estado en una o dos palabras. Verde, bien; dorada, falta algo; roja, falló o se borra; gris,
  solo informa.
- **Grupo de campos** (`.grupo-campos` con `.campito`): una superficie con el nombre a la izquierda y lo que se llena a la
  derecha; para un correo o una clave, el nombre va arriba (`.campo-alto`), y si el
  nombre es largo, también (`entero`). El contorno de «aquí se escribe» lo lleva el grupo entero.
- **Barra de acción** (`.barra-accion`): el paso que sigue, fijo abajo, con lo que falta dicho encima.
- **Pantalla entera** (`.capa-pesa`, `.capa-entera`): un trabajo de principio a fin tapa la barra de pestañas y trae su
  botón redondo de volver o cerrar.
- **Esqueleto** (`Esqueleto`): mientras baja una lista se ve su forma. El texto de qué se busca queda para quien no ve.
- **Aviso** (`.nota`, `.aviso-*`, `.mapa-instruccion`, `.mapa-estado`): un recuadro de 12 de relleno.
- **Franja** (`.avisos-manga`, `.aviso-pendiente`, `.consumo`): un aviso fijo debajo de la cabeza o encima del cuadro de
  escribir. Flota como ellos.
- **Inicio** (`.casa`, `.portada`, `.sobre`): el potrero va de orilla a orilla debajo de la cabeza y lo de hoy en una hoja
  encima: primero lo que la finca no aceptó o falta mandar, después el primer aviso sin leer y de último las sugerencias.
- **Entrada** (`.pantalla-entrada`): entrar y elegir finca. El potrero arriba y, en una hoja, lo único que hay que hacer. Al
  equivocarse, el grupo entero se pone en rojo y se quita apenas la persona corrige.
- **Firma** (`.firma`): quién habla, una vez arriba de la respuesta del agente. El texto, las tablas y las tarjetas usan todo el
  ancho.
- **Recibo** (`Recibo`): lo que ya quedó en la finca, donde estaba la tarjeta. Sale solo si la persona tocó el botón y el
  servidor contestó bien; si no se sabe, no se dice. Mientras tanto la tarjeta se queda en «Guardando…», sin botones, y
  después se encoge hasta ser el recibo (`TarjetaYRecibo`).
- **Segmentos** (`.segmentos`, `.opciones-modo`): una de varias listas o maneras. Se ven todas a la vez.
  En `.opciones-modo`, que decide qué se anota, la escogida lleva además el visto (`listo`) y un borde verde. La otra
  guarda el ancho del visto: al escoger no se mueve nada.
- **Por fecha** (`agrupar`, `cuando` en `fechas.ts`): los documentos por mes; los avisos en Hoy y Antes; las conversaciones en
  Hoy, Esta semana y Antes. Lo de hoy dice la hora, lo de ayer «Ayer» y lo demás el día; el año, solo si no es este.
- **Buscar** (`.busca`): la palabra y el tipo en una sola barra. El filtro puesto sale debajo, con su equis.
- **Sin nada** (`Nada`): un dibujo, qué va ahí y cómo llega, y el botón del paso que sigue. Si falló, el dibujo es la alerta en
  rojo y el botón, «Intentar de nuevo». Nunca un renglón gris solo.
- **Factura** (`.factura-xml`): como un recibo, con de quién, el total en grande, su estado y las líneas.
- **Herramientas** (`.herramientas`): lo que se hace con un archivo, cada una en su círculo con la palabra debajo.
  Borrar no va ahí: va aparte, al final.
- **Volver a una lista** es volver a la misma fila. El archivo abre arriba y la lista queda donde iba.
- **Respuesta del agente** (`.respuesta`): en la computadora el renglón para cerca de 65 letras. Las tarjetas y las tablas usan
  todo el ancho.
- **Lo de una vez al año** (corregir o borrar el dibujo de un potrero) va detrás de un botón, no al lado de lo de todos los días.
- **Escala del verde** (`.escala`): los cinco colores del mapa, del mismo ancho y con su nombre. El punto es hoy y la rayita, el
  promedio del potrero.
- **Tabla**: los números a la derecha y las palabras a la izquierda (lo decide `numerosALaDerecha` en `Mensaje.tsx`).
- **Barra de pestañas** (`.barra-pestanas`): una pastilla que flota abajo. El agente va siempre en el centro con el logo de la
  app: Anotar, Manga, **Agente**, Documentos y Avisos; el peón y el contador tienen Documentos, **Agente** y Avisos, y la
  pastilla se encoge a lo suyo. Lo que corre por debajo deja libre `--alto-pestanas` al final.
- **Hoja de acciones** (`HojaAcciones`): una pregunta antes de borrar o una lista corta para elegir. Sale encima de la
  pantalla, con «Cancelar» aparte. Nunca al final de la página: ahí queda fuera de la vista y parece que no pasó nada.
- **Cabeza de pantalla** (`.catalogo-cabeza`): el título y su botón. Si no caben juntos, el botón sube a su propio renglón.

### Que quepa

En un teléfono de 360 y con la letra grande, nada se corta ni se esconde a un lado: lo que no cabe baja de renglón. La pista
de un campo va en un solo renglón, así que es corta.

- **La unidad de una dosis se ve siempre.** Si no cabe al lado de «Cantidad», los dos bajan a su propio renglón (`.campito-doble`).
- **En la manga, el teclado y «Anotar» no se mueven.** Lo que cede es lo del medio (`.pesa-cuerpo`). `.capa-pesa` se mide a sí
  misma (`@container pesa`, en rem, así que la letra grande también cuenta) y achica los kilos y el aire. Lo general («Seguimos
  con la pesa…», «ya no está en…») se dice entre un animal y el otro; con un arete o unos kilos puestos,
  el lugar es para eso.
- **Una tarjeta por confirmar que no cabe se abre por su título**, que dice a qué animal es. Después no se mueve sola.
- **Lo que trae otra librería se queda adentro.** Las capas de Leaflet van de 200 a 1000 y su CSS se carga después que el nuestro:
  `.mapa-cuerpo` las aísla, y lo que le ganamos lleva `.mapa .mapa-lienzo` adelante.
- **Al dibujar o corregir un potrero** se quitan el título del mapa y los avisos ya leídos: las esquinas quedan libres.
- **El velo del saludo se mide con la letra**, no con el alto del cielo. **El saludo sobre el cielo** pasa 4,5 a 1 en el renglón chico y 3 a 1 en el grande, a las cuatro horas del día.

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

## Movimiento

Se mueve solo lo que cambió, para que se entienda qué pasó. Con guantes y al sol, un adorno estorba.

| Qué | Cuánto | Cuándo |
| --- | --- | --- |
| La tarjeta se encoge hasta ser su recibo | 280 ms | Cuando la finca contesta que quedó, nunca antes |
| El visto del recibo se dibuja y late una vez | Medio segundo | Con lo anterior. Un recibo que ya estaba sale quieto |
| La última pesa se marca | 150 ms | Al anotar. No detiene al animal que sigue |
| Micrófono, detener y mandar se desvanecen entre ellos | 150 ms | Al cambiar. El botón responde de una vez |
| Una hoja baja al cerrarse | 230 ms (sube en 350) | Igual con «Listo», tocando afuera, con Escape o arrastrándola |

- **Lo que se usa seguido se mueve menos:** el teclado de la manga y las pestañas contestan sin animación.
- **Nada espera la señal si ya está en el teléfono.** Se muestra lo guardado y se pone al día por detrás. Lo que llega tarde no
  borra lo escrito, no cambia lo elegido y no corre las filas: lo nuevo va al final.
- **Nada espera a que una hoja termine de bajar.** Se cierra de una vez; lo que baja es una copia que no se puede tocar.
- Si el teléfono pide menos movimiento, todo sale quieto. Una animación con espera va dentro de
  `@media (prefers-reduced-motion: no-preference)`, porque la regla general quita la duración pero no la espera.

## Botones

- Un solo botón lleno por pantalla o tarjeta: el paso que sigue. Los demás son `secundario`, o `texto` si van debajo de él.
- Uno debajo del otro, el principal va arriba. En una fila, a la derecha, y el de volver o cancelar a la izquierda.
- El botón de borrar dice qué se borra: «Borrar gasto».
- Botar o borrar no va en la misma fila que lo de todos los días: va en su propio renglón y de último («No guardar» en la
  tarjeta, «Borrar documento» en un archivo).
- `peligro` es letra roja sobre gris. `peligro-lleno` se usa solo en el último paso de borrar.
- La letra encima de un color lleno sale de `--sobre-lleno` (verde), `--sobre-sabana` (dorado) o `--sobre-rojo` (rojo): en oscuro
  el dorado y el rojo son claros y piden letra oscura.
- La letra se lee a 4,5 a 1 o más sobre su fondo, también sobre el gris de los botones (`--relleno`).

## Letra

Ocho tamaños, los mismos de iOS. Van en rem, para que crezcan con la letra que la persona eligió en el teléfono. La letra es
la del teléfono (SF Pro en el iPhone), también en los títulos: no se baja nada, que en la finca la señal es poca.

| Variable | Puntos | Para qué |
| --- | --- | --- |
| `--t-pantalla` | 34 | El título de una pantalla |
| `--t-titulo` | 28 | El saludo del inicio, el título de la entrada y las teclas de la manga |
| `--t-saludo` | 22 | El título de una tarjeta de confirmar |
| `--t-campo` | 20 | Lo que se llena en el campo; el encabezado de una sección |
| `--t-cuerpo` | 17 | El texto, los botones y las filas |
| `--t-apoyo` | 15 | Avisos, tablas y etiquetas |
| `--t-chico` | 13 | Fechas y letra chica |
| `--t-pestana` | 11 | Los nombres de las pestañas |

Aparte va `--t-kilos` (92, o lo que quepa), solo para el peso en la manga, que se lee de lejos y al sol.

El título de pantalla y los nombres de las pestañas crecen solo hasta donde caben a lo ancho, como en iOS.

## Íconos

Están dibujados en `app/src/componentes/Iconos.tsx`. Nunca un emoji ni un signo del teclado: cambian de un teléfono a otro.

- **Tres tamaños:** 16 junto a letra chica, 20 en filas y botones con palabra, 24 cuando va solo. La línea mide lo mismo en
  los tres.
- **Cada ícono quiere decir una sola cosa.** Si hace falta otra idea, se dibuja otro.
- La pestaña elegida lleva su ícono con un relleno suave; en lo demás van solo en línea.
- El cuadrito de una fila va en verde suave. Gris si no pide nada, dorado si falta algo, rojo si falló o borra.

| Ícono | Quiere decir |
| --- | --- |
| `cerrar` | Cerrar o quitar de la vista. Nunca borrar |
| `basurero` | Borrar para siempre |
| `nuevo` | Conversación nueva |
| `charla` | Las conversaciones |
| `LogoApp` | El agente en la barra de abajo: el mismo dibujo del ícono de la app |
| `vaca` | Una zona con animales |
| `libreta` / `balanza` | Lo anotado en el campo / las pesas |
| `descargar` | Bajar al teléfono |
| `compartir` | Mandarlo por otra app |
| `buscar` / `filtro` | Buscar por palabra / escoger el tipo |
| `sinsenal` | El teléfono no tiene señal |
| `jeringa` | Tratamiento |
| `mover` | Movimiento: de un corral a otro. No lleva puerta, que eso es `salir` |
| `baja` | Muerte: una lápida. No lleva la cara de la vaca, que eso es una zona con animales |
| `nota` | Nota |
| `cambiar` | Cambiar de finca |
| `hoja` | Potreros |
| `foto`, `pdf`, `factura`, `tabla` | La clase de un archivo (la escoge `iconoDeArchivo`) |
| `carpeta` | Documentos y la carpeta del mes |

El ícono de la app en el teléfono es la vaca, en el mismo verde de la app (`--pasto`). `LogoApp` es ese mismo dibujo, y una
prueba revisa que no se separen.

## La prueba que lo cuida

`app/test/sistema-de-diseno.test.ts` falla si aparece un tamaño de letra, un radio o un espacio en rem escrito a mano en
`estilos.css`, o si un color de letra no se lee sobre su fondo, en claro o en oscuro.
