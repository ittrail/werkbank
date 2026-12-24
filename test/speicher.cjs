// Speicherbremse für Testläufe: node --require ./test/speicher.cjs …  (SPEICHER_MB, Vorgabe 1500)
// --max-old-space-size begrenzt nur JavaScript-Objekte. Puffer zählen dort nicht mit: Ein Test ohne Rückstau hat so einmal 42 GB belegt.
// Gemessen wird das Größere aus belegtem RAM und zugesagtem Speicher (private Bytes): Windows lagert Seiten aus, dann bleibt der RAM klein, während die Zusagen weiterwachsen.
const { isMainThread, Worker } = require('node:worker_threads');
const max = Number(process.env.SPEICHER_MB ?? 1500);
let koffi = ''; try { koffi = require.resolve('koffi'); } catch { /* dann zählt nur der belegte RAM */ }
// Eigener Thread, damit die Bremse auch greift, wenn der Test den Hauptthread nicht mehr freigibt
if (isMainThread) { const w = new Worker(`
const { parentPort, workerData: { koffi, max } } = require('node:worker_threads'); let priv = () => 0;
if (koffi && process.platform === 'win32') try {
  const k = require(koffi).load('kernel32.dll'), self = k.func('intptr_t __stdcall GetCurrentProcess()'), info = k.func('bool __stdcall K32GetProcessMemoryInfo(intptr_t h, _Out_ uint8_t *p, uint32_t n)'), b = Buffer.alloc(80);
  priv = () => (info(self(), b, 80) ? Number(b.readBigUInt64LE(72)) : 0); // PrivateUsage in PROCESS_MEMORY_COUNTERS_EX
} catch (e) { require('node:fs').writeSync(2, 'Speicherbremse misst nur RAM: ' + e.message + '\\n'); }
parentPort.postMessage('bereit');
setInterval(() => {
  const rss = process.memoryUsage.rss() / 1048576, p = priv() / 1048576;
  if (Math.max(rss, p) > max) { require('node:fs').writeSync(2, '\\nSPEICHERBREMSE: ' + Math.round(rss) + ' MB RAM, ' + Math.round(p) + ' MB zugesagt, erlaubt sind ' + max + '. Abbruch.\\n'); process.kill(process.pid, 'SIGKILL'); }
}, 100);`, { eval: true, execArgv: [], workerData: { koffi, max } });
  // Bis dahin hält er den Prozess am Leben: Endet der, während koffi noch lädt, bricht Node unter Windows mit 134 ab. Einen Test, der nach Millisekunden fertig ist, trifft das
  w.once('message', () => w.unref()); }
