# El agente de la finca: por qué existe (PIBER · IDCF · PACT)

Método de Juan Guerrero (Dojo Coding): primero el problema, nunca la idea; cada feature traza a un insight; rentá el
mecanismo, sé dueño de la política. Este documento manda sobre el diseño (`superpowers/specs/2026-11-23-agente-finca-design.md`):
si una función no traza a una tesis de aquí, es ruido.

Borrador del 2026-11-27. Lo marcado **[POR VALIDAR]** no se sabe todavía: es tarea antes de construir más.

---

## 1. PIBER

| | |
| --- | --- |
| **Problema** | Una finca de engorde vive de un margen delgadísimo y no lo ve. En BIV (respaldo de junio 2026), 82 ventas por ₡24 067 150 dejaron ₡477 457 de ganancia neta: **2 % sobre lo vendido**. Un animal que come de más en el estabulado, un potrero mal rotado o una comisión mal sacada se comen esa ganancia, y el finquero se entera cuando la liquidación de la subasta ya llegó. Hoy lo lleva en cuadernos, Excel o una app que alguien tiene que alimentar dando clics. |
| **Insight** | El consenso dice que el finquero «no usa tecnología» y que hay que darle una app más simple. Nuestra apuesta contraria: **el finquero sí registra todo, ya lo hace hablando** (con el mandador, en WhatsApp, con la foto de la factura). No le falta disciplina: le sobran pantallas. Si registrar cuesta lo mismo que mandar un mensaje, la finca queda registrada sola, y con eso cada cabeza tiene su costo y su ganancia al día. **[POR VALIDAR]**: ¿el hermano y el papá registran más por chat que en la app vieja? |
| **Big idea** | Un mandador que lleva las cuentas. |
| **Ejecución** | Un chat (hoy app web; WhatsApp en la fase 2) con un agente que anota y responde, encima de un núcleo de cálculo propio (MCP) que nunca inventa números, con permisos por puesto en la base de datos y confirmación de cada registro. |
| **Resultados** | **[POR VALIDAR]** La cifra candidata: «sepa hoy cuánto gana o pierde cada cabeza, no el día que vende». Para medirla: cuántos días pasan entre un gasto y el momento en que el dueño lo ve reflejado en el costo por cabeza (hoy: hasta la liquidación; meta: el mismo día), y cuántas horas a la semana se le dedican al Excel o a la app (hoy: **[preguntar al hermano]**). |

En una frase: **«Su finca, en un chat: escríbale como a un mandador y él lleva las cuentas al céntimo.»**

### Tres filtros

1. **Problema doloroso:** sí, si el 2 % de margen se sostiene en otras fincas. **[POR VALIDAR]** con 3 finqueros fuera de BIV.
2. **Insight contrario:** «sí registran, pero hablando». Prueba de Juan: si se lo decimos a otros finqueros y todos asienten sin pensarlo, no es contrario.
3. **Camino a la gente:** el primer usuario es BIV (familia). El segundo llega **[POR VALIDAR]**: ¿la subasta (Upala, Cañas, Limonal) donde todos coinciden?, ¿el veterinario o el proveedor de insumos que visita varias fincas?, ¿un contacto compartido por WhatsApp?

---

## 2. IDCF: cada feature traza a una tesis

**Insight:** el finquero registra hablando; el margen se cuida si registrar cuesta un mensaje.

| # | Tesis de diseño (debe…) | Capabilities | Features que la cumplen |
| --- | --- | --- | --- |
| T1 | Registrar algo debe costar un mensaje y una confirmación, nunca un formulario. | Agente que entiende lenguaje de finca; tarjeta de confirmación; lectura de facturas | Chat, «Compré en Montecillos…», foto de la factura, tarjeta Confirmar/Corregir |
| T2 | Todo número debe salir de código, nunca del modelo, y cuadrar con la realidad. | Núcleo de cálculo determinista (MCP) con pruebas | Costo por cabeza/día del estabulado, rentabilidad por animal, liquidación de lote, existencias, descanso de potreros |
| T3 | El dueño debe ver su margen sin preguntar. | Avisos programados con reglas de negocio | Avisos: en pérdida, +90 días, zona lista, insumo bajo, resumen de los lunes |
| T4 | Cada quien debe ver solo lo suyo, garantizado por la base, no por el agente. | Permisos por puesto en la base (RLS); auditoría | Dueño / administrador / contador / peón (solo mira), huella de cada registro |
| T5 | Debe funcionar donde está el ganado: en la manga, con una rayita de señal. | Cola sin señal, envío idempotente | Modo manga con teclado grande |
| T6 | Debe vivir donde el finquero ya habla. | Canal de mensajería | App web (hoy); **WhatsApp (fase 2)** |

