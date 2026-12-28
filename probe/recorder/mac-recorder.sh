#!/bin/bash
# Prüft den neuen Recorder am Mac. Er ist dort gebaut, aber zu, bis das hier ohne FEHLT durchläuft. Dauert rund fünf Minuten.
# Vorher am PC: npm run build && node test/fremd.mjs <Ordner>, den Ordner auf den Mac kopieren. Dort, mit einem Electron derselben Fassung:
#   ELECTRON_APP=<Pfad>/Electron.app bash <Ordner>/probe/recorder/mac-recorder.sh [Zielordner]
# Der Ton ist die Attrappe von Chromium: kein Mikrofon, kein Lautsprecher. Aufgenommen wird ein eigenes Testfenster mit erfundenem Inhalt, zweimal 5 s lang aber der ganze Hauptbildschirm: vorher Privates wegräumen.
# Alles liegt im Zielordner und wird am Ende gelöscht, mit BEHALTEN=1 bleibt es. Fragt macOS nach einer Erlaubnis, entscheidet der Mensch am Mac, das Skript klickt nichts.
cd "$(dirname "$0")/../.." || exit 1
set -m # jede Prüfung ist eine eigene Prozessgruppe: Läuft sie zu lang, endet genau sie samt ihrem Electron
APP="${ELECTRON_APP:-$PWD/node_modules/electron/dist/Electron.app}"; BIN="${WERKBANK_ELECTRON:-$APP/Contents/MacOS/Electron}"
[ -x "$BIN" ] || { echo "Electron fehlt: $BIN. ELECTRON_APP setzen."; exit 1; }
command -v node >/dev/null || { echo "node fehlt im Pfad"; exit 1; }
ZIEL="${1:-$(mktemp -d)}"; mkdir -p "$ZIEL" || exit 1; ZIEL="$(cd "$ZIEL" && pwd)"; SCHLECHT=0
export WERKBANK_GEBAUT=1 WERKBANK_ELECTRON="$BIN" WERKBANK_RECORD=1
begrenzt() { # begrenzt <Sekunden> <Name> <Befehl…>
  local s=$1 name=$2 p w rc; shift 2; "$@" > "$ZIEL/$name.log" 2>&1 & p=$!; ( sleep "$s"; echo "abgebrochen nach $s s" >> "$ZIEL/$name.log"; kill -TERM -- "-$p" ) >/dev/null 2>&1 & w=$!
  wait "$p" 2>/dev/null; rc=$?; kill -TERM -- "-$w" 2>/dev/null; wait "$w" 2>/dev/null; return "$rc"; }

echo "== System"
if [ "$(uname)" = Darwin ]; then
  sw_vers | tr '\n' ' '; uname -m
  cat > "$ZIEL/frei.js" <<'J'
const { app, screen, systemPreferences: s } = require('electron');
app.whenReady().then(() => { console.log('Erlaubnis Bildschirm:', s.getMediaAccessStatus('screen')); for (const d of screen.getAllDisplays()) console.log(`Schirm ${d.id}: ${d.bounds.width} x ${d.bounds.height} bei ${d.bounds.x},${d.bounds.y}, Skalierung ${d.scaleFactor}`); app.exit(0); });
J
  begrenzt 20 frei "$BIN" "$ZIEL/frei.js"; grep -E '^(Erlaubnis|Schirm)' "$ZIEL/frei.log"
  grep -q 'Bildschirm: granted' "$ZIEL/frei.log" || { echo "FEHLT Erlaubnis für den Bildschirm. Sie gilt dem, der dieses Skript startet (Terminal oder sshd). Ohne sie prüft das hier nichts."; exit 1; }
  echo "== Was Chromium hier kann (Alter der Bilder, Last, wirkt der Schutz des Rahmens?)"
  begrenzt 90 probe env ELECTRON_APP="$APP" bash probe/recorder/mac-probe.sh --ohne-ton; tail -n +2 "$ZIEL/probe.log"
fi
pruefe() { # pruefe <Sekunden> <Name> <Skript> [--neu]
  local s=$1 name=$2 skript=$3 rc; shift 3; begrenzt "$s" "$name" node "test/$skript" "$@" "$ZIEL/$name"; rc=$?
  echo "== $skript: $(grep -c '^OK' "$ZIEL/$name.log") OK, $(grep -c '^FEHLT' "$ZIEL/$name.log") FEHLT, Ende $rc"; [ "$rc" = 0 ] || SCHLECHT=1
  grep -A2 '^FEHLT' "$ZIEL/$name.log" | cut -c1-600; [ "$rc" = 0 ] || grep -v '^OK' "$ZIEL/$name.log" | tail -5 | cut -c1-600; }
pruefe 240 recorder recorder.mjs --neu; pruefe 170 bereiche bereiche.mjs; grep -vE '^(OK|FEHLT)' "$ZIEL/bereiche.log" | cut -c1-300; pruefe 80 zeitachse zeitachse.mjs
[ -n "$BEHALTEN" ] || rm -rf "${ZIEL:?}/recorder" "${ZIEL:?}/bereiche" "${ZIEL:?}/zeitachse"
echo "== $([ "$SCHLECHT" = 0 ] && echo 'alles bestanden' || echo 'nicht bestanden, der Recorder bleibt am Mac zu'). Ausgaben: $ZIEL"
echo "Von Hand bleibt, in der App mit WERKBANK_RECORD=1: Auswahl mit echter Maus, Esc, liegt sie auch über Menüleiste und Dock, Vollbild, zweiter Bildschirm, Ton der Gegenseite (braucht NSAudioCaptureUsageDescription)."
exit "$SCHLECHT"
