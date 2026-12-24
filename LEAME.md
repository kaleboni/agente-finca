# Agente de la finca

Un chat donde el dueño, el administrador, el contador y los peones de una finca ganadera de engorde le hablan a un
agente que lleva el ganado, los potreros, el estabulado, los insumos, los gastos y las ventas. Cada quien ve solo lo
de su puesto; el peón nunca ve plata.

| Carpeta | Qué es |
| --- | --- |
| `mcp/` | El servidor de la finca: base de datos, cálculos, permisos y herramientas MCP. Lo único que toca la base. |
| `agente/` | El agente (eve + Claude): instrucciones, guías de Costa Rica, conexión al MCP como cada usuario, consumo de IA y recordatorios programados. |
| `app/` | La app web (React, instalable en el teléfono): entrar, elegir finca, chat con tarjetas de confirmación, avisos y consumo de IA. |
| `supabase/migrations/` | Tablas y permisos por puesto (RLS). Sirven igual en desarrollo y en Supabase. |
| `docs/superpowers/` | Diseño y planes de cada etapa. |

## Probarlo en esta PC

1. **La llave de Anthropic** (lo único que se paga: lo que consume la IA). Abra `agente\.env` con el Bloc de notas
   y péguela después de `ANTHROPIC_API_KEY=`. No la pegue en un chat ni la suba a git.
2. **Arrancar todo:** en esta carpeta, `.\iniciar-dev.ps1`. Crea los secretos que falten, siembra la Finca Demo la
   primera vez y abre tres ventanas: MCP (3100), agente (2000) y app (5173).
3. **Entrar:** abra http://localhost:5173. En desarrollo la clave no se usa; entre con uno de estos correos:

| Correo | Puesto | Qué ve |
| --- | --- | --- |
| `dueno@demo.local` | Dueño | Todo, incluido el consumo de IA |
| `admin@demo.local` | Administrador | Ganado, potreros, insumos, gastos y ventas |
| `contador@demo.local` | Contador | Gastos, precios y ventas |
| `peon@demo.local` | Peón | Ganado, potreros e insumos, sin montos |

Pruebe, por ejemplo: "¿cómo está la finca?", "¿cuántas pacas quedan?", "pasé D09 a Panamá Adentro hoy" (sale una
tarjeta para confirmar antes de guardar) y, como peón, "¿cuánto costó D09?" (no da montos).

## Recordatorios a mano

En la nube corren solos (todos los días a las 6 a. m., el resumen los lunes a las 7 a. m., los precios de subasta los
domingos a las 8 p. m. y el verde de los potreros los lunes y jueves a las 4 a. m.). En desarrollo, con el agente corriendo:

```bash
curl -X POST http://localhost:2000/eve/v1/dev/schedules/recordatorios
curl -X POST http://localhost:2000/eve/v1/dev/schedules/resumen-semanal
curl -X POST http://localhost:2000/eve/v1/dev/schedules/precios-subasta
curl -X POST http://localhost:2000/eve/v1/dev/schedules/ndvi-potreros
```

Los avisos aparecen en la campana de la app. No gastan IA.

## Documentos

- **Adjuntar:** en el chat, 📎 → Cámara o Foto, PDF o XML. Las fotos se reducen en el teléfono antes de subir (1600 px) y el
  agente las ve: lee la factura, arma la tabla, marca lo dudoso y, al confirmar, la deja vinculada al registro.
- **Catálogo (📁):** Documentos, Fotos, Generados y Recibidos. Cada quien ve lo que subió o generó, lo que le mandaron y
  lo vinculado a registros que su puesto puede ver (el peón nunca ve facturas ni montos). Desde el visor: descargar,
  compartir (menú del teléfono, incluye WhatsApp), mandar a otro miembro, usar en el chat o ir a la conversación.
- **Generar:** pídale al agente «el Excel de ventas» (o ingreso, gastos, salidas, defunciones, todo) o «el PDF de la
  compra F-100», «el estado de la finca», «el inventario». Quedan en Generados.
- **Dónde se guardan:** en desarrollo, en `.datos-dev/archivos`; en producción, en Supabase Storage (vea `mcp/LEAME.md`).

## Facturas electrónicas (XML de Hacienda)

El XML de una factura electrónica trae los datos exactos que se le mandaron a Hacienda: no hay que leer una foto ni
transcribir nada.

- **Subir:** por el 📎 del chat (o `POST /api/documentos`). El MCP reconoce el XML por sus bytes y lo lee antes de
  guardarlo: factura, tiquete, nota de crédito y nota de débito, **versiones 4.4 y 4.3**, y la respuesta de Hacienda
  (`MensajeHacienda`). Revisa que la clave (50 dígitos) cuadre con el consecutivo, el tipo y la cédula del emisor: un XML
  alterado no entra. Rechaza los XML con `DOCTYPE` o entidades (bombas de entidades, lectura de archivos del servidor) y
  los que no son de Hacienda. Lo suben el dueño, el administrador y el contador; el peón no.
