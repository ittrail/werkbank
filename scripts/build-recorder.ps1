# Packt den Meeting-Recorder zu einem eigenen Programm, damit die installierte App kein Python braucht.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$rec = "$root\recorder"; $out = "$root\build\recorder"
if (-not (Test-Path "$rec\.venv\Scripts\python.exe")) { & "$PSScriptRoot\setup-recorder.ps1" }
& "$rec\.venv\Scripts\python.exe" -m pip install -q --disable-pip-version-check pyinstaller
& "$rec\.venv\Scripts\python.exe" -m PyInstaller --noconfirm --clean --onedir --console --name aufnahme --python-option u `
  --icon "$rec\icon.ico" --add-data "$rec\icon.ico;." --collect-all livekit --paths "$rec" `
  --hidden-import annotate --hidden-import audio --hidden-import badge --hidden-import capture --hidden-import inputlog --hidden-import overlay --hidden-import session --hidden-import texte --hidden-import winapi `
  --distpath "$out" --workpath "$out\arbeit" --specpath "$out" --log-level WARN "$rec\bridge.py"
if ($LASTEXITCODE) { throw "PyInstaller: Fehler $LASTEXITCODE" }
# Der Installer wird unter MIT weitergegeben: x264, x265 und das FFmpeg aus PyAV dürfen auch nicht über eine neue Abhängigkeit zurückkommen
$gpl = Get-ChildItem "$out\aufnahme" -Recurse -File | Where-Object Name -Match 'x26[45]|^(avcodec|avformat|avfilter)-'
if ($gpl) { throw "Mit GPL-Teilen lässt sich die Aufnahme nicht weitergeben: $($gpl.Name -join ', ')" }
& "$out\aufnahme\aufnahme.exe" --selbsttest
if ($LASTEXITCODE) { throw 'Im gepackten Recorder fehlt ein Baustein.' }
Write-Host "Fertig: $out\aufnahme\aufnahme.exe"
