# Agente Finca: diseño

Fecha: 2026-11-23. Nombre de trabajo: "Agente Finca" (el producto aún no tiene nombre).
Alcance de este documento: la **fase 1 en detalle** y las fases 2 a 4 en esquema.

---

## 1. Qué es y por qué

Un agente que se conecta con todo lo que hace una empresa y le permite manejar sus procesos desde **un solo chat**: visibilidad, trazabilidad, control de costos y documentos a mano. Es un *agent harness* general (un motor, varios canales, conectores), pero la primera versión es **vertical para fincas ganaderas de engorde en Costa Rica**, porque "todos los finqueros hacen lo mismo" y nadie les da algo completo.

**Cómo trabaja hoy una finca así** (palabras de Kalid, resumidas):
- El dueño compra ganado entre semana en subasta (ej.: lunes en la subasta de Cañas, 30 toros) y recibe una factura por el lote.
- En la finca decide dónde queda cada animal: potrero 1, potrero 2, tal corral, el estabulado.
- Cada ~15 días se pesa el ganado de un potrero y se compara: cuánto pesó, cuánto ganó.
- Los potreros rotan: el ganado entra a "Panamá" el 1 de febrero, el 1 de junio el pasto está feo, se pasa a otro potrero y se lleva la cuenta de cuántos días lleva Panamá sin ganado para que el pasto crezca.
- En el estabulado (zona chica, mucho ganado, pila de comida y pila de agua) el costo por cabeza por día sale de lo que entra al mixer: pacas, coquito, concentrado, miel.
- Hay inventario de insumos: el 1 de diciembre llegan 300 pacas; el 25 debería decir que quedan 200 porque se usaron 1 o 2 diarias en el estabulado o se llevaron a tal potrero.
- Hay planilla: pago semanal o quincenal, CCSS, INS, horas extra, y la liquidación si se despide a alguien.
- Se buscan mejoras: según el clima, conviene más potrero o más estabulado para ahorrar costos.

**Primer cliente:** la finca del hermano de Kalid (Blessed and In Victory, "BIV"), que hoy usa la app `ganadera-biv.web.app` (Firebase). **Después:** venderlo a cualquier finca, y más adelante a otras empresas.

**Éxito en la fase 1:** el hermano maneja la finca desde el chat sin volver a la app vieja: registra la compra con la foto de la factura, mueve animales, registra pesas, pregunta cuántas pacas quedan, sabe cuánto le cuesta cada cabeza en el estabulado, saca la planilla y una liquidación estimada, y encuentra cualquier documento en segundos.

---

## 2. Metas, no-metas y anti-metas

### Metas de la fase 1
1. Chat (app web instalable en el celular) conectado a un agente con las funciones de la finca.
2. Catálogo de documentos estilo WhatsApp: ver, enviar, recibir y reenviar facturas, guías, planillas, liquidaciones y reportes.
3. Varias empresas separadas en la misma base, con permisos por puesto.
4. Ganado: compra desde factura, ubicación, movimientos, pesas, muertes, ventas.
5. Potreros: ocupación y días de descanso calculados, con aviso cuando una zona está lista.
6. Insumos: entradas, consumo (incluida la mezcla del mixer), existencias y aviso de faltante.
7. Costo por cabeza por día en el estabulado.
8. Gastos de finca, por general, por zona o por animal.
9. Planilla con cargas sociales de Costa Rica, y cálculo estimado de liquidación.
10. Arranque guiado: el agente entrevista al dueño y arma el perfil de la empresa.
11. Recordatorios programados (pesas, pago de planilla, CCSS, insumo bajo, zona lista).
12. Medidor del consumo de IA por empresa, con tope mensual.
13. Migración completa de los datos de `ganadera-biv`.
14. **Todo lo que hace hoy la app vieja tiene su equivalente** (lista completa en `C:\Users\kalid\ganadera-biv\INVENTARIO.md`): precios de mercado, valor de mercado y ganancia potencial, precio mínimo sugerido y precios de referencia, avisos de más de 90 días y en pérdida, rentabilidad por animal, las seis exportaciones a Excel, resumen de lote para WhatsApp, aviso de documentos CD / IV faltantes, editar y eliminar cualquier registro. Sin esto no se hace el cambio.
15. Pantallas rápidas que se abren desde el chat cuando escribir sería lento: la primera es el **modo manga** (teclado grande, avance, diferencia en vivo, deshacer), que guarda las pesas sin pasar por el modelo.

