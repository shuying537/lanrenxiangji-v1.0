param([Parameter(Mandatory = $true)][string]$OutputPath)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$projectRoot = Split-Path -Parent $PSScriptRoot
$templateJson = & node -p "JSON.stringify(require('./data/templates').templates)"
if ($LASTEXITCODE -ne 0) { throw 'Could not read template data.' }
$templates = $templateJson | ConvertFrom-Json
$cellWidth = 248
$cellHeight = 336
$sheet = New-Object System.Drawing.Bitmap ($cellWidth * 5), ($cellHeight * 3)
$graphics = [System.Drawing.Graphics]::FromImage($sheet)
$font = New-Object System.Drawing.Font 'Segoe UI', 11
$textBrush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
$gridPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(85, 255, 255, 255)), 1
$personPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::White), 2
$objectPen = New-Object System.Drawing.Pen ([System.Drawing.Color]::FromArgb(255, 214, 106)), 2
$personPen.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash
$objectPen.DashStyle = [System.Drawing.Drawing2D.DashStyle]::Dash
try {
  $graphics.Clear([System.Drawing.Color]::FromArgb(23, 22, 21))
  $graphics.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  for ($index = 0; $index -lt $templates.Count; $index++) {
    $template = $templates[$index]
    $cellX = ($index % 5) * $cellWidth
    $cellY = [math]::Floor($index / 5) * $cellHeight
    $graphics.DrawString($template.id, $font, $textBrush, [single]($cellX + 14), [single]($cellY + 8))
    $photo = [System.Drawing.Image]::FromFile((Join-Path $projectRoot $template.sampleImage.TrimStart('/')))
    try {
      $scale = [math]::Min(220 / $photo.Width, 284 / $photo.Height)
      $drawWidth = $photo.Width * $scale
      $drawHeight = $photo.Height * $scale
      $drawX = $cellX + ($cellWidth - $drawWidth) / 2
      $drawY = $cellY + 35 + (284 - $drawHeight) / 2
      $graphics.DrawImage($photo, [single]$drawX, [single]$drawY, [single]$drawWidth, [single]$drawHeight)
      foreach ($third in @(1, 2)) {
        $gridX = $drawX + $drawWidth * $third / 3
        $gridY = $drawY + $drawHeight * $third / 3
        $graphics.DrawLine($gridPen, [single]$gridX, [single]$drawY, [single]$gridX, [single]($drawY + $drawHeight))
        $graphics.DrawLine($gridPen, [single]$drawX, [single]$gridY, [single]($drawX + $drawWidth), [single]$gridY)
      }
      foreach ($role in @('person', 'object')) {
        $rect = $template.overlay.($role + 'Rect')
        if (!$rect) { continue }
        $pen = if ($role -eq 'person') { $personPen } else { $objectPen }
        $graphics.DrawRectangle($pen, [single]($drawX + $rect.x * $drawWidth), [single]($drawY + $rect.y * $drawHeight), [single]($rect.w * $drawWidth), [single]($rect.h * $drawHeight))
      }
    } finally {
      $photo.Dispose()
    }
  }
  $sheet.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
  Write-Output $OutputPath
} finally {
  $graphics.Dispose()
  $sheet.Dispose()
  $font.Dispose()
  $textBrush.Dispose()
  $gridPen.Dispose()
  $personPen.Dispose()
  $objectPen.Dispose()
}
