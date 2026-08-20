param(
    [ValidateSet('msedge', 'chrome')]
    [string]$Browser = 'msedge',
    [int]$Port = 9222,
    [switch]$UseDefaultProfile
)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot

function Get-BrowserExe {
    param([string]$Name)
    if ($Name -eq 'msedge') {
        $candidates = @(
            (Join-Path ${env:ProgramFiles(x86)} 'Microsoft\Edge\Application\msedge.exe'),
            (Join-Path $env:ProgramFiles 'Microsoft\Edge\Application\msedge.exe')
        )
    } else {
        $candidates = @(
            (Join-Path $env:ProgramFiles 'Google\Chrome\Application\chrome.exe'),
            (Join-Path ${env:ProgramFiles(x86)} 'Google\Chrome\Application\chrome.exe'),
            (Join-Path $env:LOCALAPPDATA 'Google\Chrome\Application\chrome.exe')
        )
    }
    return $candidates | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
}

try {
    $version = Invoke-RestMethod -Uri "http://127.0.0.1:$Port/json/version" -TimeoutSec 2
    Write-Host "Operator browser already listening on port $Port : $($version.Browser)"
    Write-Host "Collection will reuse this window login session."
    exit 0
} catch {
    Write-Host "No browser is listening on port $Port yet."
}

$exe = Get-BrowserExe -Name $Browser
if (-not $exe) {
    throw "Browser $Browser not found. Install Edge/Chrome or pass -Browser chrome."
}

if ($UseDefaultProfile) {
    if ($Browser -eq 'msedge') {
        $userData = Join-Path $env:LOCALAPPDATA 'Microsoft\Edge\User Data'
    } else {
        $userData = Join-Path $env:LOCALAPPDATA 'Google\Chrome\User Data'
    }
    $procName = if ($Browser -eq 'msedge') { 'msedge' } else { 'chrome' }
    $running = @(Get-Process -Name $procName -ErrorAction SilentlyContinue)
    if ($running.Count -gt 0) {
        throw "Close all $Browser processes first ($($running.Count) running), then rerun with -UseDefaultProfile to reuse daily logins."
    }
} else {
    $userData = Join-Path $projectRoot "data\browser-profile-$Browser"
    New-Item -ItemType Directory -Force -Path $userData | Out-Null
}

Start-Process -FilePath $exe -ArgumentList @(
    "--remote-debugging-port=$Port",
    "--user-data-dir=$userData",
    "--profile-directory=Default"
)
Write-Host "Started $Browser with remote debugging at http://127.0.0.1:$Port"
Write-Host "User data: $userData"
if ($UseDefaultProfile) {
    Write-Host "Using the default profile. Existing marketplace logins should be available."
} else {
    Write-Host "Using a project profile. Sign in once in this window; later runs will reuse it."
}
