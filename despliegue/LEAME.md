# Poner el agente en internet (gratis)

Todo corre en un servidor pequeño de Google Cloud (capa gratis) y en Supabase (plan gratis). Lo único que se paga es lo
que consume la IA en Anthropic.

```
Teléfono ──https──▶ Caddy (servidor e2-micro)
                     ├─ /        la app
                     ├─ /api/*   MCP de la finca ──▶ Supabase (base y archivos)
                     └─ /eve/*   agente ──▶ Anthropic
```

**Regla:** el proyecto de Google Cloud es **nuevo y aparte** (`finca-agente`). Nunca se usa `ganadera-biv` ni se le
activa facturación.

## 1. Lo que hace Kalid (una sola vez)

| # | Dónde | Qué |
| --- | --- | --- |
| 1 | console.cloud.google.com | Proyecto nuevo **finca-agente**. Activar facturación solo en este proyecto (la capa gratis lo pide) y crear una **alerta de presupuesto en $1** (Facturación → Presupuestos y alertas). |
| 2 | Compute Engine → Crear VM | **e2-micro**, región **us-central1**, Debian 12, disco **estándar** de **30 GB**, marcar «Permitir tráfico HTTP y HTTPS». Antes de crear, revise en la página de la capa gratis que la VM, el disco y la región entren; la alerta de $1 avisa si algo empieza a cobrar. |
| 3 | duckdns.org | Un nombre gratis (por ejemplo `fincabiv.duckdns.org`) apuntando a la IP externa de la VM. |
| 4 | supabase.com | Proyecto nuevo. Anotar: URL, llave `anon`, llave `service_role` y la cadena de conexión (Session pooler). En Storage, crear el bucket **documentos** como **privado**. |
| 5 | En esta PC | `npx supabase link` y `npx supabase db push` desde la carpeta del repositorio: crea las tablas y permisos. |

## 2. En el servidor (botón SSH de la VM)

```bash
sudo apt-get install -y git
sudo git clone <repositorio> /opt/finca
sudo bash /opt/finca/despliegue/instalar.sh fincabiv.duckdns.org
```

La primera vez el guion se detiene y dice qué valores faltan. Péguelos con `sudo nano /opt/finca/<archivo>`
(ver `env.ejemplo`) y vuelva a correrlo. Los secretos entre el agente y el MCP los crea el guion solo; nunca se
muestran.

Qué hace el guion: 2 GB de memoria de intercambio, Node 26, Caddy (https automático), usuario `finca`, construye todo,
deja el MCP y el agente como servicios que se reinician solos, y programa una copia diaria de la base en
`/var/backups/finca` (guarda 14 días).

## 3. Pasar los datos de BIV

Primero cree la cuenta del dueño en Supabase (Authentication → Users → Invite, con su correo). Luego, con un
respaldo nuevo de la app vieja (Exportar → Respaldo), en el servidor:

```bash
cd /opt/finca/mcp
sudo -u finca -H bash -c 'set -a; . ./.env; npx tsx scripts/migrar-biv.ts respaldo.json --crear "BIV" --dueno correo@del.dueno --seco'
```

`--seco` muestra la tabla de paridad sin guardar nada. Si todo dice «sí», se corre igual sin `--seco`. Si algo no
cuadra, no guarda nada. `--dueno` deja esa cuenta como dueña para que pueda entrar. Si ya existe una finca
con ese nombre, no crea otra: dice su id para usar `--empresa <id>`. La app vieja no se toca.

## 4. Revisar

| Qué | Cómo |
| --- | --- |
| ¿Está vivo? | `systemctl status finca-mcp finca-agente caddy` |
| Errores | `journalctl -u finca-agente -n 50` (o `finca-mcp`) |
| Actualizar | `cd /opt/finca && sudo git pull && sudo bash despliegue/instalar.sh fincabiv.duckdns.org` |
| Respaldos | `ls /var/backups/finca` |

## Qué no se publica

- `/.well-known/workflow` del agente: solo lo usa el agente dentro del servidor (Caddy responde 404).
- Del MCP solo pasan las rutas de la app (`/api/yo`, `/api/documentos`, `/api/manga/...`, etc.); `/mcp`, las tareas, el consumo y las sesiones responden 404 desde afuera.
- Los `.env`: quedan solo en el servidor, con permisos de lectura solo para root y `finca`.
- La llave `service_role` de Supabase: solo en `mcp/.env`, nunca en la app ni en el agente.