- **El modelo no ve el XML.** La app lo sube y le manda al agente solo una línea con el documentoId; el agente lo lee
  con `leer_factura_electronica` (LECTURA): emisor, cédula, fecha, líneas con CABYS, cantidad, unidad, precio, descuento e
  impuesto, totales, moneda y tipo de cambio. Avisa si esa factura ya se registró o si hay una entrada anotada a mano con
  el mismo número.
- **Una tarjeta por factura:** `registrar_factura_electronica` (REGISTRO, dueño y administrador) registra todas las líneas
  juntas, o nada: cada una va a **insumo** (entrada de bodega con su costo por unidad), **gasto** (con su categoría y
  reparto general, por zona o por animales) u **omitir**. La tarjeta trae la descripción y el monto de cada línea, y el
  servidor revisa que cuadren con el XML (±₡1). Los montos van **con IVA incluido**; una factura en dólares se pasa a
  colones con el tipo de cambio de la misma factura.
- **Una vez por clave:** la misma factura reenviada por WhatsApp o subida de nuevo no se registra dos veces (clave única
  por finca). `registrar_gasto` y `registrar_entrada_insumo` no aceptan un XML: así no hay dos caminos.
- **Lo aprendido:** cada línea guarda proveedor + CABYS → insumo o categoría (`clasificacion_proveedor`). La próxima
  factura del mismo proveedor llega con la columna «La vez pasada» llena; si es otro proveedor con el mismo CABYS, lo dice.
- **Notas de crédito y débito:** se registran sin líneas. Se busca la factura original por la clave de referencia y se
  resta (o suma) en el gasto (y en su reparto por animal), en el costo de la entrada de bodega o en la compra de ganado
  (repartido entre los animales). Si una nota anula un gasto entero, el gasto se borra. Si la original no está
  registrada, lo dice y no guarda nada.
- **Compras de ganado:** la factura de la subasta se registra con `registrar_compra` y el documentoId del XML; el número
  de factura sale del consecutivo y avisa si el total del XML no cuadra con los animales.
- **Respuesta de Hacienda:** si se sube después de registrar la factura, queda guardada con ella (aceptada o rechazada, con
  el detalle). Si viene antes, se pasa como `respuestaId` al registrar; una factura rechazada no se registra.
- **Borrar:** si con `eliminar_registro` se borra todo lo que salió de una factura, la factura queda libre para
  registrarla otra vez.
- **Catálogo:** el XML se ve con 🧾 y el visor muestra la factura (líneas, total, estado de Hacienda, si ya se registró),
  no el XML crudo. El archivo siempre se **descarga** (`Content-Disposition: attachment`) y con
  `Content-Security-Policy: sandbox`: un XML con un script no puede correr en el dominio de la app.
- **Carpeta del contador:** `pdf_carpeta_mes` trae una sección con las facturas electrónicas del mes y lista sus XML (y la
  respuesta de Hacienda) para bajarlos aparte, junto a los PDF.
- **Tablas:** `facturas_electronicas` (una por clave), `facturas_lineas` (a qué registro fue cada línea) y
  `clasificacion_proveedor`; las tres con RLS (las ve quien ve plata, las escribe quien administra) y auditoría.
- **Prueba de punta a punta:** con el MCP corriendo, `cd agente; node scripts/probar-facturas-xml.mjs`. Sube XML buenos,
  malos y alterados, registra una factura, prueba el duplicado, la respuesta de Hacienda, la segunda factura ya
  clasificada, una nota de crédito y una factura en dólares, y revisa los puestos. No gasta IA.

## Precios de subasta

Cada domingo a las 8 p. m. (antes del resumen del lunes) una tarea **sin IA** trae los precios que publican las subastas
y los guarda en cada finca. Así el valor del ganado y el resumen del lunes no dependen de que alguien anote el precio.

- **Fuente:** «Subastas Ganaderas» (aurora-applnx.com), donde publican 8 subastas: Sancarleña, El Progreso (Barranca,
  Nicoya, Parrita, Limonal y Puriscal), Maleco y Montecillos (Upala). Se leen solo sus páginas públicas de historial, por
  GET, con una pausa entre cada una y un tope de 40 s. No tiene robots.txt ni términos de uso. No se usa el formulario de
  búsqueda ni la vista «Precios actuales», que a veces viene atrasada. CORFOGA publica un Excel mensual (de FESUGAN, uno
  o dos meses atrasado) que podría ser un segundo adaptador. Los grupos de Facebook no se pueden leer de forma automática.
- **Adaptadores intercambiables:** cada fuente (`mcp/src/precios/`) devuelve fecha, subasta, categoría, rango de peso y
  ₡/kg mínimo, promedio y máximo. Si una página cambia de forma (otras columnas, sin tabla), el adaptador lo dice en vez
  de leer mal.
- **Categorías:** las de la subasta, **sexo × tipo racial** (macho o hembra; cebú, lechero, europeo o búfalo) y **rango
  de peso** (0–100, 101–200, 201–300, 301–400, 401–600, 601–800 y 801–1000 kg), en vez de ternero, novillo o vaca. Un
  animal de la finca cae en la suya por su sexo (o su tipo: Novillo es macho, Vaca hembra) y su raza (Holstein, Jersey o
  Pardo es lechero; Angus, Charolais o Simmental sin sangre cebú es europeo; si no dice, cebú). Si no se sabe el sexo,
  no se le pone precio de subasta. Equinos y ovejas no se guardan.
