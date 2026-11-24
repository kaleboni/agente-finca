# Fase 1 · Plan 3: documentos — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Que en el chat se puedan adjuntar fotos y PDF (el agente lee las facturas y las deja vinculadas al registro), que cada quien tenga su catálogo 📁 (Documentos, Fotos, Generados, Recibidos) para ver, bajar, compartir y reenviar, y que el MCP genere las seis exportaciones a Excel de la app vieja y los PDF de compra, estado de la finca e inventario.

**Architecture:** Los archivos los guarda y los sirve solo el MCP (disco local en desarrollo, Supabase Storage en producción), después de que la base (RLS) dice que esa persona puede ver ese documento. La app sube la foto ya reducida al MCP y además se la manda al agente como adjunto (el modelo la ve); el id del documento viaja como contexto guardado en la conversación para que el agente lo vincule al registrar. Excel y PDF se arman en el MCP con código determinista.

**Tech Stack:** lo de los planes 1 y 2; nuevo: `pdfkit` (MIT) en `mcp/`, `just-bash` (Apache-2.0, vercel-labs) en `agente/`. Excel sin librerías (traducción de `exportar.js` de la app vieja).

**Spec:** `docs/superpowers/specs/2026-11-23-agente-finca-design.md` (secciones 2 metas 2 y 14, 5.1, 7 «documentos», 8 «Generar documentos», 11).

## Global Constraints

- Español de Costa Rica, de usted; fechas dd/mm/aaaa; montos en colones con `₡` (en PDF se escribe `¢`, ver Tarea 7).
- Los archivos nunca tienen URL pública: se sirven por rutas del MCP con el token del usuario, después de leer la fila `documentos` como ese usuario (RLS). Un documento que no puede ver responde **404** (no 403: no se revela que existe).
- Peón: nunca ve un documento con montos (`dinero = true`) ni uno laboral (`laboral = true`), salvo que lo haya subido él.
- Conversaciones privadas (spec 11): cada quien ve lo que subió o generó, lo que le mandaron y los documentos **vinculados a registros** que su puesto puede ver por tipo.
- Máximo **20 MB** por archivo. Tipos aceptados al subir: JPEG, PNG, WebP y PDF, comprobados por los primeros bytes (no por el nombre ni el `Content-Type`). Fotos reducidas en la app a **1600 px** de lado mayor, JPEG calidad 0,8, más una miniatura de **320 px**.
- `SUPABASE_SERVICE_KEY` solo vive en `mcp/.env`; nunca llega al navegador ni al modelo.
- Dependencias nuevas: solo `pdfkit` y `just-bash`, en una versión publicada hace más de dos semanas (`npm view <paquete> time`).
- Cálculos y armado de archivos en el MCP, con pruebas; el agente nunca arma un Excel ni suma montos.

## Review Focus

1. **Un peón pide el Excel de ventas o abre la factura de una compra** (por el agente o por el catálogo). Esperado: el agente dice que no tiene permiso y no se genera nada; en el catálogo no aparece y la ruta del archivo da 404. Pruebas en Tareas 1, 3 y 6.
2. **Alguien pide `/documentos/<id>/archivo` de otra finca o un documento privado de otro usuario** (adivinando el id). Esperado: 404 sin bytes. Prueba en Tarea 3.
3. **Suben un video de 30 MB o un `.exe` con nombre `factura.jpg`.** Esperado: 413 o 415 con un mensaje claro, sin fila ni archivo guardado. Prueba en Tarea 3.
4. **Reenvían una factura al peón o a alguien de otra finca.** Esperado: rechazado con «Esa persona no puede ver ese tipo de documento.»; nada queda en Recibidos. Pruebas en Tareas 1 y 3.
5. **Exportar sin datos (todavía no hay ventas) o con textos raros** (`&`, `<`, comillas, tildes, ₡ en las observaciones). Esperado: sin datos, el agente dice «No hay ventas para exportar.» (como la app vieja, salvo «todo», que sale con hojas vacías); con textos raros, el Excel abre bien (XML escapado). Pruebas en Tareas 5 y 6.

---

## Archivos

