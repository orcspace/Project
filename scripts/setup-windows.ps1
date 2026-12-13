# Mini: set up and run from source on Windows 11 (x64).
# Usage (PowerShell):  powershell -ExecutionPolicy Bypass -File scripts\setup-windows.ps1
#                      ... -Installer   also build the Mini setup .exe in app\release\
param([switch]$Installer)
$ErrorActionPreference = "Stop"
Set-Location (Join-Path $PSScriptRoot "..")

$build = [int](Get-CimInstance Win32_OperatingSystem).BuildNumber
if ($build -lt 22000) { Write-Host "Mini needs Windows 11 (build 22000+). Found build $build."; exit 1 }
if ($env:PROCESSOR_ARCHITECTURE -ne "AMD64") { Write-Host "This build targets x64. Found $env:PROCESSOR_ARCHITECTURE." }

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node -or [int](node -p "process.versions.node.split('.')[0]") -lt 20) {
  Write-Host "Node.js 20 or newer is needed. Install it with:  winget install OpenJS.NodeJS.LTS"
  exit 1
}

# The Mini engine runs its Linux VM in WSL2. Check it; turning it on needs admin and the user's yes.
wsl.exe --status *> $null
if ($LASTEXITCODE -ne 0) {
  Write-Host "WSL2 is not turned on. Mini's engine needs it (the app itself runs with the mock engine without it)."
  $answer = Read-Host "Turn on WSL2 now? Windows asks for admin rights and may need a restart (y/N)"
  if ($answer -eq "y") { Start-Process wsl.exe -ArgumentList "--install --no-distribution" -Verb RunAs -Wait }
} else {
  Write-Host "WSL2: on"
}

Write-Host "> Installing packages"
npm install --no-audit --no-fund
Write-Host "> Building protocol, CLI, MCP server and app"
npm run build

if ($Installer) {
  Write-Host "> Building the Mini installer (x64)"
  npm run dist:win -w app
  Get-ChildItem app\release\*.exe | ForEach-Object { Write-Host "Done: $($_.FullName)" }
  Write-Host "Unsigned build: SmartScreen may warn. Click More info -> Run anyway."
  exit 0
}

Write-Host "> Starting Mini (uses the built-in mock engine until minid is installed)"
npm start -w app