- **Primera corrida:** trae las últimas 5 semanas. Después, desde una semana antes del último día guardado (por si una
  subasta publicó tarde). Correrla otra vez no duplica nada, y si una subasta corrigió un precio, se actualiza.
- **Si falla:** si una subasta no se pudo leer, al dueño le llega un aviso (uno por semana) que dice cuál y por qué; las
  demás quedan al día. Si falla todo, no se guarda nada, y el aviso dice que se puede seguir con `fijar_precio_mercado`.
- **Consultar:** `precios_subasta` (LECTURA; la ven el dueño, el administrador y el contador; el peón no). Filtra por
  categoría, peso, subasta y fechas (por defecto las últimas 4 semanas). Muestra un resumen por categoría y rango: de
  cada subasta su día más reciente, el promedio, el mínimo, el máximo y cuánto subió o bajó. Con un arete usa el sexo,
  la raza y el último peso del animal, y dice a qué precio se valora hoy.
- **Valor del ganado** (`rentabilidad`, `historial_animal`, el resumen del lunes, los avisos de «en pérdida»): gana el
  precio fijado a mano. Si no hay, el promedio de subasta de su categoría y peso de las últimas 3 semanas (marcado
  «(subasta)»). Si tampoco hay, el de compra.
- **Lote de venta:** `crear_lote_venta` sigue avisando por debajo del precio mínimo (el de no perder) y además avisa
  quién va **por debajo del promedio de subasta** de su categoría y peso.
- **Resumen del lunes:** suma una línea con las categorías y rangos que más hay en la finca: el promedio de la última
  semana y cuánto se movió en las últimas 4.
- **Tabla:** los precios van en `referencias_precio` (la misma de las anotadas a mano), con `origen` = `automatico`, su
  categoría, rango y ₡/kg mínimo y máximo. Solo la tarea los escribe: la base no deja que una persona guarde o cambie uno
  automático. Los automáticos no van a la auditoría (son copia de datos públicos y taparían en `historial_cambios` lo que
  anotó la gente); lo anotado a mano y los borrados sí. `referencias_precio` (la herramienta) sigue mostrando solo las
  anotadas a mano.
- **Cuidados con el sitio:** cada página se lee con tope de 3 MB y 15 s, sin seguir redirecciones. Los nombres de subasta
  y los errores se limpian (solo letras, números y signos comunes) antes de llegar a un aviso o al agente.
- **Prueba de punta a punta:** con el MCP corriendo, `cd agente; node scripts/probar-precios-subasta.mjs`. Corre la
  tarea contra las páginas reales (unas 10–20 consultas), revisa que no duplique, consulta la herramienta y revisa los
  puestos. No gasta IA.

## Mapa de potreros y verde del satélite (NDVI)

En la app, menú → **Mapa de potreros**: cada zona dibujada se pinta según qué tan verde la vio el satélite, con una
leyenda (muy verde, verde, regular, seco o ralo, casi pelado y gris = sin dato por nubes) y la época del año según la
región. El **dueño y el administrador** dibujan y corrigen las orillas tocando las esquinas; los demás solo ven.

- **Fuente de las fotos:** Sentinel-2 L2A (colección `sentinel-2-c1-l2a`) del catálogo STAC público **Earth Search**
  (Element84, en AWS). Sin cuenta, sin llave y sin cuota: se leen solo los pedacitos de las fotos (COG) que caen sobre
  los potreros. Se comparó con Copernicus Data Space (gratis pero con cuenta, OAuth y cuotas mensuales): Earth Search
  es más simple y la misma imagen. El satélite pasa cada 2 a 5 días; los cuadros son de 10 m.
- **Por qué no PostGIS:** las orillas van en `zonas.geometria` (GeoJSON, ya existía) y los cálculos (área, cruces,
  dentro/fuera) son de pocas esquinas y se hacen en `mcp/src/calculos/geometria.ts`. PostGIS hacía cada base de
  pruebas casi 4 veces más lenta (13,5 s contra 3,6 s) sin ganar nada a esta escala. La base revisa la forma
  (`zonas_geometria`: un solo anillo de 4 a 1001 puntos, máximo 60 KB).
- **Dibujos que no sirven:** fuera de Costa Rica, con orillas cruzadas (en forma de 8), con huecos o varias partes,
  menos de 100 m² o más de 5.000 ha. Se rechazan diciendo por qué y que no se guardó nada. El área se mide sobre el
  elipsoide WGS84 (error de ~0,01 %).
- **Tarea `/tareas/ndvi`** (sin IA, lunes y jueves a las 4 a. m., antes de los avisos de las 6): busca las fotos de los
  últimos 45 días con menos de 80 % de nubes sobre los potreros dibujados de cada finca, hasta 8 por corrida y 40 s.
  Por potrero lee el rojo (B04), el infrarrojo cercano (B08) y la **capa de clasificación de escena** (SCL): solo
  cuenta los cuadros de vegetación (4) y suelo (5); nubes, sombras, cirros, agua y nieve quedan fuera. Guarda la fecha,
  el NDVI promedio y el porcentaje de área válida. Si menos de la mitad del potrero se vio, queda **sin dato** (nubes),
  nunca como pasto malo. Si la foto no cubre el potrero, no se guarda nada. Una foto ya leída no se vuelve a leer.