### No-metas de la fase 1 (van en fases siguientes o quedan fuera)
- WhatsApp (fase 2 empleados, fase 3 clientes externos).
- Gmail, Drive, OneDrive, ERP/SAP, factura electrónica de Hacienda (fase 4).
- Conexión automática con SENASA: no se conoce una API pública. En la fase 1 solo se guarda el número de arete y la guía de movilización como documento.
- Cobro automático a los clientes: se mide el consumo, todavía no se factura.
- App nativa de tiendas: la fase 1 es una app web instalable (PWA).
- Mapa satelital: la geometría de las zonas se migra y se guarda, pero la vista de mapa no entra en la fase 1.

### Anti-metas (si pasa esto, fracasó aunque funcione)
- Que sea más complicado que el Excel o la app actual. Cada registro común debe caber en un mensaje y una confirmación.
- Que el agente invente números. **Todo cálculo (existencias, costos, ganancias, planilla, liquidación, descanso de potreros) lo hace código determinista en el MCP**, nunca el modelo.
- Que alguien vea lo que no le toca. Los permisos se aplican en la base de datos, no en las instrucciones del agente.
- Que se pierdan o alteren datos del hermano en la migración.
- Que el agente escriba algo importante sin que una persona lo confirme.
- Mostrar listas como tarjetas grandes: el hermano las rechazó el 2026-11-02 porque pierde el panorama. Las tablas en el chat son filas densas.

---

## 3. Restricciones

- **Gratis primero.** Infraestructura en ₡0: servidor gratis de Google Cloud y Supabase gratis. Lo único que se paga desde el inicio es el consumo de IA. Se paga un servidor solo si el gratis deja de alcanzar.
- **Sin Vercel.** eve se corre en servidor propio (`eve build` + `eve start`). Kalid lo pidió.
- **La PC de Kalid no es servidor de producción.** Ha tenido reinicios y una pantalla azul (nov. 2026). Sirve para desarrollo y demo, con el riesgo dicho.
- **Quién registra en BIV:** el dueño (el hermano). Los peones no usan la app: algunos no tienen celular, señal ni datos, y llevan las cosas de memoria o en una libreta. El dueño pasa lo que ellos anotan y las facturas impresas de las subastas. El sistema nunca debe exigir que cada peón tenga teléfono.
- **Poca señal en finca.** El modo manga funciona sin señal (la pesa se hace en la manga, donde la señal suele ser peor) y sincroniza al volver la conexión, como ya lo hace la app vieja. El resto necesita señal; los mensajes y fotos se ponen en cola y se envían al volver, mostrando "pendiente".
- **Costa Rica.** Colones (₡), kilos, español de Costa Rica tratando de "usted". Las tasas legales cambian: se guardan como **tablas con fecha de vigencia**, nunca escritas en el código.
  - CCSS 2026: 26,83 % patronal y 10,83 % obrero (fuente EY; verificar con la CCSS).
  - Póliza de Riesgos del Trabajo del INS: aparte, tasa por actividad (configurable por empresa).
  - Salario mínimo 2026 de trabajador no calificado (peón agrícola): ₡373.092,30 al mes, unos ₡12.436 al día (Decreto 45303-MTSS; verificar). En enero 2027 sube 1,70 % (MTSS, oct. 2026).
  - Trazabilidad SENASA: areteo obligatorio desde el 26-oct-2026; guías de movilización digitales (Trazar-Agro).
  - Clima: El Niño fuerte hasta enero 2027; Guanacaste es la zona más afectada (IMN). Las sugerencias dependen de la región de la finca.
