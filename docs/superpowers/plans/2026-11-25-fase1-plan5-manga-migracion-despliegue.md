# Fase 1 · Plan 5: modo manga sin señal, migración de BIV y despliegue — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pesar en la manga sin señal y que se sincronice solo; pasar todos los datos de la app vieja de BIV con verificación de paridad; y dejar listo (guiones y guía) el despliegue en el servidor gratis de Google Cloud y Supabase.

**Architecture:** El modo manga es una pantalla de la app que trabaja sin el modelo: baja la lista de la zona cuando hay señal, guarda cada pesa en el teléfono (IndexedDB) y la manda al MCP por una ruta idempotente cuando vuelve la señal; el resumen vuelve al chat. La migración es un guion del MCP que lee el respaldo JSON de la app vieja y escribe como el sistema, con un informe de paridad. El despliegue son archivos en `despliegue/` (Caddy, systemd, guion de instalación) y una guía; **no se crea nada en la cuenta de Kalid sin su visto bueno**.

**Tech Stack:** lo de los planes 1–4; IndexedDB del navegador (sin librerías).

**Spec:** `docs/superpowers/specs/2026-11-23-agente-finca-design.md` (secciones 2 meta 13 y 15, 3 «Poca señal», 5.3, 5.5, 11 «Pantallas rápidas», 12).

## Global Constraints

- Sin señal **solo** funciona el modo manga; el resto necesita conexión (spec 16).
- La pesa de la manga no pasa por el modelo (no gasta IA) y no se duplica aunque se mande dos veces (clave del teléfono por sesión de pesa).
- Migración: **los datos del hermano no se pierden ni se alteran**; verificación obligatoria de conteos (en finca, vendidos, muertos), kilos totales, inversión y totales de gastos y ventas contra la app vieja; la app vieja **no se borra**.
- Despliegue: Google Cloud en un **proyecto aparte** (nunca `ganadera-biv`), e2-micro de capa gratis, alerta de presupuesto en $1; el proxy expone **solo `/eve/` y las rutas de la app**, no `/.well-known/workflow` al público (revisión del plan 2); secretos solo en archivos `.env` del servidor.

## Review Focus

1. **Se pesa sin señal, se cierra la app y se abre al día siguiente con señal.** Esperado: las pesas siguen en el teléfono y se mandan solas; nada se pierde ni se duplica. Prueba en Tareas 2 y 3.
2. **Un arete que no está en la zona** (o mal tecleado). Esperado: la manga lo marca «no está en esta zona» antes de guardar y deja corregir. Prueba en Tarea 3.
3. **El respaldo trae un animal vendido que no está en `animales`** (la app vieja los saca de la lista). Esperado: la migración lo crea como vendido desde la venta, con su compra; la paridad cuadra. Prueba en Tarea 4.
4. **Correr la migración dos veces.** Esperado: la segunda vez dice que la finca ya tiene datos y no hace nada (o rehace todo con `--reemplazar` en una base nueva). Prueba en Tarea 4.
5. **Montos con decimales o vacíos en el respaldo** (`flete` ausente, `cd: "No"`). Esperado: se migran como 0 / falso sin romper la paridad. Prueba en Tarea 4.

---

### Task 1: Rutas de la manga en el MCP

**Files:** Create `mcp/src/rutas/manga.ts`; Modify `mcp/src/http.ts`; Test `mcp/test/manga-rutas.test.ts`

- `GET /manga/zonas` → `{ zonas: [{ id, nombre, cabezas }] }` (zonas con animales en finca).
- `GET /manga/zona/:id` → `{ zona, animales: [{ id, arete, tipo, ultimoPesoKg, ultimaFecha }] }` (como el usuario; el peón puede).
- `POST /manga/pesa { clave, zonaId, fecha, lineas: [{ arete, pesoKg }] }` → registra la sesión de pesa con la misma lógica de `registrar_pesa` (todo o nada); **idempotente por `clave`** (nueva columna `pesajes.clave_cliente` única por empresa): la segunda vez devuelve el mismo resultado sin duplicar. Respuesta: `{ pesajeId, animales, promedioGananciaDia }`.

- [ ] Tests: el peón baja la zona y registra una pesa; la misma `clave` dos veces → una sola sesión; un arete que no está en la zona → 400 con la lista de aretes desconocidos y nada guardado; otra finca → 404. Implementar (migración `20261127000000_manga.sql` con `clave_cliente`). Commit `"Manga: rutas para pesar sin pasar por el modelo"`.

### Task 2: Cola sin señal en el teléfono

**Files:** Create `app/src/manga/cola.ts`; Test `app/test/cola.test.ts`

```ts
export interface PesaPendiente { clave: string; empresaId: string; zonaId: string; zonaNombre: string; fecha: string; lineas: { arete: string; pesoKg: number }[]; creada: string }
export function abrirCola(nombre?: string): Promise<Cola>;   // IndexedDB "finca-manga"
interface Cola { guardar(p: PesaPendiente): Promise<void>; pendientes(): Promise<PesaPendiente[]>; quitar(clave: string): Promise<void> }
export function sincronizar(cola: Cola, mandar: (p: PesaPendiente) => Promise<void>): Promise<{ mandadas: number; fallidas: number }>;
// manda en orden; quita solo lo que el servidor confirmó; un 4xx distinto de 409 deja la pesa marcada con error para revisar
export function guardarZona(z: unknown): void; export function zonaGuardada(id: string): unknown | null; // lista de la zona para trabajar sin señal (localStorage)
```

