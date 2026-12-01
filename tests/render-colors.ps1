param([Parameter(Mandatory = $true)][string]$OutputPath)

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing
$projectRoot = Split-Path -Parent $PSScriptRoot
$width = 216
$height = 288
$sheet = New-Object System.Drawing.Bitmap ($width * 5), (($height + 48) * 2)
$graphics = [System.Drawing.Graphics]::FromImage($sheet)
$font = New-Object System.Drawing.Font 'Segoe UI', 10
$brush = New-Object System.Drawing.SolidBrush ([System.Drawing.Color]::White)
try {
  $graphics.Clear([System.Drawing.Color]::FromArgb(23, 22, 21))
  $row = 0
  foreach ($name in @('cafe-window', 'travel-street')) {
    $source = [System.Drawing.Image]::FromFile((Join-Path $projectRoot ('images/templates/' + $name + '.jpg')))
    $small = New-Object System.Drawing.Bitmap $width, $height
    $drawing = [System.Drawing.Graphics]::FromImage($small)
    try {
      $drawing.DrawImage($source, 0, 0, $width, $height)
    } finally {
      $drawing.Dispose()
      $source.Dispose()
    }
    try {
      $rectangle = New-Object System.Drawing.Rectangle 0, 0, $width, $height
      $locked = $small.LockBits($rectangle, [System.Drawing.Imaging.ImageLockMode]::ReadOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
      try {
        $pixels = New-Object byte[] ($width * $height * 4)
        [System.Runtime.InteropServices.Marshal]::Copy($locked.Scan0, $pixels, 0, $pixels.Length)
      } finally { $small.UnlockBits($locked) }
      $request = @{pixels=[Convert]::ToBase64String($pixels)} | ConvertTo-Json -Compress
      $result = $request | & node (Join-Path $PSScriptRoot 'color-review.js')
      if ($LASTEXITCODE -ne 0) { throw 'Could not render color review.' }
      $variants = $result | ConvertFrom-Json
      for ($column = 0; $column -lt $variants.Count; $column++) {
        $variant = $variants[$column]
        $image = New-Object System.Drawing.Bitmap $width, $height
        try {
          $locked = $image.LockBits($rectangle, [System.Drawing.Imaging.ImageLockMode]::WriteOnly, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
          try {
            $bytes = [Convert]::FromBase64String($variant.pixels)
            [System.Runtime.InteropServices.Marshal]::Copy($bytes, 0, $locked.Scan0, $bytes.Length)
          } finally { $image.UnlockBits($locked) }
          $graphics.DrawString($variant.name, $font, $brush, [single]($column * $width + 8), [single]($row * ($height + 48) + 10))
          $graphics.DrawImage($image, ($column * $width), ($row * ($height + 48) + 40), $width, $height)
        } finally { $image.Dispose() }
      }
    } finally { $small.Dispose() }
    $row++
  }
  $sheet.Save($OutputPath, [System.Drawing.Imaging.ImageFormat]::Png)
  Write-Output $OutputPath
} finally {
  $graphics.Dispose()
  $sheet.Dispose()
  $font.Dispose()
  $brush.Dispose()
}
