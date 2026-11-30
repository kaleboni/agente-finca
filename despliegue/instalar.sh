#!/usr/bin/env bash
# Instala el agente de la finca en un servidor Debian 12 recién creado (e2-micro de Google Cloud).
# Se corre como root desde la carpeta del repositorio ya copiado en /opt/finca:
#
#   sudo bash /opt/finca/despliegue/instalar.sh finca.ejemplo.com
#
# Se puede correr otra vez para actualizar: no pisa los .env ni los secretos que ya existen.
set -euo pipefail

DOMINIO="${1:-}"
RAIZ=/opt/finca
if [[ -z "$DOMINIO" ]]; then echo "Uso: sudo bash $RAIZ/despliegue/instalar.sh <dominio>"; exit 2; fi
if [[ $EUID -ne 0 ]]; then echo "Córralo con sudo."; exit 2; fi
if [[ ! -d "$RAIZ/mcp" ]]; then echo "No encuentro $RAIZ/mcp: copie el repositorio en $RAIZ primero."; exit 2; fi

paso() { echo; echo "── $* ──"; }

paso "Memoria de intercambio (la e2-micro tiene 1 GB)"
if ! swapon --show | grep -q /swapfile; then
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

paso "Paquetes del sistema"
apt-get update -y
apt-get install -y curl ca-certificates gnupg debian-keyring debian-archive-keyring apt-transport-https openssl unattended-upgrades
# Parches de seguridad de Debian solos, todos los días (sin reiniciar el servidor por su cuenta).
cat > /etc/apt/apt.conf.d/20auto-upgrades <<APT
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT
systemctl enable --now unattended-upgrades

if ! command -v node >/dev/null || [[ "$(node -v)" != v26.* ]]; then
  curl -fsSL https://deb.nodesource.com/setup_26.x | bash -
  apt-get install -y nodejs
fi

if ! command -v caddy >/dev/null; then
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' > /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -y && apt-get install -y caddy
fi

# pg_dump tiene que ser de la misma versión o más nueva que el Postgres de Supabase.
if ! command -v pg_dump >/dev/null; then
  install -d /usr/share/postgresql-common/pgdg
  curl -fsSL -o /usr/share/postgresql-common/pgdg/apt.postgresql.org.asc https://www.postgresql.org/media/keys/ACCC4CF8.asc
  echo "deb [signed-by=/usr/share/postgresql-common/pgdg/apt.postgresql.org.asc] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list
  apt-get update -y && apt-get install -y postgresql-client-17
fi

paso "Usuario finca"
# Su casa es aparte (/var/lib/finca): ahí escriben npm y sus cachés; /opt/finca es de root.
if id finca >/dev/null 2>&1; then usermod --home /var/lib/finca finca; else useradd --system --home /var/lib/finca --shell /usr/sbin/nologin finca; fi
install -d -o finca -g finca -m 750 /var/lib/finca

paso "Secretos y .env (no se muestran)"
nuevo_secreto() { openssl rand -hex 32; }
leer() { grep -E "^$1=" "$2" 2>/dev/null | head -1 | cut -d= -f2- || true; }
poner() { # poner CLAVE VALOR ARCHIVO: agrega o reemplaza sin mostrar el valor
  if grep -qE "^$1=" "$3"; then sed -i "s|^$1=.*|$1=$2|" "$3"; else echo "$1=$2" >> "$3"; fi
}
# Los .env son de root; finca solo los lee (los servicios, el respaldo y la migración).
for f in "$RAIZ/mcp/.env" "$RAIZ/agente/.env" "$RAIZ/app/.env.production"; do [[ -f "$f" ]] || touch "$f"; chown root:finca "$f"; chmod 640 "$f"; done
AGENTE_MCP_SECRETO="$(leer AGENTE_MCP_SECRETO "$RAIZ/mcp/.env")"; [[ -n "$AGENTE_MCP_SECRETO" ]] || AGENTE_MCP_SECRETO="$(nuevo_secreto)"
TAREAS_SECRETO="$(leer TAREAS_SECRETO "$RAIZ/mcp/.env")"; [[ -n "$TAREAS_SECRETO" ]] || TAREAS_SECRETO="$(nuevo_secreto)"
for f in "$RAIZ/mcp/.env" "$RAIZ/agente/.env"; do
  poner AGENTE_MCP_SECRETO "$AGENTE_MCP_SECRETO" "$f"
  poner TAREAS_SECRETO "$TAREAS_SECRETO" "$f"