- **Cálculos legales son estimaciones.** Planilla y liquidación muestran siempre "estimado, revisar con contador o MTSS".

---

## 4. Enfoques considerados

| # | Enfoque | A favor | En contra |
|---|---|---|---|
| 1 | **eve + Supabase, en servidor propio** (elegido) | Código abierto y gratis; trae agente durable, conectores MCP/OpenAPI, canal de WhatsApp, recordatorios programados y confirmaciones antes de actuar | No trae permisos por puesto (los pone Supabase); hay que operar el servidor |
| 2 | Agentes administrados de Anthropic | Anthropic hospeda el agente, la memoria y los recordatorios | En beta; cobra tiempo de sesión además del modelo; chat y WhatsApp se construyen aparte |
| 3 | Motor propio sobre la API de Claude | Lo más barato de correr y control total | Recordatorios, reintentos y canales se programan desde cero: más lento llegar a la demo |
| 4 | Ampliar la app actual en Firebase | La usa ya el hermano | Varias empresas, inventario y planilla quedan forzados en Firestore; habría que activar facturación de Firebase |

**Elegido: 1**, por Kalid ("Vamos"), corriendo en servidor propio a pedido suyo. Las funciones del negocio viven en un **MCP propio**, así que si eve deja de servir se cambia el motor sin rehacer el resto.

---

## 5. Arquitectura

```
Empleados ─► App (chat + documentos) ─┐
Empleados ─► WhatsApp (fase 2) ───────┼─► Motor del agente (eve) ─► MCP de la finca (funciones del negocio)
Clientes  ─► WhatsApp (fase 3) ───────┘                                 │
                                                                        ▼
                                              Supabase: Postgres + Auth + Storage, separado por empresa,
                                              permisos por puesto (RLS), tablas legales, consumo de IA
```

### 5.1 Motor: eve (servidor propio)
- Proyecto eve con `agent/instructions.md` (quién es, cómo habla, reglas), `agent/skills/*.md` (guías por tema: compra en subasta, pesas, rotación, estabulado, insumos, planilla, liquidación, arranque), `agent/connections/` (el MCP de la finca), `schedules/*.md` (recordatorios) y el canal web.
- **Modelo:** Claude vía el proveedor de Anthropic del AI SDK con llave propia (sin AI Gateway). Por defecto `claude-opus-5-5`. En la demo se mide el costo real por conversación; bajar a Sonnet 5.5 o Haiku 5.5 para ahorrar es decisión de Kalid con esos números.
- **Lectura de facturas:** el modelo lee la foto o PDF (visión) y propone la tabla; el registro lo hace la herramienta tras confirmar.
- **Estado del agente:** mundo local (SQLite en `.eve/.workflow-data`) en la fase 1, un solo proceso. Se pasa a `@workflow/world-postgres` cuando haga falta más de un proceso.
- **Sin sandbox en la fase 1:** el agente no necesita bash ni archivos sueltos. Se desactivan las herramientas por defecto (`defaultTools: false`) para no depender de Docker. PDFs y Excel los genera el MCP.
- **Confirmaciones:** toda herramienta que escribe pasa por la aprobación de eve (`eve/tools/approval`). En el chat se ve como una tarjeta "Confirmar / Corregir".
- **Recordatorios:** con `schedules/` de eve, en el mismo proceso de `eve start`.

