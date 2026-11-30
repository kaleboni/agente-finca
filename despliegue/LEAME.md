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
| 2 | Compute Engine → Crear VM | **e2-micro**, región **us-central1**, Debian 12, disco **estándar** de **30 GB**, marcar «Permitir tráfico HTTP y HTTPS». En **Seguridad → Permisos de acceso**, «Establecer acceso para cada API» y **Storage: Lectura y escritura** (para el respaldo). Antes de crear, revise en la página de la capa gratis que la VM, el disco y la región entren; la alerta de $1 avisa si algo empieza a cobrar. |
| 3 | Red de VPC → Direcciones IP | **Reservar como estática** la IP externa de la VM. Si no, cambia al apagar y encender la VM y el nombre de DuckDNS deja de llegar. |
| 4 | Cloud Storage → Crear bucket | Por ejemplo `finca-agente-respaldos`, región **us-central1**, clase **Standard**, acceso público **impedido**. En «Ciclo de vida», borrar objetos de más de **30 días**. Va en `mcp/.env` como `RESPALDO_GCS=gs://finca-agente-respaldos`. |
| 5 | duckdns.org | Un nombre gratis (por ejemplo `fincabiv.duckdns.org`) apuntando a la IP **estática** de la VM. |
| 6 | supabase.com | Proyecto nuevo. Anotar: URL, llave `anon`, llave `service_role` y la cadena de conexión (Session pooler). En Storage, crear el bucket **documentos** como **privado**. |
| 7 | En esta PC | `npx supabase link` y `npx supabase db push` desde la carpeta del repositorio: crea las tablas y permisos. |
| 8 | console.anthropic.com | Una llave solo para este agente (Settings → API keys) y un **límite de gasto mensual** en Limits. Es la segunda red de seguridad, además del tope por finca. |
| 9 | Monitoring → Verificaciones de tiempo de actividad | Después de instalar: HTTPS a `https://<dominio>/api/salud` cada 5 minutos, con alerta por correo. Avisa si el agente se cae. |

## 2. En el servidor (botón SSH de la VM)

```bash
sudo apt-get install -y git
sudo git clone https://github.com/kaleboni/agente-finca.git /opt/finca
sudo bash /opt/finca/despliegue/instalar.sh fincabiv.duckdns.org
```

La primera vez el guion se detiene y dice qué valores faltan. Péguelos con `sudo nano /opt/finca/<archivo>`
(ver `env.ejemplo`) y vuelva a correrlo. Los secretos entre el agente y el MCP los crea el guion solo; nunca se
muestran.

Qué hace el guion: 2 GB de memoria de intercambio, Node 26, Caddy (https automático), usuario `finca`, construye todo,
deja el MCP y el agente como servicios que se reinician solos, y programa una copia diaria de la base en
`/var/backups/finca` (guarda 14 días).

## 3. Crear la finca (empieza vacía)

Primero invite en Supabase (Authentication → Users → Invite) a cada persona con su correo. Luego, en el servidor:

```bash
cd /opt/finca/mcp
sudo -u finca -H bash -c 'set -a; . ./.env; npx tsx scripts/crear-finca.ts --nombre "BIV" --region pacifico_norte \
  --dueno correo@del.papa --dueno correo@del.hermano --peon correo@del.empleado --tope-ia 30 --seco'
```

`--tope-ia` son los dólares de IA por mes de la finca (por defecto 30): al 80 % le avisa al dueño y al 100 % el agente
sigue con Haiku y respuestas breves. Se cambia después con `update empresas set tope_ia_usd = 40 where nombre = 'BIV'`
en el editor SQL de Supabase.

Muestra la finca, sus 11 zonas (Chiquero, Centro, Chilimate, Corral Pequeño, Romana, Corralón, Embudo, Panamá Afuera,
Panamá Adentro, Bajo 1 y Bajo 2) y quién entra con qué puesto. Si se ve bien, se corre igual sin `--seco`.

| Puesto | Qué puede |
| --- | --- |
| Dueño (papá y hermano) | Todo: ver números, registrar compras, ventas, pesas, movimientos, gastos y planilla |
| Peón (empleado) | Solo mirar el ganado, los potreros y los insumos, sin montos. Lo que haya que anotar lo anota el dueño |

### Opcional: pasar la historia de la app vieja

Si algún día quieren la historia, con un respaldo de la app vieja (Exportar → Respaldo) y **antes** de ingresar
datos nuevos:

```bash
sudo -u finca -H bash -c 'set -a; . ./.env; npx tsx scripts/migrar-biv.ts respaldo.json --crear "BIV" --dueno correo@del.dueno --seco'
```

`--seco` muestra la paridad con la app vieja sin guardar nada; si todo dice «sí», se corre sin `--seco`. Si algo no
cuadra, no guarda nada. La app vieja no se toca.

## 4. Revisar

| Qué | Cómo |
| --- | --- |
| ¿Está vivo? | `systemctl status finca-mcp finca-agente caddy` |
| Errores | `journalctl -u finca-agente -n 50` (o `finca-mcp`) |
| Actualizar | `cd /opt/finca && sudo git pull && sudo bash despliegue/instalar.sh fincabiv.duckdns.org` |
| Respaldos | `ls /var/backups/finca` y `gcloud storage ls gs://finca-agente-respaldos` |
| Recuperar | `pg_restore --no-owner --clean -d "<DATABASE_URL>" finca-AAAA-MM-DD.dump`; las conversaciones: `tar -xzf conversaciones-AAAA-MM-DD.tar.gz -C /opt/finca/agente/.eve` con el agente detenido |

## Qué no se publica

- `/.well-known/workflow` del agente: solo lo usa el agente dentro del servidor (Caddy responde 404).
- Del MCP solo pasan las rutas de la app (`/api/yo`, `/api/documentos`, `/api/manga/...`, etc.); `/mcp`, las tareas, el consumo y las sesiones responden 404 desde afuera.
- Los `.env`: quedan solo en el servidor, con permisos de lectura solo para root y `finca`.
- La llave `service_role` de Supabase: solo en `mcp/.env`, nunca en la app ni en el agente.