| Archivo | Responsabilidad |
| --- | --- |
| `supabase/migrations/20261125000000_documentos.sql` | `documentos`, `documento_envios`, `documento_id` en `insumo_compras` y `ventas_lotes`, FK de los `documento_id` existentes, RLS, `ids_ve_laboral()` |
| `mcp/src/documentos/almacen.ts` | Dónde viven los bytes: disco o Supabase Storage |
| `mcp/src/documentos/tipos-archivo.ts` | Reconocer JPEG/PNG/WebP/PDF por sus primeros bytes |
| `mcp/src/dominio/documentos.ts` | Guardar, listar, detallar, vincular, enviar y borrar documentos (siempre como el usuario) |
| `mcp/src/rutas/documentos.ts` | Rutas de la app: subir, listar, ver, bajar, reenviar, borrar, miembros |
| `mcp/src/herramientas/documentos.ts` | `buscar_documentos`, `clasificar_documento`, `generar_documento` |
| `mcp/src/documentos/xlsx.ts` | Excel sin librerías (zip sin compresión + hojas) |
| `mcp/src/documentos/exportaciones.ts` | Las cinco hojas de la app vieja desde la base |
| `mcp/src/documentos/pdf.ts`, `reportes.ts` | PDF con tablas; compra, estado de la finca, inventario |
| `agente/agent/sandbox.ts`, `agent/lib/adjuntos.ts`, `agent/channels/eve.ts`, `agent/skills/documentos.md` | Adjuntos al modelo y el id del documento en la conversación |
| `app/src/documentos/*.ts`, `app/src/componentes/{Adjuntar,Catalogo,VisorDocumento,DocumentoChip,Conversaciones}.tsx`, `app/src/conversaciones.ts` | Adjuntar, catálogo, visor, varias conversaciones |

---

### Task 1: Tablas de documentos y quién ve cada uno

**Files:**
- Create: `supabase/migrations/20261125000000_documentos.sql`
- Test: `mcp/test/migraciones-plan3.test.ts`

**Interfaces:**
- Produces (SQL):
  - `documentos(id uuid pk, empresa_id, subido_por uuid not null default auth.uid(), creado_en, canal, origen text check in ('subido','generado'), tipo text check in ('factura_compra','factura_insumo','factura_gasto','liquidacion_venta','guia','planilla','liquidacion_laboral','reporte','foto','otro'), nombre text (1..200), mime text, tamano int, ruta text, ruta_miniatura text null, dinero bool not null, laboral bool not null default false, vinculado bool not null default false, conversacion text null, nota text null, unique (empresa_id, id))`.
  - `documento_envios(id, empresa_id, documento_id, de uuid default auth.uid(), para uuid, creado_en, unique (documento_id, para))`, FK compuesta a `documentos`.
  - `insumo_compras.documento_id`, `ventas_lotes.documento_id` (uuid null). FK `(empresa_id, documento_id) → documentos(empresa_id, id) on delete set null (documento_id)` en `compras`, `gastos`, `insumo_compras`, `ventas_lotes`.
  - `ids_ve_laboral()` (dueño y contador), como las demás `ids_*`.
  - `puede_ver_documento(d documentos) returns bool` y `puede_recibir(documento uuid, para uuid) returns bool`, security definer.
- RLS de `documentos`: select si `empresa_id in (select ids_es_miembro())` y (`subido_por = auth.uid()` o hay un envío para `auth.uid()` o (`vinculado` y (`not dinero` o en `ids_ve_dinero()`) y (`not laboral` o en `ids_ve_laboral()`))); insert con `subido_por = auth.uid()` y miembro; update (`tipo`, `nota`, `vinculado`, `dinero`, `laboral`) si `subido_por = auth.uid()` o en `ids_administra()`; delete si `subido_por = auth.uid()` y `not vinculado`, o en `ids_dueno()`.
- RLS de `documento_envios`: select si `de` o `para` es `auth.uid()`; insert con `de = auth.uid()`, el documento visible para quien manda y `puede_recibir(documento_id, para)` (miembro de la misma finca y su puesto ve ese tipo).
- Auditoría (`auditar()`) y `sellar()` en las dos tablas, como el resto.

- [ ] **Step 1: Write the failing tests** (`migraciones-plan3.test.ts`, con `sembrar` y `comoUsuario`):
  - el peón sube una foto (`dinero false`) y la ve; el contador no la ve (no vinculada, no se la mandaron);
  - el dueño sube `factura_compra` (`dinero true`), la vincula (`vinculado true`): la ven dueño, administrador y contador; el peón no;
  - un documento `laboral` vinculado: lo ven dueño y contador; el administrador no;
  - el dueño reenvía la factura al contador: queda en `documento_envios` y el contador la ve; reenviarla al peón falla (violación de RLS) y reenviarla a `dueno2` (otra finca) también;
  - nadie de la otra finca ve nada de BIV;
  - `compras.documento_id` apunta a un documento de otra finca → falla la FK; borrar el documento deja `compras.documento_id` en null.
- [ ] **Step 2:** Run `npx vitest run test/migraciones-plan3.test.ts` → FAIL (no existe la tabla).
- [ ] **Step 3:** Escribir la migración.
- [ ] **Step 4:** Run → PASS; `npx vitest run` → todo verde.
- [ ] **Step 5: Commit** `"Documentos: tablas, envíos y quién ve cada uno"`

### Task 2: Dónde viven los archivos

**Files:**
- Create: `mcp/src/documentos/almacen.ts`, `mcp/src/documentos/tipos-archivo.ts`
- Modify: `mcp/src/index.ts`, `mcp/src/rutas/comun.ts` (`OpcionesApp.almacen`), `mcp/src/servidor.ts` (`Contexto.almacen`), `mcp/.env.ejemplo`, `mcp/test/ayuda/*` (almacén de prueba)
- Test: `mcp/test/almacen.test.ts`