### 5.2 MCP de la finca
- Servidor MCP propio en TypeScript (HTTP), separado del motor.
- **Cada llamada lleva la identidad del usuario** (token de Supabase Auth). El MCP consulta Postgres con ese token, así las reglas RLS deciden qué ve y qué escribe cada quien. El agente además solo recibe las herramientas que el puesto del usuario puede usar (lista filtrada por rol).
- Todo cálculo vive aquí, con pruebas: existencias, costo por cabeza, ganancia de peso, días de descanso, planilla, liquidación.
- Cada escritura deja huella: quién, cuándo, por qué canal y desde qué conversación (trazabilidad).
- Los recordatorios programados corren sin usuario: usan una credencial de servicio limitada a una empresa a la vez, nunca la llave maestra expuesta al modelo.

### 5.3 Supabase
- Postgres con RLS por `empresa_id` y por rol; Auth (correo y contraseña, igual que la app vieja; teléfono en la fase 2); Storage para documentos.
- Plan gratis en desarrollo y demo. Ojo: los proyectos gratis se pausan tras 7 días sin uso; con clientes que pagan, plan Pro.
- Respaldo diario (`pg_dump`) programado, guardado fuera de Supabase.

### 5.4 App (PWA)
- App web instalable, React (eve ofrece `useEveAgent` para React). El resto del stack lo decide quien construye.
- Se sirve desde el mismo servidor o desde un hosting estático gratis.

