// Zeichnet wie Claude im Vollbild: nach jeder neuen Größe genau einmal, und volle Zeilen ohne Zeilenende, denn ein Terminal dieser Breite bricht dort von selbst um.
let was = '';
setInterval(() => {
  process.stdout._refreshSize(); // von selbst merkt Node es unter Windows nur, wenn es auch liest
  const [cols, rows] = process.stdout.getWindowSize(), line = '─'.repeat(cols);
  if (was === `${cols}x${rows}`) return;
  was = `${cols}x${rows}`; process.stdout.write(`\x1b[?1049h\x1b[2J\x1b[H${line}❯ Eingabe\x1b[K\r\n${line}  Fußzeile\x1b[K`);
}, 50);
