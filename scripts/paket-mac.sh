#!/bin/bash
# Baut auf dem Mac release/Werkbank-<Version>-<arm64|x64>.dmg: paket-mac.sh [--ohne-signatur|--adhoc] [arm64] [x64]
#
# electron-builder baut ohne Signatur, denn mit CSC_LINK schriebe es das Passwort in die Ausgabe. Signiert wird hier mit codesign, von
# innen nach außen, aus einem eigenen Schlüsselbund, der danach verschwindet (wie scripts/paket/signieren-mac.sh im Dienst). Danach
# beglaubigt Apple erst die App und dann das Abbild, beide Beglaubigungen werden angeheftet, damit sie auch ohne Netz gelten.
#
#   WERKBANK_SIGNATUR=<Ordner, Rechte 700>  mit developer-id-application.p12, .p12-pass, env.sh und dem API-Schlüssel, auf den env.sh zeigt
#   --ohne-signatur  nur bauen
#   --adhoc          signiert ohne Zertifikat in derselben Reihenfolge, zum Prüfen. So signierte Abbilder sind nicht zum Weitergeben.
set -euo pipefail
set +x
cd "$(dirname "$0")/.."

art=developer bauarten=()
for a in "$@"; do
  case $a in
    --ohne-signatur) art=keine ;;
    --adhoc) art=adhoc ;;
    arm64 | x64) bauarten+=("$a") ;;
    *) echo "Unbekannt: $a" >&2; exit 1 ;;
  esac
done
[ ${#bauarten[@]} -gt 0 ] || bauarten=(arm64 x64)
export CSC_IDENTITY_AUTO_DISCOVERY=false
unset CSC_LINK CSC_KEY_PASSWORD CSC_NAME

team=86SS9H5CZH rechte=$PWD/assets/entitlements.mac.plist
heim=$(mktemp -d) bund='' vorher=''
liste() { security list-keychains -d user; security default-keychain -d user; }
aufraeumen() {
  [ -z "$bund" ] || security delete-keychain "$bund" 2>/dev/null || true
  [ -z "$vorher" ] || [ "$(liste)" = "$vorher" ] || echo "Achtung: Die Suchliste der Schlüsselbunde hat sich geändert" >&2
  rm -rf "$heim"
}
trap aufraeumen EXIT
dort() { env HOME="$heim" CFFIXED_USER_HOME="$heim" "$@"; }

if [ $art = developer ]; then
  sig=${WERKBANK_SIGNATUR:?WERKBANK_SIGNATUR fehlt, oder --ohne-signatur}
  for f in developer-id-application.p12 .p12-pass env.sh; do [ -s "$sig/$f" ] || { echo "$sig/$f fehlt" >&2; exit 1; }; done
  vorher=$(liste) bund="$heim/bau.keychain-db"
  chmod 700 "$heim"; mkdir -p "$heim/Library/Preferences"
  # Kennwörter gehen über die Eingabe, nie als Argument: Argumente sieht jeder Prozess auf diesem Mac
  kw=$(openssl rand -hex 24) pw=$(cat "$sig/.p12-pass")
  case $pw in *[!0-9A-Za-z_+/=.-]*) echo "Das Kennwort in .p12-pass enthält ein Zeichen, das security -i nicht als Ganzes liest" >&2; exit 1 ;; esac
  printf '%s\n' "create-keychain -p $kw $bund" "set-keychain-settings -lut 7200 $bund" "unlock-keychain -p $kw $bund" "import $sig/developer-id-application.p12 -k $bund -P $pw -T /usr/bin/codesign" \
    "set-key-partition-list -S apple-tool:,apple:,codesign: -s -k $kw $bund" "list-keychains -d user -s $bund" "default-keychain -d user -s $bund" | dort security -i > /dev/null 2>&1 || true
  unset kw pw
  wer=$(dort security find-identity -v -p codesigning "$bund" | sed -nE "s/^ *[0-9]+\) ([0-9A-F]{40}) \"Developer ID Application: .*\($team\)\"\$/\1/p" | head -1)
  [ -n "$wer" ] || { echo "Im Schlüsselbund steht kein gültiges Zertifikat „Developer ID Application“ des Teams $team, oder ihm fehlt die Kette" >&2; exit 1; }
  signier=(--sign "$wer" --keychain "$bund" --timestamp)
  # env.sh nennt auch das Kennwort des Zertifikats, notarytool braucht davon nur die drei Angaben zum API-Schlüssel
  (set +u; . "$sig/env.sh" > /dev/null; printf '%s\n%s\n%s\n' "$APPLE_API_KEY" "$APPLE_API_KEY_ID" "$APPLE_API_ISSUER") > "$heim/api"
  { read -r datei; read -r id; read -r aussteller; } < "$heim/api"; rm "$heim/api"
  api=(--key "$datei" --key-id "$id" --issuer "$aussteller")
elif [ $art = adhoc ]; then
  # Ohne Zertifikat hat nichts ein Team, und die gehärtete Laufzeit lüde die eigenen Frameworks nicht: nur zum Prüfen erlaubt
  cp "$rechte" "$heim/adhoc.plist"; rechte=$heim/adhoc.plist
  plutil -insert 'com\.apple\.security\.cs\.disable-library-validation' -bool true "$rechte"
  signier=(--sign - --timestamp=none)
fi

unterschreibe() { dort codesign --force --options runtime "${signier[@]}" "$@" 2> "$heim/codesign.log" || { cat "$heim/codesign.log" >&2; exit 1; }; }

# Erst jede einzelne Programmdatei, dann die Pakete, die sie enthalten, die innersten zuerst, zuletzt die App
signiere() {
  local app=$1 f name
  # Jede Datei ansehen: Manche Hilfsprogramme von Electron haben weder Endung noch das Recht zum Ausführen
  while IFS= read -r f; do
    name=${f##*/}
    # Das Hauptprogramm eines Pakets steht für das ganze Paket: Es kommt erst unten dran, wenn alles darin signiert ist
    case $f in */"$name.app/Contents/MacOS/$name" | */"$name.framework/Versions/A/$name") continue ;; esac
    if file -b "$f" | grep -q '^Mach-O'; then unterschreibe "$f"; fi
  done < <(find "$app/Contents" -type f | sort)
  while IFS= read -r f; do
    case $f in *.app) unterschreibe --entitlements "$rechte" "$f" ;; *) unterschreibe "$f" ;; esac
  done < <(find "$app/Contents/Frameworks" -depth -type d \( -name '*.app' -o -name '*.framework' \))
  unterschreibe --entitlements "$rechte" "$app"
  codesign --verify --deep --strict "$app"
}

