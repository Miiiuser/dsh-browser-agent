# start.ps1 - Idempotent bridge launcher (Windows).
# Usage:
#   pwsh -NoProfile -File scripts\start.ps1
#   pwsh -NoProfile -File scripts\start.ps1 -Port 9333 -Headless
# Reuses a running bridge on the port, otherwise launches one and holds it.
param(
    [int]$Port = 9333,
    [switch]$Headless
)

$ErrorActionPreference = 'Stop'

function Test-Bridge {
    try {
        $c = New-Object System.Net.Sockets.TcpClient
        $iar = $c.BeginConnect('127.0.0.1', $Port, $null, $null)
        $ok = $iar.AsyncWaitHandle.WaitOne(800) -and $c.Connected
        $c.Close()
        return $ok
    } catch { return $false }
}

if (Test-Bridge) {
    Write-Output "bridge already running on http://127.0.0.1:$Port - reuse it (no relaunch)."
    exit 0
}

$env:BA_PORT = "$Port"
if ($Headless) { $env:BA_HEADLESS = '1' }

$project = Split-Path $PSScriptRoot -Parent
$cli = Join-Path $project 'cli.mjs'
Write-Output "launching bridge on http://127.0.0.1:$Port ..."
node $cli start
