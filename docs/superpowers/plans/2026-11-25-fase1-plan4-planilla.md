# Fase 1 · Plan 4: planilla y liquidación — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que el dueño o el contador lleven la planilla de los empleados de la finca desde el chat (totales al cierre de cada periodo, con cargas sociales de Costa Rica), estimen una liquidación, saquen su PDF, y que lleguen los recordatorios de pago de planilla y de la CCSS.

**Architecture:** Tablas de empleados, planillas y liquidaciones con RLS «laboral» (dueño y contador; el administrador solo si el dueño se lo activa). Las tasas y tablas legales viven en tablas globales con vigencia (nunca en el código) y solo el proveedor las edita. Todo cálculo es una función pura en `mcp/src/calculos/` con pruebas; las herramientas solo cargan datos, llaman al cálculo y guardan.

**Tech Stack:** lo de los planes 1–3 (sin dependencias nuevas). PDF con `armarPdf` del plan 3.

**Spec:** `docs/superpowers/specs/2026-11-23-agente-finca-design.md` (secciones 2 meta 9, 3 «Costa Rica» y «Cálculos legales», 6, 7 «empleados», «planillas», «historial salarial», «liquidaciones», «tablas legales», 8, 10 recordatorios).

## Global Constraints

- Tasas como tablas con fecha de vigencia, **nunca en el código**: CCSS 2026 **26,83 % patronal** y **10,83 % obrero**; INS por empresa (tasa configurable); salario mínimo 2026 del trabajador no calificado **₡373.092,30 al mes** (Decreto 45303-MTSS); desde el 01/01/2027 sube **1,70 %**.
- Todo resultado de planilla o liquidación dice **«Estimado: revisar con el contador o el MTSS.»**
- Quién ve salarios: dueño y contador; el administrador solo si el dueño activa `miembros.ve_planilla`; el peón nunca.
- Horas extra a **1,5**; feriados trabajados **al doble** (pago adicional de un día); días y horas se reportan **en totales al cierre** (no hay control diario).
- Liquidación (Código de Trabajo): **preaviso art. 28** y **cesantía art. 29 con tope de 8 años**, por tabla; aguinaldo proporcional (1/12 de lo devengado desde el 1 de diciembre); vacaciones pendientes (1 día por mes trabajado menos las tomadas); salario promedio de los **últimos 6 meses** del historial (si no hay, el salario actual). Renuncia: sin preaviso ni cesantía; despido justificado: sin preaviso ni cesantía.
- Montos redondeados a 2 decimales con `redondear2`; colones.

## Review Focus

1. **Un empleado con menos de 3 meses, o con más de 8 años, se va despedido con responsabilidad patronal.** Esperado: menos de 3 meses → sin preaviso ni cesantía; más de 8 años → cesantía con el tope de 8 años. Prueba en Tarea 2.
2. **La planilla cruza un cambio de tasa** (por ejemplo, del 31/12/2026 al 06/01/2027). Esperado: se usa la tasa vigente en la **fecha de pago** (fin del periodo), una sola para todo el periodo. Prueba en Tarea 2.
3. **El administrador o el peón preguntan cuánto gana alguien** (por el agente o leyendo la base). Esperado: no ven salarios ni planillas salvo `ve_planilla`; el agente dice que no tiene permiso. Pruebas en Tareas 1 y 4.
4. **Se aprueba una planilla y después alguien quiere cambiarla.** Esperado: una planilla aprobada no se edita (hay que anularla y hacer otra) y su historial salarial no cambia. Prueba en Tarea 4.
5. **Un salario por debajo del mínimo vigente.** Esperado: se guarda (puede ser medio tiempo), pero el agente avisa «está por debajo del salario mínimo de ₡373.092,30». Prueba en Tarea 4.

---

### Task 1: Tablas laborales y tablas legales

**Files:** Create `supabase/migrations/20261126000000_planilla.sql`; Test `mcp/test/migraciones-plan4.test.ts`