- **Si falla:** si no pudo leer nada y hubo errores (catálogo caído, foto dañada), al dueño le llega un aviso (uno por
  semana). Una foto que falla entre varias se vuelve a intentar sola. Un dibujo que no sirve se avisa aparte («hay que
  corregir el dibujo de…»), porque no se arregla solo. El tope de 40 s cuenta también la búsqueda en el catálogo: una
  finca que no alcanzó queda para la próxima corrida. Las fotos se piden por pedazos y sin seguir redirecciones, solo a
  los servidores de Earth Search.
- **Consultar:** `ndvi_potreros` (LECTURA; todos los puestos) da, por potrero dibujado, el último verde, el día de la
  foto, cuánto se vio y cómo está contra **su propio promedio** de 90 días (hacen falta 4 lecturas). Con una zona trae su
  historia. Trae también la época (seca o lluvias, el momento del año y una explicación según la región).
  `estado_zonas` suma la columna **Verde** y **¿Listo?**: un potrero está listo cuando cumplió su descanso y su verde
  está como de costumbre; si cumplió pero sigue bajo su promedio, todavía no. La guía `potreros` lo explica.
- **Avisos** (con los de la mañana): `ndvi_bajo` cuando un potrero bajó 0,15 o más contra su promedio (foto de hace 12
  días o menos; lo ven dueño, administrador y peón) y `ndvi_finca` (dueño y administrador) cuando la mitad o más de la
  finca bajó 0,10 a la vez: eso es la época, no un potrero, y entonces un potrero solo avisa si bajó 0,15 más que el
  resto.
- **Fondo del mapa:** con `ARCGIS_LLAVE` en `finca-mcp` (llave de ArcGIS Location Platform, solo con permiso de
  mapas base y limitada al sitio de la app) se usan las fotos de Esri (más detalle). Sin ella, `/mapa/fondo` arma una
  foto en color real de Sentinel-2 de la finca (la más clara de los últimos 60 días) para dibujar. Si la finca no tiene
  ubicación ni dibujos, el botón «Mi ubicación» manda el punto del teléfono en el cuerpo del pedido (no en la dirección).
- **Tabla:** `ndvi_zonas` (una fila por potrero y foto). Solo la tarea escribe; se lee por finca (RLS); los borrados
  van a la auditoría, las lecturas no (son datos públicos del satélite).
- **Si se cambia el dibujo:** las lecturas eran de la forma vieja, así que la base las borra sola (disparador
  `zonas_redibujo`; quedan en la auditoría a nombre de quien dibujó) y la próxima corrida vuelve a leer los últimos 45
  días con la forma nueva. La app lo dice al guardar. Guardar el mismo dibujo no borra nada.
- **Prueba de punta a punta:** con el MCP corriendo y la Finca Demo sembrada, `cd agente; node scripts/probar-ndvi.mjs`.
  Dibuja un potrero de prueba en Cañas, revisa los dibujos malos y los puestos, corre la tarea con fotos reales, consulta
  las herramientas y baja la foto de fondo. Se puede correr las veces que sea. No gasta IA.

## Tiempo de retiro

Algunos productos (ivermectina, antibióticos, algunos baños) obligan a esperar días antes de vender el animal para carne.

- **La primera vez** que se anota un producto, el agente pregunta cuántos días de retiro dice la etiqueta (0 si no
  tiene). Lo pregunta antes de mostrar la tarjeta y queda en el catálogo de `medicamentos`, así que no lo vuelve a
  preguntar. Para corregir los días se usa `configurar_medicamento`. Bajar los días solo lo puede hacer el dueño, porque
  adelanta la venta. Lo mismo vale para cambiar la fecha o el producto de un tratamiento que sigue en retiro, o para
  borrarlo. La base también lo frena.
- **Cada tratamiento** guarda esos días y la fecha en que el animal queda libre (`libre_desde`). Si hay varios
  tratamientos, gana la fecha más lejana.
- **Consultar:** `animales_en_retiro` muestra la finca, una zona o unos aretes, y se puede consultar con la fecha de la
  subasta. El retiro también sale en `historial_animal` y `buscar_animales`. El peón lo ve, sin montos.
- **Vender:** `crear_lote_venta` no deja vender un animal en retiro, ni uno con un producto sin dato de retiro, aunque se
  le ponga al lote una fecha de antes del tratamiento. Solo el
  dueño puede venderlo igual, escribiendo el motivo, que queda en el lote y en la auditoría. La base tampoco deja que
  otro puesto ponga ese motivo.
- **Sin atajos:** aunque se escriba directo en la base, alguien que no es el dueño no puede vender un animal en retiro, correr
  la fecha de un lote para que caiga en el retiro, cambiarle el arete o borrar un animal en retiro, borrar un producto del
  catálogo ni quitar el motivo del dueño. Subir los días de un producto vuelve a poner en retiro a los animales que con los
  días nuevos todavía lo estarían.
