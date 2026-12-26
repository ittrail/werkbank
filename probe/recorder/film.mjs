// Misst den neuen Schreiber an derselben Latte wie test/film.mjs. Aufruf: node probe/recorder/film.mjs <Zielordner>
import { spawnSync } from 'node:child_process'; import fs from 'node:fs'; import path from 'node:path'; import { player } from '../../test/abspieler.mjs';
const dir = path.resolve(process.argv[2]), here = import.meta.dirname; fs.mkdirSync(dir, { recursive: true });
const p = spawnSync(path.join(here, '../../node_modules/electron/dist/electron.exe'), ['film-haupt.js', dir, process.argv[3] ?? '{}'], { cwd: here, encoding: 'utf8', timeout: 120000, maxBuffer: 1 << 26 });
const line = (p.stderr + p.stdout).split('\n').find((l) => l.includes('ERGEBNIS')); if (!line) { console.error((p.stderr + p.stdout).slice(-3000)); process.exit(1); }
const r = JSON.parse(line.slice(line.indexOf('ERGEBNIS') + 8)), near = (a, b, d) => a.every((x, i) => Math.abs(x - b[i]) <= d), c = await player();
for (const v of r.clips) {
  if (v.error) { console.log('--', v.name, v.w + 'x' + v.h, v.error); continue; }
  const end = v.times.at(-1) + Math.round(1000 / v.fps), wanted = v.times.flatMap((t, i) => [[t + 1, i], [(v.times[i + 1] ?? end) - 2, i]]);
  try {
    const got = await c.read(v.file, wanted.map(([ms]) => ms / 1000), { points: r.colors.map((_, i) => [(i + 0.5) / 5, 0.75]) });
    const wrong = wanted.filter(([, n], i) => got.frames[i].n !== n).length, col = Math.max(...got.frames.flatMap((f) => f.colors.flatMap((x, i) => x.map((y, j) => Math.abs(y - r.colors[i][j])))));
    console.log(wrong || Math.abs(got.duration * 1000 - end) >= 2 ? 'FEHLT' : 'OK   ', v.name.padEnd(16), `${got.w}x${got.h}`, 'falsche Zeiten', wrong, 'von', wanted.length, 'Länge', got.duration.toFixed(3), 'soll', end / 1000, 'Farbe ±' + col, 'umsortiert', v.reorder, `${(v.ms / v.times.length).toFixed(1)} ms/Bild`, `${(v.size / 1024).toFixed(0)} kB`);
  } catch (e) { console.log('FEHLT', v.name, e.message.split('\n')[0]); }
}
await c.close();