**Interfaces:**
- Produces:
```ts
export interface Almacen {
  guardar(ruta: string, bytes: Uint8Array, mime: string): Promise<void>;
  leer(ruta: string): Promise<Uint8Array>;   // ErrorFinca('No se encontró el archivo.') si no existe
  borrar(ruta: string): Promise<void>;       // no falla si ya no existe
}
export function almacenDisco(dir: string): Almacen;                 // rutas relativas; rechaza '..' y absolutas
export function almacenSupabase(c: { url: string; llave: string; bucket: string }): Almacen; // REST /storage/v1/object/<bucket>/<ruta>, Bearer llave
export function crearAlmacen(env: NodeJS.ProcessEnv): Almacen;      // ALMACEN=supabase → almacenSupabase(SUPABASE_URL, SUPABASE_SERVICE_KEY, SUPABASE_BUCKET ?? 'documentos'); si no, almacenDisco(ARCHIVOS_DIR ?? '../.datos-dev/archivos')
export type TipoArchivo = { mime: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf'; extension: 'jpg' | 'png' | 'webp' | 'pdf' };
export function reconocerArchivo(bytes: Uint8Array): TipoArchivo | null; // por firma: FF D8 FF; 89 50 4E 47; RIFF....WEBP; %PDF-
export function rutaDocumento(empresaId: string, documentoId: string, miniatura?: boolean): string; // `${empresaId}/${documentoId}` (+ '-mini')
```
- Las pruebas del resto del plan usan `almacenDisco` en una carpeta temporal.

- [ ] **Step 1: Write the failing tests:** guardar y leer de vuelta los mismos bytes; borrar dos veces no falla; leer algo que no existe → `ErrorFinca`; `almacenDisco` rechaza `../x` y `C:/x`; `reconocerArchivo` reconoce los cuatro tipos y devuelve null para un `MZ` (exe) y para 3 bytes; `almacenSupabase` contra un servidor HTTP falso: `POST` con `Authorization: Bearer <llave>`, `x-upsert: true` y el `Content-Type`; `GET` devuelve los bytes; 404 → `ErrorFinca`.
- [ ] **Step 2:** Run `npx vitest run test/almacen.test.ts` → FAIL.
- [ ] **Step 3:** Implementar y pasar `almacen` en `crearApp` y en `Contexto`.
- [ ] **Step 4:** Run → PASS; `npx tsc --noEmit`.
- [ ] **Step 5: Commit** `"Almacén de archivos: disco en desarrollo, Supabase Storage en producción"`

### Task 3: Rutas de documentos para la app

**Files:**
- Create: `mcp/src/dominio/documentos.ts`, `mcp/src/rutas/documentos.ts`
- Modify: `mcp/src/http.ts`
- Test: `mcp/test/documentos-rutas.test.ts`

**Interfaces:**
- Consumes: `Almacen`, `reconocerArchivo`, `rutaDocumento` (Tarea 2); tablas de la Tarea 1.
- Produces (dominio, todo dentro de `comoUsuario`):
```ts
export interface DocumentoResumen { id: string; nombre: string; tipo: string; origen: 'subido' | 'generado'; mime: string; tamano: number; creadoEn: string; subidoPor: string; propio: boolean; recibido: boolean; conMiniatura: boolean; conversacion: string | null }
export type Pestana = 'documentos' | 'fotos' | 'generados' | 'recibidos';
export function listarDocumentos(tx: Tx, f: { pestana?: Pestana; tipo?: string; desde?: string; hasta?: string; texto?: string; limite?: number }): Promise<DocumentoResumen[]>;
// fotos: mime image/*, no generados; documentos: el resto de los subidos; generados: origen generado; recibidos: con envío para mí. texto busca en nombre y nota sin tildes. Orden: más nuevo primero. límite 100.
export function detalleDocumento(tx: Tx, id: string): Promise<DocumentoResumen & { nota: string | null; vinculos: { tabla: string; id: string; texto: string }[]; envios: { para: string; email: string; creadoEn: string }[] } | null>;
export function guardarDocumento(tx: Tx, almacen: Almacen, d: { empresaId: string; origen: 'subido' | 'generado'; tipo: string; nombre: string; bytes: Uint8Array; mime: string; miniatura?: Uint8Array; dinero: boolean; laboral?: boolean; conversacion?: string | null }): Promise<DocumentoResumen>;
// inserta la fila primero (RLS) y después guarda los bytes; si guardar falla, la transacción se deshace.
export function enviarDocumento(tx: Tx, id: string, para: string): Promise<void>; // ErrorFinca('Esa persona no puede ver ese tipo de documento.') si la RLS lo rechaza; notificación al que recibe (tipo 'documento', clave `documento:<envioId>`, texto "<email> le mandó <nombre>.")
export function borrarDocumento(tx: Tx, almacen: Almacen, id: string): Promise<void>;
```
- Rutas (todas con `identidadDePedido`):
  - `POST /documentos` multipart (`archivo`, `miniatura?`, `tipo?` = 'foto' | 'otro' | 'guia' | 'factura_compra' | 'factura_insumo' | 'factura_gasto' | 'liquidacion_venta'): lee el cuerpo con `new Request(url, { method, headers, body: Readable.toWeb(req), duplex: 'half' }).formData()`; corta en 20 MB (también si `Content-Length` lo pasa) → 413 «El archivo pasa de 20 MB.»; tipo no reconocido → 415 «Solo se aceptan fotos (JPG, PNG, WebP) y PDF.»; `dinero` = tipo es factura o liquidación; tipo por defecto: 'foto' si es imagen, 'otro' si es PDF; `conversacion` del encabezado `X-Conversacion` → 201 `DocumentoResumen`.
  - `GET /documentos?pestana=&tipo=&desde=&hasta=&texto=` → `{ documentos: DocumentoResumen[] }`.
  - `GET /documentos/:id` → detalle o 404; `GET /documentos/:id/archivo` y `/miniatura` → bytes con su `Content-Type`, `Content-Disposition: inline; filename*=UTF-8''<nombre>`, `Cache-Control: private, max-age=300`, o 404.
  - `POST /documentos/:id/enviar {usuarioId}` → 204, 404 o 403 con el mensaje; `DELETE /documentos/:id` → 204 o 404/403.
  - `GET /miembros` → `{ miembros: { usuarioId, email, rol }[] }` de la finca activa (sin el que pregunta).

