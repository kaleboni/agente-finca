# Arranca todo en desarrollo, cada cosa en su ventana: el MCP (3100), el agente (2000) y la app (5173).
# Uso: clic derecho > "Ejecutar con PowerShell", o desde una terminal en esta carpeta: .\iniciar-dev.ps1
# Nunca muestra el valor de un secreto ni de la llave de Anthropic.

$ErrorActionPreference = 'Stop'
$raiz = $PSScriptRoot

# 1. Los .env: crea los secretos compartidos que falten (sin mostrarlos).
node (Join-Path $raiz 'scripts\preparar-env.mjs')
if ($LASTEXITCODE -ne 0) {
  Write-Host 'Arregle los .env antes de seguir (vea el mensaje de arriba).' -ForegroundColor Red
  exit 1
}

# 2. La llave de Anthropic: solo se revisa que exista.
$envAgente = Join-Path $raiz 'agente\.env'
$llave = Select-String -Path $envAgente -Pattern '^ANTHROPIC_API_KEY=\s*\S+' -Quiet
if (-not $llave) {
  Write-Host 'Falta la llave de Anthropic en agente\.env. Se abre el Bloc de notas: péguela después de ANTHROPIC_API_KEY= y guarde.' -ForegroundColor Yellow
  Start-Process notepad.exe -ArgumentList $envAgente -Wait
  $llave = Select-String -Path $envAgente -Pattern '^ANTHROPIC_API_KEY=\s*\S+' -Quiet
  if (-not $llave) {
    Write-Host 'Sigue sin llave: la app abre, pero el agente no podrá contestar.' -ForegroundColor Yellow
  }
}

# 3. La Finca Demo, si la base de desarrollo no existe todavía.
if (-not (Test-Path (Join-Path $raiz '.datos-dev'))) {
  Write-Host 'Creando la Finca Demo (primera vez)...'
  Push-Location (Join-Path $raiz 'mcp')
  npx tsx scripts/semilla-dev.ts
  Pop-Location
}

# 4. Una ventana por servicio.
function Abrir-Ventana($titulo, $carpeta, $comando) {
  $orden = "`$Host.UI.RawUI.WindowTitle = '$titulo'; Set-Location '$carpeta'; $comando"
  Start-Process powershell.exe -ArgumentList '-NoExit', '-Command', $orden
}

Abrir-Ventana 'MCP de la finca (3100)' (Join-Path $raiz 'mcp') 'npm run dev'
Start-Sleep -Seconds 3
Abrir-Ventana 'Agente (2000)' (Join-Path $raiz 'agente') 'npx eve dev --no-ui --port 2000'
Abrir-Ventana 'App (5173)' (Join-Path $raiz 'app') 'npx vite --port 5173'

Write-Host ''
Write-Host 'Listo. Abra http://localhost:5173 y entre con dueno@demo.local o peon@demo.local (la clave no se usa en desarrollo).' -ForegroundColor Green
Write-Host 'Para cerrar todo, cierre las tres ventanas.'
