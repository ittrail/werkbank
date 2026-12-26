// Prüft das Bildschirmvideo der Aufnahme mit erfundenen Bildern, ohne den Bildschirm anzufassen: Was recorder/film.py schreibt, spielt das Chromium der App ab,
// und jedes Bild steht genau zu der Zeit da, zu der es aufgenommen wurde. Aufruf: node test/film.mjs <Zielordner> [--neu]. Mit --neu ist der Schreiber ohne Python dran (src/aufnahme), dazu seine Tonspuren.
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import { pathToFileURL } from 'node:url';
import fs from 'node:fs';
import path from 'node:path';
import { player } from './abspieler.mjs';

const dir = path.resolve(process.argv[2] ?? ''), ok = (n, v) => { console.log(v ? 'OK   ' : 'FEHLT', n); if (!v) process.exitCode = 1; };
if (!process.argv[2]) { console.error('Aufruf: node test/film.mjs <Zielordner>'); process.exit(2); }
fs.mkdirSync(dir, { recursive: true });
const neu = process.argv.includes('--neu'), root = path.resolve(import.meta.dirname, '..');
function python() {
  const p = spawnSync(path.join(root, 'recorder/.venv/Scripts/python.exe'), [path.join(import.meta.dirname, 'film.py'), dir], { encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26, timeout: 150_000 });
  if (p.status !== 0) { console.error(p.stderr || p.error || 'Der Encoder hängt.'); process.exit(1); }
  return JSON.parse(p.stdout);
}
/** Baut die Seite aus film-seite.ts und lässt sie im Chromium der App laufen, danach ein zweites Mal für den Absturz */
async function chromium() {
  await build({ entryPoints: [path.join(import.meta.dirname, 'film-seite.ts')], bundle: true, platform: 'node', format: 'iife', target: 'chrome140', outfile: path.join(dir, 'seite.js'), external: ['electron', 'koffi'], logLevel: 'warning' });
  fs.writeFileSync(path.join(dir, 'seite.html'), '<!doctype html><meta charset="utf-8"><script src="seite.js"></script>');
  const broken = path.join(dir, 'abbruch.mp4'), js = JSON.stringify;
  fs.writeFileSync(path.join(dir, 'main.js'), `const { app, BrowserWindow } = require('electron'), fs = require('fs'); app.setPath('userData', ${js(path.join(dir, 'daten'))}); app.on('window-all-closed', () => {});
    const open = async () => { const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, nodeIntegration: true, contextIsolation: false } }); await w.loadFile('seite.html'); return w; };
    app.whenReady().then(async () => { try {
      const r = await (await open()).webContents.executeJavaScript(${js(`film(${js(dir)})`)}), w = await open(), gone = new Promise((ok) => w.webContents.once('render-process-gone', () => ok(7)));
      w.webContents.executeJavaScript(${js(`broken(${js(broken)})`)}).catch(() => {}); r.broken = { file: ${js(broken)}, code: await gone }; fs.writeFileSync('ergebnis.json', JSON.stringify(r)); app.exit(0);
    } catch (e) { console.error(e); app.exit(1); } });`);
  const p = spawnSync(path.join(root, 'node_modules/electron/dist/electron.exe'), ['main.js'], { cwd: dir, encoding: 'utf8', windowsHide: true, maxBuffer: 1 << 26, timeout: 150_000 });
  if (p.status !== 0) { console.error(p.stderr || p.error || 'Der Encoder hängt.'); process.exit(1); }
  return JSON.parse(fs.readFileSync(path.join(dir, 'ergebnis.json'), 'utf8'));
}
const r = neu ? await chromium() : python(), near = (a, b, d) => a.every((x, i) => Math.abs(x - b[i]) <= d);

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
  if (neu) await sounds(c);
} finally { await c.close(); }
ok('Tonspur auf voller Platte: Fehler gemerkt, nichts staut sich', /Kein Platz/.test(r.sound.error) && r.sound.left === 0);
ok(`Kommen Bilder zu schnell, wartet die Aufnahme: höchstens ${Math.max(...r.clips.map((v) => v.behind))} im Speicher`, r.clips.every((v) => v.behind <= (v.most ?? r.most)));
ok('Stopp vor dem ersten Bild: kein leeres Video', r.empty.events.join() === 'video_stopped' && !r.empty.files.some((f) => f.endsWith('.mp4')));
ok('Ohne Encoder: eigene Meldung statt eines leeren Videos', !r.missing.available && r.missing.events.join() === 'video_missing,video_stopped' && !r.missing.files.some((f) => f.endsWith('.mp4')));

/** Tonspuren: Jede Sekunde beginnt ein Ton, und er steht dort. Danach werden unfertige Dateien an vielen Stellen abgeschnitten und gerettet, wie beim nächsten Start nach einem Absturz */
async function sounds(c) {
  for (const x of r.tracks) { const h = await c.listen(x.file), off = h.tones.map((ms, i) => ms - i * 1000); ok(`${x.name}: ${x.kB} kB für ${x.seconds} s, Töne ${Math.min(...off)} bis ${Math.max(...off)} ms daneben`, Math.abs(h.duration - x.seconds) < 0.1 && h.tones.length === x.seconds && off.every((o) => Math.abs(o) < 30)); }
  await build({ entryPoints: [path.join(root, 'src/aufnahme/mp4.ts')], bundle: true, platform: 'node', format: 'esm', outfile: path.join(dir, 'mp4.mjs'), logLevel: 'warning' });
  const { mend } = await import(pathToFileURL(path.join(dir, 'mp4.mjs')).href);
  for (const file of r.open) {
    const all = fs.readFileSync(file), cuts = [all.length], part = path.join(dir, 'schnitt' + path.extname(file)); let wrong = [];
    for (let at = 0; at < all.length; at += all.readUInt32BE(at)) if (at) for (const d of [0, 1, 7, 9, 40, Math.floor(all.readUInt32BE(at) / 2), all.readUInt32BE(at) - 1]) cuts.push(at + d);
    for (const cut of cuts) {
      fs.writeFileSync(part, all.subarray(0, cut)); const m = mend(part);
      if (!m.count) { if (fs.statSync(part).size > 1000) wrong.push([cut, 'leer']); continue; }
      const t = file.endsWith('mp4') ? await c.read(part, [m.endS - 0.05]).then((v) => v.frames[0].n === m.count - 1 && v.duration, (e) => e.message) : await c.listen(part).then((h) => h.tones.length === Math.ceil(m.endS - 0.05) && h.duration, (e) => e.message);
      if (typeof t !== 'number' || Math.abs(t - m.endS) > 0.05) wrong.push([cut, m.endS, t]);
    }
    ok(`${path.basename(file)}: an ${cuts.length} Stellen abgeschnitten, danach immer lesbar`, !wrong.length); if (wrong.length) console.log('     ', JSON.stringify(wrong.slice(0, 6)));
  }
}