- [ ] Tests (con `fake-indexeddb` NO: se prueba con una implementación en memoria del mismo contrato y la de IndexedDB se verifica en el navegador): guardar y listar; sincronizar con `mandar` que falla por red deja todo; uno que pasa y otro que falla deja solo el fallido. Commit `"Manga: cola de pesas sin señal"`.

### Task 3: Pantalla de la manga

**Files:** Create `app/src/componentes/Manga.tsx`; Modify `Chat.tsx` (botón «⚖️ Manga» y aviso de pendientes), `public/sw.js` (la cáscara ya abre sin señal); Test `app/test/Manga.test.tsx`

- Elegir zona (con señal se baja y se guarda; sin señal usa la guardada) → por cada animal: arete (lista o teclado) y kilos con **teclado numérico grande**, avance «7 de 18», **diferencia en vivo** con la pesa anterior («+24 kg en 15 días»), **deshacer** el último. «Terminar» guarda en la cola y, si hay señal, sincroniza; el chat muestra «Pesa de Bajo 1: 18 animales (pendiente de mandar)» y luego el resumen del MCP.
- [ ] Tests: con una zona guardada y sin red, pesar 2 animales, deshacer uno, terminar → la cola tiene 1 línea y el chat muestra «pendiente»; un arete fuera de la zona muestra «no está en esta zona»; con red, al terminar se llama `POST /api/manga/pesa` con una `clave` y la cola queda vacía. Commit `"Manga: pesar con teclado grande, sin señal"`.

### Task 4: Migración de BIV con paridad

**Files:** Create `mcp/src/migracion/biv.ts`, `mcp/scripts/migrar-biv.ts`; Test `mcp/test/migracion-biv.test.ts` (con un respaldo de muestra en `mcp/test/datos/gbiv-muestra.json`, armado con registros reales recortados y sin datos personales)

```ts
export interface Paridad { campo: string; appVieja: number; nueva: number; ok: boolean }
export function migrarBiv(tx: Tx, empresaId: string, respaldo: RespaldoGbiv): Promise<{ resumen: Record<string, number>; paridad: Paridad[] }>;
```
- Zonas: las 11 de la app vieja (`ZONES` de `nucleo.js`) más las que falten por nombre; `ubicaciones` → un movimiento a la zona en la fecha de ingreso. Animales en finca desde `animales` (+ compra y línea de compra); vendidos desde `ventas` (animal + compra + lote por `loteId` + venta); muertos desde `defunciones`. Gastos por animal: paca/alimento/empleado → un gasto por categoría asignado a ese animal (costos_animal). Pesajes → sesiones por fecha.
- Paridad: en finca, vendidos, muertos, kg de compra, inversión (suma total de compra), total de gastos, total de ventas (monto) y ganancia neta (informada; puede diferir por el reparto de la comisión, se muestra la diferencia).
- `scripts/migrar-biv.ts <respaldo.json> [--empresa <id>|--crear "BIV"] [--seco]`: `--seco` corre todo en una transacción que se deshace y solo imprime la paridad.
- [ ] Tests: la muestra migra con paridad ok en conteos, kg, inversión, gastos y ventas; correrla dos veces → «La finca ya tiene datos»; flete ausente y `cd: "No"` → 0 y falso. Correr `--seco` con `C:\Users\kalid\Downloads\gbiv_import.json` y guardar el informe en el ledger. Commit `"Migración de BIV con verificación de paridad"`.

### Task 5: Despliegue listo para correr

**Files:** Create `despliegue/LEAME.md`, `despliegue/instalar.sh`, `despliegue/Caddyfile`, `despliegue/finca-mcp.service`, `despliegue/finca-agente.service`, `despliegue/env.ejemplo`; Modify `LEAME.md`

- Guía paso a paso (con lo que hace Kalid y lo que hace el guion): proyecto nuevo en Google Cloud (nombre `finca-agente`, nunca `ganadera-biv`), e2-micro en `us-central1` con disco estándar de 30 GB, swap de 2 GB, alerta de presupuesto en $1; Supabase (proyecto, `supabase db push`, bucket privado `documentos`); `instalar.sh` (Node 26, usuario `finca`, `npm ci`, `eve build`, `vite build`, systemd con reinicio automático); Caddy con TLS que sirve la app y reenvía `/api/*` al MCP y `/eve/*` al agente, y **no** expone `/.well-known/workflow` (el agente lo usa por `WORKFLOW_LOCAL_BASE_URL=http://127.0.0.1:2000`); copia de respaldo diaria con `pg_dump` fuera de Supabase.
- [ ] Verificación: `bash -n despliegue/instalar.sh`; `caddy validate` si está disponible (si no, revisión a ojo). Commit `"Despliegue: guía y archivos para el servidor gratis"`.

### Task 6: Cierre

- [ ] Suites y builds de los tres paquetes. Prueba manual de la manga en el navegador con la red desconectada (DevTools → Offline). Commit `"Plan 5: guía y prueba completa"`.