- **Aretes cortos:** «el 9413» sirve si solo un animal en finca termina así. Si puede ser más de uno (otro en finca, o uno
  vendido con ese mismo arete), el agente pide el arete completo en vez de escoger.
- **Avisos de las 6 a. m.:**
  - Quiénes salen de retiro en los próximos 7 días.
  - Lotes que el dueño mandó con animales en retiro (solo para quien ve plata).
- **Prueba de punta a punta:** `cd agente; node scripts/probar-retiro.mjs [arete] [producto]`.

## Cierre por lote

Cómo salió un lote vendido: kilos ganados, cuánto costó cada kilo, cuánto alimento se comió por kilo y cuánto dejó la
venta. Sale de lo que ya está anotado (pesos de entrada y de venta, mixer, gastos y la liquidación), sin IA y sin tablas
nuevas. Solo para quien ve plata (dueño, administrador y contador).

- **Preguntar:** «¿cómo nos fue con el último lote?» o «el cierre del lote L-1» usa `cierre_lote`. Sin nada toma el lote más
  reciente; también sirve el número de liquidación, la fecha o la subasta (si ese día hay dos lotes y no se dijo cuál, toma el
  último y avisa; por fecha, pregunta cuál). Da un resumen del lote, una tabla por animal (los primeros 15; `detalle` para
  todos o `aretes` para unos; los totales siempre son de todos), la comparación con el promedio de los últimos 5 lotes
  liquidados y lo que falta.
- **Cómo cuenta:**
  - Kilos ganados = peso de venta − peso de partida; por día, ÷ los días desde el peso de partida hasta la venta. El peso de
    partida es el de ingreso (`puntoDePartida`, en `mcp/src/calculos/punto-de-partida.ts`; lo usan también Pronósticos y
    Vender o seguir engordando), salvo:
    - Cargados con `cargar_inventario` (sin compra ni línea de compra): la fecha es la de ingreso a la finca, pero el peso es
      el del día en que se cargaron (`animales.creado_en`, que la base sella y no deja cambiar). Se mide desde ese día. Si se
      cargaron el día de la venta o después, no se mide lo que ganaron (no cuentan en kilos, costo por kilo ni conversión).
    - Migrados de la app vieja (compra «Migrada de la app vieja»): la ficha podía traer el último peso. Si la línea de compra
      da otro peso (`monto ÷ precio_kg`), se usa ese; si no, y el peso es igual a su última pesa, se mide desde esa pesa.
    - Un peso de entrada de menos de 20 kg (un precio por cabeza anotado como 1 kg) no se cree.
  - Los días en finca y la ganancia por día siempre van del ingreso a la venta.
  - Costos en finca = alimento del mixer + su parte de los gastos (`costos_animal`), sin la compra. Costo por kilo ganado =
    costos en finca desde el peso de partida ÷ kilos ganados. A los que no ganaron peso no se les saca.
  - Alimento = su parte (cantidad ÷ cabezas) de lo que salió en la mezcla de cada día que estuvo en el estabulado. Solo
    cuenta lo que va en kilos: las pacas, sacos y litros no tienen peso anotado y se dicen aparte.
  - Conversión = kilos de alimento ÷ kilos ganados. Solo para los que pasaron todos sus días (desde el peso de partida) en
    el estabulado con la mezcla aplicada: el pasto no se pesa, y el alimento de unos días entre todo lo ganado daría una
    conversión mejor de lo real. Al que estuvo en potrero, aunque sea unos días, no se le pone. Pasar de un estabulado a
    otro cuenta como estabulado (la mezcla del mixer es una por día para todos los estabulados).
  - Ganancia = la de la liquidación (la misma de `historial_ventas`), no una aparte. Por animal, la comisión y el adelanto
    van en partes iguales por cabeza, como en `liquidarLote`. Por día = ganancia ÷ días en finca. Si el lote no está
    liquidado, los kilos de venta, los kilos ganados, el costo por kilo, la conversión, el ingreso y la ganancia salen como
    estimados.
  - Los totales del lote: kilos y costo por kilo con los animales que tienen los dos pesos; conversión con los que la tienen.
- **Lo que falta** lo dice: sin peso de venta o de entrada, sin peso de partida, cargados o migrados que se miden desde
  otra fecha u otro peso, no ganaron, días fuera del estabulado, insumos del mixer sin costo (el alimento en colones queda
  corto) y animales sin costo de compra (la ganancia sale más alta).
- **PDF:** todavía no; el cierre se ve en el chat.

## Quién anotó qué

Solo para el dueño. Sale de la auditoría que la base ya guardaba, sin IA y sin tablas nuevas.

- **Preguntar:** «¿qué hizo cada uno esta semana?» usa `actividad_usuarios`. Por defecto son los últimos 7 días, o el
  período que se pida, hasta un año. Muestra una tabla por persona con cuántas acciones hizo, qué anotó, cambió o
  borró, y su último día. Salen todos los miembros, también el que no anotó nada, y el que ya no está en la finca.
- **Cómo cuenta:** una acción es una tarjeta confirmada, por lo principal que hizo. Una muerte cuenta como «1 muerte»,
  aunque también cambie el animal y lo saque de su zona. Las pesas, compras y lotes dicen cuántos animales llevaban.
  Lo que el sistema hace solo no cuenta. Cada persona sale con su puesto y su correo, porque la base no guarda nombres.
