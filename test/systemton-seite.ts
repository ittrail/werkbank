/** Seite zu systemton.mjs: derselbe Weg wie in der Aufnahme, nur wird aus dem Ton sofort der Pegel bei 19 kHz. Mehr erfährt die Prüfung nicht, gespeichert wird nichts. */
import { ipcRenderer } from 'electron';
import type { FromRec, ToRec } from '../src/aufnahme/botschaft';
import { listen } from '../src/aufnahme/tonquelle';

const K = 2 * Math.cos(2 * Math.PI * 19_000 / 48_000), levels: number[] = [], said: FromRec[] = [];
const level = (x: Float32Array): number => { let a = 0, b = 0; for (const v of x) { const c = v + K * a - b; b = a; a = c; } return Math.sqrt(Math.max(0, a * a + b * b - K * a * b)) * 2 / x.length; };
let stop = async (): Promise<void> => {}, rest = new Float32Array(0);
ipcRenderer.on('aufnahme', async (_e, m: ToRec) => {
  if (m.cmd === 'start') stop = listen(m, (x) => { if (x.ev !== 'level') said.push(x); }, (_file, channels) => ({
    write: (a) => { const x = new Float32Array(rest.length + a.length / channels); x.set(rest); x.set(a.subarray(0, a.length / channels), rest.length); let i = 0; for (; i + 48 <= x.length; i += 48) levels.push(level(x.subarray(i, i + 48))); rest = x.slice(i); }, close: async () => {},
  }));
  if (m.cmd === 'stop') { await stop(); ipcRenderer.send('aufnahme', { ev: 'pegel', levels, said }); }
});
ipcRenderer.send('aufnahme', { ev: 'ready' });
