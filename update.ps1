# Swaps a tested build in dist\SurfStick-new into place once SurfStick is closed.
# The app keeps the same path, so its entry in the Xbox app keeps working.
$dist = Join-Path $PSScriptRoot 'dist'
$live = Join-Path $dist 'SurfStick-win32-x64'
$new = Join-Path $dist 'SurfStick-new'
$old = Join-Path $dist 'SurfStick-old'
if (-not (Test-Path "$new\SurfStick.exe")) { 'No new version is waiting.'; exit 1 }
if (Test-Path $old) { "$old already exists, so nothing was changed."; exit 1 }
while (Get-Process SurfStick -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$live\*" }) { Start-Sleep -Seconds 1 }
Start-Sleep -Seconds 1
try {
  Rename-Item -LiteralPath $live -NewName 'SurfStick-old' -ErrorAction Stop
  try { Rename-Item -LiteralPath $new -NewName 'SurfStick-win32-x64' -ErrorAction Stop }
  catch { Rename-Item -LiteralPath $old -NewName 'SurfStick-win32-x64'; throw }
} catch { "Update failed, the previous version is still in place: $_"; exit 1 }
Remove-Item -LiteralPath $old -Recurse -Force
'SurfStick is updated.'
