#!/bin/bash
# Was Electron auf diesem Mac kann. Aufruf im Repo (nach npm ci):  bash probe/recorder/mac-probe.sh
# Dauert unter zwei Minuten, gibt nur Text aus, speichert keine Aufnahme. Zu sehen ist kurz ein kleines Testfenster oben links. Fragt macOS nach „Systemaudio aufnehmen“, bitte erlauben.
# Mit --ohne-ton entfällt der zweite Teil samt Frage. Eine andere Electron.app geht mit ELECTRON_APP=<Pfad>.
cd "$(dirname "$0")" || exit 1
APP="${ELECTRON_APP:-$PWD/../../node_modules/electron/dist/Electron.app}"; BIN="$APP/Contents/MacOS/Electron"
[ -x "$BIN" ] || { echo "Electron fehlt: $APP. Erst npm ci, oder ELECTRON_APP setzen."; exit 1; }
begrenzt() { # begrenzt <Sekunden> <Befehl…>: beendet nur den eigenen Prozess
  local s=$1; shift; "$@" & local p=$!; ( sleep "$s"; kill "$p" ) >/dev/null 2>&1 & local w=$!; wait "$p" 2>/dev/null; kill "$w" 2>/dev/null; wait "$w" 2>/dev/null; }
echo "== System"; sw_vers | tr '\n' ' '; uname -m; sysctl -n machdep.cpu.brand_string; uptime
echo "== Bild, Kodierer, Fenster (Erlaubnis hat, wer dieses Skript startet, also Terminal oder sshd)"
begrenzt 60 "$BIN" "$PWD/mac-probe.js" bild 2>&1 | grep -v -E '^$|ERROR:|WARNING:|objc\['
[ "$1" = "--ohne-ton" ] && exit 0
echo "== Ton (als eigene App gestartet, damit die Erlaubnis der App gehört und nicht dem Terminal)"
TMP=$(mktemp -d); trap 'rm -rf "$TMP" "${TMPDIR:-/tmp}/wb-probe-bild" "${TMPDIR:-/tmp}/wb-probe-ton"' EXIT
if ! plutil -extract NSAudioCaptureUsageDescription raw "$APP/Contents/Info.plist" >/dev/null 2>&1; then
  echo "NSAudioCaptureUsageDescription fehlt in der Info.plist: Probe nimmt eine Kopie mit dem Eintrag"
  cp -Rc "$APP" "$TMP/Electron.app" 2>/dev/null || cp -R "$APP" "$TMP/Electron.app"; APP="$TMP/Electron.app"
  plutil -insert NSAudioCaptureUsageDescription -string "Probe: misst Pegel und Zeiten eines eigenen Tons" "$APP/Contents/Info.plist"; codesign --force --deep -s - "$APP" 2>/dev/null
else echo "NSAudioCaptureUsageDescription ist da"; fi
begrenzt 45 open -n -W -a "$APP" --stdout "$TMP/aus.txt" --stderr "$TMP/fehler.txt" --args "$PWD/mac-probe.js" ton
grep -v '^$' "$TMP/aus.txt" || { echo "keine Ausgabe:"; tail -5 "$TMP/fehler.txt"; }
