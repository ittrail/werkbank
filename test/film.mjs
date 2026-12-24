// Prüft das Bildschirmvideo der Aufnahme mit erfundenen Bildern, ohne den Bildschirm anzufassen: Was recorder/film.py schreibt, spielt das Chromium der App ab,
// und jedes Bild steht genau zu der Zeit da, zu der es aufgenommen wurde. Aufruf: node test/film.mjs <Zielordner>
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { player } from './abspieler.mjs';

const dir = path.resolve(process.argv[2] ?? ''), ok = (n, v) => { console.log(v ? 'OK   ' : 'FEHLT', n); if (!v) process.exitCode = 1; };
if (!process.argv[2]) { console.error('Aufruf: node test/film.mjs <Zielordner>'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });
const p = spawnSync(path.resolve(import.meta.dirname, '../recorder/.venv/Scripts/python.exe'), [path.join(import.meta.dirname, 'film.py'), dir], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26, timeout: 150_000 });
if (p.status !== 0) { console.error(p.stderr || p.error || 'Der Encoder hängt.'); process.exit(1); }
const r = JSON.parse(p.stdout), near = (a, b, d) => a.every((x, i) => Math.abs(x - b[i]) <= d);

ok('Encoder von Windows gefunden', r.available);
ok('Größen: bis 4096 x 2304 unverändert, darüber im Verhältnis kleiner', r.fit.every(([[w, h], [a, b]]) => a % 2 === 0 && b % 2 === 0 && a <= 8192 && b <= 8192 && Math.ceil(a / 16) * Math.ceil(b / 16) <= 36864 && Math.abs(a / w - b / h) < 0.005 && (a === w || w * h > 9e6 || Math.max(w, h) > 8192)));
const c = await player();
try {
  for (const v of r.clips) {
    // kurz nach jedem Bild muss es da sein, kurz vor dem nächsten immer noch
    const end = v.times.at(-1) + Math.round(1000 / v.fps), wanted = v.times.flatMap((t, i) => [[t + 1, i], [(v.times[i + 1] ?? end) - 2, i]]), size = [Math.max(48, v.w), Math.max(48, v.h)];
    const got = await c.read(v.file, wanted.map(([ms]) => ms / 1000), { points: r.colors.map((_, i) => [(i + 0.5) / 5, 0.75]), fill: [v.w / size[0], v.h / size[1]] });
    const wrong = wanted.filter(([, n], i) => got.frames[i].n !== n);
    ok(`${v.name}: ${got.w} x ${got.h}, ${v.times.length} Bilder, jedes zu seiner Zeit`, got.w === size[0] && got.h === size[1] && !wrong.length);
    if (wrong.length) console.log('      falsch bei ms, erwartet, gesehen:', wrong.slice(0, 5).map(([ms, n]) => [ms, n, got.frames[wanted.findIndex((x) => x[0] === ms)].n]));
    ok(`${v.name}: Länge ${got.duration.toFixed(3)} s`, Math.abs(got.duration * 1000 - end) < 2);
    if (Math.min(v.w, v.h) >= 360) ok(`${v.name}: Farben`, got.frames.every((f) => f.colors.every((x, i) => near(x, r.colors[i], 12))));
  }
  const b = await c.read(r.broken.file, [0.05, 4.05, 8.05]);
  ok(`Mitten im Schreiben abgebrochen: ${b.duration.toFixed(1)} von 10 s lesbar`, r.broken.code === 7 && b.duration > 8.5 && b.frames.map((f) => f.n).join() === '0,40,80');
  const f = await c.read(r.full.file, [0.01]);
  ok(`Schreiben scheitert mittendrin: gemeldet, und ${f.duration.toFixed(1)} s bleiben lesbar`, r.full.events.join() === 'video_started,video_error,video_stopped' && f.frames[0].n === 0 && f.duration > 0.5 && /video_01/.test(r.full.log) && !r.full.files.some((x) => x.endsWith('.tmp')));
} finally { await c.close(); }
ok('Tonspur auf voller Platte: Fehler gemerkt, nichts staut sich', /Kein Platz/.test(r.sound.error) && r.sound.left === 0);
ok(`Kommen Bilder zu schnell, wartet die Aufnahme: höchstens ${Math.max(...r.clips.map((v) => v.behind))} im Speicher`, r.clips.every((v) => v.behind <= r.most));
ok('Stopp vor dem ersten Bild: kein leeres Video', r.empty.events.join() === 'video_stopped' && !r.empty.files.some((f) => f.endsWith('.mp4')));
ok('Ohne Encoder: eigene Meldung statt eines leeren Videos', !r.missing.available && r.missing.events.join() === 'video_missing,video_stopped' && !r.missing.files.some((f) => f.endsWith('.mp4')));