**Interfaces (SQL):**
- `miembros.ve_planilla boolean not null default false` (solo el dueño lo cambia, por la política existente de `miembros`); `ids_ve_laboral()` pasa a incluir al administrador con `ve_planilla`.
- `empresas.ins_tasa numeric(6,4)` (tasa de la póliza de Riesgos del Trabajo, por ejemplo `0.0350`).
- `empleados(id, empresa_id, comunes, nombre, cedula, puesto, salario numeric(12,2), tipo_salario ('diario'|'mensual'), frecuencia ('semanal'|'quincenal'|'mensual'), ingreso date, salida date null, ccss bool default true, ins bool default true, activo bool default true)`.
- `planillas(id, empresa_id, comunes, desde date, hasta date, estado ('borrador'|'aprobada'|'anulada'), aprobada_por, aprobada_en, totales jsonb)` y `planilla_lineas(id, empresa_id, comunes, planilla_id, empleado_id, dias numeric, horas_extra numeric, feriados numeric, otros_ingresos numeric, rebajos numeric, bruto, rebajo_ccss, neto, patronal_ccss, ins numeric(12,2))`.
- `vacaciones_tomadas(id, empresa_id, comunes, empleado_id, desde, dias numeric)`.
- `liquidaciones(id, empresa_id, comunes, empleado_id, fecha_salida, motivo ('despido_responsabilidad'|'despido_justificado'|'renuncia'), desglose jsonb, total numeric(12,2), documento_id null)`.
- Globales, solo lectura para usuarios: `tasas_ccss(vigente_desde date pk, patronal numeric(6,4), obrero numeric(6,4))`, `salarios_minimos(categoria, vigente_desde, mensual numeric(12,2), pk(categoria, vigente_desde))`, `tabla_cesantia(vigente_desde, anios int, dias numeric)`, `tabla_preaviso(vigente_desde, desde_meses int, dias int)`; con los valores iniciales: CCSS 2026-01-01 0,2683/0,1083; mínimo `no_calificado` 2026-01-01 373092.30 y 2027-01-01 379434.87 (+1,70 %); preaviso 3 m→7, 6 m→15, 12 m→30; cesantía años 0 (3–6 m) 7, 0.5 (6–12 m) 14, 1→19.5, 2→20, 3→20.5, 4→21, 5→21.24, 6→21.5, 7→22, 8→22.
- RLS: `empleados`, `planillas`, `planilla_lineas`, `vacaciones_tomadas`, `liquidaciones` → ver y escribir con `ids_ve_laboral()`; las globales `select` para `authenticated`, sin escritura.

- [ ] **Step 1: Write the failing tests:** el contador y el dueño ven empleados; el administrador no hasta que el dueño le pone `ve_planilla`; el peón nunca; el administrador no puede ponerse `ve_planilla` él mismo; nadie de otra finca ve nada; un usuario no puede insertar en `tasas_ccss`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Migración. **Step 4:** Run → PASS; suite verde.
- [ ] **Step 5: Commit** `"Planilla: tablas laborales y tablas legales con vigencia"`

### Task 2: Cálculos de planilla y liquidación

**Files:** Create `mcp/src/calculos/planilla.ts`; Test `mcp/test/calculos-planilla.test.ts`

**Interfaces:**
```ts
export interface Tasas { patronal: number; obrero: number; ins: number }       // fracciones (0.2683)
export interface LineaPlanillaEntrada { salario: number; tipoSalario: 'diario' | 'mensual'; dias: number; horasExtra: number; feriados: number; otrosIngresos: number; rebajos: number; ccss: boolean; ins: boolean }
export interface LineaPlanilla { salarioDiario: number; valorHora: number; ordinario: number; extras: number; feriados: number; bruto: number; rebajoCcss: number; neto: number; patronalCcss: number; ins: number }
export function salarioDiario(salario: number, tipo: 'diario' | 'mensual'): number;   // mensual / 30
export function lineaPlanilla(e: LineaPlanillaEntrada, t: Tasas): LineaPlanilla;
// valorHora = diario / 8; ordinario = diario × días; extras = valorHora × 1,5 × horas; feriados = diario × feriados (el adicional del doble);
// bruto = ordinario + extras + feriados + otros; rebajoCcss = bruto × obrero (si ccss); neto = bruto − rebajoCcss − rebajos;
// patronalCcss = bruto × patronal (si ccss); ins = bruto × ins (si ins)
export function vigente<T extends { vigenteDesde: string }>(tabla: T[], fecha: string): T | null;   // la de mayor vigenteDesde ≤ fecha
export type Motivo = 'despido_responsabilidad' | 'despido_justificado' | 'renuncia';
export interface EntradaLiquidacion { ingreso: string; salida: string; motivo: Motivo; salariosUltimos6Meses: number[]; salarioActualDiario: number; devengadoDesdeDiciembre: number; diasVacacionesTomadas: number; salarioPendiente: number }
export interface Liquidacion { mesesTrabajados: number; anios: number; salarioDiarioPromedio: number; salarioPendiente: number; vacaciones: { dias: number; monto: number }; aguinaldo: number; preaviso: { dias: number; monto: number }; cesantia: { dias: number; monto: number }; total: number }
export function liquidacion(e: EntradaLiquidacion, tablas: { preaviso: { desdeMeses: number; dias: number }[]; cesantia: { anios: number; dias: number }[] }): Liquidacion;
```
- Promedio diario = suma de los últimos 6 meses ÷ (meses con dato × 30); sin historial → salario diario actual. Vacaciones = 1 día por mes trabajado − tomadas (mínimo 0). Aguinaldo = devengado desde el 1 de diciembre ÷ 12. Preaviso y cesantía solo con `despido_responsabilidad`; cesantía: menos de 3 meses → 0; 3–6 m → tabla 0; 6–12 m → tabla 0.5; un año o más → días por año de la tabla de su antigüedad × años completos (máximo 8) + la fracción de año proporcional mientras no pase de 8.