- **Resumen del lunes:** al resumen de las 7 a. m. se le suma «Quién anotó qué» de los 7 días anteriores. Le llega solo
  al dueño. Para ver un cambio puntual con el antes y el después está `historial_cambios`.
- **Los demás puestos** no tienen la consulta, y la base no les deja leer la auditoría. Si preguntan, el agente les
  dice que eso lo ve el dueño.
- **Prueba de punta a punta:** `cd agente; node scripts/probar-actividad.mjs`. Anota una nota como administrador,
  pregunta como dueño y como administrador, y corre el resumen del lunes con la fecha de mañana. El secreto de tareas
  lo toma de `mcp/.env`.

## Vender o seguir engordando

¿Vender hoy o dejarlo unos días más? Junta el ritmo de engorde, el precio de subasta por rango de peso, lo que cuesta
tener al animal y el tiempo de retiro, sin IA. Como el simulador de venta de JetBov, pero con los datos que la finca ya
tiene.

- **Consultar:** `vender_o_engordar` (LECTURA; la ven el dueño, el administrador y el contador; el peón no). Con aretes
  (hasta 3 sale cada plazo de cada uno; más, una fila por animal) o una zona (los más pesados primero). La tabla tiene a
  lo sumo 30 animales y dice «…y N más»; los totales de arriba cuentan a todos. Sin nada, un resumen por zona (cuántos
  conviene vender ya, seguir, da casi lo mismo, falta el costo por día, en retiro y sin datos) y los que están en el peso
  de venta o a 30 días de llegar; si la finca no tiene peso de venta, los que conviene vender ya.
- **Plazos:** 15, 30, 45 y 60 días (o los que se pidan con `dias`), más el día en que sale de retiro, el día en que llega
  al peso de venta (si es en 90 días o menos) y, si el rango siguiente se paga menos, el último día en su rango.
- **La cuenta, para cada plazo:** peso = peso de hoy (estimado, como en Pronósticos) + kg/día × días. El kg/día sale de
  las pesas desde el peso de partida, como en Pronósticos: a un animal de `cargar_inventario`, desde el día en que se
  cargó; a uno de la app vieja, desde el peso de su compra o la pesa igual a su ficha. Valor neto = kilos ×
  ₡/kg × (1 − comisión) − flete. Diferencia = valor neto del plazo − costo por día × días − valor neto de hoy. Gana el
  plazo con la mayor diferencia entre los que se pueden vender.
- **Retiro:** lee los tratamientos con la misma regla que `crear_lote_venta` y `animales_en_retiro`
  (`retirosDeEmpresa`). Los plazos antes del día en que el animal queda libre salen «en retiro», no se pueden vender y no
  cuentan como mejor plazo; ese día se suma como plazo y esperar más se compara contra venderlo ese día. A un animal en
  retiro nunca le sale «Conviene vender ya»: sale «No se puede vender hasta el …». Con un producto sin dato de retiro no
  se sabe cuándo queda libre y no se recomienda nada: hay que anotar los días con `configurar_medicamento`.
- **El ₡/kg:** el que se pregunta con `precioKg` («¿y si me pagan ₡1 500?»); si no, el fijado a mano
  (`fijar_precio_mercado`) si es de los últimos 21 días (`DIAS_VIGENCIA_SUBASTA`, la misma vigencia de la subasta); si no,
  el promedio de subasta de su categoría y del **rango de peso que tendría ese día** (últimas 3 semanas). Un precio
  fijado más viejo no apaga los rangos de subasta: se usan y se dice; solo sin subasta se usa el viejo, con confianza
  baja. Con el fijado a mano reciente se dice que no se ve el salto de rango. El ₡/kg cambia de un rango al siguiente
  (casi siempre baja en el más pesado): la herramienta dice la fecha en que pasa de rango y cuánto cambia el kilo. Se
  supone que el precio de hoy se mantiene: no adivina precios. Un plazo cuyo peso no tiene precio queda sin valor.
- **Costo por día:** en el estabulado, el alimento por cabeza de los últimos 7 días (el de `pronostico_venta`); para
  todos, los gastos anotados al animal (`costos_animal`, concepto gasto). Esos gastos son de una sola vez (vacunas,
  desparasitante): no se cuentan como diarios, sino repartidos en todos los días que lleva en la finca, y al menos en 90,
  para que un gasto de la entrada en un animal recién llegado no parezca de todos los días. Es lo que se le ha gastado en
  promedio por día de estadía. Los gastos generales, la planilla y el alquiler no entran.
- **Sin el costo por día completo no se recomienda esperar:** en potrero (el pasto, la planilla y el alquiler no se
  anotan) y en el estabulado sin mezclas del mixer en 7 días. Lo anotado es solo una parte del costo, así que con eso la
  cuenta siempre empujaría a seguir engordando. Entonces sale «Sin el costo por día no se puede recomendar esperar», con
  cuánto sube el valor en cada plazo y hasta qué costo por día pagaría esperar. Si ni a ese costo parcial esperar paga
  (el salto de rango llega ya, no engorda), sí puede decir «Conviene vender ya». Con `costoDia` («¿y si me cuesta ₡1 000
  al día?») se usa ese costo para todos los animales de la consulta y se recomienda con él.