beglaubige() { # Datei zum Einreichen (zip oder dmg)
  local antwort="$heim/antwort.json" nr stand
  xcrun notarytool submit "$1" "${api[@]}" --wait --timeout 45m --output-format json > "$antwort" || echo "notarytool: $(head -c 2000 "$antwort")" >&2
  nr=$(plutil -extract id raw "$antwort" 2>/dev/null || true) stand=$(plutil -extract status raw "$antwort" 2>/dev/null || true)
  [ -n "$nr" ] || { echo "Apple hat die Einreichung nicht angenommen" >&2; exit 1; }
  echo "Beglaubigung $nr: $stand"
  [ "$stand" = Accepted ] || { xcrun notarytool log "$nr" "${api[@]}" >&2; exit 1; }
}

fassung=$(node -p 'require("./package.json").version')
node scripts/build.mjs && node scripts/lizenzen.mjs darwin
for cpu in "${bauarten[@]}"; do
  npx electron-builder --mac dir "--$cpu" --publish never
  ordner=release/mac$([ "$cpu" = x64 ] || echo "-$cpu")
  app=$ordner/Werkbank.app abbild=release/Werkbank-$fassung-$cpu.dmg
  [ $art = keine ] || signiere "$app"
  if [ $art = developer ]; then
    ditto -c -k --keepParent "$app" "$heim/app.zip"
    beglaubige "$heim/app.zip"
    xcrun stapler staple "$app"
  fi
  npx electron-builder --mac dmg "--$cpu" --prepackaged "$app" --publish never
  if [ $art = developer ]; then
    dort codesign --force "${signier[@]}" "$abbild"
    beglaubige "$abbild"
    xcrun stapler staple "$abbild"
    xcrun stapler validate "$abbild"
    spctl --assess --type execute --verbose "$app"
  fi
  ls -l "$abbild"
done
case $art in
  keine) echo "Unsigniert gebaut." ;;
  adhoc) echo "Ohne Zertifikat signiert: nur zum Prüfen, nicht zum Weitergeben." ;;
esac