- [ ] **Step 1: Write the failing tests:** salario mensual ₡373.092,30 → diario 12.436,41; 12 días + 4 horas extra + 1 feriado → bruto, rebajo 10,83 %, patronal 26,83 %, neto (valores calculados a mano en la prueba); `ccss: false` → sin rebajo ni patronal; `vigente` con tasas 2026 y 2027 elige por fecha (Review Focus 2); liquidación con 2 meses → sin preaviso ni cesantía; 2 años y 3 meses con despido → preaviso 30 días, cesantía 20 × 2 + 20 × 3/12 = 45 días; 10 años → cesantía 22 × 8 = 176 días (tope); renuncia → sin preaviso ni cesantía pero con vacaciones y aguinaldo; vacaciones tomadas mayores que las acumuladas → 0.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implementar. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Cálculos de planilla y liquidación con tablas legales"`

### Task 3: Tablas legales: carga y consulta

**Files:** Create `mcp/src/dominio/tablas-legales.ts`, `mcp/scripts/tablas-legales.ts`; Test `mcp/test/tablas-legales.test.ts`

**Interfaces:**
```ts
export function tasasVigentes(tx: Tx, empresaId: string, fecha: string): Promise<Tasas>;           // CCSS vigente + ins_tasa de la empresa (0 si no hay)
export function minimoVigente(tx: Tx, categoria: string, fecha: string): Promise<number | null>;
export function tablasLiquidacion(tx: Tx, fecha: string): Promise<{ preaviso: …; cesantia: … }>;
```
- `scripts/tablas-legales.ts` (proveedor, con `DATABASE_URL` o la base local): `listar` imprime las tablas; `agregar-tasa AAAA-MM-DD patronal obrero`; `agregar-minimo categoria AAAA-MM-DD mensual`. Corre como el dueño de la base (no como usuario).

- [ ] **Step 1: Write the failing tests:** con las semillas de la migración, `tasasVigentes` el 15/11/2026 → `{ patronal: 0.2683, obrero: 0.1083, ins: 0 }`; con `ins_tasa = 0.035` → `ins: 0.035`; `minimoVigente('no_calificado', '2027-02-01')` = 379434.87.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit** `"Tablas legales: vigentes por fecha y guion del proveedor"`

### Task 4: Herramientas de planilla

**Files:** Create `mcp/src/herramientas/planilla.ts`; Modify `mcp/src/auth/permisos.ts`, `mcp/src/servidor.ts`; Test `mcp/test/herramientas-planilla.test.ts`

