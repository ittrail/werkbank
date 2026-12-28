// Prüft das Recorder-Fenster ohne Python: Bildrate, Alter der Bilder, Last und drei Bereiche zugleich. Aufgenommen wird nur ein eigenes kleines Fenster unten links; liegt etwas darüber, bricht die Prüfung ab.
// Aufruf nach npm run build: node test/bereiche.mjs <Zielordner> [Ordner aufnahme eines Pakets]
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { player } from './abspieler.mjs';
import { bundle, clean, electron, root } from './pruefstand.mjs';

const dir = path.resolve(process.argv[2] ?? ''), dist = path.resolve(process.argv[3] ?? path.join(root, 'dist/aufnahme'));
if (!process.argv[2]) { console.error('Aufruf: node test/bereiche.mjs <Zielordner>'); process.exit(2); }
const OLD = process.platform === 'win32' ? 40 : 50; // Im Strom hängt das Alter davon ab, wo der Takt der Aufnahme gegenüber dem des Bildschirms liegt: 8 bis 41 ms in 15 Läufen unter X11
const ok = (n, v) => { console.log(v ? 'OK   ' : 'FEHLT', n); if (!v) process.exitCode = 1; };
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
await bundle('test/bereiche-haupt.ts', 'dist-test-aufnahme/bereiche.js');
const p = spawnSync(electron, [path.join(root, 'dist-test-aufnahme/bereiche.js'), dir, dist], { encoding: 'utf8', windowsHide: true, timeout: 150_000 });
if (p.status !== 0) { console.error(p.stderr || p.error || p.stdout); process.exit(1); }
const r = JSON.parse(fs.readFileSync(path.join(dir, 'ergebnis.json'), 'utf8')), c = await player(), mid = (a, q) => [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * q))];
try {
  for (const x of r.runs) {
    const ends = x.said.filter((m) => m.ev === 'ended'), wrong = x.said.filter((m) => m.ev === 'error' || m.error);
    ok(`${x.name}: ${x.areas.length} Bereich${x.areas.length > 1 ? 'e' : ''} mit ${x.fps} Bildern/s, Last ${x.own.toFixed(1)} % eines Kerns im Recorder-Fenster, alle Prozesse ${x.load.toFixed(0)} % (Testfenster allein ${r.idle.toFixed(0)} %), Stopp nach ${x.stopMs.toFixed(0)} ms, ${x.said.filter((m) => m.ev === 'preview' && m.jpg > 500).length} Vorschaubilder`, !wrong.length && ends.length === x.areas.length && x.said.some((m) => m.ev === 'preview') === x.watch);
    if (wrong.length) console.log('     ', JSON.stringify(wrong));
    for (const a of x.areas) {
      const rows = fs.readFileSync(path.join(x.dir, 'videos', a.id + '.frames.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(',').map(Number)), end = ends.find((m) => m.id === a.id), start = x.said.find((m) => m.ev === 'started' && m.id === a.id);
      const v = await c.read(path.join(x.dir, 'videos', a.id + '.mp4'), rows.map(([, s]) => s + 0.001), { points: [[0.5, 0.75]] }).then((v) => (a.card ? c.read(path.join(x.dir, 'videos', a.id + '.mp4'), rows.map(([, s]) => s + 0.001), { points: [[0.5, 0.75]], box: a.card.map((n) => n * v.w / a.size[0]) }) : v)), gaps = rows.slice(1).map((l, i) => (l[1] - rows[i][1]) * 1000), every = gaps.reduce((a, g) => a + g, 0) / gaps.length; // Der Griff wartet auf den Bildschirm, einzelne Abstände springen darum um 17 ms. Die Bildrate ist das Mittel
      // Zeit in der Datei minus der Uhr, die das Bild zeigt
      const age = v.frames.map((f, i) => { const ms = (x.t0 + (start.startS + rows[i][1]) * 1000 - f.n * 10) % 10240; return ms > 5120 ? ms - 10240 : ms < -5120 ? ms + 10240 : ms; });
      ok(`  ${a.id}: ${v.w} x ${v.h}, ${rows.length} Bilder, Abstand ${every.toFixed(1)} (längster ${Math.max(...gaps).toFixed(0)}, bei ${rows[gaps.indexOf(Math.max(...gaps))][1].toFixed(1)} s) ms, Alter ${mid(age, 0).toFixed(0)} / ${mid(age, 0.5).toFixed(0)} / ${mid(age, 0.95).toFixed(0)} / ${mid(age, 1).toFixed(0)} ms`,
        (a.card ? v.w <= a.size[0] && Math.abs(v.w / v.h - a.size[0] / a.size[1]) < 0.01 : v.w === a.size[0] - a.size[0] % 2 && v.h === a.size[1] - a.size[1] % 2) && end.frames === rows.length && Math.abs(every - 1000 / x.fps) < (a.card ? 3 : 1.5) /* beim ganzen Bildschirm braucht der Encoder für das erste Bild so lange, dass ein paar fehlen */ && Math.max(...gaps) < 500 && mid(age, 0) > -11 && mid(age, 0.5) < OLD && v.frames.every((f) => [31, 111, 235].every((k, i) => Math.abs(k - f.colors[0][i]) <= 12)));
    }
    if (x.areas.length > 1) ok('  Der zweite Bereich endet früher, die anderen laufen weiter', ends.find((m) => m.uid === 1).stopS < ends.find((m) => m.uid === 0).stopS - 0.9);
  }
} finally { await c.close(); }
fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); clean('dist-test-aufnahme');
