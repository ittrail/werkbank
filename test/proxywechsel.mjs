// Praxistest vor einer Auslieferung des Proxys: Zwei echte Werkbanken koppeln am alten, dann übernimmt der neue dessen Daten und Adresse, wie beim Ausliefern.
// Aufruf: node test/proxywechsel.mjs <Arbeitsordner> --alt=<Ordner mit start.cjs> --neu=<Ordner mit start.cjs> [--teil=1|2]
// Teil 1: Wechsel, Trennen in beide Richtungen, Rückweg zum alten. Teil 2: Trennen, während die andere Seite aus ist. Die Teile sind unabhängig und dürfen zugleich laufen.
// Welche App: --buero=<Werkbank.exe> und --notebook=<Werkbank.exe>, so lassen sich auch zwei Versionen mischen; „quelle“ = dieser Quellstand. Ohne Angabe gilt für beide WERKBANK_EXE, sonst der Quellstand.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { startApp } from './app.mjs';

const args = process.argv.slice(2), opt = (n) => args.find((a) => a.startsWith(`--${n}=`))?.slice(n.length + 3), dir = args.find((a) => !a.startsWith('--')), OLD = opt('alt'), NEW = opt('neu'), part = opt('teil');
if (!dir || !OLD || !NEW) { console.error('Arbeitsordner, --alt und --neu fehlen'); process.exit(2); }
const t0 = Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let bad = 0;
const ok = (name, v, extra = '') => { if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}${extra ? '  ' + extra : ''}`); return !!v; };
const until = async (f, ms = 60_000, step = 100) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(step)) { const v = await f().catch(() => undefined); if (v) return v; } return undefined; };

const port = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
// Der echte Proxy verlangt einen Zugangscode, also auch dieser
const code = randomBytes(12).toString('hex'), data = path.join(dir, 'proxy'), url = `http://127.0.0.1:${port}`;
let proxy;
async function serve(home) {
  if (proxy) { proxy.kill(); await new Promise((r) => (proxy.exitCode !== null || proxy.signalCode ? r() : proxy.once('exit', r))); }
  proxy = spawn(process.execPath, [path.join(home, 'start.cjs')], { cwd: home, env: { ...process.env, PORT: String(port), DATEN_ORDNER: data, ZUGANGSCODE: code }, stdio: 'ignore', windowsHide: true });
  return until(async () => (await fetch(url + '/gesund')).ok, 30_000);
}

class Pc {
  constructor(name) { const x = opt(name) ?? process.env.WERKBANK_EXE ?? 'quelle'; this.exe = x === 'quelle' ? '' : x; this.name = name; this.data = path.join(dir, name); fs.mkdirSync(this.data, { recursive: true }); }
  async start() { Object.assign(this, await startApp(this.data, { WERKBANK_LANG: 'de' }, this.exe)); this.signs = await this.page.evaluate(() => 'windowsBuild' in window.werkbank); return this; }
  async stop() { const a = this.app; this.app = undefined; await a?.close().catch(() => {}); }
  api(m, ...a) { return this.page.evaluate(([m, a]) => window.werkbank[m](...a), [m, a]); }
  get remote() { return this.state((s) => s.remote); }
  get peers() { return this.remote.then((r) => r.peers); }
}
const A = new Pc('buero'), B = new Pc('notebook');
const is = (pc, status) => until(async () => { const p = await pc.peers; return p.length === 1 && p[0].status === status; });
const linked = async () => !!(await is(A, 'verbunden')) && !!(await is(B, 'verbunden')), seen = () => until(() => B.state((s) => s.projects.some((p) => p.peer && !p.offline)), 20_000);
let mine;
async function pair(from, to) {
  const share = (pc) => (pc === A ? { projects: 'auswahl', ids: [mine], level: 'arbeiten' } : { projects: 'keine', ids: [], level: 'lesen' });
  const inv = await from.api('remoteInvite', share(from)); if (!inv.ok) return JSON.stringify(inv);
  const joined = to.api('remoteJoin', inv.link, share(to)), digits = (pc) => until(async () => (await pc.remote).pairing?.code, 30_000), [x, y] = await Promise.all([digits(from), digits(to)]);
  if (!x || x !== y) return `Ziffern: ${x} / ${y}`;
  await from.api('remoteConfirm', true); await to.api('remoteConfirm', true); const r = await joined;
  return r.ok && (await linked()) && (await seen()) ? '' : JSON.stringify([r, await A.peers, await B.peers]);
}
const pairOk = async (name, from, to) => { const why = await pair(from, to); return ok(name, !why, why); };
// signs: Diese Werkbank unterschreibt eine Trennung und glaubt nur einer unterschriebenen. Abgelesen wird es an windowsBuild: Auch Zwischenstände vor 1.2.0 heißen noch 1.1.2. Weitergeben kann den Beweis nur ein Proxy, der ihn kennt
const proves = (home) => /\bbeweis\b/.test(fs.readFileSync(path.join(home, 'start.cjs'), 'utf8'));
/** pc erfährt, dass who an diesem Proxy getrennt hat. Ohne Beweis bleibt der Eintrag genau so stehen: offline und „Laut Proxy getrennt“, bis jemand auch dort trennt */
async function learns(pc, who, home) {
  if (!pc.signs || (who.signs && proves(home))) return (await is(pc, 'getrennt')) && 'getrennt';
  if (!(await until(async () => { const p = await pc.peers; return p.length === 1 && p[0].status === 'offline' && p[0].saidRemoved === true; }))) return undefined;
  await pc.api('remoteRemove', (await pc.peers)[0].id);
  return (await until(async () => !(await pc.peers).length, 5000)) && 'laut Proxy getrennt, dort auch getrennt';
}
const shown = async (pc) => JSON.stringify((await pc.peers).map((p) => [p.status, p.saidRemoved ?? false]));
/** who trennt, der andere erfährt es */
async function part1(name, who, other, home = NEW) {
  await who.api('remoteRemove', (await who.peers)[0].id); const t = performance.now(), told = await learns(other, who, home), ms = Math.round(performance.now() - t);
  // Der andere kann es schneller wissen, als die eigene Oberfläche nachzieht
  const gone = await until(async () => !(await who.peers).length, 5000, 20);
  ok(name, told && gone, told ? `${told}, drüben nach ${ms} ms, hier nach ${Math.round(performance.now() - t)} ms` : JSON.stringify(await other.peers));
}