- **Comisión y flete:** los de las últimas ventas liquidadas, como el precio mínimo; si no hay, 3,5 % y ₡0, y la nota dice
  que son los de por defecto.
- **Recomendación:** «Conviene vender ya» (ningún plazo deja más, no engorda o baja de peso), «Le conviene seguir N días
  más (hasta el …)», «Da casi lo mismo» (seguir deja menos del 1 % del valor), «Sin el costo por día no se puede
  recomendar esperar» o «No se puede vender hasta el …», con la razón verdadera: si lo que engorda en un día, al ₡/kg de
  hoy, no paga el costo de ese día, la razón es el costo (y el salto de rango se menciona de paso); si sí lo paga, el
  salto de rango; si no, cuánto sube y cuánto cuesta.
- **Confianza baja:** con 2 pesas o la última de hace más de 45 días, sin el costo por día completo, un precio fijado
  viejo sin subasta, o un plazo sin precio. Nunca es alta sin el costo por día. Sin sexo anotado no hay categoría de
  subasta y no se compara (se puede fijar el precio a mano o preguntar con `precioKg`); con solo el peso de entrada
  tampoco: hay que pesarlo.
- **Tipo de cambio:** no se usa. Los precios de subasta, los costos y las ventas están en colones; nada de la cuenta está
  en dólares.
- **Sin tablas nuevas** ni migración: lee pesas, precios de subasta, precios fijados, mezclas, `costos_animal`,
  tratamientos y ventas.

## Pronósticos

Cuándo llega cada animal al peso de venta y cuándo se acaba cada insumo. Sale de las pesas y de la bodega, sin IA.

- **Peso de venta:** uno para la finca y, si un tipo se vende a otro peso, uno para ese tipo (tabla `pesos_venta`).
  Lo guardan el dueño y el administrador con `configurar_peso_venta`, con los días de anticipación del aviso
  (15 si no se dicen). El tipo se reconoce en singular o plural. Si no hay peso, el pronóstico lo pide en vez de
  inventar fechas.
- **Ritmo de engorde:** con las últimas 4 pesas, contando el peso de partida. Con 3 o más es la recta que mejor pasa por
  ellas (regresión lineal simple), así una pesa mala no lo mueve tanto. Con 2 es la diferencia simple. Con 1 no hay
  ritmo. La confianza es baja con 2 pesas o si la última tiene más de 45 días.
- **Peso de partida** (la primera pesa de la serie): la misma regla del cierre por lote (`puntoDePartida`, en
  `mcp/src/calculos/punto-de-partida.ts`). Casi siempre es la fecha y el peso de ingreso, salvo:
  - Cargados con `cargar_inventario` después de entrar a la finca: el peso es el del día en que se cargaron
    (`animales.creado_en`), así que se cuenta desde ese día y no desde la fecha de ingreso. Un animal que entró el
    01/09/2026, se cargó el 24/12/2026 con 401 kg y pesó 433 kg el 22/01/2027 engorda 1,1 kg/día, no 0,22. Cargado hoy,
    el peso de partida es el de hoy.
  - Migrados de la app vieja: el peso de su compra si la ficha traía otro; si la ficha trae su última pesa, desde esa
    pesa.
  Lo usan `pronostico_venta`, el aviso de «llegan al peso» y `vender_o_engordar`.
- **Fecha de llegada:** el peso de hoy se estima desde la última pesa, a su ritmo. El que ya pasó el peso queda
  «ya está». Al que bajó de peso o no engorda no se le pone fecha: hay que revisarlo.
- **Consultar:** `pronostico_venta`. Sin nada da un resumen por zona: cabezas, cuántos ya están, cuántos llegan dentro
  del aviso, cuándo llega la mitad y el último, sin pesas y no engordan, más los 10 próximos en llegar. Con una zona o con aretes
  muestra los animales uno por uno. Quien ve plata ve además, en el estabulado, cuánto costaría alimentarlos hasta la
  venta: el costo por cabeza al día de los últimos 7 días por los días que faltan. El peón lo ve sin montos.
- **Insumos:** `existencias_insumos` dice el gasto por día, para cuántos días alcanza y el día en que se acaba.
  - Si el insumo va en la receta del mixer y hay animales en el estabulado, el gasto sale de la receta de hoy, más lo
    que sale aparte en 30 días. Si la receta cambió hace poco, el promedio todavía arrastraría la vieja.
  - Si no va en la receta, el gasto es el promedio de 14 días, o el de 30 si en 14 no salió nada.
  - Es el mismo cálculo de los avisos y de los reportes, por eso no hay una herramienta aparte para insumos.
- **Avisos de las 6 a. m.:**
  - «Llegan al peso»: uno por zona y por semana, con los que ya están y los que llegan dentro del aviso. Si el cálculo
    se apoya en pesas de hace más de 45 días, lo dice y recomienda pesar. Le llega al dueño y al administrador.
  - «Insumo por acabarse»: cuando alcanza para menos de 7 días. Se cambia por insumo, o para todos, con
    `configurar_aviso_insumo`.
  - Los dos umbrales salen en `ver_perfil_empresa`.