- [ ] **Step 1: Write the failing tests** (servidor real con `crearApp` y almacén en carpeta temporal):
  - subir un JPEG de prueba como peón → 201, `tipo: 'foto'`, `dinero: false`; el archivo se baja igual byte por byte;
  - subir 21 MB → 413 y no queda fila; subir un archivo que empieza con `MZ` llamado `factura.jpg` → 415;
  - el dueño sube una factura PDF (`tipo: 'factura_compra'`): el peón recibe 404 en `/documentos/:id`, `/archivo` y no la ve en la lista; un usuario de la otra finca también 404;
  - la lista por pestaña: la foto en `fotos`, el PDF en `documentos`; `texto: 'factura'` encuentra «Factura Cañas.pdf»;
  - reenviar la factura al contador → 204, al contador le aparece en `recibidos` y tiene una notificación; al peón → 403 con «Esa persona no puede ver ese tipo de documento.»;
  - borrar: el que la subió la borra (204) y el archivo ya no está en el almacén; el contador no puede borrar una ajena (403).
- [ ] **Step 2:** Run `npx vitest run test/documentos-rutas.test.ts` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx vitest run` → todo verde.
- [ ] **Step 5: Commit** `"Rutas de documentos: subir, ver, bajar, reenviar y borrar"`

### Task 4: El agente vincula documentos al registrar

**Files:**
- Create: `mcp/src/herramientas/documentos.ts` (`buscar_documentos`, `clasificar_documento`)
- Modify: `mcp/src/herramientas/ganado.ts` (`registrar_compra`), `dinero.ts` (`registrar_gasto`, `registrar_liquidacion_venta`), `insumos.ts` (`registrar_entrada_insumo`), `mcp/src/dominio/documentos.ts`, `mcp/src/auth/permisos.ts`, `mcp/src/servidor.ts`
- Test: `mcp/test/herramientas-documentos.test.ts`

**Interfaces:**
- Produces:
```ts
export function vincularDocumento(tx: Tx, empresaId: string, documentoId: string, tipo: 'factura_compra' | 'factura_insumo' | 'factura_gasto' | 'liquidacion_venta'): Promise<void>;
// el documento debe ser visible para quien registra (si no: ErrorFinca('No encontré ese documento.')); pone tipo, dinero = true, vinculado = true
```
- `documentoId` (uuid, opcional) en los cuatro registros; se guarda en la columna `documento_id` de `compras`, `gastos`, `insumo_compras` y `ventas_lotes` y se vincula en la misma transacción.
- `buscar_documentos({ texto?, tipo?, desde?, hasta? })` (todos los puestos; lectura) → tabla Fecha · Nombre · Tipo · Id; usa `listarDocumentos`.
- `clasificar_documento({ documentoId, tipo, nota? })` (todos; escribe) → solo el que lo subió o quien administra.

- [ ] **Step 1: Write the failing tests:** registrar una compra con `documentoId` de una factura subida por el dueño → `compras.documento_id` queda y el documento pasa a `factura_compra`, vinculado, con dinero; después el administrador la ve en `/documentos` y el peón no; un `documentoId` de otra finca → «No encontré ese documento.» y no se guarda la compra; `buscar_documentos` como peón no lista la factura; `clasificar_documento` de una foto propia a `guia` funciona y la de otro (no administrador) falla.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; suite verde.
- [ ] **Step 5: Commit** `"El agente vincula la factura al registrar y busca documentos"`

### Task 5: Excel sin librerías

**Files:**
- Create: `mcp/src/documentos/xlsx.ts`
- Test: `mcp/test/xlsx.test.ts`

**Interfaces:**
- Produces:
```ts
export interface Hoja { nombre: string; titulo: string; encabezados: string[]; anchos: number[]; filas: (string | number)[][]; totales?: (string | number)[] }
export function crc32(bytes: Uint8Array): number;
export function zipSinComprimir(archivos: { nombre: string; contenido: Uint8Array }[]): Uint8Array;
export function armarXlsx(hojas: Hoja[]): Uint8Array;
```
- Traducción de `buildXLSX`, `createZip` y `crc32` de `C:\Users\kalid\ganadera-biv\public\js\exportar.js` (líneas 11–182): misma estructura (título combinado en la fila 1, encabezados en la 3, panel congelado bajo la fila 3, estilos, anchos, fila de totales), números como celdas numéricas, textos como `inlineStr` escapados con `escXml`.

- [ ] **Step 1: Write the failing tests:** `crc32('123456789')` = `0xCBF43926`; el zip empieza con `PK\x03\x04`, termina con el directorio central y trae `[Content_Types].xml`, `xl/workbook.xml`, `xl/styles.xml` y `xl/worksheets/sheet1.xml` (leídos con un lector mínimo de zip en la prueba); una hoja con `'A & B < "C" ₡ ñ'` produce XML válido (`&amp; &lt; &quot;`) y el número `1234.5` queda como `<v>1234.5</v>`; dos hojas → `sheet2.xml` y dos `<sheet>` en el libro.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS. Abrir a mano un archivo de prueba en Excel o LibreOffice y anotar en el ledger que abre.
- [ ] **Step 5: Commit** `"Excel sin librerías, igual al de la app vieja"`

### Task 6: Las seis exportaciones y `generar_documento`

**Files:**
- Create: `mcp/src/documentos/exportaciones.ts`
- Modify: `mcp/src/herramientas/documentos.ts`, `mcp/src/auth/permisos.ts`
- Test: `mcp/test/exportaciones.test.ts`

**Interfaces:**
- Consumes: `armarXlsx` (Tarea 5), `guardarDocumento` (Tarea 3), `cargarAnimales`, `cargarLotes`, `ventasLiquidadas`.
- Produces:
```ts
export type Exportacion = 'ingreso' | 'gastos' | 'ventas' | 'salidas' | 'defunciones' | 'todo';
export function hojasDe(tx: Tx, empresaId: string, tipo: Exportacion, hoy: string): Promise<Hoja[]>;
```
- Hojas (encabezados como la app vieja; los cambios, por el modelo nuevo):
  - **Registro Ingreso** (animales en finca): `Fecha Compra, Subasta, ID, Tipo, Color, Peso (kg), ₡/Kg, Monto Animal, Flete, Total Compra, CD, IV, Observaciones, Estado`; CD/IV como «Sí»/«No»/«»; totales de Monto Animal y Total Compra.
  - **Gastos Finca**: `Fecha, Asignado a, Categoría, Paca (₡), Alimento (₡), Empleado (₡), Otros (₡), Total (₡)` (una fila por gasto; «Asignado a» = «General», el nombre de la zona o los aretes), luego `RESUMEN POR ANIMAL` desde `costos_animal`: arete, tipo, gastos repartidos, alimento del estabulado, total; totales generales.
  - **Registro Ventas** y **Registro Salidas**: las mismas columnas que la app vieja, desde los lotes (`porAnimal` de la liquidación para comisión, adelanto y neto; `Gasto Finca` = costos del animal; `Ganancia Neta` = neto).
  - **Defunciones**: las mismas columnas; `Pérdida Total` = total de compra + gasto de finca.
- `generar_documento({ tipo })` con `tipo` en `excel_ingreso | excel_gastos | excel_ventas | excel_salidas | excel_defunciones | excel_todo | pdf_compra | pdf_estado_finca | pdf_inventario` y `numeroFactura?` (solo `pdf_compra`): disponible para todos los puestos, pero los Excel y `pdf_compra` exigen ver dinero (si no: «No tiene permiso para ese documento.»). Guarda con `origen: 'generado'`, `tipo: 'reporte'`, `dinero` según el documento, y devuelve `{ documentoId, nombre, mime }` en `datos` y «Listo: <nombre>. Está en Generados.» en el texto. Nombre: `<finca>_<tipo>_<AAAAMMDD>.xlsx` con la finca en minúsculas sin espacios (`biv_ventas_20261124.xlsx`; «todo» → `biv_completo_…`).
- Sin filas (salvo `todo`) → no guarda nada y responde «No hay <ventas|animales en finca|gastos|salidas|defunciones> para exportar.».

- [ ] **Step 1: Write the failing tests** (con `sembrar`, compras, ventas liquidadas y una muerte): `hojasDe('ingreso')` trae una fila por animal en finca con su total de compra y la fila de totales suma lo mismo que `resumen_finca`; `hojasDe('ventas')` → la ganancia neta de cada fila es igual a la de `historial_ventas`; `hojasDe('gastos')` reparte una paca de ₡10.000 en la columna Paca; `generar_documento({ tipo: 'excel_todo' })` como dueño guarda un `.xlsx` de cinco hojas que aparece en `generados`; como peón `excel_ventas` → «No tiene permiso para ese documento.»; sin ventas → «No hay ventas para exportar.» y no hay documento nuevo.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar (los `pdf_*` responden «Ese documento llega en el siguiente paso.» hasta la Tarea 7).
- [ ] **Step 4:** Run → PASS; suite verde.
- [ ] **Step 5: Commit** `"Las seis exportaciones a Excel de la app vieja, desde el chat"`

### Task 7: PDF de compra, estado de la finca e inventario

**Files:**
- Create: `mcp/src/documentos/pdf.ts`, `mcp/src/documentos/reportes.ts`
- Modify: `mcp/src/herramientas/documentos.ts`, `mcp/package.json` (`pdfkit`, `@types/pdfkit`)
- Test: `mcp/test/reportes.test.ts`

**Interfaces:**
- Produces:
```ts
export interface SeccionPdf { titulo: string; columnas?: string[]; filas?: (string | number)[][]; texto?: string[] }
export function armarPdf(d: { titulo: string; subtitulo: string; secciones: SeccionPdf[]; pie?: string }): Promise<Uint8Array>;
// pdfkit con Helvetica (sin fuentes embebidas), carta vertical, márgenes 40, tablas con encabezado gris, salto de página repitiendo el encabezado; todo texto pasa por paraPdf()
export function paraPdf(s: string): string; // '₡' → '¢' (WinAnsi no trae el colón); quita caracteres fuera de WinAnsi
export function pdfCompra(tx: Tx, empresaId: string, numeroFactura: string): Promise<{ nombre: string; bytes: Uint8Array }>;
export function pdfEstadoFinca(tx: Tx, empresaId: string, hoy: string, conDinero: boolean): Promise<{ nombre: string; bytes: Uint8Array; dinero: boolean }>;
export function pdfInventario(tx: Tx, empresaId: string, hoy: string): Promise<{ nombre: string; bytes: Uint8Array }>; // sin montos: ganado por zona (arete, tipo, días, peso actual) y existencias de insumos
```
- Ruling previo: el colón se escribe `¢` en los PDF (uso común en Costa Rica) para no embeber fuentes; en el chat y en Excel sigue `₡`.

- [ ] **Step 1: Write the failing tests:** `paraPdf('₡1.500 ñ á')` = `'¢1.500 ñ á'`; `armarPdf` devuelve bytes que empiezan con `%PDF-` y terminan con `%%EOF`; una tabla de 80 filas da más de una página (cuenta `/Type /Page` ≥ 2); `pdfCompra` de una factura sembrada incluye el número de factura y los aretes (buscar en el texto del PDF sin comprimir: `compress: false` en pruebas); `pdfEstadoFinca(conDinero: false)` no contiene `¢`; `generar_documento({ tipo: 'pdf_inventario' })` como peón guarda un PDF con `dinero: false`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Instalar `pdfkit` (versión de más de dos semanas) e implementar.
- [ ] **Step 4:** Run → PASS; abrir a mano los tres PDF y anotar en el ledger que se ven bien.
- [ ] **Step 5: Commit** `"PDF de compra, estado de la finca e inventario"`

### Task 8: El agente ve los adjuntos y sabe su id

**Files:**
- Modify: `agente/agent/sandbox.ts`, `agente/agent/channels/eve.ts`, `agente/agent/instructions.md`, `agente/package.json` (`just-bash`)
- Create: `agente/agent/lib/adjuntos.ts`, `agente/agent/skills/documentos.md`
- Test: `agente/test/adjuntos.test.ts`

**Interfaces:**
- Produces:
```ts
export interface AdjuntoContexto { id: string; nombre: string }
export function contextoDeAdjuntos(clientContext: unknown): string[];
// { documentos: [{ id: uuid, nombre }] } → ["Documento adjunto guardado en la finca: <nombre> (documentoId <id>). Para vincularlo a un registro, pase documentoId."]; ids que no son uuid o nombres de más de 200 se descartan; cualquier otra forma → []
```
- `sandbox.ts`: `JustBashSandbox.environment()` (explícito: funciona en desarrollo y en el servidor, sin Docker ni procesos nativos). eve copia ahí los adjuntos y le pasa al modelo las imágenes (≤ 3 MiB) y PDF (≤ 20 MiB). Sigue `defaultTools: false`: el modelo no tiene bash ni archivos.
- `channels/eve.ts`: `onMessage(ctx)` → `{ auth: defaultEveAuth(ctx), context: contextoDeAdjuntos(ctx.eve.clientContext), clientContext: [] }` (el contexto queda guardado en la conversación, así el id sirve en turnos siguientes).
- `skills/documentos.md`: leer la factura (filas que propone, montos que suma el MCP, marcar lo dudoso con «¿?»), pasar `documentoId` al registrar, generar Excel/PDF con `generar_documento`, buscar con `buscar_documentos`. `instructions.md`: una línea que remite a esa guía.

- [ ] **Step 1: Write the failing tests:** `contextoDeAdjuntos({ documentos: [{ id: <uuid>, nombre: 'factura.jpg' }] })` → una línea con el nombre y el id; un id que no es uuid se descarta; `'texto'`, `null` y `{}` → `[]`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar; `npm install just-bash@<versión de más de dos semanas>`.
- [ ] **Step 4:** Run → PASS; `npx eve build` sin errores y `eve dev` arranca (el log dice que inicializó la sandbox).
- [ ] **Step 5: Commit** `"El agente ve los adjuntos y recuerda su documento"`

### Task 9: Adjuntar desde el chat

**Files:**
- Create: `app/src/documentos/reducir.ts`, `app/src/documentos/api.ts`, `app/src/componentes/Adjuntar.tsx`
- Modify: `app/src/componentes/Chat.tsx`, `app/src/componentes/Mensaje.tsx`
- Test: `app/test/reducir.test.ts`, `app/test/Adjuntar.test.tsx`

**Interfaces:**
- Produces:
```ts
export function medidasReducidas(ancho: number, alto: number, maximo: number): { ancho: number; alto: number }; // conserva proporción; no agranda
export function reducirImagen(archivo: File): Promise<{ archivo: Blob; miniatura: Blob }>; // createImageBitmap + canvas; JPEG 0.8; 1600 y 320 px. PDF: no pasa por aquí
export function subirDocumento(a: { token: string; empresaId: string; conversacion?: string; archivo: Blob; nombre: string; miniatura?: Blob; tipo?: string }): Promise<DocumentoResumen>; // POST /api/documentos (FormData)
export function aDataUrl(b: Blob): Promise<string>;
```
- `Adjuntar.tsx`: botón 📎 con «Cámara» (`<input type="file" accept="image/*" capture="environment">`) y «Foto o PDF» (`accept="image/jpeg,image/png,image/webp,application/pdf"`); los elegidos quedan como fichas sobre el campo de texto (nombre, ✕ para quitar, «subiendo…», «no se pudo subir · reintentar»).
- Al mandar: primero sube cada adjunto (reducido si es foto); después `agente.send([{ type: 'text', text }, ...{ type: 'file', data: dataUrl, mediaType, filename }], { clientContext: { documentos: [{ id, nombre }] } })`. Si una subida falla, no se manda el mensaje y la ficha lo dice. Texto vacío con adjunto → «Le mando este documento.».
- `Mensaje.tsx`: las partes `file` del usuario se ven como ficha 📄/🖼 con el nombre.

- [ ] **Step 1: Write the failing tests:** `medidasReducidas(4000, 3000, 1600)` = `{ ancho: 1600, alto: 1200 }`, `(800, 600, 1600)` = igual, `(1000, 3000, 1600)` = `{ ancho: 533, alto: 1600 }`; `Adjuntar`: elegir un PDF muestra la ficha y ✕ la quita; con `fetch` falso que da 413, la ficha muestra «El archivo pasa de 20 MB.» y `onMandar` no se llama; `subirDocumento` manda `FormData` con `archivo` y `miniatura` y los encabezados `Authorization`, `X-Empresa`, `X-Conversacion`.
- [ ] **Step 2:** Run `npx vitest run` → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx vite build`.
- [ ] **Step 5: Commit** `"Adjuntar fotos y PDF en el chat, reducidos antes de subir"`

