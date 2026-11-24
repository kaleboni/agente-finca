# Fase 1, plan 1 de 5: núcleo de datos y MCP de la finca

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Un servidor MCP que guarda y calcula todo lo de una finca ganadera (ganado, zonas, pesas, insumos, estabulado, gastos, precios, ventas, muertes) en una base multiempresa con permisos por puesto, listo para que cualquier cliente MCP (Claude Code hoy, eve en el plan 2) converse con los datos.

**Architecture:** Migraciones SQL estilo Supabase (`supabase/migrations/`) con RLS por empresa y por puesto; el dinero vive en tablas aparte que el peón no puede leer. Un paquete TypeScript `mcp/` con cálculos puros (`src/calculos/`), una capa de base que ejecuta cada operación como el usuario (rol `authenticated` + claims JWT + canal, igual que PostgREST), y herramientas MCP filtradas por puesto. Pruebas sobre PGlite (Postgres embebido) con una cuña que imita `auth` de Supabase, porque la PC no tiene Docker.

**Tech Stack:** Node 26, npm, TypeScript (ESM), vitest 5, zod 4, `@modelcontextprotocol/sdk` 1.32.x, `pg` 8, `@electric-sql/pglite` 0.6, `jose`, `tsx`.

**Spec:** `docs/superpowers/specs/2026-11-23-agente-finca-design.md`

**Los cinco planes de la fase 1** (cada uno deja software que funciona y se prueba solo):
1. **Este:** núcleo de datos y MCP de la finca.
2. Motor eve + chat web: identidad de punta a punta, confirmaciones, instrucciones y guías de Costa Rica, arranque guiado, medidor de consumo de IA, recordatorios.
3. Documentos: Storage, catálogo, adjuntos, lectura de facturas y libretas, PDF y Excel, reenviar, hojas de campo.
4. Planilla y liquidación con tablas legales.
5. Modo manga sin señal, migración de BIV con verificación de paridad, despliegue en Google Cloud e2-micro y cambio.

## Global Constraints