done
poner PORT 3100 "$RAIZ/mcp/.env"
grep -qE '^ALMACEN=' "$RAIZ/mcp/.env" || poner ALMACEN supabase "$RAIZ/mcp/.env"
grep -qE '^SUPABASE_BUCKET=' "$RAIZ/mcp/.env" || poner SUPABASE_BUCKET documentos "$RAIZ/mcp/.env"
poner MCP_URL http://127.0.0.1:3100 "$RAIZ/agente/.env"
# Nunca en producción: la entrada de desarrollo y el secreto de tokens de prueba.
sed -i '/^DEV_LOGIN=/d; /^JWT_SECRET=/d' "$RAIZ/mcp/.env"

faltan=()
for k in DATABASE_URL SUPABASE_JWKS_URL SUPABASE_URL SUPABASE_SERVICE_KEY; do [[ -n "$(leer $k "$RAIZ/mcp/.env")" ]] || faltan+=("mcp/.env: $k"); done
[[ -n "$(leer ANTHROPIC_API_KEY "$RAIZ/agente/.env")" ]] || faltan+=("agente/.env: ANTHROPIC_API_KEY")
for k in VITE_SUPABASE_URL VITE_SUPABASE_ANON_KEY; do [[ -n "$(leer $k "$RAIZ/app/.env.production")" ]] || faltan+=("app/.env.production: $k"); done
if (( ${#faltan[@]} )); then
  echo "Faltan estos valores (péguelos con: sudo nano $RAIZ/<archivo>) y vuelva a correr el guion:"
  printf '  - %s\n' "${faltan[@]}"
  exit 1
fi

paso "Dependencias y construcción (tarda unos minutos)"
# El código, los guiones y las plantillas de servicios son de root: finca no puede cambiar lo que root instala o corre.
# finca solo escribe sus dependencias, lo que construye y los datos del agente.
chown -R root:root "$RAIZ"
chmod -R go-w "$RAIZ"
for f in "$RAIZ/mcp/.env" "$RAIZ/agente/.env" "$RAIZ/app/.env.production"; do chown root:finca "$f"; chmod 640 "$f"; done
for d in mcp/node_modules agente/node_modules agente/.output agente/.eve app/node_modules app/dist; do
  install -d -o finca -g finca -m 755 "$RAIZ/$d"
  chown -R finca:finca "$RAIZ/$d"
done
sudo -u finca -H bash -c "cd $RAIZ/mcp && npm ci --no-audit --no-fund"
sudo -u finca -H bash -c "cd $RAIZ/agente && npm ci --no-audit --no-fund && npx eve build"
sudo -u finca -H bash -c "cd $RAIZ/app && npm ci --no-audit --no-fund && npx vite build"

paso "Servicios"
install -m 644 "$RAIZ/despliegue/finca-mcp.service" /etc/systemd/system/finca-mcp.service
install -m 644 "$RAIZ/despliegue/finca-agente.service" /etc/systemd/system/finca-agente.service
systemctl daemon-reload
systemctl enable --now finca-mcp finca-agente
systemctl restart finca-mcp finca-agente

sed "s/finca.ejemplo.com/$DOMINIO/" "$RAIZ/despliegue/Caddyfile" > /etc/caddy/Caddyfile
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy || systemctl restart caddy

paso "Respaldo diario de la base y las conversaciones (14 días aquí; copia en Cloud Storage si hay RESPALDO_GCS)"
install -d -o finca -g finca -m 700 /var/backups/finca
install -o root -g root -m 755 "$RAIZ/despliegue/respaldo.sh" /usr/local/bin/finca-respaldo
cat > /etc/cron.d/finca-respaldo <<CRON
# Todos los días a las 2 a. m. (hora del servidor): copia de la base de Supabase en este disco.
0 2 * * * finca /usr/local/bin/finca-respaldo
CRON
chmod 644 /etc/cron.d/finca-respaldo

paso "Revisión"
sleep 5
curl -fsS http://127.0.0.1:3100/salud >/dev/null && echo "MCP: bien" || echo "MCP: NO responde (journalctl -u finca-mcp -n 50)"
curl -fsS -o /dev/null http://127.0.0.1:2000/eve/v1/health && echo "Agente: bien" || echo "Agente: revisar (journalctl -u finca-agente -n 50)"
grep -qE '^RESPALDO_GCS=.+' "$RAIZ/mcp/.env" && echo "Respaldo fuera del servidor: $(grep -E '^RESPALDO_GCS=' "$RAIZ/mcp/.env" | cut -d= -f2-)" \
  || echo "Aviso: falta RESPALDO_GCS en mcp/.env; el respaldo queda solo en este disco (ver LEAME.md, paso 1)."

echo
echo "Listo. Abra https://$DOMINIO en el teléfono."