**Interfaces (herramientas; puestos: dueño, contador y administrador con `ve_planilla`; el filtro final lo hace la RLS):**
- `registrar_empleado({ nombre, cedula?, puesto, salario, tipoSalario, frecuencia, ingreso, ccss?, ins? })` → avisa si el salario mensual equivalente está bajo el mínimo vigente (Review Focus 5).
- `empleados({ incluirInactivos? })` → tabla Nombre · Puesto · Salario · Frecuencia · Ingreso.
- `preparar_planilla({ desde, hasta, lineas: [{ empleado, dias, horasExtra?, feriados?, otrosIngresos?, rebajos? }] })` → guarda borrador con `lineaPlanilla` por empleado y las tasas vigentes en `hasta`; devuelve la tabla y los totales con «Estimado: revisar con el contador o el MTSS.».
- `aprobar_planilla({ planilla })` → `estado = 'aprobada'`, ya no se edita (trigger: `planilla_lineas` de una planilla aprobada no se cambian ni se borran; Review Focus 4); `anular_planilla({ planilla })`.
- `ver_planilla({ planilla? | desde? })`, `historial_salarial({ empleado })` (de las aprobadas).
- `registrar_vacaciones({ empleado, desde, dias })`.
- `estimar_liquidacion({ empleado, fechaSalida, motivo, guardar? })` → carga el historial de 6 meses (aprobadas), el devengado desde el 1 de diciembre, las vacaciones tomadas y las tablas vigentes; llama a `liquidacion`; con `guardar` la deja en `liquidaciones`.

- [ ] **Step 1: Write the failing tests:** el administrador sin `ve_planilla` no recibe las herramientas (y con él, sí); `preparar_planilla` de un peón con 12 días da el mismo neto que `lineaPlanilla`; aprobada, `editar_registro` sobre una línea falla y `historial_salarial` no cambia; salario de ₡200.000 mensual → se guarda con el aviso del mínimo; `estimar_liquidacion` de un empleado con 2 años de planillas aprobadas usa su promedio.
- [ ] **Step 2–4:** FAIL → implementar → PASS; suite verde. **Step 5: Commit** `"Planilla y liquidación desde el chat"`

### Task 5: PDF y Excel de planilla y liquidación

**Files:** Modify `mcp/src/documentos/reportes.ts`, `mcp/src/herramientas/documentos.ts`; Test `mcp/test/reportes-planilla.test.ts`

- `generar_documento` suma `pdf_planilla` (`planilla`), `excel_planilla` (`planilla`) y `pdf_liquidacion` (`liquidacion`): se guardan con `tipo: 'planilla'` o `'liquidacion_laboral'` (la base los marca laborales) y solo los generan quienes ven planilla. Cada uno lleva el pie «Estimado: revisar con el contador o el MTSS.».

- [ ] **Step 1: Write the failing tests:** el PDF de una planilla aprobada trae cada empleado y el total neto; el documento queda con `laboral = true` y el administrador sin `ve_planilla` no lo ve en el catálogo; el contador sí.
- [ ] **Step 2–4:** FAIL → implementar → PASS. **Step 5: Commit** `"PDF y Excel de planilla y liquidación"`

### Task 6: Recordatorios de planilla y CCSS; guías del agente

**Files:** Modify `mcp/src/calculos/recordatorios.ts`, `mcp/src/dominio/tareas.ts`; Create `agente/agent/skills/planilla.md`, `agente/agent/skills/liquidacion.md`; Test `mcp/test/tareas-planilla.test.ts`

- Recordatorio `pago_planilla` a quienes ven planilla: el día que cierra cada periodo según la frecuencia del empleado (semanal: viernes; quincenal: 15 y último día del mes; mensual: último día), clave `pago_planilla:<empresa>:<fecha>`; `pago_ccss`: el día 10 de cada mes «Recuerde pagar la planilla de la CCSS del mes anterior [verificar fecha límite con la CCSS]», clave `pago_ccss:<empresa>:<AAAA-MM>`.
- Guías: cómo pedir los totales del periodo (una pregunta por empleado o una foto de la hoja), qué significa cada concepto, siempre «estimado», y qué cambia por motivo en la liquidación.

- [ ] **Step 1: Write the failing tests:** con un empleado quincenal, la tarea del 15/12/2026 deja `pago_planilla` al dueño y al contador y no al peón; el 10/12/2026 deja `pago_ccss`; corrida dos veces, no duplica.
- [ ] **Step 2–4:** FAIL → implementar → PASS; `npx eve build`. **Step 5: Commit** `"Recordatorios de planilla y CCSS; guías de planilla y liquidación"`

### Task 7: Cierre

- [ ] **Step 1:** Suites de los tres paquetes y builds → todo PASS.
- [ ] **Step 2: Prueba con el modelo real** (con la llave): el dueño registra dos empleados, prepara la quincena con totales, la aprueba, saca el PDF; estima la liquidación de uno; el administrador sin permiso pregunta un salario y no lo recibe.
- [ ] **Step 3: Commit** `"Planilla: guía y prueba completa"`
