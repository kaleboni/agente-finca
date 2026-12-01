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
    + ` PGPASSWORD=${q(decodeURIComponent(u.password))} PGDATABASE=${q(u.pathname.slice(1) || "postgres")}`);
')"

# Cifrada siempre; con Supabase, además verificada contra su CA (require solo cifra, no comprueba con quién habla).
if [[ "$PGHOST" == *.supabase.com || "$PGHOST" == *.supabase.co ]]; then
  export PGSSLMODE=verify-full PGSSLROOTCERT="$RAIZ/despliegue/supabase-ca-2021.crt"
else
  export PGSSLMODE=require
fi

umask 077
# Solo el esquema public (los datos de la finca): el usuario postgres de Supabase no puede leer todos los esquemas
# que maneja Supabase, y esos los respalda Supabase. Las cuentas (auth) se recrean invitando de nuevo.
HOY="$(date +%F)"
pg_dump --no-owner --no-privileges --schema=public --format=custom --file="$DESTINO/finca-$HOY.dump"

# Las conversaciones del agente viven en el disco del servidor (eve), no en Supabase.
CONVERSACIONES="$RAIZ/agente/.eve/.workflow-data"
if [[ -d "$CONVERSACIONES" ]]; then
  tar -czf "$DESTINO/conversaciones-$HOY.tar.gz" -C "$RAIZ/agente/.eve" .workflow-data
fi

find "$DESTINO" \( -name 'finca-*.dump' -o -name 'conversaciones-*.tar.gz' \) -mtime +14 -delete

# Copia fuera del servidor: si se pierde la VM, los respaldos siguen en Cloud Storage.
# RESPALDO_GCS=gs://<bucket> en mcp/.env; la VM necesita permiso de escritura en Storage (ver LEAME.md).
GCS="$(grep -E '^RESPALDO_GCS=' "$RAIZ/mcp/.env" | head -1 | cut -d= -f2- || true)"
if [[ -n "$GCS" ]]; then
  for f in "$DESTINO/finca-$HOY.dump" "$DESTINO/conversaciones-$HOY.tar.gz"; do
    [[ -f "$f" ]] && gcloud storage cp --quiet "$f" "${GCS%/}/" 
  done
else
  echo "Aviso: sin RESPALDO_GCS, el respaldo queda solo en este disco." >&2
fi
