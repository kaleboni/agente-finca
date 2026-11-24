# Fase 1, plan 2 de 5: el agente (eve), el chat web y los recordatorios

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que un miembro de la finca entre a una app web, converse con el agente (Claude vía eve) sobre su finca con sus permisos, confirme cada registro antes de que se guarde, reciba recordatorios diarios y semanales, y que el consumo de IA quede medido por finca con su tope.

**Architecture:** Tres paquetes en el mismo repo. `mcp/` (plan 1) suma rutas para la app y para el servicio, tokens firmados por el agente, notificaciones, consumo de IA y tareas programadas, siempre con los cálculos en `src/calculos/`. `agente/` es un proyecto eve: su canal web verifica al usuario contra el MCP, su conexión MCP habla con la identidad de ese usuario, cada escritura pide confirmación, un hook registra el consumo y dos schedules disparan las tareas del MCP. `app/` es una PWA React (Vite) con `useEveAgent`: entrar, elegir finca, chat con tarjetas de confirmación, avisos y consumo.

**Tech Stack:** Node 26, npm, TypeScript (ESM), vitest 5, eve 1.4 (`eve`, `ai` ^7, `zod` ^4), jose, React 19, Vite 8, react-markdown + remark-gfm, @testing-library/react, jsdom.

**Spec:** `docs/superpowers/specs/2026-11-23-agente-finca-design.md` (secciones 5.1, 5.2, 5.4, 6, 9, 10, 11, 13). Se construye sobre el plan 1 (`docs/superpowers/plans/2026-11-23-fase1-plan1-nucleo-mcp.md` y sus decisiones en `2026-11-23-fase1-plan1-decisiones.md`).

## Global Constraints

