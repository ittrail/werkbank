#!/bin/bash
# Baut release/*.deb, *.rpm und *.AppImage für x64 und arm64: paket-linux.sh [x64] [arm64]
# Läuft auf dem Mac in Containern (docker nötig, z. B. colima mit „docker context use“ oder DOCKER_CONTEXT). Nichts wird eingehängt,
# alles geht mit „docker cp“ hinein und heraus: So taugt jedes colima-Profil, gleich welche Ordner es kennt.
#
# node-pty hat für Linux keine fertige Datei und wird in einem Container mit glibc 2.28 übersetzt, wie im Dienst (scripts/paket.mjs).
set -euo pipefail
cd "$(dirname "$0")/.."

bauarten=()
for a in "$@"; do case $a in x64 | arm64) bauarten+=("$a") ;; *) echo "Unbekannt: $a" >&2; exit 1 ;; esac; done
[ ${#bauarten[@]} -gt 0 ] || bauarten=(x64 arm64)

GLIBC=2.28
electron=$(node -p 'require("./package-lock.json").packages["node_modules/electron"].version')
bild=werkbank-paketbau cache=werkbank-paketbau-cache
kasten=''
aufraeumen() { [ -z "$kasten" ] || docker rm -f "$kasten" > /dev/null; }
trap aufraeumen EXIT

# Was electron-builder braucht: rpm für .rpm, ar (binutils) für .deb, die Bibliotheken von Electron, damit probe-paket.cjs das Paket der eigenen Bauart laden kann
docker build -q -t $bild - > /dev/null <<'DOCKER'
FROM node:22-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends binutils ca-certificates curl file rpm xz-utils libgtk-3-0 libnss3 libgbm1 libasound2 && rm -rf /var/lib/apt/lists/*
DOCKER

# Die Kopfdateien zu genau der Electron-Fassung, mit geprüfter Summe
pty() { # x64 oder arm64
  local cpu=$1 plattform=linux/amd64 image=quay.io/pypa/manylinux_2_28_x86_64
  [ "$cpu" = x64 ] || { plattform=linux/arm64 image=quay.io/pypa/manylinux_2_28_aarch64; }
  kasten=$(docker create --platform $plattform -e FASSUNG="$electron" -e GLIBC=$GLIBC $image sh -euc '
    cd /tmp && basis=https://artifacts.electronjs.org/headers/dist/v$FASSUNG
    curl -fsSLO $basis/node-v$FASSUNG-headers.tar.gz
    curl -fsSL $basis/SHASUMS256.txt | grep " node-v$FASSUNG-headers.tar.gz$" | sha256sum -c -
    mkdir node && tar -xzf node-v$FASSUNG-headers.tar.gz -C node --strip-components=1
    mkdir /aus
    g++ -shared -fPIC -O2 -std=c++20 -Wall -D_FORTIFY_SOURCE=2 -D_GLIBCXX_USE_CXX11_ABI=1 -DNODE_GYP_MODULE_NAME=pty -DUSING_UV_SHARED=1 -DUSING_V8_SHARED=1 -DV8_DEPRECATION_WARNINGS=1 -DNAPI_DISABLE_CPP_EXCEPTIONS \
      -static-libstdc++ -static-libgcc -Wl,-z,relro,-z,now -Wl,--as-needed -Inode/include/node -I/api /quelle/src/unix/pty.cc -lutil -o /aus/pty.node
    strip --strip-unneeded /aus/pty.node
    # Zeigt ein Symbol auf eine neuere glibc, startete das Modul auf älteren Systemen nicht, und das erst beim Benutzer
    neueste=$(objdump -T /aus/pty.node | grep -o "GLIBC_[0-9.]*" | sed s/GLIBC_// | sort -V | tail -1)
    [ "$(printf "%s\n%s\n" "$neueste" "$GLIBC" | sort -V | tail -1)" = "$GLIBC" ] || { echo "node-pty verlangt glibc $neueste" >&2; exit 1; }
    echo "node-pty: höchstens glibc $neueste"')
  docker cp node_modules/node-pty "$kasten:/quelle"
  docker cp node_modules/node-addon-api "$kasten:/api"
  docker start -a "$kasten"
  mkdir -p "build/pty/linux-$cpu"
  docker cp "$kasten:/aus/pty.node" "build/pty/linux-$cpu/pty.node"
  docker rm "$kasten" > /dev/null; kasten=''
}

for cpu in "${bauarten[@]}"; do pty "$cpu"; done

# Ein Container je Lauf, mit eigenen node_modules für Linux. Nur die Downloads bleiben für den nächsten Lauf.
kasten=$(docker create -v $cache:/cache -w /bau -e ELECTRON_CACHE=/cache/electron -e ELECTRON_BUILDER_CACHE=/cache/builder -e npm_config_cache=/cache/npm -e BAUARTEN="${bauarten[*]}" $bild sh -euc '
  npm ci --ignore-scripts --no-audit --no-fund
  for d in build/pty/linux-*; do install -D -m 0755 $d/pty.node node_modules/node-pty/prebuilds/${d#build/pty/}/pty.node; done
  node scripts/build.mjs && node scripts/lizenzen.mjs linux
  # Eine Bauart nach der anderen: Beide zugleich zu verdichten sprengt 3 GB, und rpmbuild stirbt ohne Meldung
  for b in $BAUARTEN; do npx electron-builder --linux --$b --publish never -c.extraMetadata.desktopName=werkbank-app.desktop -c.extraMetadata.homepage=https://werkbank.ittrail.at; done')
tar -cf - package.json package-lock.json electron-builder.yml tsconfig.json LICENSE THIRD-PARTY-NOTICES.md lizenzen src scripts assets build/pty | docker cp - "$kasten:/bau"
docker start -a "$kasten"
mkdir -p release
# Nur die fertigen Pakete: Die ausgepackten Ordner braucht hier niemand
docker cp "$kasten:/bau/release" - | tar -xf - -C . --include='release/*.deb' --include='release/*.rpm' --include='release/*.AppImage'
docker rm "$kasten" > /dev/null; kasten=''
ls -l release/*.deb release/*.rpm release/*.AppImage