### Task 10: Catálogo 📁

**Files:**
- Create: `app/src/componentes/Catalogo.tsx`, `app/src/componentes/VisorDocumento.tsx`, `app/src/componentes/DocumentoChip.tsx`
- Modify: `app/src/documentos/api.ts`, `app/src/componentes/Chat.tsx`, `app/src/estilos.css`
- Test: `app/test/Catalogo.test.tsx`

**Interfaces:**
- Produces:
```ts
export function listarDocumentos(token: string, empresaId: string, f: { pestana: Pestana; texto?: string; tipo?: string }): Promise<DocumentoResumen[]>;
export function bajarArchivo(token: string, empresaId: string, id: string, miniatura?: boolean): Promise<Blob>; // fetch con Authorization → Blob (nunca URL pública)
export function enviarDocumento(token: string, empresaId: string, id: string, usuarioId: string): Promise<void>;
export function borrarDocumento(token: string, empresaId: string, id: string): Promise<void>;
export function miembros(token: string, empresaId: string): Promise<{ usuarioId: string; email: string; rol: string }[]>;
export function documentoDeSalida(output: unknown): { documentoId: string; nombre: string } | null; // busca documentoId hasta 3 niveles dentro de la salida de una herramienta
```
- `Catalogo.tsx`: panel a pantalla completa desde 📁 en la cabecera; pestañas Documentos, Fotos, Generados, Recibidos; búsqueda; filtro por tipo; lista densa (nombre, tipo, fecha dd/mm/aaaa, tamaño) y, en Fotos, cuadrícula de miniaturas (cargadas con `bajarArchivo(..., true)` y `URL.createObjectURL`, liberadas al cerrar).
- `VisorDocumento.tsx`: imagen o PDF (`<iframe>` de un object URL) y acciones: Descargar, Compartir (`navigator.share({ files })` si `navigator.canShare`, si no Descargar), Mandar a… (lista de `miembros`), Usar en el chat (lo agrega como adjunto ya subido: solo `clientContext`, sin volver a subir), Ir a la conversación (si `conversacion` está en la lista local de la Tarea 11), registros vinculados y Borrar (si es propio y no vinculado).
- `DocumentoChip.tsx`: en el chat, cuando la salida de una herramienta trae `documentoId` (por ejemplo `generar_documento`), una ficha «📄 <nombre> · Abrir» que abre el visor.