### 5.5 Infraestructura
- **Desarrollo:** PC de Kalid, `eve dev`, Supabase en la nube (plan gratis).
- **Demo con el hermano:** PC de Kalid con `eve start` expuesto por Tailscale Funnel (HTTPS público, gratis). Se acepta que se caiga si la PC se reinicia.
- **Uso diario (desde el cambio) y producción:** máquina **e2-micro de Google Cloud, capa gratis**, con la cuenta de Google de Kalid, en un **proyecto aparte** (nunca en `ganadera-biv`).
  - Región gratis: `us-central1`, `us-east1` o `us-west1`. 1 GB de RAM (agregar swap), 30 GB de disco estándar, 1 GB de salida de datos al mes, IP externa sin costo.
  - Las llamadas al modelo cuentan como salida de datos: medir en la demo que una finca quepa en 1 GB al mes.
  - Alerta de presupuesto en $1 para enterarse de cualquier cobro.
  - Proxy con TLS gratis (Let's Encrypt) que reenvíe `/eve/` y `/.well-known/workflow/` sin reescribir; un subdominio gratis mientras no haya dominio propio. `WORKFLOW_LOCAL_BASE_URL` con esa dirección pública; un solo proceso de `eve start` y el MCP, ambos con reinicio automático.
  - Si 1 GB de RAM no alcanza: Oracle Cloud Always Free (2 núcleos, 12 GB), sabiendo que Oracle puede quitar máquinas que pasan 7 días casi sin uso.

---

## 6. Puestos y permisos

El eje principal es **el dinero**: quién ve precios, costos y salarios.

| Puesto | Ve | Hace |
|---|---|---|
| **Dueño** | Todo, incluido el consumo de IA | Todo; invita usuarios y asigna puestos |
| **Administrador / mandador** | Operación completa, gastos y costos; **no** salarios ni liquidaciones, salvo que el dueño se lo active | Registra compras, movimientos, pesas, insumos, gastos |
| **Contador** (puede ser externo) | Gastos, planilla, ventas, documentos | Prepara y revisa planilla; no toca ganado |
| **Peón / vaquero** | Dónde está el ganado, sus pesas, existencias de insumos; **ningún** monto | Registra pesas, movimientos, consumo de insumos, muertes |
| **Kalid (proveedor)** | Consumo de IA y estado de cada empresa; **no** los datos de negocio, salvo soporte autorizado | Administra tablas legales y topes |

Un usuario puede pertenecer a varias empresas con puestos distintos; el chat siempre trabaja sobre una empresa activa.

---

## 7. Datos (fase 1)

Todas las tablas llevan `empresa_id`, `creado_por`, `creado_en` y `canal`.

- **empresas:** nombre, cantón, región climática, coordenadas, moneda, perfil (texto que arma el arranque), tope mensual de IA.
- **miembros:** usuario, empresa, puesto, teléfono.
- **zonas:** nombre (Panamá, Potrero A, Corrales norte…), tipo (potrero, corral, estabulado, otro), hectáreas, pasto, días de descanso objetivo por época, geometría migrada.
- **compras:** factura de subasta (fecha, subasta, vendedor, número, totales, comisión, flete, documento).
- **animales:** id interno, arete SENASA, tipo, sexo, raza, compra, peso y precio por kg de compra, estado (en finca, vendido, muerto). Conserva los campos de la app vieja.
- **movimientos:** animales, zona origen, zona destino, fecha. La ubicación actual sale del último movimiento.
- **ocupación de zonas:** derivada de los movimientos (días ocupada, días en descanso, carga animal).
- **pesajes:** sesión (fecha, zona) y líneas (animal, peso). De ahí salen ganancia total y kg por día.
- **insumos:** catálogo (paca, coquito, concentrado, miel, sal mineral…), unidad, costo promedio.
- **movimientos de insumo:** entrada (con factura), salida (a estabulado o a una zona), ajuste por conteo físico. Las existencias son la suma.
- **receta del mixer:** cantidades diarias de cada insumo, vigente desde una fecha.
- **mezclas:** una por día con su costo y las cabezas en el estabulado ese día. **Costo por cabeza por día = costo de la mezcla ÷ cabezas.**
- **costos por animal:** libro de costos de cada animal. Recibe su parte de cada gasto repartido (igual que la app vieja) y, cada día que está en el estabulado, su costo por cabeza de la mezcla. De ahí salen la rentabilidad por animal y el precio mínimo sugerido. Lo migrado queda igual; los costos de alimento empiezan a sumarse desde la migración.
- **precios de mercado:** por animal, por tipo y global (₡/kg), con fecha. Alimentan el valor de mercado, la ganancia potencial y la comparación del estabulado.
- **gastos:** categoría, monto, fecha, asignado a general, zona o animales; documento.
- **ventas:** lotes de venta, subasta, comisión, adelanto, liquidación, camionero (igual que la app vieja).
- **defunciones.**
- **empleados:** nombre, cédula, puesto, salario (diario o mensual), frecuencia de pago (semanal o quincenal), ingreso, CCSS sí/no, póliza INS.
- **planillas:** periodo y líneas (días, horas ordinarias, horas extra a 1,5, feriados trabajados al doble, rebajo obrero CCSS, neto), más cargas patronales e INS. Los días y horas los reporta el dueño, el administrador o el contador **en totales al cerrar cada periodo** (no hay control diario de asistencia en la fase 1).
- **historial salarial:** se arma con cada planilla aprobada. Para empleados que ya trabajaban antes del sistema, la liquidación estima con el salario actual, y se pueden cargar salarios pasados si se tienen.
- **liquidaciones:** empleado, fecha de salida, motivo (despido con responsabilidad patronal, despido justificado, renuncia), desglose: salario pendiente, vacaciones pendientes, aguinaldo proporcional, preaviso, cesantía (Código de Trabajo, arts. 28 y 29, tope de 8 años; tablas configurables).
- **documentos:** archivo en Storage, tipo (factura, guía, planilla, liquidación, reporte, foto), origen (subido, generado, recibido), registros vinculados, conversación y mensaje de origen.
- **tablas legales:** tasas CCSS, salarios mínimos por categoría, tablas de cesantía y preaviso, con vigencia desde y hasta. Globales; las edita Kalid.
- **consumo de IA:** empresa, usuario, sesión, modelo, tokens de entrada, salida y caché, costo en dólares, fecha.

---

## 8. Funciones del MCP (fase 1)

**Consultar:** buscar animales; ganado por zona; historial de un animal; estado de zonas (ocupación y descanso); resumen de pesas; existencias de insumos y días que alcanzan; costo del estabulado por día o rango; resumen de gastos; resumen de la finca (lo que hoy muestra "Inicio"); planilla de un periodo; buscar documentos.

**Registrar (siempre con confirmación):** compra desde factura; mover animales; sesión de pesa; entrada de insumo; consumo de insumo; cambio de receta del mixer; conteo físico; gasto; muerte; lote de venta y su liquidación; precio de mercado (individual, por tipo, global); empleado; planilla (borrador y aprobación); liquidación (estimación); guardar documento. **Editar y eliminar** cualquier registro, también con confirmación y dejando huella del valor anterior.

**Avisos y análisis de la app vieja:** más de 90 días en finca, animales en pérdida, sin precio actualizado, sin ubicación; rentabilidad por animal con ₡/día; precio mínimo sugerido (`(compra + gastos + flete promedio) / (peso × (1 − comisión))`); precios de referencia de ventas propias y de subasta o planta.

**Generar documentos:** PDF y Excel de planilla, liquidación, compra, estado de la finca e inventario; las seis exportaciones a Excel de la app vieja (ingreso, gastos, ventas, salidas, defunciones, todo); resumen de lote para WhatsApp. Lo generado queda en el catálogo.

**Reglas de la receta del mixer** (decisión propuesta): la receta vigente se descuenta sola cada día del inventario y del costo del estabulado. Quien tenga permiso la cambia o reporta "hoy no se dio". Un conteo físico corrige las diferencias.

---

## 9. Arranque: el agente aprende la empresa

La primera conversación de una empresa nueva es una entrevista corta y práctica, en este orden: nombre y ubicación de la finca (de ahí sale la región climática); zonas con tipo, hectáreas y pasto; ganado actual (importar de Excel o del respaldo de la app vieja, o contar por zona); insumos y existencias; receta del mixer; empleados; subastas donde compra. Todo se guarda en las tablas y en el **perfil de la empresa**, que el agente carga en cada conversación.

El conocimiento general de ganadería en Costa Rica (normas de SENASA, cargas sociales, épocas seca y lluviosa por región, El Niño, referencias de rotación) va en `agent/skills/` y se actualiza sin tocar código.

---

**Altas de empresas en la fase 1:** solo BIV más una empresa de demostración. Las empresas las crea Kalid y los usuarios entran por invitación; no hay registro abierto (así nadie gasta crédito de IA sin permiso). Importar el Excel de cualquier finca queda para cuando entren otros clientes.

## 10. Sugerencias y recordatorios (fase 1)

Reglas deterministas en el MCP; el agente las explica en palabras simples.
- Zona que cumplió su descanso objetivo: "Panamá ya está lista para entrar".
- Zona ocupada más días de lo configurado: "considere rotar".
- Insumo que se acaba en N días al ritmo actual: "pida pacas".
- Estabulado: costo por cabeza por día contra la ganancia de peso por día valorada a precio de mercado.
- Época del año y región: en época seca y con El Niño, avisar antes de sobrecargar potreros; en lluviosa, sugerir potrero en vez de estabulado cuando haya zonas listas.
- Pronóstico del tiempo real: fuera de la fase 1 (las fuentes gratis revisadas no permiten uso comercial).

**Recordatorios:** pesa cada 15 días por zona; pago de planilla según la frecuencia; pago mensual de la CCSS; insumo bajo; zona lista; resumen semanal al dueño los lunes. En la fase 1 llegan como mensaje en la app y notificación del navegador; en la fase 2, por WhatsApp.

---

## 11. La app: chat y catálogo de documentos

Se parece al chat de Claude Code (se ve qué está haciendo el agente, tarjetas de confirmación, varias conversaciones) y al manejo de archivos de WhatsApp (adjuntar, ver, reenviar).

```
┌────────────────────────────────┐
│ Finca BIV            📁   ⋮    │
├────────────────────────────────┤
│ Usted: llegaron 300 pacas      │
│ 📄 factura_pacas.pdf           │
│                                │
│ Agente: · leyendo factura      │
│ Entrada de insumo              │
│  Paca  300  ₡3.500  ₡1.050.000 │
│  [Confirmar]  [Corregir]       │
│                                │
│ Agente: Listo. Existencias:    │
│ 312 pacas, alcanzan ~150 días. │
├────────────────────────────────┤
│ 📎  Escriba un mensaje…    🎤  │
└────────────────────────────────┘
```

- **Adjuntar:** cámara, galería, archivo. Las fotos se reducen antes de subir (poca señal).
- **Foto de la libreta:** el dueño puede fotografiar lo que el peón anotó a mano; el agente lo lee, marca lo dudoso y el dueño confirma. Opcional: la app imprime hojas de campo ya llenas (pesa por potrero, consumo del estabulado, días y horas para la planilla), que se leen mucho mejor que una libreta libre.
- **Dictado:** el micrófono del teclado del teléfono (gratis). Las notas de voz con transcripción llegan con WhatsApp en la fase 2.
- **Tablas en el chat:** filas densas, con scroll horizontal, nunca tarjetas por animal.
- **Catálogo (📁):** pestañas Documentos, Fotos y Generados; filtro por tipo y fecha; búsqueda. Cada documento: ver, descargar, compartir (menú del teléfono, que incluye WhatsApp), "ir al mensaje" y registros vinculados.
- **Conversaciones privadas:** cada persona conversa sola con el agente; nadie lee el chat de otro, ni el dueño. Lo que el dueño sí ve es el historial de cambios de toda la finca (quién registró qué, cuándo y por qué canal).
- **Reenviar dentro de la app:** mantener presionado un documento para mandarlo a otra conversación propia o a otro miembro de la empresa; le aparece en su catálogo, en "Recibidos". Solo se puede mandar a quien tenga permiso de ver ese tipo de documento. No hay mensajería entre personas en la fase 1 (para eso está WhatsApp).
- **Pantallas rápidas:** el agente puede abrir una pantalla de captura cuando conviene más que escribir (modo manga primero). Lo capturado vuelve al chat como un resumen.
- **Sin señal:** mensajes y adjuntos en cola con marca "pendiente".
- **Consumo:** el dueño ve cuánto lleva gastado en IA el mes y su tope.

---

## 12. Migración desde `ganadera-biv`

- Fuente: el respaldo JSON que la app ya descarga (colecciones `animales`, `gastos`, `ventas`, `ubicaciones`, `defunciones`, `pesajes`, más `mapaZonas` y el historial de movimientos de la fase 2). Detalle de campos en `C:\Users\kalid\ganadera-biv\INVENTARIO.md` y `FASE2.md`.
- Las 11 ubicaciones de la app vieja (corrales y potreros) pasan a `zonas`.
- Verificación obligatoria tras importar: mismos conteos (en finca, vendidos, muertos), mismos kilos totales, misma inversión y mismos totales de gastos y ventas que muestra la app vieja.
- **El cambio se hace de una sola vez**, cuando la app nueva cubre todo lo de la app vieja (meta 14). No se pasa por partes, para no tener dos lugares donde registrar.
- **Decisión propuesta:** después de migrar, la app vieja queda solo de consulta.
- La app vieja no se borra: sigue publicada hasta que el hermano dé el visto bueno.

---

## 13. Medidor de consumo de IA

- eve emite el evento `model.call.settled` con el uso de cada llamada (`agent/instrumentation/`). Se registra en **consumo de IA** con la empresa de la sesión y el costo según una tabla de precios por modelo.
- Tope mensual por empresa. Al 80 % se avisa al dueño; al 100 % el agente sigue respondiendo consultas simples y avisa que se alcanzó el tope (comportamiento exacto: decisión de quien construye).
- Es la base para cobrar en el futuro.

---

## 14. Fases siguientes (esquema)

**Fase 2: WhatsApp para empleados.**
- Kalid se registra en Meta como *Tech Provider* (empresa verificada) y conecta números con Embedded Signup. Conviene empezar ese trámite durante la fase 1.
- Coexistencia: la finca sigue usando WhatsApp Business en el teléfono y el agente en el mismo número (solo números que ya estaban en WhatsApp Business).
- Canal de eve `chat-sdk-whatsapp` (`@chat-adapter/whatsapp`) en `/eve/v1/whatsapp`; el número que escribe se busca en `miembros.telefono` para saber quién es y su puesto.
- Notas de voz con transcripción; plantillas de Meta para recordatorios fuera de la ventana de 24 h. Meta cobra por mensaje (verificar tarifas vigentes).

**Fase 3: WhatsApp para clientes externos.**
- Otro juego de herramientas, solo público: agenda, información, cotizaciones, secretaría. Se decide por el número: uno desconocido nunca ve datos internos.
- Paso a una persona cuando el agente no puede resolver.

**Fase 4: conectores.**
- Gmail, Google Drive, OneDrive (el catálogo puede guardarse en el almacenamiento que escoja el cliente), ERP/SAP vía MCP u OpenAPI con autorización por usuario.
- Factura electrónica de Hacienda: leer los XML que llegan por correo y registrar gastos solos.
- Pronóstico del tiempo con una fuente de uso comercial.

---

## 15. Decidido por Kalid

- Producto para cualquier finca; el hermano es el primer cliente.
- La cara es un chat con catálogo de documentos, al estilo de Claude Code y de WhatsApp.
- Un solo motor; la app y WhatsApp son canales del mismo agente; funciones en un MCP propio.
- Agente interno (empleados) y externo (clientes).
- "Tokens" significa consumo de IA por empresa, y se lleva por empresa.
- Motor eve con Supabase, en servidor propio, sin Vercel.
- Orden: 1) motor, MCP ganadero y app; 2) WhatsApp empleados; 3) WhatsApp clientes; 4) conectores.
- El hermano es quien registra: pasa lo que anotan los peones y las facturas impresas de subasta.
- Nada pagado de entrada: servidor gratis de Google Cloud (e2-micro) con su cuenta de Google.

