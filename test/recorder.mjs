// Prüft die Aufnahme-Engine ohne Ton und ohne Einblendungen. Das Eingabeprotokoll ist eine Attrappe (WERKBANK_TEST in inputlog.py) und schreibt nichts mit. Aufgenommen wird nur ein eigenes kleines Fenster oben links: Aufruf node test/recorder.mjs <Zielordner> [Name eines Loopback-Geräts]
// Mit der Umgebungsvariable AUFNAHME=<Pfad zu aufnahme.exe> wird das fertig gepackte Programm geprüft.
// Mit --neu ist der Recorder ohne Python dran (recorder-neu.mjs, braucht npm run build).
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { player } from './abspieler.mjs';

if (process.argv.includes('--neu')) { await import('./recorder-neu.mjs'); process.exit(); }

const [parent, loopback = ''] = process.argv.slice(2), home = path.resolve(import.meta.dirname, '../recorder');
fs.mkdirSync(parent, { recursive: true });
const python = path.join(home, '.venv/Scripts/python.exe'), win = spawn(python, [path.join(import.meta.dirname, 'testfenster.py'), '160', '120'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
await new Promise((r, no) => { win.stdout.once('data', r); win.once('exit', () => no(new Error('Das Testfenster ging nicht auf'))); });
const exe = process.env.AUFNAHME, p = spawn(exe ?? python, [...(exe ? [] : ['-u', 'bridge.py']), '--sprache=en'], { cwd: exe ? path.dirname(exe) : home, windowsHide: true, env: { ...process.env, WERKBANK_TEST: '1', PYTHONIOENCODING: 'utf-8' } });
const seen = {}, waiters = [];
let err = ''; p.stderr.on('data', (d) => { err += d; });
readline.createInterface({ input: p.stdout }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } seen[m.event] = m; seen['n_' + m.event] = (seen['n_' + m.event] ?? 0) + 1; for (const w of [...waiters]) if (w.f()) { waiters.splice(waiters.indexOf(w), 1); w.ok(true); } });
const send = (m) => p.stdin.write(JSON.stringify(m) + '\n'), sleep = (n) => new Promise((r) => setTimeout(r, n));
const until = (f, ms = 30000) => f() ? true : Promise.race([new Promise((ok) => waiters.push({ f, ok })), sleep(ms).then(() => false)]);
const ok = (n, v) => { console.log(v ? 'OK   ' : 'FEHLT', n); if (!v) process.exitCode = 1; };

