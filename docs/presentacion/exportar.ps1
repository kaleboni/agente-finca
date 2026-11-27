param([string]$Pptx, [string]$Pdf, [string]$CarpetaPng)
$app = New-Object -ComObject PowerPoint.Application
try {
  $p = $app.Presentations.Open($Pptx, $true, $false, $false)  # solo lectura, sin ventana
  $p.SaveAs($Pdf, 32)  # 32 = ppSaveAsPDF
  if ($CarpetaPng) {
    New-Item -ItemType Directory -Force $CarpetaPng | Out-Null
    $i = 1
    foreach ($s in $p.Slides) { $s.Export((Join-Path $CarpetaPng ("slide-{0:D2}.png" -f $i)), 'PNG', 1600, 900); $i++ }
  }
  $p.Close()
} finally {
  $app.Quit()
}
Write-Output "ok"