- **Prueba de punta a punta:** `cd agente; node scripts/probar-pronosticos.mjs`. Pregunta sin peso de venta, lo
  configura como administrador y corre la tarea de las 6 a. m. Después pregunta como peón (sin montos) y como dueño
  (con el costo), y cambia el aviso de la miel.

## Planilla y liquidación

Solo para el dueño, el contador y el administrador al que el dueño le active la planilla. Se registran los empleados,
al cierre de cada periodo se le dan al agente los totales (días, horas extra, feriados) y él prepara la planilla con las
tasas vigentes de la CCSS y del INS; aprobada, ya no se cambia. También estima liquidaciones (preaviso y cesantía del
Código de Trabajo, vacaciones y aguinaldo) y saca su PDF. Todo es **un estimado: revisar con el contador o el MTSS**.

Las tasas viven en tablas con vigencia (nunca en el código). Para verlas o agregar las de un año nuevo (proveedor):
`cd mcp; npx tsx scripts/tablas-legales.ts listar` · `agregar-tasa 2027-01-01 0.2683 0.1083` · `agregar-minimo no_calificado 2027-01-01 379434.87`.

Recordatorios: el día de pago según la frecuencia de cada empleado y el pago de la CCSS el día 10.

## Consumo de IA

Cada respuesta del agente queda anotada por finca (modelo y tokens). El dueño lo ve arriba del chat; al 80 % del tope
mensual le llega un aviso y, al llegar al tope, el agente sigue con un modelo más barato y respuestas breves. Para ver
todas las fincas (proveedor), con el MCP corriendo: `cd mcp; npx tsx scripts/consumo.ts 2026-11`.

## Sin señal: manga y campo

Dos botones del chat funcionan sin señal y sin IA. Los ven el dueño y el administrador; el peón y el contador no.

- **Manga (⚖️):** se elige la zona, se teclea el arete y los kilos con el teclado grande, y se ve la diferencia con la
  pesa anterior. Hay que abrir la zona una vez con señal para que quede bajada.
- **Anotar en el campo (📋):** tratamientos, movimientos, muertes y notas, con formularios cortos: arete o zona, lo
  mínimo, y la fecha y la hora en que pasó. Antes de guardar sale «Esto se va a guardar:» para revisar. Se pueden
  sumar fotos, que se guardan reducidas a 1600 px. La lista de zonas, medicamentos y animales se baja cada vez que se
  abre con señal y queda en el teléfono; se borra al salir.
- **Una sola cola:** pesas y registros esperan en el mismo lugar del teléfono (IndexedDB) y se mandan solos, en el
  orden en que se anotaron, en cuanto vuelve la señal. Las fotos suben primero al catálogo, con una nota que dice a qué
  registro pertenecen. Si la señal se cae a media subida, la foto que ya subió no se vuelve a subir.
- **En el servidor:** cada registro entra por `POST /sin-senal/registro`, que corre **la misma herramienta del chat**
  (`registrar_tratamiento`, `mover_animales`, `registrar_muerte`, `anotar_nota`). Valida y rechaza igual que el
  chat, con el mismo texto. Guarda la hora en que pasó (`ocurrido_en`) y queda en la auditoría con canal
  `sin_senal` («sin señal» en el historial). La tabla `registros_sin_senal` guarda la clave de cada envío: si la
  señal se cae antes de la respuesta, reenviarlo no lo duplica.
- **Rechazados:** lo que la finca no acepta (un arete que no existe, un animal que ya no está) queda arriba del chat con
  el motivo, para **Corregir** (se abre el formulario con lo que tenía y se manda con la misma clave) o **Descartar**.
  Una pesa rechazada se corrige como antes.
- **Prueba de punta a punta:** con el MCP corriendo, `cd agente; node scripts/probar-sin-senal.mjs`. Baja la lista,
  manda un movimiento y lo reenvía, sube una foto, prueba un rechazo y su corrección, y revisa que el peón y el
  contador no puedan. No gasta IA.

## Pasar los datos de la app vieja

`npx tsx scripts/migrar-biv.ts <respaldo.json> --crear "BIV" --seco` (en `mcp/`) muestra la paridad con la app vieja
sin guardar nada; sin `--seco` la guarda, y solo si todo cuadra.

## Ponerlo en internet

Ver [despliegue/VERCEL.md](despliegue/VERCEL.md): Vercel y Supabase, sin servidor que mantener. La alternativa con
servidor propio (Google Cloud, capa gratis) está en [despliegue/LEAME.md](despliegue/LEAME.md).

## Pruebas

```bash
cd mcp; npx vitest run; npx tsc --noEmit
cd agente; npx vitest run; npx eve build
cd app; npx vitest run; npx vite build
```

## Secretos

`mcp/.env` y `agente/.env` nunca se suben a git. `scripts/preparar-env.mjs` genera los secretos compartidos
(`AGENTE_MCP_SECRETO`, `TAREAS_SECRETO`) y los deja iguales en los dos archivos sin mostrarlos.
