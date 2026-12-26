// Von Hand: Kommt der Systemton auf dem echten Weg an, und zur richtigen Zeit? Nur wenn der PC gerade still ist. Ein anderer Prozess spielt drei leise Töne bei 19 kHz, gemessen wird nur deren Pegel, gespeichert nichts, ein Mikrofon bleibt zu.
// Aufruf: node test/systemton.mjs <leerer Ordner>
import { spawn, spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..'), dir = path.resolve(process.argv[2]), exe = path.join(root, 'node_modules/electron/dist/electron.exe'), probe = path.join(root, 'probe/recorder'), ok = (n, v) => { console.log(v ? 'OK   ' : 'FEHLT', n); if (!v) process.exitCode = 1; };
const still = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(probe, 'pegel.ps1'), '2'], { encoding: 'utf8', windowsHide: true }).stdout.trim();
if (!/, 0 mit Ton/.test(still)) { console.log(`Es läuft gerade Ton oder es gibt kein Ausgabegerät, darum nicht geprüft: ${still}`); process.exit(2); }
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
const bundle = (from, to) => build({ entryPoints: [path.join(root, 'test', from)], bundle: true, platform: 'node', target: 'node22', outfile: path.join(dir, to), format: 'cjs', external: ['electron', 'koffi'], logLevel: 'warning' });
await bundle('systemton-haupt.ts', 'haupt.js'); await bundle('systemton-seite.ts', 'fenster.js'); fs.writeFileSync(path.join(dir, 'fenster.html'), '<!doctype html><meta charset="utf-8"><script src="fenster.js"></script>');
const { WERKBANK_TEST: _, ...env } = process.env, p = spawn(exe, [path.join(dir, 'haupt.js'), dir], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'], windowsHide: true, env }); let err = ''; p.stderr.on('data', (d) => { err += d; });
const said = new Promise((r) => { p.on('message', r); p.on('exit', () => r(null)); });
await new Promise((r) => setTimeout(r, 2500));
const heard = JSON.parse(/TON(.*)/.exec(spawnSync(exe, [path.join(probe, 'tongeber.js')], { cwd: probe, encoding: 'utf8', windowsHide: true }).stdout)?.[1] ?? '[]'), m = await said;
if (!m?.levels) { ok('Fenster antwortet', false); console.log(m, err); process.exit(); }
const s = m.said.find((x) => x.ev === 'sound'), end = m.said.findLast((x) => x.ev === 'sound'), at = [], long = []; let on = false;
m.levels.forEach((v, i) => { if (!on && v > 5e-5) { on = true; at.push(m.t0 + s.startS * 1000 + i); long.push(0); } else if (on && v < 1e-5) on = false; if (on) long[long.length - 1]++; });
ok(`Spur offen nach ${s?.startS} s, ${s?.channels} Kanäle, ${(end?.samples / 48000).toFixed(2)} s lang bis ${(s?.startS + end?.samples / 48000).toFixed(2)} s; gemeldet: ${m.said.map((x) => x.ev + (x.error ? ` ${x.error}` : '')).join(', ')}`, s && !m.said.some((x) => x.error) && Math.abs(s.startS + end.samples / 48000 - 7.5) < 0.2);
ok(`Töne des anderen Prozesses: ${at.length} von ${heard.length}, ${at.map((t, i) => (t - heard[i]).toFixed(0)).join(' / ')} ms nach dem Klang, je ${long.join(' / ')} ms lang`, at.length === 3 && heard.length === 3 && at.every((t, i) => Math.abs(t - heard[i]) < 60));
if (process.exitCode) console.log(err.slice(-600));
await new Promise((r) => (p.exitCode !== null ? r() : p.on('exit', r))); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