## 16. Decisiones propuestas (pueden corregirse)

- Puestos y el eje del dinero (sección 6).
- Modelo por defecto Claude Opus 5.5; el cambio por costo lo decide Kalid con números de la demo.
- Estado del agente en SQLite local en la fase 1.
- Receta del mixer que se descuenta sola cada día (sección 8).
- App vieja solo de consulta tras migrar (sección 12).
- Mapa fuera de la fase 1; geometría migrada.
- Paridad completa con la app vieja antes del cambio, y cambio de una sola vez (secciones 2 y 12).
- Modo manga como pantalla rápida que se abre desde el chat (sección 11).
- Conversaciones privadas; documentos compartibles entre miembros; el dueño ve el historial de cambios, no los chats (sección 11).
- Costo diario del estabulado sumado a cada animal (sección 7).
- Planilla con totales al cierre del periodo; liquidación estimada con el salario actual si no hay historial (sección 7).
- Fase 1 solo para BIV y una empresa de demostración, con altas por invitación (sección 9).
- Sin señal solo funciona el modo manga; el resto necesita conexión (sección 3).
- Foto de libreta y hojas de campo impresas como ayuda opcional para pasar lo de los peones (sección 11).
- Demo en la PC de Kalid por Tailscale Funnel; el uso diario del hermano corre en el e2-micro, no en la PC.

## 17. Queda para quien construye

Stack de la app web, librerías de PDF y Excel, el esquema SQL exacto y sus políticas RLS, cómo pasa la identidad del usuario de la app a eve y de eve al MCP (verificar con la documentación de eve: autenticación del canal, `defineDynamic` e `instanceKey`), el comportamiento exacto al llegar al tope de IA, la estructura de pruebas y el orden interno de las tareas.
