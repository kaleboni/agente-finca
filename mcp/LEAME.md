# MCP de la finca

Servidor MCP que guarda y calcula todo lo de una finca ganadera: ganado y zonas, pesas, insumos y receta del mixer,
costo del estabulado, gastos, precios, ventas, muertes y avisos. Cada usuario ve y usa solo lo que su puesto permite
(dueño, administrador, contador, peón); el peón nunca ve plata. Los permisos los hace cumplir la base (RLS), no el agente.

## Arrancar en desarrollo (esta PC)

Para arrancar el MCP, el agente y la app juntos, use `..iniciar-dev.ps1` (vea el `LEAME.md` de la raíz). Solo el MCP:

Desde la carpeta `mcp/`:

```bash
npm install
cp .env.ejemplo .env          # ponga un JWT_SECRET cualquiera
npx tsx scripts/semilla-dev.ts  # crea la "Finca Demo" en ../.datos-dev (solo la primera vez)
npx tsx scripts/token-dev.ts    # imprime TOKEN, EMPRESA y el comando para Claude Code
npm run dev                     # escucha en http://localhost:3100/mcp
```

La base de desarrollo es un Postgres embebido (PGlite) en `../.datos-dev`. Para empezar de cero, borre esa carpeta y
vuelva a sembrar.

## Probarlo con Claude Code

Con el servidor corriendo, pegue el comando que imprimió `token-dev.ts`:

```bash
claude mcp add --transport http finca-dev http://localhost:3100/mcp --header "Authorization: Bearer <TOKEN>" --header "X-Empresa: <EMPRESA>"
```

Abra una sesión nueva de Claude Code y pregunte, por ejemplo:

- "¿Cómo está la finca?" → `resumen_finca`
- "¿Cuántas pacas quedan?" → `existencias_insumos`
- "¿Qué potreros están listos para entrar?" → `estado_zonas` / `avisos`
- "¿Cuánto me cuesta cada animal por día en el estabulado este mes?" → `costo_estabulado`

El token dura una semana; para quitar la conexión: `claude mcp remove finca-dev`.

## Cómo se habla con el servidor

- `GET /salud` → `{"ok":true}`
- `POST /mcp` (MCP por HTTP, sin sesiones). Encabezados:
  - `Authorization: Bearer <token de Supabase>` (en desarrollo, el de `token-dev.ts`)
  - `X-Empresa: <id de la finca>`
  - `X-Canal: app | whatsapp | prueba | sistema` (por defecto `app`; queda en la huella de cada cambio)
- Errores: 401 sin token o token vencido, 403 si el usuario no es de esa finca, 400 si falta la finca o el cuerpo no es JSON.

## Variables

| Variable | Para qué |
| --- | --- |
| `PORT` | Puerto (3100) |
| `DB_LOCAL` | Carpeta de la base embebida de desarrollo (por defecto `../.datos-dev`) |
| `DATABASE_URL` | Producción: la base de Supabase. Con esto no se usa `DB_LOCAL` |
| `JWT_SECRET` | Desarrollo: secreto de los tokens de prueba |
| `SUPABASE_JWKS_URL` | Producción: llaves públicas de Supabase. Con esto no se usa `JWT_SECRET` |
| `DEV_LOGIN` | Desarrollo: `1` habilita `POST /dev/entrar` (entrar con solo el correo). Solo con la base local y `JWT_SECRET` |
| `AGENTE_MCP_SECRETO` | El agente firma con esto un token corto por cada usuario (el mismo en `agente/.env`) |
| `TAREAS_SECRETO` | Rutas de servicio: tareas programadas y consumo de IA (el mismo en `agente/.env`) |
| `ARCHIVOS_DIR` | Desarrollo: carpeta de los archivos de documentos (por defecto `../.datos-dev/archivos`) |
| `ALMACEN` | `supabase` para guardar los archivos en Supabase Storage (producción) |
| `SUPABASE_URL`, `SUPABASE_SERVICE_KEY`, `SUPABASE_BUCKET` | Producción: Storage. La llave de servicio solo vive aquí; nunca en la app ni en el agente. Bucket privado (por defecto `documentos`) |

## Migraciones en producción

En desarrollo, el servidor aplica solo las migraciones que falten en la base embebida. En Supabase no: se aplican
con la CLI de Supabase (`supabase db push`) desde la raíz del repositorio, antes de arrancar el servidor (plan 5).
Una migración ya aplicada no se edita; los cambios van en una migración nueva.

## Pruebas

```bash
npm test          # toda la suite (PGlite en memoria, no hace falta Docker)
npm run tipos     # revisión de tipos
```

## Dónde está cada cosa

- `../supabase/migrations/`: tablas, permisos por puesto (RLS) y auditoría. Sirven igual en Supabase.
- `src/calculos/`: todos los cálculos (días, descanso de potreros, existencias, costo de mezcla, precio mínimo,
  liquidación, rentabilidad, avisos). Son funciones puras con pruebas; el agente nunca calcula por su cuenta.
- `src/herramientas/`: las herramientas MCP, una por cosa que se puede preguntar o registrar.
- `src/auth/permisos.ts`: qué puesto recibe cada herramienta.
