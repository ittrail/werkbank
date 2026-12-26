E=../../node_modules/electron/dist/electron.exe; export TON=$(cygpath -m "$1")/ton.txt; rm -f "$TON"
timeout 60 $E ton-haupt.js loopback > "$1/rec.txt" 2>&1 & sleep 3.6; timeout 30 $E tongeber.js > "$TON" 2>/dev/null; wait; grep -v "^$" "$1/rec.txt"; rm -f "$1/rec.txt" "$TON"
