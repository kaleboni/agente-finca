#!/usr/bin/env bash
# Copia diaria de la base de Supabase en este servidor (la corre cron como el usuario finca).
# La clave va a pg_dump por el entorno (PGPASSWORD), nunca en la línea de comandos donde la vería `ps`.
set -euo pipefail
RAIZ=/opt/finca
DESTINO=/var/backups/finca

URL="$(grep -E '^DATABASE_URL=' "$RAIZ/mcp/.env" | head -1 | cut -d= -f2-)"
[[ -n "$URL" ]] || { echo "Falta DATABASE_URL en $RAIZ/mcp/.env" >&2; exit 1; }

# Separa la cadena de conexión en variables de libpq sin mostrarla.
eval "$(URL="$URL" node -e '
  const u = new URL(process.env.URL);
  // Comillas simples de bash sin escapes en el código: c = comilla, b = barra invertida.
  const c = String.fromCharCode(39), b = String.fromCharCode(92);
  const q = (s) => c + String(s).split(c).join(c + b + c + c) + c;
  console.log(`export PGHOST=${q(u.hostname)} PGPORT=${q(u.port || 5432)} PGUSER=${q(decodeURIComponent(u.username))}`
    + ` PGPASSWORD=${q(decodeURIComponent(u.password))} PGDATABASE=${q(u.pathname.slice(1) || "postgres")} PGSSLMODE=require`);
')"

umask 077
# Solo el esquema public (los datos de la finca): el usuario postgres de Supabase no puede leer todos los esquemas
# que maneja Supabase, y esos los respalda Supabase. Las cuentas (auth) se recrean invitando de nuevo.
pg_dump --no-owner --no-privileges --schema=public --format=custom --file="$DESTINO/finca-$(date +%F).dump"
find "$DESTINO" -name 'finca-*.dump' -mtime +14 -delete
