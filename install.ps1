# Windows: finds Node.js, then runs install.mjs. Safe to re-run.
# Start it with: powershell -ExecutionPolicy Bypass -File install.ps1
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Test-Node {
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) { return $false }
  return [int]((node --version).TrimStart('v').Split('.')[0]) -ge 20
}
if (-not (Test-Node) -and (Test-Path "$env:ProgramFiles\nodejs\node.exe")) { $env:Path = "$env:ProgramFiles\nodejs;$env:Path" }
if (-not (Test-Node) -and (Get-Command winget -ErrorAction SilentlyContinue) -and -not [Console]::IsInputRedirected) {
  if ((Read-Host 'Node.js 20 or later is needed. Install it with winget? [y/N]') -match '^y') {
    winget install --id OpenJS.NodeJS.LTS -e --source winget
    $env:Path = "$env:ProgramFiles\nodejs;$env:Path"
  }
}
if (-not (Test-Node)) { Write-Host 'Install Node.js 20 or later from https://nodejs.org, then run this again.'; exit 1 }
node install.mjs @args
exit $LASTEXITCODE