- Repositorio: `C:\Users\kalid\agente-finca`. Paquete del MCP en `mcp/`; migraciones en `supabase/migrations/` (raíz). Todos los comandos de prueba se corren desde `mcp/`.
- Node 26 (instalado: v26.13.0), npm (no hay pnpm). ESM (`"type": "module"`), TypeScript estricto.
- **No hay Docker:** las pruebas de base corren en PGlite. Las migraciones deben servir igual en Supabase: **no** crean el esquema `auth`, `auth.uid()` ni los roles `authenticated`/`anon`/`service_role` (eso lo pone la cuña de pruebas `mcp/src/db/cuna-auth.sql`).
- Identificadores en español sin tildes ni ñ. Puestos: `dueno`, `administrador`, `contador`, `peon`. Canales: `app`, `whatsapp`, `prueba`, `sistema`.
- Toda tabla de negocio tiene `id uuid primary key default gen_random_uuid()`, `empresa_id uuid not null references empresas`, `creado_por uuid default auth.uid()`, `creado_en timestamptz default now()`, `canal text default coalesce(current_setting('app.canal', true), 'sistema')`, RLS activado, `grant` explícito a `authenticated` y el disparador de auditoría.
- Montos en colones `numeric(14,2)`; pesos `numeric(8,2)` kg; precios por kg `numeric(12,2)`; fechas de negocio `date`; marcas de tiempo `timestamptz`.
- **El dinero nunca está en una tabla que el peón pueda leer.** Tablas con dinero: `compra_lineas`, `insumo_compras`, `gastos`, `costos_animal`, `precios_mercado`, `referencias_precio`, `ventas_lotes`, `ventas`.
- **Todo cálculo vive en `mcp/src/calculos/` como función pura con pruebas**, nunca en el modelo ni en SQL suelto dentro de una herramienta.
- Paridad con la app vieja (`C:\Users\kalid\ganadera-biv\public\js\`): repartos `Math.round(monto/n*100)/100` por parte; días entre fechas `max(0, round((b-a)/86400000))`; comisión por defecto 3,5 %; colones con `Intl.NumberFormat('es-CR', {style:'currency', currency:'CRC', minimumFractionDigits:0, maximumFractionDigits:0})`; fechas `dd/mm/aaaa`; kilos con 1 decimal y " kg".
- Herramientas MCP: nombres en `snake_case` español; las de consulta llevan `annotations: { readOnlyHint: true }`, las de registro `{ readOnlyHint: false, destructiveHint: <true solo si borra o anula> }` (el plan 2 pide confirmación con esto). Cada una devuelve `content` (texto con tabla de filas densas, nunca tarjetas) y `structuredContent` (JSON que las pruebas revisan).
- Cada escritura corre en una transacción con `set local role authenticated`, claims `{sub, role:'authenticated'}` y `app.canal`.
- Commits pequeños por tarea; mensajes en español; terminar cada mensaje de commit con las líneas de atribución que indique la sesión.

## Review Focus

1. **Animales vendidos o muertos que siguen contando** en una zona, en el estabulado o en un reparto de gasto. Esperado: solo cuentan los `en_finca` cuya última ubicación es esa zona. Prueba en Tarea 13 (`aplicar_recetas_pendientes` ignora un animal vendido) y Tarea 14 (reparto por zona ignora un muerto).
2. **Arete repetido** al registrar una compra de un animal que ya está en finca. Esperado: error claro "ya está en finca", nada se guarda. Pruebas en Tareas 3 y 12.
3. **El recordatorio diario corre dos veces** o se cae el servidor varios días. Esperado: la mezcla no se duplica y los días faltantes se aplican al volver. Prueba en Tarea 13.
4. **Usuario de otra finca o id ajeno:** una herramienta que recibe un arete o id de otra empresa responde "no encontrado" y no toca nada. Pruebas en Tareas 3 y 12.
5. **Insumo sin costo registrado** (llegaron pacas sin factura). Esperado: la mezcla se aplica, el costo queda marcado como incompleto y sale aviso `mezcla_sin_costo`; nunca se asume ₡0 en silencio. Pruebas en Tareas 7 y 13.

---

### Task 1: Proyecto, cuña de Supabase y banco de pruebas

**Files:**
- Create: `.gitignore` (raíz: `node_modules`, `.datos-dev`, `.env`, `dist`)
- Create: `mcp/package.json`, `mcp/tsconfig.json`, `mcp/vitest.config.ts`
- Create: `mcp/src/tipos.ts`, `mcp/src/db/cuna-auth.sql`, `mcp/src/db/pglite.ts`, `mcp/src/db/migraciones.ts`, `mcp/src/db/sesion.ts`
- Create: `supabase/migrations/20261124000000_base.sql` (solo `create extension if not exists pgcrypto;` como primera migración)
- Test: `mcp/test/db.test.ts`, `mcp/test/ayuda/db.ts`

**Interfaces:**
- Produces (`mcp/src/tipos.ts`):
```ts
export type Rol = 'dueno' | 'administrador' | 'contador' | 'peon';
export type Canal = 'app' | 'whatsapp' | 'prueba' | 'sistema';
export interface Identidad { usuarioId: string; empresaId: string; rol: Rol; canal: Canal }
export interface Tx { query<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<{ rows: T[] }> }
export interface Db { transaccion<T>(fn: (tx: Tx) => Promise<T>): Promise<T>; cerrar(): Promise<void> }
```
- Produces: `crearDbPglite(dir?: string): Promise<Db>` (`src/db/pglite.ts`; aplica la cuña y luego las migraciones), `aplicarMigraciones(db: Db, carpeta: string): Promise<string[]>` (`src/db/migraciones.ts`; orden alfabético, registra en `_migraciones(nombre text primary key)`, devuelve las aplicadas), `comoUsuario<T>(db: Db, quien: { usuarioId: string; canal: Canal }, fn: (tx: Tx) => Promise<T>): Promise<T>` (`src/db/sesion.ts`).
- Produces (prueba): `crearDbPrueba(): Promise<Db>` en `test/ayuda/db.ts` (PGlite en memoria).

- [ ] **Step 1:** `git init` en `C:\Users\kalid\agente-finca`; crear `mcp/package.json` con scripts `"test": "vitest run"`, `"dev": "tsx src/index.ts"`; instalar `@modelcontextprotocol/sdk@^1.32 zod@^4 pg@^8 jose` y de desarrollo `typescript vitest@^5 tsx @electric-sql/pglite@^0.6 @types/pg @types/node`.

- [ ] **Step 2: Write the failing test** (`mcp/test/db.test.ts`)
```ts
it('comoUsuario expone auth.uid() y el canal', async () => {
  const db = await crearDbPrueba();
  const uid = '00000000-0000-0000-0000-0000000000a1';
  const fila = await comoUsuario(db, { usuarioId: uid, canal: 'prueba' }, async (tx) =>
    (await tx.query<{ u: string; c: string; r: string }>(
      `select auth.uid() as u, current_setting('app.canal', true) as c, current_user as r`)).rows[0]);
  expect(fila).toEqual({ u: uid, c: 'prueba', r: 'authenticated' });
});
it('las migraciones no se aplican dos veces', async () => {
  const db = await crearDbPrueba();
  expect(await aplicarMigraciones(db, CARPETA_MIGRACIONES)).toEqual([]);
});
```

- [ ] **Step 3:** Run `npx vitest run test/db.test.ts` → FAIL (módulos no existen).

- [ ] **Step 4:** Implementar. La cuña crea: esquema `auth`, tabla `auth.users(id uuid primary key, email text)`, roles `authenticated`, `anon` (nologin) y `service_role` (nologin bypassrls), función `auth.uid()` que lee `nullif(current_setting('request.jwt.claims', true)::json->>'sub','')::uuid`, y `grant usage on schema auth, public to authenticated`. `comoUsuario` hace dentro de `db.transaccion`: `set local role authenticated`, `select set_config('request.jwt.claims', $1, true)` con `{"sub":…,"role":"authenticated"}` y `select set_config('app.canal', $2, true)`. `CARPETA_MIGRACIONES` se exporta desde `src/db/migraciones.ts` como la ruta absoluta a `../../supabase/migrations` relativa al módulo.

- [ ] **Step 5:** Run `npx vitest run test/db.test.ts` → PASS.

- [ ] **Step 6: Commit** (incluye `docs/` con el diseño y este plan): `git add -A && git commit -m "Proyecto del MCP, cuña de Supabase y banco de pruebas"`

---

### Task 2: Empresas, miembros, funciones de puesto y auditoría

**Files:**
- Create: `supabase/migrations/20261124000100_empresas.sql`
- Modify: `mcp/test/ayuda/db.ts` (agregar `sembrar`)
- Test: `mcp/test/migraciones-empresas.test.ts`

**Interfaces:**
- Produces (SQL):
  - `empresas(id, nombre, region text check in ('pacifico_norte','pacifico_central','pacifico_sur','valle_central','zona_norte','caribe'), canton text, lat numeric, lon numeric, perfil text default '', tope_ia_usd numeric(10,2), creado_en)`.
  - `miembros(empresa_id, usuario_id, rol text check in (los 4 puestos), telefono text, primary key (empresa_id, usuario_id))`.
  - Funciones `security definer stable`, `search_path = public`: `mi_rol(e uuid) returns text`, `es_miembro(e uuid) returns boolean`, `ve_dinero(e uuid)` (dueno, administrador, contador), `administra(e uuid)` (dueno, administrador), `opera(e uuid)` (dueno, administrador, peon), `es_dueno(e uuid)`.
  - `auditoria(id bigserial, empresa_id, tabla text, registro_id uuid, accion text, antes jsonb, despues jsonb, usuario_id uuid, canal text, en timestamptz default now())`, legible solo con `es_dueno(empresa_id)`, sin `grant` de escritura.
  - Función disparador `auditar()` (`security definer`): inserta en `auditoria` con `empresa_id`/`id` tomados de `to_jsonb(coalesce(new, old))`, `auth.uid()` y `current_setting('app.canal', true)`.
  - RLS: `empresas` select `es_miembro(id)`, update `es_dueno(id)`; `miembros` select `es_miembro(empresa_id)`, insert/update/delete `es_dueno(empresa_id)`. Altas de empresas solo con `service_role` (sin política de insert).
- Produces (prueba): `IDS = { biv, otra, dueno, admin, contador, peon, dueno2 }` (uuids fijos) y `sembrar(db: Db): Promise<void>` que crea BIV (`region 'pacifico_norte'`) y OTRA, los usuarios en `auth.users`, los cuatro puestos en BIV y `dueno2` como dueño de OTRA. Usa la conexión de superusuario (sin `comoUsuario`).

- [ ] **Step 1: Write the failing tests**
```ts
it('cada quien ve solo su empresa', async () => {
  expect(await nombresEmpresas(IDS.peon)).toEqual(['BIV']);
  expect(await nombresEmpresas(IDS.dueno2)).toEqual(['OTRA']);
});
it('funciones de puesto', async () => {
  expect(await rpc(IDS.peon, 've_dinero', IDS.biv)).toBe(false);
  expect(await rpc(IDS.contador, 've_dinero', IDS.biv)).toBe(true);
  expect(await rpc(IDS.contador, 'administra', IDS.biv)).toBe(false);
  expect(await rpc(IDS.dueno2, 'mi_rol', IDS.biv)).toBeNull();
});
it('solo el dueño agrega miembros', async () => {
  await expect(insertarMiembro(IDS.admin, IDS.biv, NUEVO, 'peon')).rejects.toThrow(/row-level security/);
  await insertarMiembro(IDS.dueno, IDS.biv, NUEVO, 'peon');
});
```
(`nombresEmpresas`, `rpc`, `insertarMiembro`: ayudantes locales del archivo que usan `comoUsuario`.)

- [ ] **Step 2:** Run `npx vitest run test/migraciones-empresas.test.ts` → FAIL.
- [ ] **Step 3:** Escribir la migración y `sembrar`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Empresas, miembros, puestos y auditoría"`

---

### Task 3: Tablas de ganado y zonas

**Files:**
- Create: `supabase/migrations/20261124000200_ganado.sql`
- Modify: `mcp/test/ayuda/db.ts` (`sembrar` agrega las zonas de BIV)
- Test: `mcp/test/migraciones-ganado.test.ts`

**Interfaces:**
- Produces (SQL; columnas comunes de Global Constraints además de las listadas):
  - `zonas(nombre, tipo check in ('potrero','corral','estabulado','otro'), hectareas numeric(8,2), pasto text, descanso_lluviosa_dias int default 30, descanso_seca_dias int default 45, ocupacion_max_dias int, geometria jsonb, activa boolean default true, unique (empresa_id, nombre))`.
  - `compras(fecha date, subasta text, numero_factura text, camionero text, documento_id uuid, obs text)` (sin montos).
  - `animales(arete text not null default '', tipo text not null, sexo text, raza text, color text, compra_id uuid references compras on delete set null, fecha_ingreso date not null, peso_ingreso_kg numeric(8,2) not null, subasta_origen text, cd boolean, iv boolean, estado text not null default 'en_finca' check in ('en_finca','vendido','muerto'), obs text)` + índice único parcial `(empresa_id, arete) where estado = 'en_finca' and arete <> ''`.
  - `compra_lineas(animal_id uuid unique references animales on delete cascade, precio_kg numeric(12,2), monto numeric(14,2), flete numeric(14,2) default 0, total_compra numeric(14,2))` (dinero).
  - `movimientos(animal_id references animales on delete cascade, fecha date, zona_origen_id uuid references zonas, zona_destino_id uuid references zonas, motivo text check in ('ingreso','traslado','venta','muerte'))` + índice `(empresa_id, animal_id, fecha)`.
  - `pesajes(fecha date, zona_id uuid references zonas, nota text)`, `pesaje_lineas(pesaje_id references pesajes on delete cascade, animal_id references animales on delete cascade, peso_kg numeric(8,2) check > 0)`.
  - `defunciones(animal_id uuid unique references animales on delete cascade, fecha date, lugar text, motivo text, obs text)`.
  - RLS: select `es_miembro` en todas menos `compra_lineas` (`ve_dinero`). Escritura: `zonas`, `compras`, `compra_lineas` y alta de `animales` con `administra`; `movimientos`, `pesajes`, `pesaje_lineas`, `defunciones` y update de `animales` con `opera`; delete de `animales` con `administra`.
  - Disparador `auditar()` en todas.
- Produces (prueba): `sembrar` crea en BIV las 11 zonas de la app vieja con sus tipos (Chiquero, Centro, Chilimate, Corral Pequeño, Romana, Corralón, Embudo: `corral`; Panamá Afuera, Panamá Adentro, Bajo 1, Bajo 2: `potrero`) más `Estabulado` (`estabulado`), y `Potrero Uno` en OTRA. Exporta `zonaId(db, empresa, nombre)`.

- [ ] **Step 1: Write the failing tests**
```ts
it('el peón ve animales pero no lo que costaron', async () => {
  const id = await altaAnimal(IDS.dueno, { arete: 'A1', precioKg: 1500 });
  expect(await contar(IDS.peon, 'animales')).toBe(1);
  expect(await contar(IDS.peon, 'compra_lineas')).toBe(0);
  expect(await contar(IDS.admin, 'compra_lineas')).toBe(1);
});
it('el peón registra movimientos pero no compras', async () => { /* insert movimientos ok; insert compras → /row-level security/ */ });
it('otra finca no ve nada de BIV', async () => { expect(await contar(IDS.dueno2, 'animales')).toBe(0); });
it('no se repite un arete en finca', async () => {
  await altaAnimal(IDS.dueno, { arete: 'A1' });
  await expect(altaAnimal(IDS.dueno, { arete: 'A1' })).rejects.toThrow(/duplicate key/);
});
it('un arete vendido se puede volver a usar', async () => { /* update estado='vendido' y alta otra vez → ok */ });
it('la auditoría guarda quién, qué y por dónde', async () => {
  // peón inserta movimiento con canal 'prueba'; dueño lee auditoria: accion 'INSERT', usuario_id peón, canal 'prueba'
  // peón lee auditoria → 0 filas
});
```
- [ ] **Step 2:** Run `npx vitest run test/migraciones-ganado.test.ts` → FAIL.
- [ ] **Step 3:** Escribir la migración y ampliar `sembrar`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Tablas de ganado, zonas, pesas y muertes"`

---

### Task 4: Tablas de insumos y estabulado

**Files:**
- Create: `supabase/migrations/20261124000300_insumos.sql`
- Test: `mcp/test/migraciones-insumos.test.ts`

**Interfaces:**
- Produces (SQL):
  - `insumos(nombre text, unidad text check in ('paca','kg','saco','litro','unidad'), aviso_dias int default 7, unique (empresa_id, nombre))`.
  - `insumo_movimientos(insumo_id references insumos on delete cascade, fecha date, tipo text check in ('entrada','salida','ajuste'), cantidad numeric(12,2), zona_id uuid references zonas, mezcla_id uuid, nota text)`; `check (tipo = 'ajuste' or cantidad > 0)`.
  - `insumo_compras(movimiento_id uuid unique references insumo_movimientos on delete cascade, costo_unitario numeric(12,2) not null, proveedor text, numero_factura text)` (dinero).
  - `recetas(vigente_desde date, nota text, unique (empresa_id, vigente_desde))`, `receta_lineas(receta_id references recetas on delete cascade, insumo_id references insumos, cantidad_diaria numeric(12,2) check > 0)`.
  - `mezclas(fecha date, receta_id references recetas, cabezas int, unique (empresa_id, fecha))`; FK `insumo_movimientos.mezcla_id references mezclas on delete cascade`.
  - RLS: select `es_miembro` en todas menos `insumo_compras` (`ve_dinero`). Escritura: `insumo_movimientos` con `opera`; `insumos`, `insumo_compras`, `recetas`, `receta_lineas`, `mezclas` con `administra`. Auditoría en todas.

- [ ] **Step 1: Write the failing tests:** el peón ve `insumo_movimientos` pero 0 filas de `insumo_compras`; el peón registra una salida; el peón no crea receta (`/row-level security/`); segunda mezcla con la misma fecha → `/duplicate key/`; borrar una mezcla borra sus salidas.
- [ ] **Step 2:** Run `npx vitest run test/migraciones-insumos.test.ts` → FAIL.
- [ ] **Step 3:** Escribir la migración.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Tablas de insumos, recetas y mezclas"`

---

### Task 5: Tablas de dinero

**Files:**
- Create: `supabase/migrations/20261124000400_dinero.sql`
- Test: `mcp/test/migraciones-dinero.test.ts`

**Interfaces:**
- Produces (SQL; todas con select `ve_dinero` y escritura `administra`, auditoría):
  - `gastos(fecha date, categoria text check in ('paca','alimento','empleado','veterinario','combustible','mantenimiento','otro'), descripcion text, monto numeric(14,2) check > 0, asignacion text check in ('general','zona','animales'), zona_id uuid references zonas, documento_id uuid)`.
  - `costos_animal(animal_id references animales on delete cascade, fecha date, concepto text check in ('gasto','alimento_estabulado'), monto numeric(14,2), gasto_id uuid references gastos on delete cascade, mezcla_id uuid references mezclas on delete cascade)`.
  - `precios_mercado(fecha date, alcance text check in ('animal','tipo','global'), animal_id uuid references animales on delete cascade, tipo text, precio_kg numeric(12,2) check > 0)`.
  - `referencias_precio(fecha date, fuente text check in ('subasta','planta'), lugar text, tipo text, base text check in ('en_pie','canal'), precio_kg numeric(12,2))`.
  - `ventas_lotes(fecha date, subasta text, comision_pct numeric(5,2), adelanto numeric(14,2) default 0, n_liquidacion text, camionero text, estado text default 'en_subasta' check in ('en_subasta','liquidado'))`.
  - `ventas(lote_id references ventas_lotes on delete cascade, animal_id uuid unique references animales on delete cascade, id_venta text, peso_venta_kg numeric(8,2), precio_kg numeric(12,2), flete numeric(14,2) default 0, obs text)`.

- [ ] **Step 1: Write the failing tests:** el contador lee `gastos` y `ventas` pero no inserta (`/row-level security/`); el administrador inserta un gasto; el peón cuenta 0 filas en cada una de las seis tablas.
- [ ] **Step 2:** Run `npx vitest run test/migraciones-dinero.test.ts` → FAIL.
- [ ] **Step 3:** Escribir la migración.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Tablas de gastos, costos, precios y ventas"`

---

### Task 6: Cálculos de ganado y zonas

**Files:**
- Create: `mcp/src/calculos/ganado.ts`
- Test: `mcp/test/calculos-ganado.test.ts`

**Interfaces:**
- Produces:
```ts
export interface Mov { animalId: string; fecha: string; orden: string; zonaOrigenId: string | null; zonaDestinoId: string | null }
export function diasEntre(desde: string, hasta: string): number;
export function ubicacionActual(movs: Mov[], hasta?: string): Map<string, string | null>; // animal → zona (null = fuera de la finca)
export function animalesEnZona(movs: Mov[], zonaId: string, fecha: string): string[];
export interface EstadoZona { zonaId: string; cabezas: number; ocupadaDesde: string | null; diasOcupada: number | null; libreDesde: string | null; diasDescanso: number | null }
export function estadoZonas(movs: Mov[], zonaIds: string[], hoy: string): EstadoZona[];
export type Region = 'pacifico_norte' | 'pacifico_central' | 'pacifico_sur' | 'valle_central' | 'zona_norte' | 'caribe';
export function epoca(region: Region, fecha: string): 'seca' | 'lluviosa';
export interface Pesada { fecha: string; pesoKg: number }
export interface Ganancia { pesoActualKg: number; gananciaTotalKg: number; kgDiaTotal: number | null; gananciaUltimaKg: number | null; kgDiaUltima: number | null }
export function gananciaPeso(ingreso: Pesada, pesadas: Pesada[]): Ganancia;
```
Movimientos del mismo día se ordenan por `orden` (el `creado_en` en ISO). `epoca`: `caribe` y `zona_norte` siempre `lluviosa`; las demás `seca` de diciembre a abril y `lluviosa` de mayo a noviembre. Una zona que nunca tuvo animales devuelve `libreDesde: null` y `diasDescanso: null`.

- [ ] **Step 1: Write the failing tests**
```ts
it('días entre fechas como la app vieja', () => {
  expect(diasEntre('2026-02-01', '2026-06-01')).toBe(120);
  expect(diasEntre('2026-06-01', '2026-02-01')).toBe(0);
});
it('Panamá descansa desde que sale el ganado', () => {
  const movs = [ingreso('A1', 'panama', '2026-02-01'), ingreso('A2', 'panama', '2026-02-01'),
    traslado('A1', 'panama', 'bajo1', '2026-06-01'), traslado('A2', 'panama', 'bajo1', '2026-06-01')];
  expect(estadoZonas(movs, ['panama', 'bajo1'], '2026-06-20')).toEqual([
    { zonaId: 'panama', cabezas: 0, ocupadaDesde: null, diasOcupada: null, libreDesde: '2026-06-01', diasDescanso: 19 },
    { zonaId: 'bajo1', cabezas: 2, ocupadaDesde: '2026-06-01', diasOcupada: 19, libreDesde: null, diasDescanso: null }]);
});
it('un animal vendido queda fuera', () => { /* movimiento con zonaDestinoId null → ubicacionActual(...).get('A1') === null */ });
it('época por región', () => {
  expect(epoca('pacifico_norte', '2027-01-15')).toBe('seca');
  expect(epoca('pacifico_norte', '2026-07-01')).toBe('lluviosa');
  expect(epoca('caribe', '2027-01-15')).toBe('lluviosa');
});
it('ganancia de peso total y última', () => {
  expect(gananciaPeso({ fecha: '2026-01-01', pesoKg: 300 },
    [{ fecha: '2026-01-31', pesoKg: 327 }, { fecha: '2026-01-16', pesoKg: 315 }]))
    .toEqual({ pesoActualKg: 327, gananciaTotalKg: 27, kgDiaTotal: 0.9, gananciaUltimaKg: 12, kgDiaUltima: 0.8 });
});
```
- [ ] **Step 2:** Run `npx vitest run test/calculos-ganado.test.ts` → FAIL.
- [ ] **Step 3:** Implementar las funciones con las firmas de arriba (`kgDia*` redondeado a 2 decimales).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Cálculos de ubicación, descanso de zonas y ganancia de peso"`

---

### Task 7: Cálculos de insumos y estabulado

**Files:**
- Create: `mcp/src/calculos/insumos.ts`
- Test: `mcp/test/calculos-insumos.test.ts`

**Interfaces:**
- Produces:
```ts
export interface MovInsumo { fecha: string; tipo: 'entrada' | 'salida' | 'ajuste'; cantidad: number }
export function existencias(movs: MovInsumo[], hasta?: string): number;
export function consumoDiarioPromedio(movs: MovInsumo[], hoy: string, dias?: number): number; // salidas de los últimos `dias` (por defecto 14), hoy incluido
export function diasQueAlcanza(existencia: number, consumoDiario: number): number | null; // piso; null si no hay consumo
export interface CompraInsumo { cantidad: number; costoUnitario: number }
export function costoPromedio(compras: CompraInsumo[]): number | null; // promedio ponderado; null si no hay compras con costo
export interface CostoMezcla { total: number; incompleto: boolean; sinCosto: string[] }
export function costoMezcla(lineas: { insumoId: string; cantidad: number }[], costos: Map<string, number | null>): CostoMezcla;
```

- [ ] **Step 1: Write the failing tests**
```ts
it('de 300 pacas quedan 200 el 25 de diciembre', () => {
  const movs = [{ fecha: '2026-12-01', tipo: 'entrada', cantidad: 300 },
    ...diasDe('2026-12-01', '2026-12-25').map((f) => ({ fecha: f, tipo: 'salida', cantidad: 2 })),
    { fecha: '2026-12-10', tipo: 'salida', cantidad: 50 }];
  expect(existencias(movs, '2026-12-25')).toBe(200);
  expect(consumoDiarioPromedio(movs, '2026-12-25')).toBe(2);
  expect(diasQueAlcanza(200, 2)).toBe(100);
});
it('un ajuste negativo resta', () => { /* entrada 10, ajuste -3 → 7 */ });
it('sin consumo no hay días', () => { expect(diasQueAlcanza(10, 0)).toBeNull(); });
it('costo promedio ponderado', () => {
  expect(costoPromedio([{ cantidad: 300, costoUnitario: 3500 }, { cantidad: 100, costoUnitario: 3900 }])).toBe(3600);
  expect(costoPromedio([])).toBeNull();
});
it('mezcla con un insumo sin costo queda incompleta', () => {
  expect(costoMezcla([{ insumoId: 'paca', cantidad: 2 }, { insumoId: 'coquito', cantidad: 50 }],
    new Map([['paca', 3600], ['coquito', null]])))
    .toEqual({ total: 7200, incompleto: true, sinCosto: ['coquito'] });
});
```
(`diasDe(desde, hasta)`: ayudante local que lista fechas ISO.)
- [ ] **Step 2:** Run `npx vitest run test/calculos-insumos.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Cálculos de existencias, consumo y costo de mezcla"`

---

### Task 8: Cálculos de dinero

**Files:**
- Create: `mcp/src/calculos/dinero.ts`
- Test: `mcp/test/calculos-dinero.test.ts`

**Interfaces:**
- Produces:
```ts
export function redondear2(n: number): number;
export function repartir(monto: number, n: number): number; // parte de cada uno, redondeo como la app vieja
export interface VentaLiquidada { fecha: string; comisionPct: number | null; flete: number }
export function parametrosVenta(liquidadas: VentaLiquidada[]): { comisionPct: number; fletePromedio: number }; // últimas 20 por fecha; comisión = la última no nula, si no 3.5
export function precioMinimo(a: { totalCompra: number; costos: number; pesoKg: number }, p: { comisionPct: number; fletePromedio: number }): number | null;
export interface LineaLote { pesoKg: number; precioKg: number; flete: number; totalCompra: number; costos: number }
export interface Liquidacion { monto: number; comision: number; adelanto: number; flete: number; totalCompra: number; costos: number; neto: number;
  porAnimal: { monto: number; comision: number; adelanto: number; neto: number }[] }
export function liquidarLote(lineas: LineaLote[], comisionPct: number, adelanto: number): Liquidacion;
export interface PrecioMercado { fecha: string; orden: string; alcance: 'animal' | 'tipo' | 'global'; animalId: string | null; tipo: string | null; precioKg: number }
export function precioMercadoVigente(animal: { id: string; tipo: string; precioKgCompra: number }, precios: PrecioMercado[]): { precioKg: number; desde: string | null; fuente: 'animal' | 'tipo' | 'global' | 'compra' };
export function rentabilidad(a: { totalCompra: number; costos: number; pesoKg: number; precioMercadoKg: number; fechaIngreso: string }, hoy: string): { valorMercado: number; ganancia: number; dias: number; porDia: number | null };
```
Fórmulas de la app vieja (`precios.js`, `ventas.js`): precio mínimo `(totalCompra + costos + fletePromedio) / (pesoKg × (1 − comisionPct/100))`, `null` si `pesoKg <= 0` o `comisionPct >= 100`. Lote: comisión total `monto × pct/100`, por animal `comisión/n` y `adelanto/n`; neto por animal `monto − totalCompra − comisión − adelanto − flete − costos`. Precio de mercado: gana la entrada aplicable **más reciente** (por `fecha`, luego `orden`), sea individual, por tipo o global, igual que en la app vieja donde fijar un precio sobrescribe; sin entradas, el precio de compra con `fuente: 'compra'`.

- [ ] **Step 1: Write the failing tests**
```ts
it('reparto como la app vieja', () => { expect(repartir(1000, 3)).toBe(333.33); });
it('parámetros de venta', () => {
  expect(parametrosVenta([])).toEqual({ comisionPct: 3.5, fletePromedio: 0 });
  expect(parametrosVenta([v('2026-09-01', 3, 10000), v('2026-10-01', null, 20000), v('2026-11-01', 4, 30000)]))
    .toEqual({ comisionPct: 4, fletePromedio: 20000 });
});
it('precio mínimo', () => {
  expect(precioMinimo({ totalCompra: 600000, costos: 50000, pesoKg: 400 }, { comisionPct: 3.5, fletePromedio: 10000 }))
    .toBeCloseTo(1709.84, 2);
  expect(precioMinimo({ totalCompra: 1, costos: 0, pesoKg: 0 }, { comisionPct: 3.5, fletePromedio: 0 })).toBeNull();
});
it('liquidación de un lote', () => {
  const r = liquidarLote([
    { pesoKg: 450, precioKg: 1500, flete: 5000, totalCompra: 600000, costos: 30000 },
    { pesoKg: 500, precioKg: 1500, flete: 5000, totalCompra: 650000, costos: 20000 }], 3.5, 20000);
  expect(r.monto).toBe(1425000); expect(r.comision).toBe(49875); expect(r.neto).toBe(45125);
  expect(r.porAnimal.map((x) => x.neto)).toEqual([5062.5, 40062.5]);
});
it('el precio de mercado más reciente gana', () => { /* animal 1600 (09-01), global 1400 (10-01), tipo Novillo 1500 (11-01) → 1500, fuente 'tipo' */ });
it('sin precios se usa el de compra', () => { /* → { precioKg: precioKgCompra, desde: null, fuente: 'compra' } */ });
it('rentabilidad', () => {
  expect(rentabilidad({ totalCompra: 600000, costos: 50000, pesoKg: 450, precioMercadoKg: 1500, fechaIngreso: '2026-08-01' }, '2026-11-01'))
    .toEqual({ valorMercado: 675000, ganancia: 25000, dias: 92, porDia: 271.74 });
});
```
- [ ] **Step 2:** Run `npx vitest run test/calculos-dinero.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Cálculos de precio mínimo, liquidación y rentabilidad"`

---

### Task 9: Avisos

**Files:**
- Create: `mcp/src/calculos/avisos.ts`
- Test: `mcp/test/calculos-avisos.test.ts`

**Interfaces:**
- Consumes: `EstadoZona`, `epoca`, `Region` (Task 6).
- Produces:
```ts
export type TipoAviso = 'mas_90_dias' | 'en_perdida' | 'sin_precio' | 'sin_ubicacion' | 'zona_lista' | 'rotar_zona' | 'insumo_bajo' | 'mezcla_sin_costo';
export interface Aviso { tipo: TipoAviso; refId: string; texto: string; dinero: boolean }
export interface EntradaAvisos {
  region: Region;
  animales: { id: string; arete: string; diasEnFinca: number; zonaId: string | null; ganancia: number | null; precioActualizado: boolean }[];
  zonas: { estado: EstadoZona; nombre: string; descansoLluviosaDias: number; descansoSecaDias: number; ocupacionMaxDias: number | null }[];
  insumos: { id: string; nombre: string; diasQueAlcanza: number | null; avisoDias: number }[];
  mezclasIncompletas: { fecha: string; sinCosto: string[] }[];
}
export function calcularAvisos(e: EntradaAvisos, hoy: string): Aviso[];
export function avisosPara(avisos: Aviso[], veDinero: boolean): Aviso[];
```
Reglas: `mas_90_dias` si `diasEnFinca > 90`; `en_perdida` si `ganancia < 0` (dinero); `sin_precio` si `!precioActualizado` (dinero); `sin_ubicacion` si `zonaId === null`; `zona_lista` si `diasDescanso >=` el objetivo de la época de hoy; `rotar_zona` si `ocupacionMaxDias != null && diasOcupada > ocupacionMaxDias`; `insumo_bajo` si `diasQueAlcanza != null && diasQueAlcanza < avisoDias`; `mezcla_sin_costo` (dinero) por cada mezcla incompleta. Textos en español de usted, por ejemplo `"Panamá Afuera ya cumplió 45 días de descanso: está lista para entrar."`.

- [ ] **Step 1: Write the failing tests:** un caso por regla con el `tipo` y `refId` esperados; Panamá con 45 días de descanso en enero (`pacifico_norte`, seca, objetivo 45) → `zona_lista`, con 44 → nada; en julio con 30 → `zona_lista`; `avisosPara(lista, false)` quita `en_perdida`, `sin_precio` y `mezcla_sin_costo`.
- [ ] **Step 2:** Run `npx vitest run test/calculos-avisos.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Avisos de ganado, zonas e insumos"`

---

### Task 10: Conexión a Postgres, token e identidad

**Files:**
- Create: `mcp/src/db/pg.ts`, `mcp/src/auth/token.ts`, `mcp/src/auth/identidad.ts`, `mcp/src/errores.ts`
- Test: `mcp/test/auth.test.ts`

**Interfaces:**
- Consumes: `Db`, `comoUsuario` (Task 1), `mi_rol` (Task 2).
- Produces:
```ts
// errores.ts
export class ErrorFinca extends Error {}      // mensaje para el usuario, en español
export class ErrorToken extends Error {}      // 401
export class ErrorAcceso extends Error {}     // 403
// db/pg.ts
export function crearDbPg(url: string): Db;   // Pool de pg; transaccion = begin/commit/rollback en un cliente
// auth/token.ts
export type Verificador = (token: string) => Promise<{ usuarioId: string }>;
export function crearVerificador(cfg: { jwksUrl?: string; secreto?: string }): Verificador; // jose: JWKS remoto o HS256; exige sub y aud 'authenticated'
// auth/identidad.ts
export function resolverIdentidad(db: Db, usuarioId: string, empresaId: string, canal: Canal): Promise<Identidad>; // ErrorAcceso si mi_rol es null
```
`crearDbPg` no se prueba contra un Postgres real en este plan (no hay Docker); se prueba en el plan 5 contra Supabase.

- [ ] **Step 1: Write the failing tests:** token HS256 firmado con `jose` (`sub`, `aud: 'authenticated'`, vence en 1 h) → `{ usuarioId }`; firma con otro secreto → `ErrorToken`; vencido → `ErrorToken`; sin `sub` → `ErrorToken`; `resolverIdentidad` del peón en BIV → `rol: 'peon'`; de `dueno2` en BIV → `ErrorAcceso`.
- [ ] **Step 2:** Run `npx vitest run test/auth.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Token, identidad y conexión a Postgres"`

---

### Task 11: Servidor MCP, permisos por puesto y consultas de ganado

**Files:**
- Create: `mcp/src/servidor.ts`, `mcp/src/auth/permisos.ts`, `mcp/src/herramientas/formato.ts`, `mcp/src/herramientas/comun.ts`, `mcp/src/herramientas/ganado.ts`, `mcp/src/dominio/cargar.ts`
- Test: `mcp/test/ayuda/mcp.ts`, `mcp/test/herramientas-consultas.test.ts`, `mcp/test/formato.test.ts`

**Interfaces:**
- Consumes: Tasks 1, 6, 8, 10.
- Produces:
```ts
// servidor.ts
export interface Contexto { db: Db; identidad: Identidad; hoy: () => string }
export function crearServidor(ctx: Contexto): McpServer;   // registra solo las herramientas que permite el puesto
// auth/permisos.ts
export const PERMISOS: Record<string, readonly Rol[]>;     // tabla completa abajo
export function puede(rol: Rol, herramienta: string): boolean;
export function veDinero(rol: Rol): boolean;
// herramientas/comun.ts
export function agregar(server: McpServer, ctx: Contexto, nombre: string, def: { description: string; inputSchema: ZodRawShape; annotations: ToolAnnotations },
  fn: (args: any, tx: Tx) => Promise<{ texto: string; datos: Record<string, unknown> }>): void; // salta si !puede; corre fn dentro de comoUsuario; ErrorFinca → resultado isError
export function buscarAnimalPorArete(tx: Tx, empresaId: string, arete: string): Promise<{ id: string; estado: string; fecha_ingreso: string; peso_ingreso_kg: number; tipo: string }>; // ErrorFinca "No encontré el animal <arete>."
export function buscarZona(tx: Tx, empresaId: string, nombreOId: string): Promise<{ id: string; nombre: string; tipo: string }>; // sin distinguir mayúsculas ni tildes
// herramientas/formato.ts
export function colones(n: number): string; export function kg(n: number): string; export function fecha(iso: string): string;
export function tabla(columnas: string[], filas: (string | number | null)[][]): string;  // tabla markdown, una fila por registro
// dominio/cargar.ts
export function cargarMovimientos(tx: Tx, empresaId: string): Promise<Mov[]>;
export interface AnimalCargado { id: string; arete: string; tipo: string; estado: 'en_finca' | 'vendido' | 'muerto'; fechaIngreso: string; pesoIngresoKg: number;
  pesoActualKg: number; zonaId: string | null; zona: string | null; diasEnFinca: number; ganancia: Ganancia; cd: boolean | null; iv: boolean | null;
  totalCompra?: number; precioKgCompra?: number; costos?: number; precioMercado?: { precioKg: number; desde: string | null; fuente: string } }
export function cargarAnimales(tx: Tx, empresaId: string, conDinero: boolean): Promise<AnimalCargado[]>; // los campos opcionales solo si conDinero
```
- `PERMISOS` (todas las herramientas del plan; las tareas 12 a 15 las implementan):
  - Los 4 puestos: `resumen_finca`, `buscar_animales`, `ganado_por_zona`, `historial_animal`, `estado_zonas`, `resumen_pesas`, `existencias_insumos`, `avisos`, `lista_defunciones`.
  - `dueno`, `administrador`, `contador`: `costo_estabulado`, `resumen_gastos`, `rentabilidad`, `historial_ventas`, `referencias_precio`.
  - `dueno`, `administrador`, `peon`: `mover_animales`, `registrar_pesa`, `registrar_muerte`, `registrar_salida_insumo`, `registrar_conteo_insumo`.
  - `dueno`, `administrador`: `registrar_compra`, `registrar_entrada_insumo`, `cambiar_receta_mixer`, `aplicar_recetas_pendientes`, `anular_mezcla`, `registrar_gasto`, `fijar_precio_mercado`, `registrar_referencia_precio`, `crear_lote_venta`, `registrar_liquidacion_venta`, `editar_registro`, `eliminar_registro`.
  - `dueno`: `historial_cambios`.
- Esta tarea implementa: `buscar_animales { texto?: string; tipo?: string; zona?: string; estado?: 'en_finca'|'vendido'|'muerto' (por defecto en_finca) }` → `{ animales: AnimalCargado[] }`, `ganado_por_zona {}` → `{ zonas: { zona; tipo; cabezas; kg }[]; sinUbicacion: number }`, `historial_animal { arete }` (movimientos, pesas, y para quien ve dinero: compra, costos y precio de mercado), `estado_zonas {}` (cabezas, días ocupada o en descanso, objetivo de la época), `resumen_pesas { zona?: string; desde?: string }`.
- Produces (prueba, `test/ayuda/mcp.ts`): `clienteComo(db: Db, usuario: keyof typeof IDS, hoy?: string): Promise<Client>` (servidor + `InMemoryTransport.createLinkedPair()`, empresa BIV salvo `dueno2`).

- [ ] **Step 1: Write the failing tests**
```ts
it('el peón no ve herramientas de dinero ni de compra', async () => {
  const nombres = (await (await clienteComo(db, 'peon')).listTools()).tools.map((t) => t.name);
  expect(nombres).toContain('mover_animales');
  expect(nombres).not.toContain('registrar_compra');
  expect(nombres).not.toContain('rentabilidad');
});
it('buscar_animales no le da montos al peón', async () => {
  await sembrarAnimal(db, { arete: 'A1', zona: 'Bajo 1', precioKg: 1500, pesoKg: 300 });
  const r = await (await clienteComo(db, 'peon')).callTool({ name: 'buscar_animales', arguments: {} });
  expect(r.structuredContent.animales[0]).toMatchObject({ arete: 'A1', zona: 'Bajo 1' });
  expect(r.structuredContent.animales[0]).not.toHaveProperty('totalCompra');
});
it('estado_zonas da los días de descanso', async () => { /* escenario Panamá de la Tarea 6 sembrado en la base → Panamá Afuera diasDescanso 19 */ });
it('formato', () => { expect(fecha('2026-12-25')).toBe('25/12/2026'); expect(kg(327)).toBe('327,0 kg'); expect(colones(1050000)).toMatch(/^₡.*050.*000$/); });
```
- [ ] **Step 2:** Run `npx vitest run test/herramientas-consultas.test.ts test/formato.test.ts` → FAIL.
- [ ] **Step 3:** Implementar. `crearServidor` crea `new McpServer({ name: 'finca', version })` y llama a los `registrarHerramientas*` de cada módulo; cada herramienta se registra con `server.registerTool(nombre, { description, inputSchema, annotations }, handler)` y devuelve `{ content: [{ type: 'text', text }], structuredContent: datos }`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Servidor MCP con permisos por puesto y consultas de ganado"`

---

### Task 12: Registros de ganado

**Files:**
- Modify: `mcp/src/herramientas/ganado.ts`
- Test: `mcp/test/herramientas-ganado.test.ts`

**Interfaces:**
- Consumes: `agregar`, `buscarAnimalPorArete`, `buscarZona`, `cargarAnimales` (Task 11, de ahí salen `totalCompra` y `costos`); `gananciaPeso` (Task 6).
- Produces (herramientas):
  - `registrar_compra { fecha, subasta, numeroFactura?, camionero?, zona, animales: { arete, tipo, sexo?, raza?, color?, pesoKg, precioKg, flete?, cd?, iv?, obs? }[] }` → crea `compras`, `animales`, `compra_lineas` (`monto = round(pesoKg × precioKg)`, `total_compra = monto + flete`, igual que la app vieja) y un movimiento `ingreso`. Devuelve `{ compraId, animales: { id, arete }[], total }`.
  - `mover_animales { aretes: string[]; zona; fecha }` → un movimiento `traslado` por animal (también para los que están sin ubicación, con origen nulo); error si alguno no está en finca, si ya está en esa zona o si la fecha es anterior a su ingreso. Todo o nada.
  - `registrar_pesa { fecha; zona?; pesos: { arete; pesoKg }[] }` → `pesajes` + líneas; devuelve por animal la diferencia con la pesa anterior y kg/día.
  - `registrar_muerte { arete; fecha; lugar?; motivo?; obs? }` → `defunciones`, `estado = 'muerto'`, movimiento `muerte` con destino nulo; para quien ve dinero devuelve la pérdida (`totalCompra + costos`).

- [ ] **Step 1: Write the failing tests**
```ts
it('registrar_compra deja los toros en su potrero', async () => {
  const r = await llamar('dueno', 'registrar_compra', { fecha: '2026-11-23', subasta: 'Cañas', zona: 'Bajo 1',
    animales: [{ arete: 'T1', tipo: 'Toro', pesoKg: 300, precioKg: 1500, flete: 5000 }, { arete: 'T2', tipo: 'Toro', pesoKg: 320, precioKg: 1500 }] });
  expect(r.structuredContent.total).toBe(300 * 1500 + 5000 + 320 * 1500);
  expect((await llamar('peon', 'ganado_por_zona', {})).structuredContent.zonas.find((z) => z.zona === 'Bajo 1').cabezas).toBe(2);
});
it('arete repetido en finca: error y nada guardado', async () => { /* segunda compra con T1 → isError, texto /ya está en finca/, sigue habiendo 2 animales */ });
it('mover un animal de otra finca no se puede', async () => { /* animal de OTRA con arete X9; peón de BIV mueve X9 → isError /No encontré el animal X9/ */ });
it('mover con fecha anterior al ingreso falla', async () => { /* … */ });
it('registrar_pesa calcula la diferencia', async () => { /* T1 300 kg el 2026-11-23; pesa 315 el 2026-12-08 → diferencia 15, kgDia 1 */ });
it('registrar_muerte saca al animal de la zona', async () => { /* ganado_por_zona ya no lo cuenta; para dueño devuelve pérdida 455000 */ });
```
(`llamar(usuario, herramienta, args)`: ayudante local sobre `clienteComo`.)
- [ ] **Step 2:** Run `npx vitest run test/herramientas-ganado.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Registro de compras, movimientos, pesas y muertes"`

---

### Task 13: Insumos y estabulado

**Files:**
- Create: `mcp/src/herramientas/insumos.ts`, `mcp/src/dominio/estabulado.ts`
- Test: `mcp/test/herramientas-insumos.test.ts`

**Interfaces:**
- Consumes: Tasks 6, 7, 8, 11.
- Produces:
```ts
// dominio/estabulado.ts
export function aplicarRecetasPendientes(tx: Tx, empresaId: string, hasta: string): Promise<{ fecha: string; cabezas: number; costo: CostoMezcla }[]>;
export function anularMezcla(tx: Tx, empresaId: string, fecha: string): Promise<boolean>;
```
  `aplicarRecetasPendientes` recorre cada día desde `max(vigente_desde de la primera receta, última mezcla + 1)` hasta `hasta`: si ya hay mezcla ese día la salta; toma la receta vigente; cuenta los animales `en_finca` cuya ubicación ese día es una zona `estabulado`; si son 0 no crea nada; si no, crea la mezcla, una salida por línea de receta (`mezcla_id`) y un `costos_animal` `alimento_estabulado` por animal con `repartir(costo.total, cabezas)`. El costo de cada insumo es `costoPromedio` de sus compras hasta ese día.
- Herramientas: `existencias_insumos {}` → `{ insumo, unidad, existencia, consumoDiario, diasQueAlcanza }[]` (+ `costoPromedio` si ve dinero); `registrar_entrada_insumo { insumo; unidad?; fecha; cantidad; costoUnitario?; proveedor?; numeroFactura? }` (crea el insumo si no existe; `unidad` obligatoria en ese caso); `registrar_salida_insumo { insumo; fecha; cantidad; zona? }`; `registrar_conteo_insumo { insumo; fecha; cantidadContada }` → ajuste `contada − existencia`; `cambiar_receta_mixer { vigenteDesde; lineas: { insumo; cantidadDiaria }[] }`; `aplicar_recetas_pendientes { hasta? }` (por defecto hoy) → `{ aplicadas: { fecha; cabezas; costoTotal; incompleto }[] }`; `anular_mezcla { fecha }` (`destructiveHint: true`); `costo_estabulado { desde; hasta }` → por día: cabezas, costo total, costo por cabeza, incompleto.

- [ ] **Step 1: Write the failing tests**
```ts
// Escenario: paca 300 @ 3600 y coquito 1000 kg @ 250 el 2026-12-01; receta 2 pacas + 50 kg coquito desde 2026-12-01;
// 4 animales movidos a Estabulado el 2026-12-01 y un quinto vendido el 2026-11-30 (no cuenta).
it('aplica la receta cada día y reparte el costo', async () => {
  const r = await llamar('dueno', 'aplicar_recetas_pendientes', { hasta: '2026-12-03' });
  expect(r.structuredContent.aplicadas).toHaveLength(3);
  expect(existencia('Paca')).toBe(294);
  expect(costosAlimento('E1')).toBe(14775);                      // (7200 + 12500) / 4 = 4925 por día
});
it('correrlo dos veces no duplica', async () => { /* segunda llamada → aplicadas [] y Paca sigue en 294 */ });
it('días faltantes se aplican al volver', async () => { /* hasta 12-03, luego hasta 12-05 → 2 nuevas */ });
it('anular un día devuelve el insumo y el costo', async () => { /* anular 12-02 → Paca 296, E1 9850 */ });
it('insumo sin costo: mezcla incompleta y aviso', async () => { /* coquito sin costoUnitario → costo_estabulado incompleto true; avisos incluye mezcla_sin_costo para dueño */ });
it('conteo físico ajusta', async () => { /* existencia 294, contada 290 → ajuste -4, existencia 290 */ });
it('el peón ve existencias pero no costos', async () => { /* existencias_insumos del peón sin costoPromedio */ });
```
- [ ] **Step 2:** Run `npx vitest run test/herramientas-insumos.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Insumos, receta del mixer y costo del estabulado"`

---

### Task 14: Gastos, precios, ventas y resúmenes

**Files:**
- Create: `mcp/src/herramientas/dinero.ts`, `mcp/src/herramientas/resumen.ts`
- Test: `mcp/test/herramientas-dinero.test.ts`, `mcp/test/herramientas-resumen.test.ts`

**Interfaces:**
- Consumes: Tasks 6 a 9, 11, 13.
- Produces (herramientas):
  - `registrar_gasto { fecha; categoria; monto; descripcion?; asignacion: 'general'|'zona'|'animales'; zona?; aretes? }` → `gastos` + `costos_animal` concepto `gasto` con `repartir(monto, n)` entre los animales en finca de la zona ese día o los aretes dados; error si la zona no tiene animales.
  - `fijar_precio_mercado { alcance; precioKg; fecha; arete?; tipo? }`; `registrar_referencia_precio { fecha; fuente; lugar; tipo; base; precioKg }`.
  - `crear_lote_venta { fecha; subasta; comisionPct; adelanto?; nLiquidacion?; camionero?; animales: { arete; pesoKg; precioKg; flete?; idVenta?; obs? }[] }` → lote `en_subasta`, ventas, animales `vendido`, movimientos `venta`. Devuelve la liquidación estimada (`liquidarLote`), `bajoMinimo: string[]` (aretes con `precioKg <` precio mínimo calculado con su peso de venta) y `sinDocumentos: { arete; falta: ('CD'|'IV')[] }[]`, además de `textoWhatsApp` (encabezado `Lote dd/mm/aaaa · <subasta>`, una línea por animal `arete · tipo · kg · ₡/kg · monto` y una línea de total).
  - `registrar_liquidacion_venta { lote: string (id o n.º de liquidación); nLiquidacion?; comisionPct?; adelanto?; animales?: { arete; pesoKg?; precioKg?; flete? }[] }` → actualiza y marca `liquidado`; devuelve `liquidarLote`.
  - `rentabilidad { orden?: 'ganancia'|'porDia'|'dias' }`, `resumen_gastos { desde; hasta; agrupar?: 'categoria'|'zona'|'animal' }`, `avisos {}` (con `avisosPara` según el puesto).
  - `historial_ventas { desde?; hasta?; texto?; agrupar?: 'lote'|'animal' }` → por lote: fecha, subasta, estado, animales, monto, neto; por animal: las columnas del historial de la app vieja (arete, tipo, días en finca, pesos de compra y venta, ₡/kg de compra y venta, monto, comisión, adelanto, flete, gastos de finca, ganancia neta).
  - `lista_defunciones { desde?; hasta? }` → fecha, arete, tipo, lugar, motivo, días en finca; con `perdida` solo para quien ve dinero.
  - `referencias_precio { tipo? }` → por tipo: última venta propia liquidada (₡/kg, dónde y cuándo), promedio de los últimos 90 días y cantidad; más las referencias anotadas recientes (como `referenciasPropias` de `precios.js`).
  - `resumen_finca {}` → para todos: `enFinca`, `kgTotal`, `porZona: { zona; cabezas; kg }[]`; para quien ve dinero, además: `inversionTotal`, `inversionPromedio`, `valorMercado`, `conPrecioActualizado`, `gananciaEstimada`, `gastosMes`, `gastosAcumulados`, `gananciaMes` (neto de lotes liquidados este mes), `defunciones`, `perdidaDefunciones`. Son las tarjetas de "Inicio" de la app vieja.

- [ ] **Step 1: Write the failing tests**
```ts
it('gasto por zona se reparte solo entre los que están ahí', async () => {
  // Bajo 1: T1, T2 y T3; T3 murió ayer
  await llamar('admin', 'registrar_gasto', { fecha: HOY, categoria: 'veterinario', monto: 1000, asignacion: 'zona', zona: 'Bajo 1' });
  expect(costosDe('T1')).toBe(500); expect(costosDe('T3')).toBe(0);
});
it('lote de venta con avisos de mínimo y documentos', async () => { /* T1 sin IV y vendido bajo su mínimo → bajoMinimo ['T1'], sinDocumentos [{arete:'T1', falta:['IV']}] */ });
it('liquidación recalcula el neto', async () => { /* mismos números de la Tarea 8 → neto 45125 */ });
it('resumen_finca: el dueño ve dinero, el peón no', async () => {
  const d = (await llamar('dueno', 'resumen_finca', {})).structuredContent;
  const p = (await llamar('peon', 'resumen_finca', {})).structuredContent;
  expect(d).toHaveProperty('inversionTotal'); expect(p).not.toHaveProperty('inversionTotal');
  expect(p.enFinca).toBe(d.enFinca);
});
it('el contador consulta gastos pero no registra', async () => { /* listTools del contador incluye resumen_gastos y no registrar_gasto */ });
it('referencias por tipo salen de las ventas liquidadas', async () => { /* dos lotes de Novillo liquidados (1500 y 1600 ₡/kg, el segundo más reciente) → ultima 1600, promedio90 1550, n 2 */ });
it('lista_defunciones: la pérdida solo para quien ve dinero', async () => { /* … */ });
```
- [ ] **Step 2:** Run `npx vitest run test/herramientas-dinero.test.ts test/herramientas-resumen.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Gastos, precios, ventas, rentabilidad y resumen de la finca"`

---

### Task 15: Editar, eliminar e historial de cambios

**Files:**
- Create: `mcp/src/herramientas/registros.ts`
- Test: `mcp/test/herramientas-registros.test.ts`

**Interfaces:**
- Consumes: Tasks 2 a 5, 11.
- Produces (herramientas):
  - `editar_registro { tabla; id; cambios: Record<string, string | number | boolean | null> }` y `eliminar_registro { tabla; id }` (`destructiveHint: true`). Solo tablas y columnas de esta lista; cualquier otra → `ErrorFinca`:
    - `animales`: arete, tipo, sexo, raza, color, fecha_ingreso, peso_ingreso_kg, cd, iv, obs
    - `compra_lineas`: precio_kg, flete (recalcula `monto = round(peso_ingreso_kg × precio_kg)` y `total_compra = monto + flete`; también al editar `animales.peso_ingreso_kg`)
    - `compras`: fecha, subasta, numero_factura, camionero, obs
    - `movimientos`: fecha; `pesaje_lineas`: peso_kg; `pesajes`: fecha, nota
    - `insumo_movimientos`: fecha, cantidad, nota; `insumo_compras`: costo_unitario, proveedor, numero_factura
    - `gastos`: fecha, categoria, descripcion (para cambiar el monto o el reparto se elimina y se registra de nuevo; la descripción de la herramienta lo dice)
    - `precios_mercado`: fecha, precio_kg; `ventas`: id_venta, peso_venta_kg, precio_kg, flete, obs; `ventas_lotes`: fecha, subasta, comision_pct, adelanto, n_liquidacion, camionero
    - `zonas`: nombre, tipo, hectareas, pasto, descanso_lluviosa_dias, descanso_seca_dias, ocupacion_max_dias, activa
    - `defunciones`: fecha, lugar, motivo, obs
  - Eliminar un animal borra en cascada sus movimientos, pesas, línea de compra, costos, venta y defunción (igual que la app vieja).
  - `historial_cambios { desde?; tabla?; limite? (50) }` → filas de `auditoria` con fecha, quién, canal, acción y qué cambió.
  - Permisos: los de RLS deciden; `editar_registro`/`eliminar_registro` solo los ven `dueno` y `administrador`.

- [ ] **Step 1: Write the failing tests:** editar el precio de compra de T1 recalcula `total_compra`; editar una columna fuera de la lista → `isError`; eliminar un animal borra sus costos y movimientos; `historial_cambios` del dueño muestra el valor anterior y nuevo con canal `prueba`; el administrador no ve `historial_cambios`; el administrador de BIV no puede editar un id de OTRA (`isError`, "no encontrado").
- [ ] **Step 2:** Run `npx vitest run test/herramientas-registros.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Editar y eliminar con huella, e historial de cambios"`

---

### Task 16: Servidor HTTP, modo de desarrollo y prueba con Claude Code

**Files:**
- Create: `mcp/src/http.ts`, `mcp/src/index.ts`, `mcp/scripts/semilla-dev.ts`, `mcp/scripts/token-dev.ts`, `mcp/.env.ejemplo`, `mcp/LEAME.md`
- Test: `mcp/test/http.test.ts`

**Interfaces:**
- Consumes: `crearServidor` (Task 11), `crearVerificador`, `resolverIdentidad` (Task 10), `crearDbPglite` (Task 1), `crearDbPg` (Task 10).
- Produces:
```ts
export function crearApp(o: { db: Db; verificar: Verificador; hoy?: () => string }): import('node:http').Server;
```
  Rutas: `GET /salud` → 200 `{"ok":true}`; `POST /mcp` → lee `Authorization: Bearer`, `X-Empresa` (uuid) y `X-Canal` (por defecto `app`), resuelve la identidad, crea un servidor y un `StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })` por solicitud (sin sesiones) y llama a `transport.handleRequest(req, res, cuerpo)`; `GET`/`DELETE /mcp` → 405. Errores: `ErrorToken` → 401, `ErrorAcceso` → 403, cuerpo `{"error": "<mensaje en español>"}`.
- `index.ts` lee: `PORT` (3100), `DATABASE_URL` o `DB_LOCAL` (carpeta de PGlite persistente para desarrollo, por defecto `../.datos-dev`), `SUPABASE_JWKS_URL` o `JWT_SECRET`.
- `semilla-dev.ts`: crea en `DB_LOCAL` la empresa "Finca Demo" con las zonas de BIV y un dueño, 20 animales en 3 zonas, una receta, pacas y coquito con costo, un mes de pesas y dos gastos. `token-dev.ts`: imprime un token HS256 del dueño demo (1 semana) y el id de la empresa.

- [ ] **Step 1: Write the failing tests** (servidor en puerto 0 con PGlite sembrado; cliente real `Client` + `StreamableHTTPClientTransport` con `requestInit.headers`):
```ts
it('salud', async () => { expect((await fetch(`${url}/salud`)).status).toBe(200); });
it('sin token: 401', async () => { /* POST /mcp sin Authorization → 401 */ });
it('empresa ajena: 403', async () => { /* token de dueno2 con X-Empresa BIV → 403 */ });
it('el dueño lista y llama herramientas por HTTP', async () => {
  const c = await clienteHttp(tokenDe('dueno'), IDS.biv);
  expect((await c.listTools()).tools.map((t) => t.name)).toContain('resumen_finca');
  expect((await c.callTool({ name: 'resumen_finca', arguments: {} })).structuredContent).toHaveProperty('enFinca');
});
```
- [ ] **Step 2:** Run `npx vitest run test/http.test.ts` → FAIL.
- [ ] **Step 3:** Implementar `http.ts`, `index.ts`, los dos scripts, `.env.ejemplo` y `LEAME.md` (cómo arrancar, sembrar, sacar el token y conectar Claude Code).
- [ ] **Step 4:** Run `npx vitest run` (toda la suite) → PASS.
- [ ] **Step 5: Prueba manual con Claude Code**
```bash
cd mcp && JWT_SECRET=dev-secreto npx tsx scripts/semilla-dev.ts
JWT_SECRET=dev-secreto npx tsx scripts/token-dev.ts      # imprime TOKEN y EMPRESA
JWT_SECRET=dev-secreto npm run dev                       # escucha en http://localhost:3100
claude mcp add --transport http finca-dev http://localhost:3100/mcp --header "Authorization: Bearer <TOKEN>" --header "X-Empresa: <EMPRESA>"
```
  Expected: en una sesión nueva de Claude Code, "¿cómo está la finca?" llama a `resumen_finca`, y "¿cuántas pacas quedan?" llama a `existencias_insumos`, con números de la semilla.
- [ ] **Step 6: Commit** `"Servidor HTTP del MCP, modo de desarrollo y guía de prueba"`
