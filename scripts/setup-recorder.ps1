# Legt die Python-Umgebung des Meeting-Recorders an (einmalig, ca. 140 MB).
$ErrorActionPreference = 'Stop'
$dir = Join-Path $PSScriptRoot '..\recorder'
if (-not (Test-Path "$dir\.venv\Scripts\python.exe")) { python -m venv "$dir\.venv" }
& "$dir\.venv\Scripts\python.exe" -m pip install -q -r "$dir\requirements.txt"
Write-Host 'Recorder ist bereit.'