- Rama `plan2-agente-chat` creada desde `plan1-nucleo-mcp` (el PR #1 aún no está fusionado). Paquetes: `mcp/` (existe), `agente/` y `app/` (nuevos). Los comandos de prueba corren desde cada paquete.
- Node 26, npm, ESM, TypeScript estricto. Código y textos en español sin tildes en identificadores; la app y el agente hablan de usted, español de Costa Rica.
- **El agente nunca toca Postgres:** todo pasa por el MCP, sea por la conexión MCP (herramientas) o por rutas HTTP del MCP (`/yo`, `/perfil`, `/notificaciones`, `/consumo`, `/tareas/*`).
- **Modelo:** `anthropic("claude-opus-5-5")` de `eve/models/anthropic`, que lee `ANTHROPIC_API_KEY` del `.env` de `agente/`. Al llegar al tope del mes: `claude-haiku-5-5`. `AGENTE_MODELO` puede fijar otro id para pruebas. La llave la pega Kalid en `agente/.env` con el Bloc de notas; nunca se imprime ni se pide en el chat.
- `defaultTools: false` en `agent/agent.ts`: sin bash, archivos ni sandbox (no hay Docker).
- **Secretos (nunca en argumentos de herramientas ni en el texto que ve el modelo):** `AGENTE_MCP_SECRETO` (tokens que el agente firma por usuario: HS256, `iss: "agente-finca"`, `aud: "finca-mcp"`, vencen a los 5 min) y `TAREAS_SECRETO` (rutas de servicio del MCP). Van en `mcp/.env` y `agente/.env`.
- Puertos de desarrollo: MCP 3100, `eve dev` 2000, Vite 5173. Vite reenvía `/eve` y `/.well-known/workflow` a 2000 y `/api/*` al MCP (quitando `/api`).
- **Confirmaciones:** una herramienta del MCP con `readOnlyHint: true` corre sin preguntar; cualquier otra pide aprobación (`"user-approval"`). En la app es la tarjeta "Confirmar / Corregir".
- Conversaciones privadas: cada sesión de eve es de un usuario y una finca; cambiar de finca abre otra sesión. El dueño ve el historial de cambios, no los chats.
- Recordatorios deterministas en el MCP (no gastan IA); llegan como notificación en la app y, si el navegador lo permite, como notificación del sistema. Planilla y CCSS llegan en el plan 4.
- Ninguna prueba llama al modelo real. La lógica del agente se prueba en sus módulos TypeScript; la prueba con el modelo real es manual (Tarea 16).
- Precios (USD por millón de tokens, de la referencia oficial de la API): `claude-opus-5-5` entrada 4, salida 20, lectura de caché 0,20; `claude-sonnet-5-5` 2 / 10 / 0,10; `claude-haiku-5-5` 0,10 / 0,50 (prompts de hasta 100 mil tokens). Escritura de caché = 1,25 × entrada (ventana de 5 min); lectura de caché de Haiku = 0,10 × entrada. Un modelo que no esté en la tabla se cobra con el precio de Opus 5.5 y se anota en el log.
- Commits pequeños por tarea, en español, con las líneas de atribución de la sesión.

## Review Focus

1. **El token del navegador vence a media conversación** (los de Supabase duran 1 h). Esperado: el agente sigue hablando con el MCP con su propio token por usuario (5 min, se renueva solo) y la app renueva el suyo; un token vencido en la ruta da 401 claro. Pruebas en Tareas 9 y 10.
2. **Alguien manda `X-Empresa` de una finca donde no es miembro** (o cambia de finca a media sesión). Esperado: 403 antes de cualquier llamada al modelo; la app abre una sesión nueva por finca. Prueba en Tarea 9.
3. **La tarea diaria corre dos veces el mismo día, o el servidor pasó días caído.** Esperado: no se duplican notificaciones (clave por episodio) y al volver solo se avisa lo vigente hoy, sin una avalancha de días viejos. Pruebas en Tarea 6.
4. **El tope de IA se alcanza a medio mes.** Esperado: desde ahí el agente usa Haiku y avisa en una línea; el aviso del 80 % le llega al dueño una sola vez por mes. Pruebas en Tareas 7 y 11.
5. **Un aviso de plata le llega al peón por notificación.** Esperado: los avisos de dinero solo van a dueño, administrador y contador, y cada quien solo lee sus propias notificaciones. Pruebas en Tareas 1 y 6.

---

### Task 1: Migración del plan 2: notificaciones, consumo de IA y conversación en la huella

**Files:**
- Create: `supabase/migrations/20261124000700_plan2.sql`
- Test: `mcp/test/migraciones-plan2.test.ts`

**Interfaces:**
- Produces (SQL):
  - `alter table auditoria add column conversacion text;` y `auditar()` guarda `nullif(current_setting('app.conversacion', true), '')`.
  - `notificaciones(id uuid pk default gen_random_uuid(), empresa_id uuid not null references empresas on delete cascade, usuario_id uuid not null, tipo text not null, clave text not null, texto text not null, dinero boolean not null default false, creado_en timestamptz not null default now(), leida_en timestamptz, unique (usuario_id, clave))`. RLS: select `usuario_id = auth.uid() and empresa_id in (select ids_es_miembro())`; `grant select, update (leida_en)`; update con la misma condición. Sin insert ni delete para `authenticated` (las escribe el sistema).
  - `consumo_ia(id uuid pk, empresa_id uuid not null references empresas on delete cascade, usuario_id uuid, sesion_id text, modelo text not null, tokens_entrada int not null default 0, tokens_salida int not null default 0, tokens_cache_lectura int not null default 0, tokens_cache_escritura int not null default 0, costo_usd numeric(12,6) not null, clave text not null unique, creado_en timestamptz not null default now())` + índice `(empresa_id, creado_en)`. RLS: select `empresa_id in (select ids_dueno())`; solo `grant select`.

- [ ] **Step 1: Write the failing tests:** cada quien lee solo sus notificaciones (peón 0 filas de las del dueño); el peón marca la suya como leída (`update notificaciones set leida_en = now()`) pero no puede cambiar `texto` (`permission denied`) ni insertar (`permission denied` o RLS); el dueño lee `consumo_ia`, el administrador y el peón 0 filas; nadie inserta en `consumo_ia` como `authenticated`; un movimiento hecho con `app.conversacion = 'sesion-1'` deja `auditoria.conversacion = 'sesion-1'`.
- [ ] **Step 2:** Run `npx vitest run test/migraciones-plan2.test.ts` → FAIL.
- [ ] **Step 3:** Escribir la migración.
- [ ] **Step 4:** Run → PASS; `npx vitest run` → toda la suite PASS.
- [ ] **Step 5: Commit** `"Notificaciones, consumo de IA y conversación en la huella"`

---

### Task 2: Identidad de punta a punta: tokens del agente y conversación

**Files:**
- Modify: `mcp/src/auth/token.ts`, `mcp/src/db/sesion.ts`, `mcp/src/tipos.ts`, `mcp/src/http.ts`, `mcp/src/index.ts`, `mcp/.env.ejemplo`
- Test: `mcp/test/auth.test.ts`, `mcp/test/http.test.ts`

**Interfaces:**
- Produces:
```ts
// tipos.ts
export interface Identidad { usuarioId: string; empresaId: string; rol: Rol; canal: Canal; conversacion?: string }
// auth/token.ts
export function crearVerificador(cfg: { jwksUrl?: string; secreto?: string; agenteSecreto?: string }): Verificador;
// Verificador: (token) => Promise<{ usuarioId: string; origen: 'usuario' | 'agente' }>
// Un token con iss "agente-finca" se verifica con agenteSecreto y aud "finca-mcp"; cualquier otro, como en el plan 1.
// db/sesion.ts
export function comoUsuario<T>(db: Db, quien: { usuarioId: string; canal: Canal; conversacion?: string }, fn: (tx: Tx) => Promise<T>): Promise<T>; // también set_config('app.conversacion')
```
- `http.ts` lee `X-Conversacion` (texto, máx. 200 caracteres) y lo pasa en la identidad. `index.ts` lee `AGENTE_MCP_SECRETO`.

- [ ] **Step 1: Write the failing tests:** token del agente (firmado con `AGENTE_MCP_SECRETO`, `iss: "agente-finca"`, `aud: "finca-mcp"`) → `{ usuarioId, origen: 'agente' }`; el mismo con `aud: "authenticated"` → `ErrorToken`; uno de usuario sigue dando `origen: 'usuario'`; por HTTP, `mover_animales` con token del agente y `X-Conversacion: ses-123` deja `auditoria.conversacion = 'ses-123'`.
- [ ] **Step 2:** Run `npx vitest run test/auth.test.ts test/http.test.ts` → FAIL.
- [ ] **Step 3:** Implementar (`decodeJwt` de jose para leer `iss` antes de verificar).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Tokens del agente por usuario y conversación en la huella"`

---

### Task 3: Rutas de la app en el MCP

**Files:**
- Create: `mcp/src/rutas/app.ts`, `mcp/src/rutas/comun.ts`
- Modify: `mcp/src/http.ts`, `mcp/scripts/semilla-dev.ts`, `mcp/scripts/demo.ts`
- Test: `mcp/test/http-app.test.ts`

**Interfaces:**
- Produces (todas con `Authorization: Bearer`; las que dicen "finca" piden además `X-Empresa`):
  - `GET /yo` → `{ usuarioId, empresas: { empresaId, nombre, rol }[] }` (sin finca).
  - `POST /dev/entrar` `{ email }` → `{ token, usuarioId }` firmado con `JWT_SECRET` (1 semana). Existe solo si el MCP corre con `DEV_LOGIN=1`, sin `DATABASE_URL` y con `JWT_SECRET`; si no, 404.
  - `GET /perfil` (finca) → `{ empresaId, nombre, region, canton, perfil, rol, zonas, animalesEnFinca, insumos }`.
  - `GET /notificaciones` (finca) → `{ notificaciones: { id, tipo, texto, creadoEn, leida }[] }` (las 50 más nuevas, sin leer primero).
  - `POST /notificaciones/:id/leida` (finca) → 204.
  - `rutas/comun.ts`: `identidadDePedido(req, o): Promise<Identidad>` (lo que hoy hace `/mcp`), `responder(res, estado, cuerpo)`, `leerJson(req)`, `ErrorPedido`.
- `semilla-dev.ts`: además del dueño, crea `admin@demo.local` (administrador), `contador@demo.local` y `peon@demo.local` en la Finca Demo, con ids fijos en `demo.ts`.

- [ ] **Step 1: Write the failing tests:** `/yo` del dueño de BIV lista `[{ nombre: 'BIV', rol: 'dueno' }]`; `/yo` sin token → 401; `/dev/entrar` con `peon@prueba.cr` → token que `/yo` acepta; `/dev/entrar` sin `DEV_LOGIN` → 404; `/perfil` del peón trae `rol: 'peon'` y conteos; `/notificaciones` del peón no trae las del dueño; marcar leída una ajena → 404 y nada cambia.
- [ ] **Step 2:** Run `npx vitest run test/http-app.test.ts` → FAIL.
- [ ] **Step 3:** Implementar; `/mcp` pasa a usar `identidadDePedido`.
- [ ] **Step 4:** Run → PASS; toda la suite → PASS.
- [ ] **Step 5: Commit** `"Rutas de la app: quién soy, perfil, notificaciones y entrada de desarrollo"`

---

### Task 4: Herramientas de perfil y zonas para el arranque

**Files:**
- Create: `mcp/src/herramientas/perfil.ts`
- Modify: `mcp/src/auth/permisos.ts`, `mcp/src/servidor.ts`
- Test: `mcp/test/herramientas-perfil.test.ts`

**Interfaces:**
- Produces (herramientas):
  - `ver_perfil_empresa {}` (los 4 puestos, lectura) → `{ nombre, region, canton, perfil, zonas: { nombre, tipo, hectareas, pasto }[], insumos: string[] }`.
  - `actualizar_perfil_empresa { nombre?, region?, canton?, perfil? }` (dueño) → actualiza `empresas` (columnas que el plan 1 deja editar).
  - `crear_zona { nombre, tipo: 'potrero'|'corral'|'estabulado'|'otro', hectareas?, pasto?, descansoLluviosaDias?, descansoSecaDias?, ocupacionMaxDias? }` (dueño y administrador); nombre repetido (sin distinguir tildes ni mayúsculas) → `ErrorFinca`.

- [ ] **Step 1: Write the failing tests:** `ver_perfil_empresa` del peón trae zonas de BIV y no tiene montos; `actualizar_perfil_empresa` del dueño cambia `canton` y `perfil`; el administrador no recibe esa herramienta; `crear_zona` "Potrero Nuevo" la deja en `estado_zonas`; "bajo 1" repetida → error.
- [ ] **Step 2:** Run `npx vitest run test/herramientas-perfil.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Perfil de la finca y alta de zonas para el arranque"`

---

### Task 5: Cálculo de recordatorios

**Files:**
- Create: `mcp/src/calculos/recordatorios.ts`
- Test: `mcp/test/calculos-recordatorios.test.ts`

**Interfaces:**
- Consumes: `diasEntre` (plan 1), `TipoAviso` (plan 1).
- Produces:
```ts
export type TipoRecordatorio = TipoAviso | 'pesa' | 'resumen_semanal' | 'consumo_ia';
export interface ZonaParaPesa { zonaId: string; nombre: string; animales: { ingreso: string; ultimaPesa: string | null }[] }
export function pesasPendientes(zonas: ZonaParaPesa[], hoy: string, cadaDias?: number): { zonaId: string; nombre: string; cabezas: number; desde: string; dias: number }[];
// desde = la fecha más reciente entre (ultimaPesa ?? ingreso) de sus animales; pendiente si dias >= cadaDias (15). Zonas sin animales no cuentan.
export function destinatarios(tipo: TipoRecordatorio, dinero: boolean, miembros: { usuarioId: string; rol: Rol }[]): string[];
export function claveRecordatorio(tipo: TipoRecordatorio, refId: string, episodio: string): string; // `${tipo}:${refId}:${episodio}`
export function semanaIso(fecha: string): string; // "2026-W48"
export function textoPesa(p: { nombre: string; cabezas: number; dias: number }): string;
export function textoResumenSemanal(r: { enFinca: number; kgTotal: number; avisos: number; inversionTotal?: number; valorMercado?: number; gastosMes?: number }): string;
// Sugerencias de la sección 10 del diseño (deterministas):
export function sugerencias(e: { region: Region; hoy: string;
  estabulado: { cabezas: number; costoCabezaDia: number | null; gananciaKgDia: number | null; precioKg: number | null } | null;
  potrerosListos: string[] }): Aviso[];
// 'estabulado_no_rinde' (dinero): costoCabezaDia > gananciaKgDia × precioKg (los tres conocidos y cabezas > 0), refId 'estabulado'.
// 'sugerir_potrero': época lluviosa, cabezas en el estabulado > 0 y al menos un potrero listo; refId el primer potrero listo.
```
- `TipoAviso` (plan 1) suma `'estabulado_no_rinde' | 'sugerir_potrero'`; `estabulado_no_rinde` va a quien ve dinero y `sugerir_potrero` a dueño y administrador.
- Reglas de `destinatarios`: `dinero: true` → dueño, administrador y contador; `pesa`, `zona_lista`, `rotar_zona`, `insumo_bajo`, `sin_ubicacion` → dueño, administrador y peón; `mas_90_dias` → dueño y administrador; `resumen_semanal` y `consumo_ia` → dueño.

- [ ] **Step 1: Write the failing tests**
```ts
it('pesa pendiente a los 15 días', () => {
  const z = { zonaId: 'b1', nombre: 'Bajo 1', animales: [{ ingreso: '2026-11-01', ultimaPesa: '2026-11-08' }, { ingreso: '2026-11-01', ultimaPesa: null }] };
  expect(pesasPendientes([z], '2026-11-22')).toEqual([]);
  expect(pesasPendientes([z], '2026-11-23')).toEqual([{ zonaId: 'b1', nombre: 'Bajo 1', cabezas: 2, desde: '2026-11-08', dias: 15 }]);
});
it('el estabulado que no rinde y la sugerencia de potrero', () => {
  const est = { cabezas: 5, costoCabezaDia: 3140, gananciaKgDia: 1.2, precioKg: 1600 }; // 1.2 × 1600 = 1920 < 3140
  expect(sugerencias({ region: 'pacifico_norte', hoy: '2026-11-24', estabulado: est, potrerosListos: ['Panamá Afuera'] }).map((a) => a.tipo))
    .toEqual(['estabulado_no_rinde', 'sugerir_potrero']);
  expect(sugerencias({ region: 'pacifico_norte', hoy: '2027-01-15', estabulado: { ...est, costoCabezaDia: 1500 }, potrerosListos: ['Panamá Afuera'] })).toEqual([]);
});
it('el peón no recibe avisos de plata', () => {
  const m = [{ usuarioId: 'd', rol: 'dueno' }, { usuarioId: 'p', rol: 'peon' }, { usuarioId: 'c', rol: 'contador' }] as const;
  expect(destinatarios('en_perdida', true, [...m])).toEqual(['d', 'c']);
  expect(destinatarios('pesa', false, [...m])).toEqual(['d', 'p']);
});
it('semana ISO', () => { expect(semanaIso('2026-11-23')).toBe('2026-W48'); expect(semanaIso('2027-01-01')).toBe('2026-W53'); });
it('textos', () => { expect(textoPesa({ nombre: 'Bajo 1', cabezas: 8, dias: 16 })).toBe('Toca pesar en Bajo 1: la última pesa fue hace 16 días (8 animales).'); });
```
- [ ] **Step 2:** Run `npx vitest run test/calculos-recordatorios.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `"Cálculo de recordatorios: pesas pendientes y a quién avisar"`

---

### Task 6: Tareas diaria y semanal en el MCP

**Files:**
- Create: `mcp/src/dominio/avisos.ts`, `mcp/src/dominio/tareas.ts`, `mcp/src/rutas/servicio.ts`
- Modify: `mcp/src/herramientas/resumen.ts` (la herramienta `avisos` usa `dominio/avisos.ts`), `mcp/src/http.ts`, `mcp/src/index.ts`
- Test: `mcp/test/tareas.test.ts`

**Interfaces:**
- Consumes: `aplicarRecetasPendientes` (plan 1), `calcularAvisos`/`avisosPara` (plan 1), Task 5.
- Produces:
```ts
// dominio/avisos.ts (lo que hoy calcula la herramienta avisos, reutilizable)
export function avisosDeEmpresa(tx: Tx, empresaId: string, hoy: string, conDinero: boolean): Promise<{ avisos: Aviso[]; episodios: Map<string, string> }>;
// episodios: refId de zona → libreDesde u ocupadaDesde (para la clave); los demás usan la semana ISO
// dominio/tareas.ts
export function ejecutarTareasDiarias(db: Db, hoy: string): Promise<{ empresas: number; mezclas: number; notificaciones: number }>;
export function ejecutarResumenSemanal(db: Db, hoy: string): Promise<{ empresas: number; notificaciones: number }>;
```
- `avisosDeEmpresa` suma las `sugerencias` (Task 5): el estabulado con su costo por cabeza de los últimos 7 días (`costo_estabulado`), la ganancia de peso por día promedio de sus animales y su precio de mercado promedio.
- `ejecutarTareasDiarias`, por cada empresa, corre como sistema (conexión directa, sin RLS): aplica recetas hasta hoy, calcula avisos con dinero y pesas pendientes, y por cada destinatario inserta en `notificaciones` con `on conflict (usuario_id, clave) do nothing`. Episodios: `zona_lista` → `libreDesde`; `rotar_zona` → `ocupadaDesde`; `pesa` → `desde`; el resto → `semanaIso(hoy)`.
- `rutas/servicio.ts`: `POST /tareas/diarias` y `POST /tareas/resumen-semanal` con `Authorization: Bearer <TAREAS_SECRETO>` y cuerpo opcional `{ hoy }` → JSON del resultado; sin el secreto, 401.

- [ ] **Step 1: Write the failing tests:** con BIV sembrada (estabulado con receta, Panamá Afuera vacía hace 45 días, Bajo 1 sin pesar hace 16 días, novillas en pérdida): la tarea crea "Toca pesar en Bajo 1…" para dueño, administrador y peón; "Panamá Afuera ya cumplió…" para los mismos; el aviso "en pérdida" solo para dueño, administrador y contador; correrla dos veces el mismo día no duplica; correrla 3 días después no repite la de Panamá (mismo episodio) y sí repite la de insumo bajo solo si cambió la semana; aplica las mezclas pendientes; la ruta sin secreto → 401; el resumen del lunes le llega solo al dueño con el texto de `textoResumenSemanal`.
- [ ] **Step 2:** Run `npx vitest run test/tareas.test.ts` → FAIL.
- [ ] **Step 3:** Implementar; la herramienta `avisos` sigue pasando sus pruebas del plan 1.
- [ ] **Step 4:** Run → PASS; toda la suite → PASS.
- [ ] **Step 5: Commit** `"Tareas diaria y semanal: recetas, avisos y recordatorios por puesto"`

---

### Task 7: Consumo de IA y tope

**Files:**
- Create: `mcp/src/calculos/consumo.ts`, `mcp/src/herramientas/consumo.ts`
- Modify: `mcp/src/rutas/servicio.ts`, `mcp/src/rutas/app.ts`, `mcp/src/auth/permisos.ts`, `mcp/src/servidor.ts`
- Test: `mcp/test/calculos-consumo.test.ts`, `mcp/test/consumo.test.ts`

**Interfaces:**
- Produces:
```ts
// calculos/consumo.ts
export const PRECIOS: Record<string, { entrada: number; salida: number; cacheLectura: number; cacheEscritura: number }>; // USD por millón (Global Constraints)
export interface Uso { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number }
export function costoUsd(modelo: string, uso: Uso): number; // 6 decimales
export function nivelConsumo(costoMes: number, tope: number | null): { porcentaje: number | null; nivel: 'normal' | 'aviso' | 'tope' }; // aviso >= 80, tope >= 100, sin tope → normal
```
- Rutas de servicio (`TAREAS_SECRETO`): `POST /consumo` `{ empresaId, usuarioId, sesionId, modelo, uso: Uso, clave }` → inserta con `on conflict (clave) do nothing`; si con esta llamada el mes pasa del 80 % por primera vez, crea la notificación `consumo_ia` para el dueño (clave `consumo_ia:<empresa>:<AAAA-MM>:80`). `GET /consumo/estado?empresa=<uuid>` → `{ nivel, porcentaje, costoMes, topeUsd }`.
- Ruta de la app (finca, solo dueño, si no 403): `GET /consumo/mio` → el mismo objeto.
- Vista del proveedor (sección 6: Kalid ve consumo y estado de cada empresa, no sus datos de negocio): `GET /consumo/resumen?mes=AAAA-MM` con `TAREAS_SECRETO` → `{ empresas: { empresaId, nombre, costoUsd, topeUsd, porcentaje, nivel, conversaciones }[] }`; y `mcp/scripts/consumo.ts` lo imprime como tabla.
- Herramienta `consumo_ia {}` (dueño, lectura) → `{ mes, costoUsd, topeUsd, porcentaje, nivel, porModelo: { modelo, costoUsd }[] }`.

- [ ] **Step 1: Write the failing tests:** `costoUsd('claude-opus-5-5', { inputTokens: 1_000_000, outputTokens: 100_000, cacheReadTokens: 0, cacheWriteTokens: 0 })` → `6`; Haiku 1 M + 1 M → `0.6`; modelo desconocido se cobra como Opus; `nivelConsumo(8, 10)` → `{ porcentaje: 80, nivel: 'aviso' }`; `nivelConsumo(10, 10)` → `tope`; sin tope → `normal`. Por HTTP: dos `POST /consumo` con la misma clave cuentan una vez; al cruzar el 80 % el dueño recibe una notificación y al seguir gastando no recibe otra ese mes; `/consumo/mio` del peón → 403; la herramienta `consumo_ia` solo la recibe el dueño.
- [ ] **Step 2:** Run `npx vitest run test/calculos-consumo.test.ts test/consumo.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; toda la suite → PASS.
- [ ] **Step 5: Commit** `"Consumo de IA por finca, tope mensual y aviso al 80 %"`

---

### Task 8: Proyecto eve: agente, instrucciones y guías

**Files:**
- Create: `agente/package.json`, `agente/tsconfig.json`, `agente/vitest.config.ts`, `agente/.env.ejemplo`, `agente/agent/agent.ts`, `agente/agent/instructions.md`, `agente/agent/instructions/finca.ts`, `agente/agent/lib/mcp.ts`, `agente/agent/lib/modelo.ts`, `agente/agent/skills/{arranque,compra-subasta,pesas,potreros,estabulado,ventas,costa-rica}.md`
- Test: `agente/test/modelo.test.ts`, `agente/test/instrucciones.test.ts`

**Interfaces:**
- Produces:
```ts
// lib/mcp.ts
export const MCP_URL: string; // process.env.MCP_URL ?? 'http://127.0.0.1:3100'
export function llamarServicio<T>(ruta: string, init?: { method?: string; body?: unknown }): Promise<T>; // Bearer TAREAS_SECRETO
export function llamarComoUsuario<T>(ruta: string, token: string, empresaId: string): Promise<T>;
// lib/modelo.ts
export const modeloDelTurno: /* defineState("finca.modelo", () => modeloPara('normal')) de "eve/context" */ { get(): string; update(fn: (m: string) => string): void };
export function modeloPara(nivel: 'normal' | 'aviso' | 'tope', base?: string): string; // tope → 'claude-haiku-5-5'; si no, base ?? AGENTE_MODELO ?? 'claude-opus-5-5'
// instructions/finca.ts: defineDynamic que devuelve defineInstructions con el perfil (GET /perfil, memo por sesión),
// la fecha de hoy en Costa Rica, el puesto del usuario y, si el nivel del turno es 'tope', la frase del tope.
export function textoPerfil(p: { nombre: string; region: string; canton: string | null; perfil: string; rol: string; zonas: number; animalesEnFinca: number }, hoy: string): string;
```
- `agent.ts`: `defineAgent({ model: defineDynamic(() => anthropic(modeloDelTurno.get())), defaultTools: false })`.
- `instructions.md` (sistema, fijo): quién es ("el agente de la finca"), habla de usted y en español de Costa Rica; **nunca inventa un número: toda cifra sale de una herramienta**; responde corto, con tablas de filas densas cuando hay varias filas; fechas dd/mm/aaaa y colones como los da el MCP; antes de registrar arma lo que va a guardar y deja que el usuario confirme (la app muestra la tarjeta); si falta un dato (arete, fecha, zona), lo pregunta en una línea; si una herramienta da error, lo explica sin tecnicismos; con una finca sin zonas ni perfil empieza la guía de arranque.
- Guías (`skills/`, con `description` en frontmatter): arranque (orden de la entrevista de la sección 9 del diseño), compra en subasta (de la factura impresa a `registrar_compra`), pesas, rotación de potreros (descanso por época y región), estabulado e insumos (receta, costo por cabeza, conteos), ventas y liquidación, y Costa Rica (épocas por región, SENASA y el areteo obligatorio desde el 26 de octubre de 2026, El Niño fuerte hasta enero de 2027; cada dato con su fuente).

- [ ] **Step 1:** `npm install eve@^1.4 ai@^7 zod@^4 jose` y de desarrollo `typescript vitest@^5 @types/node`; `.env.ejemplo` con `ANTHROPIC_API_KEY=`, `MCP_URL`, `AGENTE_MCP_SECRETO`, `TAREAS_SECRETO`, `AGENTE_MODELO=`.
- [ ] **Step 2: Write the failing tests:** `modeloPara('tope')` → `'claude-haiku-5-5'`; `modeloPara('aviso')` → `'claude-opus-5-5'`; con `AGENTE_MODELO=claude-sonnet-5-5`, `modeloPara('normal')` → ese; `textoPerfil(...)` incluye "BIV", "Pacífico Norte", "Hoy es 24/11/2026" y "Su puesto: dueño".
- [ ] **Step 3:** Run `npx vitest run` → FAIL.
- [ ] **Step 4:** Implementar, escribir instrucciones y guías.
- [ ] **Step 5:** Run `npx vitest run` → PASS y `npx eve build` → termina sin errores.
- [ ] **Step 6: Commit** `"Agente eve: modelo, instrucciones y guías de la finca"`

---

### Task 9: Canal web con la identidad del usuario

**Files:**
- Create: `agente/agent/channels/eve.ts`, `agente/agent/lib/identidad.ts`
- Test: `agente/test/identidad.test.ts`

**Interfaces:**
- Consumes: `GET /yo` (Task 3).
- Produces:
```ts
export function autenticarConMcp(request: Request, opciones?: { ahora?: () => number }): Promise<SessionAuthContext>;
// Lee Bearer y X-Empresa; GET /yo con ese token; sin token → UnauthenticatedError (401); /yo 401 → UnauthenticatedError;
// X-Empresa ausente o ajena → ForbiddenError (403). Devuelve { authenticator: 'finca', principalId: usuarioId,
// principalType: 'user', attributes: { empresaId, empresaNombre, rol } }. Cachea por token+empresa 60 s.
export function fincaAuth(): AuthFn<Request>;
```
- `channels/eve.ts`: `eveChannel({ auth: [fincaAuth()] })` (sin `localDev()`: el agente siempre necesita una finca).

- [ ] **Step 1: Write the failing tests** (un MCP falso en `node:http`, puerto 0): token válido y empresa propia → `attributes.rol === 'peon'`; sin token → 401; token vencido (el MCP falso responde 401) → 401; empresa ajena → 403; dos pedidos seguidos dentro de 60 s llaman a `/yo` una sola vez; a los 61 s, otra vez.
- [ ] **Step 2:** Run `npx vitest run test/identidad.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx eve build` → sin errores.
- [ ] **Step 5: Commit** `"Canal web: el agente sabe quién es el usuario y en qué finca está"`

---

### Task 10: Conexión al MCP con la identidad del usuario y confirmaciones

**Files:**
- Create: `agente/agent/connections/finca.ts`, `agente/agent/lib/token.ts`, `agente/agent/lib/aprobacion.ts`
- Test: `agente/test/conexion.test.ts`

**Interfaces:**
- Produces:
```ts
export function firmarTokenAgente(usuarioId: string, ahora?: number): Promise<{ token: string; expiresAt: number }>; // HS256 AGENTE_MCP_SECRETO, iss agente-finca, aud finca-mcp, 5 min
export function politicaAprobacion(a: { toolAnnotations?: { readOnlyHint?: boolean } }): 'not-applicable' | 'user-approval';
export function encabezadosFinca(session: { id: string; auth: { current: { attributes?: Record<string, unknown> } | null } }): Record<string, string>;
// { 'X-Empresa': attributes.empresaId, 'X-Canal': 'app', 'X-Conversacion': session.id }
```
- `connections/finca.ts`: `defineMcpClientConnection({ url: \`${MCP_URL}/mcp\`, description: "La finca: ganado, zonas, pesas, insumos, estabulado, gastos, precios, ventas, avisos y perfil.", auth: (ctx) => ({ principalType: 'user', getToken: () => firmarTokenAgente(ctx.session.auth.current!.principalId) }), headers: (ctx) => encabezadosFinca(ctx.session), approval: politicaAprobacion })`.

- [ ] **Step 1: Write the failing tests:** el token firmado lo acepta `crearVerificador({ agenteSecreto })` del MCP (importado de `../mcp/src/auth/token.ts`) con `origen: 'agente'`; vence a los 5 min (`expiresAt - ahora === 300_000`); `politicaAprobacion({ toolAnnotations: { readOnlyHint: true } })` → `'not-applicable'`; sin anotaciones o `readOnlyHint: false` → `'user-approval'`; `encabezadosFinca` arma los tres encabezados.
- [ ] **Step 2:** Run `npx vitest run test/conexion.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx eve build` → sin errores.
- [ ] **Step 5: Commit** `"Conexión al MCP como el usuario, con confirmación antes de escribir"`

---

### Task 11: Consumo de IA desde el agente y cambio de modelo al tope

**Files:**
- Create: `agente/agent/hooks/consumo.ts`, `agente/agent/hooks/modelo.ts`, `agente/agent/lib/consumo.ts`
- Test: `agente/test/consumo.test.ts`

**Interfaces:**
- Produces:
```ts
export function registroDeUso(e: { usage: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number } },
  ctx: { session: { id: string; auth: { current: { principalId: string; attributes?: Record<string, unknown> } | null } }; occurrence: { idempotencyKey: string } },
  modelo: string): { empresaId: string; usuarioId: string; sesionId: string; modelo: string; uso: Uso; clave: string } | null; // null sin empresa
// Uso: tipo local del agente con la misma forma que el del MCP (inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens)
```
- `hooks/consumo.ts`: `"usage.recorded"` → `registroDeUso(event.data, ctx, modeloDelTurno.get())` → `llamarServicio('/consumo', { method: 'POST', body })`; un error se anota en el log y no corta el turno.
- `hooks/modelo.ts`: `"turn.started"` → `GET /consumo/estado?empresa=` → `modeloDelTurno.update(() => modeloPara(nivel))`; si el MCP no responde, se queda con el modelo base.
- `instructions/finca.ts` (Task 8) agrega, con nivel `tope`: "Se alcanzó el tope mensual de IA de esta finca: dígalo en una línea al empezar y responda breve."

- [ ] **Step 1: Write the failing tests:** `registroDeUso` arma el cuerpo con la empresa y el usuario de la sesión y la clave de la ocurrencia; sin `attributes.empresaId` → `null`; con un MCP falso, el hook de modelo con estado `tope` deja `modeloDelTurno.get() === 'claude-haiku-5-5'` y con el MCP caído deja `'claude-opus-5-5'`.
- [ ] **Step 2:** Run `npx vitest run test/consumo.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx eve build` → sin errores.
- [ ] **Step 5: Commit** `"El agente registra su consumo y baja a Haiku al llegar al tope"`

---

### Task 12: Recordatorios programados

**Files:**
- Create: `agente/agent/schedules/recordatorios.ts`, `agente/agent/schedules/resumen-semanal.ts`, `agente/agent/lib/tareas.ts`
- Test: `agente/test/tareas.test.ts`

**Interfaces:**
- Produces:
```ts
export function correrTarea(ruta: '/tareas/diarias' | '/tareas/resumen-semanal'): Promise<{ ok: boolean; detalle: unknown }>; // nunca lanza: anota el error
```
- `recordatorios.ts`: `defineSchedule({ cron: "0 6 * * *", timezone: "America/Costa_Rica", run({ waitUntil }) { waitUntil(correrTarea('/tareas/diarias')) } })`.
- `resumen-semanal.ts`: igual con `cron: "0 7 * * 1"` y `/tareas/resumen-semanal`.
- Ninguno usa el modelo.

- [ ] **Step 1: Write the failing tests:** con un MCP falso, `correrTarea('/tareas/diarias')` hace `POST` con `Authorization: Bearer <TAREAS_SECRETO>` y devuelve `{ ok: true }`; con el MCP caído devuelve `{ ok: false }` sin lanzar.
- [ ] **Step 2:** Run `npx vitest run test/tareas.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx eve build` → sin errores; con `npx eve dev` y el MCP corriendo, `curl -X POST http://localhost:2000/eve/v1/dev/schedules/recordatorios` → `{ "scheduleId": "recordatorios", … }` y aparecen notificaciones en la base de desarrollo.
- [ ] **Step 5: Commit** `"Recordatorios diarios y resumen de los lunes, sin gastar IA"`

---

### Task 13: App web: entrar y elegir finca

**Files:**
- Create: `app/package.json`, `app/tsconfig.json`, `app/vite.config.ts`, `app/vitest.config.ts`, `app/index.html`, `app/src/main.tsx`, `app/src/App.tsx`, `app/src/api.ts`, `app/src/sesion.ts`, `app/src/componentes/Entrar.tsx`, `app/src/componentes/ElegirFinca.tsx`, `app/src/estilos.css`
- Test: `app/test/sesion.test.ts`, `app/test/Entrar.test.tsx`

**Interfaces:**
- Produces:
```ts
// sesion.ts
export interface SesionApp { token: string; email: string; usuarioId: string }
export function entrar(email: string, clave: string): Promise<SesionApp>; // con VITE_SUPABASE_URL: Supabase Auth (signInWithPassword); sin ella: POST /api/dev/entrar
export function sesionGuardada(): SesionApp | null; export function salir(): void;
export function tokenVigente(): Promise<string>; // Supabase renueva; desarrollo devuelve el guardado
// api.ts
export function api<T>(ruta: string, o: { token: string; empresaId?: string; method?: string; body?: unknown }): Promise<T>; // fetch('/api' + ruta); 401 → salir() y error "Su sesión venció"
```
- `vite.config.ts`: proxy `/eve` y `/.well-known/workflow` → `http://127.0.0.1:2000`; `/api` → `http://127.0.0.1:3100` sin el prefijo.
- Pantallas: Entrar (correo y clave; en desarrollo la clave no se usa y se dice), ElegirFinca (lista de `/yo`; si hay una sola, entra directo). Diseño: el mismo verde potrero `#2F5D3A`, fondo `#F3EFE6`, Inter, letra de 17 px mínimo en el teléfono.

- [ ] **Step 1:** `npm create`-equivalente a mano: `react react-dom eve`, y de desarrollo `vite @vitejs/plugin-react typescript vitest@^5 jsdom @testing-library/react @testing-library/user-event`.
- [ ] **Step 2: Write the failing tests:** `entrar` sin Supabase llama `POST /api/dev/entrar` y guarda la sesión; `api` con 401 borra la sesión y lanza "Su sesión venció"; `Entrar` muestra el error de la API y no avanza; con una sola finca en `/yo`, `ElegirFinca` llama `onElegir` sin mostrar la lista.
- [ ] **Step 3:** Run `npx vitest run` → FAIL.
- [ ] **Step 4:** Implementar.
- [ ] **Step 5:** Run → PASS; `npx vite build` → sin errores.
- [ ] **Step 6: Commit** `"App web: entrar y elegir finca"`

---

### Task 14: App web: el chat con confirmaciones

**Files:**
- Create: `app/src/componentes/Chat.tsx`, `app/src/componentes/Mensaje.tsx`, `app/src/componentes/Confirmacion.tsx`, `app/src/componentes/Actividad.tsx`
- Test: `app/test/Confirmacion.test.tsx`, `app/test/Mensaje.test.tsx`

**Interfaces:**
- Consumes: `useEveAgent` de `eve/react` con `headers: async () => ({ Authorization: 'Bearer ' + await tokenVigente(), 'X-Empresa': empresaId })`; `openInteractions` de `eve/events`.
- Produces:
```tsx
export function Confirmacion(p: { titulo: string; datos: unknown; onConfirmar(): void; onCorregir(texto: string): void }): JSX.Element;
// muestra el registro como filas (clave: valor; arreglos como tabla); "Confirmar" y "Corregir" (abre un campo de texto)
export function Mensaje(p: { partes: EveMessage['parts']; deUsuario: boolean }): JSX.Element; // markdown con tablas (remark-gfm) dentro de un contenedor con scroll horizontal
export function Actividad(p: { nombre: string; estado: string }): JSX.Element; // "· consultando existencias_insumos" mientras corre
```
- `Chat.tsx`: una sesión por finca (`key={empresaId}`); "Nueva conversación" llama `newSession()`; cada interacción abierta de una herramienta se muestra con `Confirmacion` y responde `respond([{ interactionId, optionId: 'approve' }])` o `respond([{ interactionId, optionId: 'deny', text }])`; el campo de texto se desactiva mientras `status === 'resuming'`; nombres de herramientas se muestran legibles (`registrar_compra` → "registrar compra").

- [ ] **Step 1: Write the failing tests:** `Confirmacion` con `{ arete: 'T1', pesoKg: 300 }` muestra las dos filas; "Confirmar" llama `onConfirmar`; "Corregir" pide el texto y llama `onCorregir('era 320 kg')`; `Mensaje` con una tabla markdown de 3 columnas renderiza `<table>` dentro de un contenedor con `overflow-x: auto`.
- [ ] **Step 2:** Run `npx vitest run` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx vite build` → sin errores.
- [ ] **Step 5: Commit** `"Chat con el agente y tarjetas de confirmación"`

---

### Task 15: App web: avisos, consumo e instalable

**Files:**
- Create: `app/src/componentes/Avisos.tsx`, `app/src/componentes/Consumo.tsx`, `app/src/notificar.ts`, `app/public/manifest.webmanifest`, `app/public/sw.js`, `app/public/icono.svg`
- Modify: `app/src/App.tsx`, `app/index.html`
- Test: `app/test/Avisos.test.tsx`, `app/test/notificar.test.ts`

**Interfaces:**
- Produces:
```ts
export function avisosNuevos(antes: string[], ahora: { id: string; leida: boolean }[]): string[]; // ids sin leer que no estaban
export function notificarSistema(textos: string[]): void; // Notification API si hay permiso; si no, nada
```
- `Avisos.tsx`: campana con el número sin leer; panel con la lista (texto y fecha dd/mm/aaaa); al abrirlo, marca leídas (`POST /notificaciones/:id/leida`); consulta `/notificaciones` al entrar y cada 60 s mientras la app está visible; avisa al sistema solo de las nuevas.
- `Consumo.tsx` (solo dueño): "IA este mes: US$ 3,20 de 10 (32 %)" desde `/consumo/mio`; en `aviso`, en ámbar; en `tope`, en rojo con la frase del tope.
- Instalable: `manifest.webmanifest` (nombre "Agente de la finca", colores del diseño, ícono SVG) y `sw.js` que guarda la cáscara de la app (HTML, JS, CSS) para abrir sin señal; las llamadas a `/api` y `/eve` nunca se guardan.

- [ ] **Step 1: Write the failing tests:** `avisosNuevos(['a'], [{ id: 'a', leida: false }, { id: 'b', leida: false }, { id: 'c', leida: true }])` → `['b']`; `Avisos` con 2 sin leer muestra "2" y al abrir el panel marca ambas; `Consumo` con nivel `tope` muestra la frase del tope; el peón no ve `Consumo`.
- [ ] **Step 2:** Run `npx vitest run` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx vite build` → sin errores.
- [ ] **Step 5: Commit** `"Avisos, consumo de IA y app instalable"`

---

### Task 16: Arranque de todo junto y prueba con el modelo real

**Files:**
- Create: `iniciar-dev.ps1`, `LEAME.md` (raíz)
- Modify: `mcp/LEAME.md`, `mcp/.env.ejemplo`

**Interfaces:**
- `iniciar-dev.ps1`: abre tres ventanas de PowerShell (MCP con `npm run dev`, agente con `npx eve dev`, app con `npx vite`) y avisa si falta `agente/.env` o `ANTHROPIC_API_KEY` sin imprimir su valor.
- `LEAME.md` raíz: qué es cada paquete, cómo sembrar la Finca Demo, cómo pegar la llave de Anthropic en `agente/.env` con el Bloc de notas, cómo entrar como dueño o peón en desarrollo, y los recordatorios a mano (`curl` a la ruta de desarrollo de eve).

- [ ] **Step 1:** Run en cada paquete: `mcp` → `npx vitest run` y `npx tsc --noEmit`; `agente` → `npx vitest run` y `npx eve build`; `app` → `npx vitest run` y `npx vite build`. Expected: todo PASS.
- [ ] **Step 2: Prueba manual con el modelo real** (necesita `ANTHROPIC_API_KEY` en `agente/.env`): `./iniciar-dev.ps1`; en `http://localhost:5173` entrar como `dueno@demo.local`: "¿cómo está la finca?" llama `resumen_finca` sin pedir confirmación; "pasé D09 a Panamá Adentro hoy" muestra la tarjeta, al confirmar se registra y `historial_cambios` tiene la conversación; como `peon@demo.local`, "¿cuánto costó D09?" no da montos. Disparar `recordatorios` por la ruta de desarrollo y ver los avisos en la campana. Anotar el costo de cada conversación de la prueba (de `consumo_ia`) para la decisión de modelo.
- [ ] **Step 3: Commit** `"Arranque de MCP, agente y app juntos; guía de prueba"`