- [ ] **Step 1: Write the failing tests:** con `fetch` falso: la pestaña Fotos pide `?pestana=fotos` y muestra las miniaturas; escribir «factura» pide `texto=factura`; «Mandar a…» lista los miembros y al elegir al contador hace `POST /api/documentos/<id>/enviar`; un 403 muestra «Esa persona no puede ver ese tipo de documento.»; `documentoDeSalida({ structuredContent: { documentoId: 'd1', nombre: 'x.xlsx' } })` → `{ documentoId: 'd1', nombre: 'x.xlsx' }` y `documentoDeSalida({ a: 1 })` → null.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx vite build`.
- [ ] **Step 5: Commit** `"Catálogo de documentos: ver, bajar, compartir y reenviar"`

### Task 11: Varias conversaciones

**Files:**
- Create: `app/src/conversaciones.ts`, `app/src/componentes/Conversaciones.tsx`
- Modify: `app/src/componentes/Chat.tsx`, `app/src/App.tsx`, `app/src/sesion.ts` (salir borra también la lista)
- Test: `app/test/conversaciones.test.ts`

**Interfaces:**
- Produces:
```ts
export interface Conversacion { id: string; cursor: unknown; titulo: string; actualizada: string }
export function listaConversaciones(usuarioId: string, empresaId: string): Conversacion[];      // más reciente primero, máximo 30
export function guardarConversacion(usuarioId: string, empresaId: string, c: Conversacion): void; // reemplaza por id
export function quitarConversacion(usuarioId: string, empresaId: string, id: string): void;
// clave localStorage `finca.chats.<usuario>.<finca>`; salir() borra todas las `finca.chats.`
```
- El `id` es el `sessionId` del cursor; el título, el primer mensaje del usuario (40 caracteres). «Nueva conversación» guarda la actual en la lista y empieza otra; «Conversaciones» abre la lista y elegir una remonta el chat con ese cursor (`key` nuevo).

- [ ] **Step 1: Write the failing tests:** guardar dos y listarlas en orden; guardar con el mismo id reemplaza; más de 30 → se queda con las 30 más nuevas; `salir()` borra `finca.chats.*`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implementar.
- [ ] **Step 4:** Run → PASS; `npx vite build`.
- [ ] **Step 5: Commit** `"Varias conversaciones por finca"`

### Task 12: Cierre y prueba con el modelo real

**Files:**
- Modify: `LEAME.md`, `mcp/LEAME.md`, `mcp/.env.ejemplo`, `scripts/preparar-env.mjs` (crea `ARCHIVOS_DIR`), `.gitignore` (`.datos-dev/archivos` ya está dentro de `.datos-dev`)

- [ ] **Step 1:** Suites: `mcp` (`npx vitest run`, `npx tsc --noEmit`), `agente` (`npx vitest run`, `npx eve build`), `app` (`npx vitest run`, `npx vite build`). Expected: todo PASS.
- [ ] **Step 2: Prueba con el modelo real** (con `ANTHROPIC_API_KEY`): como dueño, adjuntar la foto de una factura de subasta → el agente propone la tabla y, al confirmar, la compra queda con su factura (se ve en el catálogo con el registro vinculado); «páseme el Excel de ingreso» → ficha que abre el `.xlsx`; reenviar la factura al contador y verla en sus Recibidos; como peón, «páseme el Excel de ventas» → no tiene permiso. Anotar el costo de la conversación con foto (de `consumo_ia`).
- [ ] **Step 3: Commit** `"Documentos: guía y prueba completa"`