try {
  ok('Alter Proxy läuft', await serve(OLD));
  await Promise.all([A.start(), B.start()]);
  for (const pc of [A, B]) console.log(`       ${pc.name}: ${await pc.app.evaluate(({ app }) => `Werkbank ${app.getVersion()}${app.isPackaged ? '' : ', Quellstand'}`)}`);
  mine = await A.api('createProject', { name: 'Probe', root: dir });
  for (const [pc, deviceName] of [[A, 'Büro-PC'], [B, 'Notebook']]) await pc.api('remoteSetup', { deviceName, proxy: url, ...(pc === A ? { code } : {}) }); // B bekommt den Code mit dem Link
  await pairOk('Am alten Proxy gekoppelt', A, B);

  if (part !== '2') {
    ok('Neuer Proxy übernimmt Adresse und Daten', await serve(NEW));
    ok('Beide verbinden sich von selbst wieder, ohne neu zu koppeln', (await linked()) && (await seen()));
    await part1('Büro trennt: Notebook erfährt es', A, B);
    await pairOk('Neu gekoppelt, Büro lädt ein', A, B);
    await part1('Notebook trennt: Büro erfährt es', B, A);
    await pairOk('Neu gekoppelt, Notebook lädt ein', B, A);
    ok('Zurück zum alten Proxy, mit den Daten des neuen', await serve(OLD));
    ok('Auch dort sind beide wieder verbunden', (await linked()) && (await seen()));
    await part1('Trennen geht auch dort', A, B, OLD);
  }
  if (part !== '1') {
    if (part !== '2') await pairOk('Für den zweiten Teil gekoppelt', A, B);
    // Getrennt am alten, gemeldet erst vom neuen
    await B.stop(); await is(A, 'offline'); await A.api('remoteRemove', (await A.peers)[0].id); await sleep(1500);
    ok('Neuer Proxy übernimmt, während eine Trennung noch auf ihren Empfänger wartet', await serve(NEW));
    await B.start(); const b = await learns(B, A, OLD); ok('Notebook war aus und erfährt sie vom neuen', b, b || (await shown(B)));
    await pairOk('Danach neu gekoppelt', A, B);
    // Getrennt am neuen, dazwischen startet er neu
    await A.stop(); await is(B, 'offline'); await B.api('remoteRemove', (await B.peers)[0].id); await sleep(1500);
    ok('Neuer Proxy startet neu', await serve(NEW));
    await A.start(); const a = await learns(A, B, NEW); ok('Büro war aus und erfährt es danach', a, a || (await shown(A)));
    await pairOk('Danach neu gekoppelt, Notebook lädt ein', B, A);
  }
  ok('Proxy speichert keine Namen', !fs.readdirSync(data, { recursive: true }).some((f) => { const p = path.join(data, f); return fs.statSync(p).isFile() && /Büro|Notebook|Probe/i.test(fs.readFileSync(p, 'utf8')); }));
} catch (e) { ok('Ablauf', false, e.stack); }
finally { await Promise.all([A.stop(), B.stop()]); proxy?.kill(); }
console.log(bad ? `${bad} Prüfungen fehlgeschlagen.` : 'Alle Prüfungen bestanden.');
process.exit(bad ? 1 : 0);