### Lo que no traza bien (para decidir)

| Feature | Problema con el método | Propuesta |
| --- | --- | --- |
| **Planilla con CCSS, INS y liquidación** | No responde al insight ni al margen del ganado; hay sistemas de planilla que ya lo resuelven (es mecanismo, no política). | Dejarla como está (ya hecha), pero no invertir más hasta que un cliente la pida. **[Kalid decide]** |
| **Catálogo de documentos estilo WhatsApp** | Responde a T1 solo en parte. Si el canal termina siendo WhatsApp (T6), el catálogo duplica lo que WhatsApp ya hace. | Mantenerlo como archivo de facturas y reportes, sin crecerlo. |
| **App web como canal principal** | Juan: «la UI está muerta», la distribución vive donde la gente ya está. T6 dice WhatsApp y está en la fase 2. | **Adelantar WhatsApp** (empezar ya el trámite de Meta). **[Kalid decide]** |
| **Puesto de contador** | En BIV no hay contador; nadie lo pidió. | Se queda (no cuesta), sin trabajo nuevo. |

---

## 3. Rentar o construir

| Capability | Build / Buy / Partner | Por qué |
| --- | --- | --- |
| Motor del agente, herramientas, memoria, reintentos (eve) | **Buy** (código abierto) | Mecanismo: lo absorbe cualquier plataforma. |
| Modelo (Claude) | **Buy** | Mecanismo. |
| Login, base de datos, archivos (Supabase) | **Buy** | Mecanismo. |
| Mensajería (WhatsApp de Meta) | **Partner** | Canal; Meta cobra por mensaje. |
| **Cálculos de la finca de engorde en Costa Rica** (costo del mixer, descanso según época y región, liquidación de subasta con comisión y adelanto, CCSS) | **Build** | Política: ningún modelo trae esto de fábrica. Es la barrera. |
| **Glosario y costumbres del finquero** (subastas, «estabulado», «paca», «coquito», guía de movilización, CD/IV) | **Build** | Política: el contexto local. |
| Pronóstico del tiempo | **Buy** (fase 4) | Mecanismo. |

---

## 4. PACT

| | Qué hay | Qué falta |
| --- | --- | --- |
| **Proof** (evidencia de que hace lo que se quiso) | 384 pruebas del núcleo, 88 de la app, 48 del agente; la migración cuadra con la app vieja en todo, y la ganancia difiere solo ₡174 por redondeo. | **Evaluaciones del agente con el modelo real** (necesita la llave de Anthropic): conversaciones de prueba con la respuesta esperada, calificadas por un evaluador aparte del agente. |
| **Authority** (quién puede actuar) | Permisos en la base por puesto; el peón solo mira; cada registro se confirma; auditoría de quién hizo qué y por qué canal. | Nada urgente. |
| **Context** (la verdad local) | Instrucciones del agente, guías de Costa Rica (`agente/agent/skills`), perfil de cada finca. | Un **glosario del finquero** escrito (términos, subastas, tipos de animal, qué es «CD» e «IV») que el agente lea siempre. |
| **Test** (rúbrica de lo bueno) | — | Rúbrica de respuestas del agente: corta, en colones con el formato de la finca, nunca inventa un número, pregunta lo que falta, nunca habla de plata con el peón. Cada evaluación se califica contra esto. |

---

## 5. Quién paga **[POR VALIDAR]**

- Quién: el dueño de la finca. Precio simple para probar la disposición a pagar: una cuota mensual por finca que cubra la IA, el servidor y algo más. **[Kalid define el número]**
- Prueba de Juan: «se lo mando a tres personas y lo pagan». ¿Conoce tres finqueros que pagarían hoy?
- La confianza no se rompe: los datos son de la finca, se pueden exportar a Excel cuando quieran, y nunca hay publicidad.
- Escala: hoy cada finca se da de alta con un guion (`scripts/crear-finca.ts`): eso es «servicio hecho con software». Para escalar, el alta y el cobro tienen que ser solos (fase de producto).

---

## 6. Siguiente paso: el supuesto clave

Antes de construir la fase 2, validar con BIV durante **2 semanas de uso real**:

1. ¿El hermano registra por el chat todo lo que antes registraba en la app vieja? (si vuelve a la app vieja, el insight falla).
2. ¿El papá pregunta números por el chat sin que nadie le ayude?
3. ¿Cuánto tiempo a la semana se ahorran frente a la app o al Excel?

Y en paralelo, hablar con **3 finqueros fuera de BIV**: ¿cuánto margen les queda?, ¿cómo llevan hoy los costos?, ¿pagarían una cuota mensual por esto?
