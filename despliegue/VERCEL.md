# Poner el agente en internet con Vercel

Dos proyectos de Vercel, los dos conectados a este repositorio, más Supabase. No hay servidor que mantener.
Lo único que se paga es lo que consume la IA en Anthropic (y Vercel Pro cuando se le cobre a otras fincas: el plan
Hobby es solo para uso personal, no comercial).

```
Teléfono ──https──▶ finca (Vercel, carpeta app/)
                     ├─ /        la app (archivos estáticos)
                     ├─ /eve/*   el agente (servicio eve: Vercel Workflow guarda las conversaciones,
                     │           Vercel Schedules corre los recordatorios) ──▶ Anthropic
                     └─ /api/*   ──▶ finca-mcp (Vercel, carpeta mcp/) ──▶ Supabase (base y archivos)
```

La guía del servidor propio (Google Cloud) sigue en [LEAME.md](LEAME.md) como alternativa.

## 1. Supabase (una sola vez)

1. supabase.com → proyecto nuevo `finca-agente`, región **East US**. Guarde la contraseña de la base.
2. Storage → bucket **documentos**, **privado**.
3. Project Settings → anote: URL, llave `anon`, llave `service_role`, y en **Connect** dos cadenas:
   **Transaction pooler** (puerto 6543, para Vercel) y **Session pooler** (puerto 5432, para el respaldo).
4. En esta PC, desde la carpeta del repositorio: `npx supabase link` y `npx supabase db push` (tablas y permisos).

## 2. Los secretos compartidos

En esta PC: `openssl rand -hex 32` dos veces. Uno es `AGENTE_MCP_SECRETO` y el otro `TAREAS_SECRETO`.
Van **iguales** en los dos proyectos de Vercel. No los pegue en un chat ni en git.

**Solo en Production, nunca en Preview.** El repositorio es público: cualquiera puede abrir un PR, y un despliegue
Preview corre ese código. Por eso `DATABASE_URL`, `SUPABASE_SERVICE_KEY`, `ANTHROPIC_API_KEY`,
`AGENTE_MCP_SECRETO` y `TAREAS_SECRETO` van marcadas solo en **Production**. Un Preview abre la app, pero el
servidor contesta «Faltan en Vercel…» en vez de tocar la base de producción. Lo que no es secreto (`SUPABASE_URL`,
`MCP_URL`, la llave `anon`…) puede ir en los dos.

## 3. Proyecto `finca-mcp` (carpeta `mcp/`)

vercel.com → Add New → Project → `kaleboni/agente-finca` → **Root Directory: `mcp`** → nombre **finca-mcp**.
Environment Variables (Production):

| Variable | Valor |
| --- | --- |
| `DATABASE_URL` | La cadena **Transaction pooler** (puerto 6543) |
| `PG_POOL_MAX` | `3` |
| `SUPABASE_URL` | `https://<proyecto>.supabase.co` |
| `SUPABASE_JWKS_URL` | `https://<proyecto>.supabase.co/auth/v1/.well-known/jwks.json` |
| `SUPABASE_SERVICE_KEY` | La llave `service_role` (solo aquí, nunca en la app) |
| `ALMACEN` | `supabase` |
| `SUPABASE_BUCKET` | `documentos` |
| `AGENTE_MCP_SECRETO`, `TAREAS_SECRETO` | Los del paso 2 |
| `ARCGIS_LLAVE` | (opcional) Llave de ArcGIS Location Platform para el fondo del mapa de potreros: solo permiso de mapas base y limitada a `https://<su-app>.vercel.app`. Sin ella, el fondo es una foto de Sentinel-2 |

Deploy. Revise: `curl https://finca-mcp.vercel.app/salud` → `{"ok":true}`. Si el nombre `finca-mcp` estaba tomado y
Vercel le dio otro dominio, cámbielo en `app/vercel.json` (el rewrite de `/api`).

## 4. Proyecto `finca` (carpeta `app/`, con el agente)

Add New → Project → mismo repositorio → **Root Directory: `app`** → nombre **finca**. En «Root Directory», deje
marcado **Include files outside the root directory** (el agente vive en `../agente`).

| Variable | Valor |
| --- | --- |
| `VITE_SUPABASE_URL` | `https://<proyecto>.supabase.co` |
| `VITE_SUPABASE_ANON_KEY` | La llave `anon` (es pública) |
| `ANTHROPIC_API_KEY` | Una llave solo para este agente, con **límite de gasto** en console.anthropic.com |
| `MCP_URL` | `https://finca-mcp.vercel.app` |
| `AGENTE_MCP_SECRETO`, `TAREAS_SECRETO` | Los del paso 2 |
| `AGENTE_MODELO` | (opcional) `claude-opus-5-5`; sin ella, Sonnet 5.5 |

Deploy. Revise: `curl https://finca.vercel.app/eve/v1/health` y abra `https://finca.vercel.app` en el teléfono.

## 5. Crear la finca

Invite a cada persona en Supabase (Authentication → Users → Invite). Luego, en esta PC, con la cadena **Session
pooler** solo para este comando:

```bash
cd mcp
DATABASE_URL='<session pooler>' npx tsx scripts/crear-finca.ts --nombre "BIV" --region pacifico_norte \
  --dueno correo@del.papa --dueno correo@del.hermano --peon correo@del.empleado --tope-ia 30 --seco
```

Si se ve bien, lo mismo sin `--seco`.

## 6. Respaldo diario (GitHub Actions, cifrado)

1. En esta PC: `brew install age` y `age-keygen -o finca-respaldo.key`. **Guarde ese archivo fuera del repositorio**
   (es lo único que abre los respaldos). La línea `# public key: age1...` es la llave pública.
2. GitHub → Settings → Environments → `respaldo` (con «Deployment branches» solo `main`): secreto
   `RESPALDO_DATABASE_URL` (Session pooler). Y en Settings → Secrets and variables → Actions → Variables: variable
   `RESPALDO_AGE_RECIPIENT` (la `age1...`). La cadena de la base **no** va como secreto del repositorio: con permiso de
   escritura, cualquier rama podría leerla con un flujo nuevo; la del entorno solo llega a trabajos que corren en `main`.
3. Actions → Respaldo → Run workflow, para probarlo. Corre solo todos los días a las 2 a. m. y guarda 30 días.

Recuperar: bajar el artefacto, `age -d -i finca-respaldo.key finca-AAAA-MM-DD.dump.age > finca.dump` y
`pg_restore --no-owner --clean -d '<session pooler>' finca.dump`.

Ojo: GitHub apaga los trabajos programados de un repositorio público tras 60 días sin cambios. Si eso pasa, avisa
por correo; se reactiva en la pestaña Actions.

## 7. Revisar

| Qué | Dónde |
| --- | --- |
| ¿Está vivo? | `https://finca-mcp.vercel.app/salud` y `https://finca.vercel.app/eve/v1/health` |
| Errores | Vercel → proyecto → Logs |
| Conversaciones del agente | Vercel → finca → Observability → Agent Runs |
| Consumo de IA | El dueño lo ve en la app; para todas las fincas: `DATABASE_URL='<session pooler>' npx tsx scripts/consumo.ts 2026-12` en `mcp/` |
| Actualizar | Merge a `main`: Vercel despliega solo los dos proyectos |