ok('Engine bereit', await until(() => seen.ready));
const tv = Date.now(); ok(`Video geladen nach ${await until(() => seen.state?.video_ready, 180000) ? ((Date.now() - tv) / 1000).toFixed(1) : '–'} s`, seen.state?.video_ready);
const device = seen.ready?.loopbacks.find((x) => loopback && x.includes(loopback)) ?? '';
send({ cmd: 'add_region', rect: [0, 0, 160, 120] }); ok('Bereich vor dem Start gewählt', await until(() => seen.state?.regions?.length === 1));
send({ cmd: 'start', project: 'Testaufnahme', parent_dir: parent, loopback: device, mic: '', format: 'mp3', aec: false, noise: false, input_log: true, cursor: false, fps: 10 });
ok('Aufnahme läuft', await until(() => seen.started));
ok('Vorher gewählter Bereich nimmt auf', await until(() => seen.state?.regions?.[0]?.state === 'rec', 60000));
const t0 = Date.now(); send({ cmd: 'add_region', rect: [0, 0, 81, 61] }); const rec = await until(() => seen.state?.regions?.[1]?.state === 'rec', 60000); ok(`Weiterer Bereich nimmt auf nach ${((Date.now() - t0) / 1000).toFixed(1)} s`, rec);
send({ cmd: 'attention' }); await sleep(1500); send({ cmd: 'screenshot', rect: [0, 0, 64, 48] }); ok('Screenshot da', await until(() => seen.state?.shots?.length === 1)); send({ cmd: 'attention' });
await sleep(2500); ok('Vorschaubilder', seen.n_preview > 0);
send({ cmd: 'stop' }); ok('Gespeichert', await until(() => seen.stopped, 60000)); win.stdin.end(); const stopped = seen.stopped, told = seen.error ?? seen.warning;
send({ cmd: 'rename', name: 'a:b' }); ok('Meldungen kommen als Schlüssel', await until(() => seen.rename_failed) && seen.rename_failed.key === 'nameChars');
// Lässt sich nichts mehr speichern, etwa auf einer vollen Platte, muss die Aufnahme trotzdem enden
send({ cmd: 'start', project: 'Testaufnahme', parent_dir: parent, loopback: '', mic: '', fps: 10 }); await until(() => seen.n_started === 2);
const locked = path.join(seen.started.dir, 'session.json'); fs.chmodSync(locked, 0o444); send({ cmd: 'stop' });
ok('Session lässt sich nicht speichern: gemeldet, trotzdem beendet', await until(() => seen.n_stopped === 2 && !seen.state.recording) && seen.error?.key === 'saveFailed' && !fs.existsSync(locked + '.tmp')); fs.chmodSync(locked, 0o666);
send({ cmd: 'quit' }); await Promise.race([new Promise((r) => p.on('exit', r)), sleep(15000)]); ok('Prozess beendet', p.exitCode === 0);
// Stürzt Werkbank ab, reißen alle Leitungen auf einmal: Die Aufnahme muss sich selbst abschließen
{ const q = spawn(exe ?? python, [...(exe ? [] : ['-u', 'bridge.py']), '--sprache=en'], { cwd: exe ? path.dirname(exe) : home, windowsHide: true, env: { ...process.env, WERKBANK_TEST: '1' } }); q.stdin.on('error', () => {});
  const dir = await new Promise((r) => { setTimeout(r, 60000, ''); readline.createInterface({ input: q.stdout }).on('line', (l) => { const m = JSON.parse(l); if (m.event === 'ready') q.stdin.write(JSON.stringify({ cmd: 'start', parent_dir: parent, loopback: '', mic: '', fps: 10 }) + '\n'); if (m.event === 'started') r(m.dir); }); });
  for (const s of [q.stdin, q.stdout, q.stderr]) s.destroy(); await Promise.race([new Promise((r) => q.on('exit', r)), sleep(15000)]);
  ok('Werkbank abgestürzt: Aufnahme sauber abgeschlossen', q.exitCode === 0 && dir && JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')).ended_wall); if (q.exitCode === null) q.kill(); }
const dir = stopped?.dir ?? '', s = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8'));
ok(`Ton: ${s.audio.length} Spur${device ? '' : ', wie gewählt ohne'}`, s.audio.length === (device ? 1 : 0));
const meta = JSON.parse(fs.readFileSync(path.join(dir, s.videos[0].meta), 'utf8'));
ok('Erklärungen in der gewählten Sprache', /^All times/.test(s.clock) && /^region = virtual/.test(meta.coords)); ok('Bereiche zählen in echten Pixeln, auch bei Skalierung', meta.dpi_awareness === 2 && s.dpi_awareness === 2);
ok('Einstellungen und Kürzel stehen dabei', s.settings?.video_fps === 10 && s.settings.format === 'mp3' && s.hotkeys?.attention === 'Ctrl+Alt+A' && s.hotkeys.region === 'Ctrl+Alt+V');
ok('Zwei Videos vorhanden', s.videos.length === 2 && s.videos.every((v) => fs.statSync(path.join(dir, v.video)).size > 1000));
ok('Keine Fehlermeldung', !told); if (told) console.log('     ', JSON.stringify(told));
// Das Fenster zeigte die Uhrzeit in Zehntelsekunden: Videozeit + start_offset_s muss sie ergeben
const rows = fs.readFileSync(path.join(dir, 'videos', 'video_01.frames.csv'), 'utf8').trim().split('\n').slice(1).map((l) => l.split(',').map(Number)), films = await player();
const odd = await films.read(path.join(dir, s.videos[1].video), [0]), v = await films.read(path.join(dir, s.videos[0].video), rows.map(([, at]) => at + 0.001), { points: [[0.5, 0.75]] }).finally(() => films.close());
ok('Ungerade Größe wird gerade', odd.w === 80 && odd.h === 60);
const off = v.frames.map((f, i) => { const d = ((s.t0_epoch + s.videos[0].start_offset_s + rows[i][1]) * 10 - f.n) % 1024; return (d > 512 ? d - 1024 : d) / 10; });
ok(`Video spielt in Chromium, ${v.w} x ${v.h}, ${rows.length} Bilder in ${v.duration.toFixed(1)} s`, v.w === 160 && v.h === 120 && rows.length > 10 && s.videos[0].frame_count === rows.length);
ok(`Videozeit trifft die Uhr auf ${Math.min(...off).toFixed(2)} bis ${Math.max(...off).toFixed(2)} s`, Math.min(...off) > -0.01 && Math.max(...off) < 0.3); // nie früher, als das Bild entstand; das Fenster malt alle 15 ms, die Zahl springt alle 100
ok('Farbe stimmt', v.frames.every((f) => [31, 111, 235].every((x, i) => Math.abs(x - f.colors[0][i]) <= 12)));
const inputs = fs.readFileSync(path.join(dir, s.input_log ?? 'fehlt'), 'utf8').trim().split('\n').map((l) => JSON.parse(l).type);
ok('Eingabeprotokoll angelegt, nichts Echtes mitgeschrieben', inputs.join() === 'header,end');
console.log(fs.readdirSync(dir).join(', ')); if (err.trim()) console.log('stderr:', err.trim().slice(-600));
process.exit();
