// Praxistest mit zwei wirklich getrennten Geräten: Werkbank auf diesem PC, dazu test/geraet.ts auf einem anderen Rechner per SSH. Beide sprechen nur über den Proxy.
// Aufruf: node test/mac.mjs [Arbeitsordner] --auf=<Mac im SSH> --proxy=https://<eigener Proxy>   Drüben braucht es Node 22 und Python 3.
import { spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { startApp } from './app.mjs';

const args = process.argv.slice(2), opt = (n, d) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3) ?? d, host = opt('auf'), url = opt('proxy');
if (!host || !url) { console.error('Aufruf: node test/mac.mjs [Arbeitsordner] --auf=<Mac im SSH> --proxy=https://<eigener Proxy>'); process.exit(2); }
const own = args.find((a) => !a.startsWith('--')), dir = own ?? fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-mac-')), ROOT = path.resolve(import.meta.dirname, '..'), FAR = 'src/werkbank-gegenstelle', t0 = Date.now();
let bad = 0;
const ok = (name, v, extra = '') => { if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}${extra ? '  ' + extra : ''}`); return !!v; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms)), sha = (f) => createHash('sha256').update(fs.readFileSync(f)).digest('hex');
const until = async (f, ms = 30_000, step = 200) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(step)) { const v = await Promise.resolve().then(f).catch(() => undefined); if (v) return v; } return undefined; };

/** Das andere Gerät: jede Methode ist ein Befehl aus test/geraet.ts */
function device() {
  const p = spawn('ssh', ['-o', 'BatchMode=yes', host, `cd ${FAR} && exec node geraet.mjs lauf 'Werkstatt-Mac'`], { windowsHide: true }), open = new Map(); let n = 0, ready;
  const up = new Promise((r) => { ready = r; });
  createInterface({ input: p.stdout }).on('line', (l) => { let m; try { m = JSON.parse(l); } catch { return; } if (!m.n) return ready(true); const o = open.get(m.n); open.delete(m.n); if (m.e) o.no(new Error(JSON.stringify(m.e))); else o.ok(m.v); });
  p.stderr.on('data', (d) => process.stderr.write(`[${host}] ${d}`)); p.on('exit', () => { ready(false); for (const o of open.values()) o.no(new Error('Gerät weg')); });
  return new Proxy({ up, kill: () => p.kill() }, { get: (t, k) => (k in t ? t[k] : k === 'then' ? undefined : (...a) => new Promise((yes, no) => { open.set(++n, { ok: yes, no }); p.stdin.write(JSON.stringify({ n, do: k, a }) + '\n'); })) });
}

const ALL = { projects: 'alle', ids: [], level: 'arbeiten' };
let far, w;
try {
  await build({ entryPoints: [path.join(ROOT, 'test/geraet.ts')], outfile: path.join(dir, 'geraet.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning', external: ['electron'] });
  spawnSync('ssh', ['-o', 'BatchMode=yes', host, `mkdir -p ${FAR} && rm -rf ${FAR}/lauf`], { windowsHide: true });
  spawnSync('scp', ['-o', 'BatchMode=yes', '-q', 'geraet.mjs', `${host}:${FAR}/`], { cwd: dir, windowsHide: true });
  far = device(); w = await startApp(path.join(dir, 'pc'), { WERKBANK_LANG: 'de' });
  const api = (m, ...a) => w.page.evaluate(([m, a]) => window.werkbank[m](...a), [m, a]), peer = () => w.state((s) => s.remote.peers[0]);
  const it = (await far.up) && await far.wer(); if (!ok('Anderes Gerät läuft', it, JSON.stringify(it))) throw new Error('ohne zweites Gerät kein Test');
  const mine = await api('createProject', { name: 'werkbank', root: ROOT });
  const set = [await api('remoteSetup', { deviceName: 'Windows-PC', proxy: url, ...(opt('code-datei') ? { code: fs.readFileSync(opt('code-datei'), 'utf8').trim() } : {}) }), await far.setup({ proxy: url })]; // der Mac bekommt den Zugangscode nur über den Link
  for (const r of set) if (!r.ok) throw new Error(`Einrichten: ${JSON.stringify(r.error)}`); // sonst liefe der Test über den Proxy aus der Vorgabe weiter statt über den verlangten

  const inv = await api('remoteInvite', ALL); ok('Einladung über den Proxy im Internet', inv.ok, inv.ok ? inv.link.split('#')[0] : JSON.stringify(inv.error));
  const j = await far.join(inv.link, ALL), here = await until(() => w.state((s) => s.remote.pairing?.code)), there = await until(async () => (await far.remote()).pairing?.code);
  ok('Beide Geräte zeigen dieselben Ziffern', j.ok && here && here === there, `${here} = ${there}`);
  await api('remoteConfirm', true); await far.confirm(true);
  ok('Gekoppelt und verbunden', await until(async () => (await peer())?.status === 'verbunden' && (await far.remote()).peers[0]?.status === 'verbunden'), `${(await peer())?.name} / ${(await far.remote()).peers[0]?.name}`);
  const R = await until(() => w.state((s) => s.projects.find((p) => p.peer)?.id)), theirs = await until(async () => { const l = await far.projects(); return l.length && l; });
  ok('Jeder sieht die Projekte des anderen', R && theirs?.some((p) => p.name === 'werkbank'), `hier 1 vom Mac, dort ${theirs?.length} von diesem PC`);

  // Dieser PC bedient den Mac
  await w.page.evaluate(() => { window.__term = {}; window.werkbank.onTermData((i, d) => { window.__term[i] = (window.__term[i] ?? '') + d; }); });
  const out = (id) => w.page.evaluate((i) => window.__term[i] ?? '', id), root = R.replace(/^@[^~]+~/, '');
  const shell = async () => { await w.page.evaluate(([p, c]) => window.__werkbank.openShell(p, c), [R, root]); return until(() => w.page.evaluate(() => window.__werkbank.dock().panels.filter((p) => p.id.startsWith('t:')).at(-1)?.params.ptyId)); };
  const sh = await shell(); await until(async () => /\$ /.test(await out(sh)));
  await api('write', sh, 'uname -sm\n'); ok('Terminal auf dem Mac, bedient von hier', await until(async () => /Darwin arm64/.test(await out(sh)), 15_000), (await out(sh)).slice(-60).replace(/\s+/g, ' '));
  const lat = []; for (let i = 0; i < 15; i++) { const n = (await out(sh)).length, a = performance.now(); await api('write', sh, 'x'); await until(async () => (await out(sh)).length > n, 5000, 5); lat.push(performance.now() - a); } lat.sort((a, b) => a - b);
  ok('Tippen über das Internet ist flott', lat[7] < 400, `Median ${Math.round(lat[7])} ms je Taste, längstens ${Math.round(lat.at(-1))}`);

  // Der Mac bedient diesen PC
  const W = theirs.find((p) => p.name === 'werkbank').id, ps = await far.call('openShell', [{ projectId: W, cwd: ROOT, cols: 100, rows: 30 }]);
  if (ok('PowerShell auf diesem PC, geöffnet vom Mac', ps?.ok, JSON.stringify(ps?.error ?? ''))) {
    await far.call('viewing', [[ps.ptyId], '']); await until(async () => /PS /.test(await far.seen(ps.ptyId)), 60_000);
    await far.call('write', [ps.ptyId, 'echo ("vom" + "mac" + $env:OS)\r']); ok('… und vom Mac aus bedient', await until(async () => /vommacWindows_NT/.test(await far.seen(ps.ptyId)), 20_000));
  }

  // Dateien, in beide Richtungen
  const big = path.join(dir, 'gross.bin'); fs.writeFileSync(big, Buffer.alloc(20 << 20, 'werkstatt ')); let a = performance.now(); const [up] = await api('addAssets', R, [big]);
  const got = (await far.received())[0]; ok('20 MB zum Mac, Byte für Byte gleich', up && got?.sha === sha(big), `${(20 / ((performance.now() - a) / 1000)).toFixed(1)} MB/s`);
  const back = await far.send(W, 20); ok('20 MB vom Mac, Byte für Byte gleich', back.there && fs.existsSync(back.there) && sha(back.there) === back.sha, `${(20 / (back.ms / 1000)).toFixed(1)} MB/s`);

  // Rechte, Abriss, Trennen
  const id = (await peer()).id; await api('remoteUpdate', id, { share: { ...ALL, level: 'lesen' } }); await until(async () => (await far.projects())[0]?.level === 'lesen');
  const no = await far.call('openShell', [{ projectId: W, cwd: ROOT, cols: 80, rows: 20 }]); ok('„Nur ansehen“ gilt auch für den Mac', no && !no.ok, no?.error?.k); await api('remoteUpdate', id, { share: ALL });
  far.kill(); ok('Mac plötzlich weg: hier steht „offline“', await until(async () => (await peer()).status !== 'verbunden', 100_000), (await peer()).status);
  far = device(); await far.up; ok('Mac wieder da: von selbst verbunden', await until(async () => (await peer()).status === 'verbunden' && (await far.remote()).peers[0]?.status === 'verbunden', 60_000));
  const again = await shell(); await api('write', again, 'echo wieder$((40+2))\n'); ok('… und benutzbar', await until(async () => /wieder42/.test(await out(again)), 20_000));
  far.kill(); await until(async () => (await peer()).status !== 'verbunden', 100_000); await api('remoteRemove', id); ok('Hier getrennt, während der Mac aus ist', await until(() => w.state((s) => !s.remote.peers.length && !s.projects.some((p) => p.peer))));
  far = device(); await far.up; ok('Der Mac erfährt es beim nächsten Start', await until(async () => (await far.remote()).peers[0]?.status === 'getrennt', 60_000));
  const noise = w.log.join('').split('\n').filter((l) => /SEITE|KONSOLE|Uncaught|Unhandled|Unerwartet/.test(l)); ok('Keine Fehler im Protokoll', !noise.length, noise.slice(0, 2).join(' / ').slice(0, 300));
} catch (e) { ok('Ablauf', false, e.stack); }
finally {
  await Promise.race([far?.end().catch(() => {}), sleep(3000)]); far?.kill(); await w?.app.close().catch(() => {});
  spawnSync('ssh', ['-o', 'BatchMode=yes', host, `rm -rf ${FAR}/lauf ${FAR}/geraet.mjs && rmdir ${FAR}`], { windowsHide: true });
  if (!own) { await sleep(1500); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
}
console.log(bad ? `${bad} Prüfungen fehlgeschlagen.` : 'Alle Prüfungen bestanden.');
process.exit(bad ? 1 : 0);
