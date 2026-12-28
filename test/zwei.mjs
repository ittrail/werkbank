// Praxistest mit zwei echten Werkbanken und einem echten Proxy auf diesem PC: Büro (deutsch) und Notebook (englisch).
// Aufruf: node test/zwei.mjs [Arbeitsordner] [--claude] [--aufnahme] [--proxy=https://…] [--code-datei=…]   Der Proxy liegt als Repo daneben (../werkbank-proxy oder WERKBANK_PROXY), gebaut sein muss er nicht
// WERKBANK_EXE_DE=<Werkbank.exe> oder WERKBANK_EXE_EN nimmt für das Büro oder das Notebook ein anderes Programm, etwa das der vorigen Fassung.
// --aufnahme prüft nur das Koppeln und eine Aufnahme für ein entferntes Projekt, --kurz hört nach dem Terminal auf.
// Beide lesen denselben Claude-Verlauf dieses PCs; entfernte Dinge sind an der vorangestellten Kennung zu erkennen.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { build } from 'esbuild';
import { startApp } from './app.mjs';
import { useWork, WORK } from './probe.mjs';

const args = process.argv.slice(2), withClaude = args.includes('--claude'), given = args.find((a) => a.startsWith('--proxy='))?.slice(8), codeFile = args.find((a) => a.startsWith('--code-datei='))?.slice(13), access = codeFile && fs.readFileSync(codeFile, 'utf8').trim(); // der eigene Proxy verlangt ihn dann auch
if (withClaude) useWork();
const own = args.find((a) => !a.startsWith('--')), dir = own ?? fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-zwei-'));
const ROOT = path.resolve(import.meta.dirname, '..'), PROXY = path.resolve(ROOT, process.env.WERKBANK_PROXY ?? '../werkbank-proxy'), WB = ROOT.toLowerCase(), t0 = Date.now();
const STANDARD = 'https://werkbank-proxy.ittrail.cloud';
let bad = 0;
const ok = (name, v, extra = '') => { if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}${extra ? '  ' + extra : ''}`); return !!v; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 30_000, step = 150) => { for (const e = Date.now() + ms; Date.now() < e; await sleep(step)) { const v = await f().catch(() => undefined); if (v) return v; } return undefined; };
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });

/** Eine Werkbank mit kurzen Wegen zu dem, was der Test braucht */
class Bench {
  constructor(name, lang) { this.name = name; this.lang = lang; this.data = path.join(dir, name); fs.mkdirSync(this.data, { recursive: true }); this.log = []; }
  async start() {
    Object.assign(this, await startApp(this.data, { WERKBANK_LANG: this.lang }, process.env[`WERKBANK_EXE_${this.lang.toUpperCase()}`]));
    return this;
  }
  api(m, ...a) { return this.page.evaluate(([m, a]) => window.werkbank[m](...a), [m, a]); }
  get remote() { return this.state((s) => s.remote); }
  peer() { return this.state((s) => s.remote.peers[0]); }
  /** Öffnet eine PowerShell als Tab, wie ein Mensch es tut: Nur Terminals, die zu sehen sind, werden übertragen */
  async shell(projectId, cwd) {
    await this.page.evaluate(() => { window.__term ??= {}; window.werkbank.onTermData((i, d) => { window.__term[i] = (window.__term[i] ?? '') + d; }); });
    // Nur das neue zählt: Beim zweiten Start stehen auch die beendeten vom letzten Mal noch da
    const all = () => this.page.evaluate(() => window.__werkbank.dock().panels.filter((p) => p.id.startsWith('t:')).map((p) => p.params.ptyId)), old = await all();
    await this.page.evaluate(([p, c]) => window.__werkbank.openShell(p, c), [projectId, cwd]);
    return until(async () => (await all()).find((id) => !old.includes(id)), 20_000);
  }
  /** Was in einem Tab zu lesen ist, auch wenn er im Hintergrund liegt: Kopfzeile, ob ein Terminal zu sehen ist, und was darunter steht */
  tab(id) { return this.page.evaluate((id) => { const e = window.__werkbank.dock().getPanel(id)?.view.content.element, text = (q) => e?.querySelector(q)?.textContent ?? ''; return { head: text('.pane-head'), term: !!e?.querySelector('.term'), foot: text('.composer'), waits: !!e?.querySelector('.composer textarea') }; }, id); }
  front(id) { return this.page.evaluate((id) => window.__werkbank.dock().getPanel(id)?.api.setActive(), id); }
  output(ptyId) { return this.page.evaluate((id) => window.__term?.[id] ?? '', ptyId); }
  async stop() { await this.app.close().catch(() => {}); }
}

let proxy, port = 0;
const proxyData = path.join(dir, 'proxy'), proxyApp = path.join(dir, 'proxy-programm');
/** Aus dem Quelltext in den Arbeitsordner. npm run build im Proxy-Repo ist für die Auslieferung da und trägt den echten Zugangscode ein. */
async function makeProxy() {
  await build({
    entryPoints: [path.join(PROXY, 'src/start.ts')], outfile: path.join(proxyApp, 'start.cjs'), bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'warning',
    alias: { '@werkbank': path.join(ROOT, 'src') }, nodePaths: [path.join(ROOT, 'node_modules')], define: { 'process.env.WS_NO_BUFFER_UTIL': '"1"', 'process.env.WS_NO_UTF_8_VALIDATE': '"1"' },
  });
  fs.cpSync(path.join(PROXY, 'seiten'), path.join(proxyApp, 'seiten'), { recursive: true });
}
async function startProxy() {
  proxy = spawn(process.execPath, [path.join(proxyApp, 'start.cjs')], { cwd: proxyApp, env: { ...process.env, PORT: String(port), DATEN_ORDNER: proxyData, ...(access ? { ZUGANGSCODE: access } : {}) }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  proxy.out = ''; for (const s of [proxy.stdout, proxy.stderr]) s.on('data', (d) => { proxy.out += d; });
  return until(async () => (await fetch(`http://127.0.0.1:${port}/gesund`)).ok, 30_000);
}

/** Ein Ton von einer Sekunde: Der Test braucht etwas, das sich wirklich abspielen lässt */
function tone() {
  const n = 8000, b = Buffer.alloc(44 + n * 2); b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(n, 24); b.writeUInt32LE(n * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(9000 * Math.sin(i / 3)), 44 + i * 2);
  return b;
}
/** Eine Aufnahme am Notebook für ein Projekt im Büro. Der echte Recorder läuft, aber ohne Ton, Bild und Tastenprotokoll: Von dem, was an diesem PC geschieht, hält er nichts fest. Ton und Film sind Attrappen. */
async function recording(R, mine) {
  const root = path.dirname(B.data);
  await B.app.evaluate(({ shell }) => { globalThis.binned = []; shell.trashItem = async (d) => { await process.getBuiltinModule('node:fs').promises.rm(d, { recursive: true }); globalThis.binned.push(d); }; }); // nicht in den Papierkorb des Nutzers
  await B.api('saveSettings', { recorder: { ...(await B.state((s) => s.settings.recorder)), loopback: '-', mic: '-', inputLog: false } });
  await B.page.evaluate((p) => window.__werkbank.openRecorder(p), R);
  const go = B.page.locator('.recorder .page-head button');
  if (!ok('Recorder ist bereit', await until(() => B.state((s) => s.recorder.running), 90_000), await B.state((s) => s.recorder.error))) return;
  const o = await B.state((s) => s.settings.recorder), label = await go.textContent();
  if (!ok('… und nimmt hier weder Ton noch Tasten auf', o.loopback === '-' && o.mic === '-' && !o.inputLog && label === 'Start without sound', label)) return;
  await go.click(); const dir = await until(() => B.state((s) => s.recorder.recording && s.recorder.dir), 30_000);
  if (!ok('Aufnahme läuft und liegt zuerst auf diesem PC', dir && path.resolve(dir).toLowerCase().startsWith(path.join(path.resolve(B.data), 'Unterwegs').toLowerCase()), dir || await B.state((s) => s.recorder.error))) return;
  const name = path.basename(dir), parts = { 'probe_mic.wav': tone(), 'videos/v1.mp4': Buffer.alloc(3_000_000, 7) };
  fs.mkdirSync(path.join(dir, 'videos'), { recursive: true }); for (const [f, x] of Object.entries({ ...parts, 'input.jsonl': 'geheime Tasten' })) fs.writeFileSync(path.join(dir, f), x);
  const cutOff = !given; // Der echte Proxy bleibt, wo er ist
  if (cutOff) { proxy.kill(); await until(async () => (await B.peer()).status !== 'verbunden', 45_000); }
  await go.click(); await until(() => B.state((s) => !s.recorder.recording), 30_000);
  const arrived = () => A.state((s, [id, n]) => s.meetings.find((m) => m.projectId === id && m.name === n), [mine, name]);
  if (cutOff) { await sleep(1500); ok('Ohne Verbindung wartet sie hier, vollständig', fs.existsSync(path.join(dir, 'session.json')) && fs.existsSync(path.join(dir, 'probe_mic.wav')) && !(await arrived())); await startProxy(); }
  const m = await until(arrived, 120_000);
  if (!ok('Aufnahme liegt im Büro beim richtigen Projekt', m, m ? m.dir : '')) return;
  ok('… Ton und Film Byte für Byte gleich', Object.entries(parts).every(([f, x]) => { try { return fs.readFileSync(path.join(m.dir, f)).equals(x); } catch { return false; } }));
  ok('… ohne die Tasten', !fs.readdirSync(m.dir, { recursive: true }).some((f) => /input\.jsonl/.test(f)), fs.readdirSync(m.dir).join(', '));
  ok('Hier ist sie danach aufgeräumt', await until(async () => !fs.existsSync(dir), 15_000) && (await B.app.evaluate(() => globalThis.binned)).length === 1);
  ok('Sie geht hier von selbst auf, der Recorder zu', await until(() => B.page.evaluate((n) => { const d = window.__werkbank.dock(); return !d.getPanel('recorder') && /^m:@/.test(d.activePanel?.id ?? '') && d.activePanel.title === n; }, name), 30_000), await B.page.evaluate(() => window.__werkbank.dock().activePanel?.id));
  ok('Ton ist hier abspielbar', await until(() => B.page.evaluate(() => { const a = document.querySelector('audio, video'); return a && Math.abs(a.duration - 1) < 0.05; }), 20_000));
  await B.page.screenshot({ path: path.join(root, 'aufnahme.png') });
  ok('Recorder ist beendet', await until(() => B.state((s) => !s.recorder.running), 30_000));
}
const ENOUGH = Symbol('hier ist Schluss');

const A = new Bench('buero', 'de'), B = new Bench('notebook', 'en');
let app;
try {
  let url = given;
  if (!url) { port = await freePort(); fs.mkdirSync(proxyData, { recursive: true }); await makeProxy(); ok('Proxy läuft', await startProxy()); url = `http://127.0.0.1:${port}`; }
  await Promise.all([A.start(), B.start()]);
  await B.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ width: 1280, height: 820 })); // anders als A, sonst fiele eine falsche Größe nicht auf
  ok('Anfangs ist alles aus', !(await A.remote).enabled && !(await B.remote).enabled);
  ok('Sprache: Büro deutsch, Notebook englisch', (await A.page.evaluate(() => document.documentElement.lang)) === 'de' && (await B.page.evaluate(() => document.documentElement.lang)) === 'en',
    `${await A.page.locator('.tab-title').first().textContent()} | ${await B.page.locator('.tab-title').first().textContent()}`);
  // Der Test braucht das eigene Projekt in der Liste; es entsteht aus einem Terminal darin nicht von selbst
  const mine = await A.api('createProject', { name: 'werkbank', root: ROOT }), other = await A.api('createProject', { name: 'Geheim', root: path.join(dir, 'geheim') });
  fs.mkdirSync(path.join(dir, 'geheim'), { recursive: true });

  /* Koppeln */
  for (const [b, name] of [[A, 'Büro-PC'], [B, 'Notebook']]) { const r = await b.api('remoteSetup', { deviceName: name, proxy: url, ...(access && (b === A || given === STANDARD) ? { code: access } : {}) }); // B bekommt den Zugangscode sonst nur über den Link. Am Standardproxy steht dort nur der öffentliche, nie ein eigener
     if (!r.ok) throw new Error(`Einrichten: ${JSON.stringify(r)}`); } // sonst lüde A über den Proxy aus der Vorgabe ein, und das ist der echte
  const inv = await A.api('remoteInvite', { projects: 'auswahl', ids: [mine], level: 'arbeiten' });
  ok('Einladung erzeugt', inv.ok && /#/.test(inv.link), inv.ok ? inv.link.slice(0, 40) + '…' : JSON.stringify(inv));
  const joined = B.api('remoteJoin', inv.link, { projects: 'keine', ids: [], level: 'lesen' });
  const code = async (b) => (await b.remote).pairing?.code;
  const ca = await until(() => code(A)), cb = await until(() => code(B));
  ok('Beide zeigen dieselben sechs Ziffern', /^\d{6}$/.test((ca ?? '').replace(/\D/g, '')) && ca === cb, `${ca} = ${cb}`);
  ok('Vor der Bestätigung ist nichts gekoppelt', !(await A.remote).peers.length && !(await B.remote).peers.length);
  await A.api('remoteConfirm', true); await sleep(1200);
  ok('Bestätigt nur eine Seite, ist noch nichts gekoppelt', !(await B.remote).peers.length);
  await B.api('remoteConfirm', true); const jr = await joined;
  ok('Gekoppelt und verbunden', jr.ok && await until(async () => (await A.peer())?.status === 'verbunden' && (await B.peer())?.status === 'verbunden'), `${(await B.peer())?.name} / ${(await A.peer())?.name}`);

  /* Stand und Freigabe */
  const rp = await until(() => B.state((s) => s.projects.filter((p) => p.peer).map((p) => p.id)));
  ok('Notebook sieht genau das freigegebene Projekt', rp?.length === 1 && rp[0].endsWith('~' + mine), JSON.stringify(rp));
  ok('Vom anderen Projekt gibt es keine Spur', !(await B.page.evaluate(() => JSON.stringify(window.__werkbank.state()))).includes('Geheim'));
  ok('Büro sieht vom Notebook nichts', !(await A.state((s) => s.projects.some((p) => p.peer))));
  const R = rp[0], sessions = await until(() => B.state((s, id) => s.sessions.filter((x) => x.projectId === id).length + 1, R)); ok('Sitzungen des Projekts sind da', sessions > 0, `${sessions - 1}`);

  if (args.includes('--aufnahme')) { await recording(R, mine); throw ENOUGH; }
  /** Fertig ist ein Agent erst mit seiner Antwort im Verlauf: Claude meldet schon beim Hochfahren kurz „idle“, ehe es den Auftrag anfasst */
  const finished = (id, word) => until(async () => await B.state((s, id) => s.sessions.find((x) => x.id === id)?.live?.status === 'idle', id)
    && B.page.evaluate(([id, w]) => window.werkbank.history(id).then((h) => h.turns.some((t) => t.role === 'claude' && t.text.toLowerCase().includes(w)), () => false), [id, word]), 240_000);

  /* Terminal */
  const sh = { ptyId: await B.shell(R, ROOT) };
  if (ok('PowerShell auf dem anderen PC', sh.ptyId?.startsWith('@'))) {
    await until(async () => /PS /.test(await B.output(sh.ptyId)), 60_000);
    await B.api('write', sh.ptyId, 'echo ("ent" + "fernt")\r');
    ok('Tippen kommt an, Ausgabe kommt zurück', await until(async () => /entfernt/.test(await B.output(sh.ptyId)), 20_000));
    const lat = []; for (let i = 0; i < 12; i++) { const a = performance.now(), n = (await B.output(sh.ptyId)).length; await B.api('write', sh.ptyId, 'x'); await until(async () => (await B.output(sh.ptyId)).length > n, 5000, 5); lat.push(performance.now() - a); } lat.sort((a, b) => a - b);
    ok('Terminal fühlt sich flott an', lat[6] < 400, `Median ${Math.round(lat[6])} ms je Taste`);
    const bare = (id) => id.replace(/^@[^~]+~/, ''), sizeAt = (b, id) => b.page.evaluate((i) => window.__werkbank.termSize(i), id), real = async (id) => (await A.app.evaluate(() => globalThis.termSizes())).find((x) => x.id === bare(id));
    const same = async (b, id) => { const x = await sizeAt(b, id), y = await real(id); return x && y && x.cols === y.cols && x.rows === y.rows; }, hint = (b) => b.page.locator('.term-size:visible').textContent({ timeout: 500 }).catch(() => '');
    ok('Größe drüben passt zu diesem Fenster', await until(async () => (await same(B, sh.ptyId)) && !(await hint(B)), 8000), JSON.stringify([await sizeAt(B, sh.ptyId), await real(sh.ptyId)]));
    // Dasselbe Terminal an beiden PCs: Die Größe bestimmt, wer zuletzt hineingeklickt hat; der andere sieht es verkleinert und mit Hinweis
    await A.page.evaluate(([id, p]) => window.__werkbank.dock().addPanel({ id: 't:' + id, component: 'shell', title: 'PowerShell', params: { ptyId: id, projectId: p }, renderer: 'always' }), [bare(sh.ptyId), mine]);
    ok('Zweiter Zuschauer sieht, wer die Größe bestimmt', await until(async () => /Notebook/.test(await hint(A)) && await same(A, bare(sh.ptyId)), 10_000), await hint(A));
    await A.page.locator('.term-size:visible').click(); ok('… und übernimmt sie mit einem Klick', await until(async () => !(await hint(A)) && /Büro-PC/.test(await hint(B)) && await same(A, bare(sh.ptyId)) && await same(B, sh.ptyId), 10_000), `${await hint(B)} ${JSON.stringify([await sizeAt(A, bare(sh.ptyId)), await sizeAt(B, sh.ptyId), await real(sh.ptyId)])}`);
    await B.page.screenshot({ path: path.join(dir, 'fremde-groesse.png') });
    await B.api('write', sh.ptyId, 'x'); ok('Tippen holt sie zurück', await until(async () => !(await hint(B)) && /Notebook/.test(await hint(A)) && await same(B, sh.ptyId), 10_000), JSON.stringify([await sizeAt(B, sh.ptyId), await real(sh.ptyId)]));
    await A.page.evaluate((id) => window.__werkbank.dock().getPanel('t:' + id)?.api.close(), bare(sh.ptyId)); await B.api('write', sh.ptyId, '\x1b');
    // Erst weiter, wenn es wirkt: Folgt sofort ein Tabwechsel, kommt dessen Fokusmeldung im selben Stück an, und Windows verschluckt das Escape
    const last = () => B.page.evaluate((i) => window.__werkbank.termText(i).filter(Boolean).at(-1), sh.ptyId); ok('Escape leert die Eingabezeile drüben', await until(async () => /^PS .*>$/.test((await last() ?? '').trim()), 8000), await last());
    // Was nach einer Übernahme kommt, ist schon für die neue Breite gezeichnet. Ein verdecktes Fenster zeichnet kein nächstes Bild, darauf darf sein Terminal also nicht warten
    const pic = await B.api('openShell', { projectId: R, cwd: ROOT, cols: 100, rows: 30, command: `& '${process.execPath}' test/maler.mjs` }), show = (b, id, p) => b.page.evaluate(([i, projectId]) => window.__werkbank.dock().addPanel({ id: 't:' + i, component: 'shell', title: 'Maler', params: { ptyId: i, projectId } }), [id, p]);
    const drawn = async (b, id) => { const x = await sizeAt(b, id), l = '─'.repeat(x?.cols ?? 0), rows = (await b.page.evaluate((i) => window.__werkbank.termText(i), id)).map((r) => r.trimEnd()); return await same(b, id) && rows.slice(0, 4).join('|') === `${l}|❯ Eingabe|${l}|  Fußzeile`; };
    const seen = async (b, id) => JSON.stringify([await sizeAt(b, id), await real(id), (await b.page.evaluate((i) => window.__werkbank.termText(i), id)).slice(0, 5).map((r) => r.trimEnd().replace(/─+/g, (x) => `─×${x.length}`))]);
    await show(B, pic.ptyId, R); ok('Vollbild in voller Breite steht drüben richtig', await until(() => drawn(B, pic.ptyId), 20_000), await seen(B, pic.ptyId));
    await show(A, bare(pic.ptyId), mine); ok('Wer dazukommt, sieht dasselbe Bild', await until(async () => /Notebook/.test(await hint(A)) && await drawn(A, bare(pic.ptyId)), 8000), await seen(A, bare(pic.ptyId)));
    await A.page.evaluate(() => { const raf = window.requestAnimationFrame, late = []; window.requestAnimationFrame = (f) => late.push(f); window.__weiter = () => { window.requestAnimationFrame = raf; late.forEach((f) => raf(f)); }; });
    await A.api('write', bare(pic.ptyId), ''); ok('Übernommen im Hintergrund: Das neue Bild passt trotzdem', await until(() => drawn(A, bare(pic.ptyId)), 8000), await seen(A, bare(pic.ptyId)));
    await A.page.evaluate(() => window.__weiter()); ok('… und bleibt es', await until(async () => !(await hint(A)) && await drawn(A, bare(pic.ptyId)) && await drawn(B, pic.ptyId), 8000), `${await seen(A, bare(pic.ptyId))} ${await seen(B, pic.ptyId)}`);
    // Nach einem Absturz lädt die Oberfläche neu und liest auch ein Terminal ein, dessen Tab gerade hinten liegt. Die Pause: Die Anordnung der Tabs wird 0,8 s nach der letzten Änderung gespeichert
    for (const b of [B, A]) await b.front('home'); await sleep(1500);
    await A.page.reload(); ok('Neu geladen: Der Tab ist noch da', await until(() => A.page.evaluate((i) => !!window.__werkbank?.termSize(i), bare(pic.ptyId)).catch(() => false), 20_000));
    await sleep(500); await A.front('t:' + bare(pic.ptyId)); ok('… und sein Bild stimmt auch, wenn er dabei hinten lag', await until(() => drawn(A, bare(pic.ptyId)), 8000), await seen(A, bare(pic.ptyId)));
    for (const [b, id] of [[A, bare(pic.ptyId)], [B, pic.ptyId]]) await b.page.evaluate((i) => window.__werkbank.dock().getPanel('t:' + i)?.api.close(), id); await B.front('t:' + sh.ptyId);
    if (args.includes('--kurz') && !withClaude) throw ENOUGH;
    ok('Terminal läuft im Büro', (await A.api('terms')).some((t) => t.kind === 'shell' && !t.exited));
    ok('Büro weiß, dass jemand zusieht', await until(async () => (await A.peer())?.watching > 0, 10_000));

    /* Web-App durch den Tunnel */
    app = http.createServer((q, a) => { a.writeHead(200, { 'content-type': 'text/html' }); a.end('<title>Leitstand</title>nur im Büro'); }); const appPort = await freePort(); await new Promise((r) => app.listen(appPort, '127.0.0.1', r));
    const refused = await B.api('localUrl', R, `http://localhost:${appPort}/`).catch(() => '');
    ok('Fremder Port wird nicht getunnelt', !refused || new URL(refused).port === String(appPort), refused);
    const webPort = await freePort(), srv = await B.api('openShell', { projectId: R, cwd: ROOT, cols: 100, rows: 30, command: `& '${process.execPath}' test/schranke.mjs ${webPort} x` });
    const listed = srv.ok && await until(() => B.state((s, [id, port]) => s.apps.find((a) => a.projectId === id && a.port === port), [R, webPort]), 90_000);
    ok('Laufende App steht auch hier in der Liste', !!listed, listed ? listed.title : '');
    const local = listed && await B.api('localUrl', R, `http://localhost:${webPort}/`);
    ok('App ist durch den Tunnel erreichbar', local && new URL(local).port !== String(webPort) && (await fetch(local)).status < 500, local);

    /* Dateien */
    const src = path.join(dir, 'Bild für Büro.png'); fs.writeFileSync(src, Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d4948445200000001000000010806000000 1f15c4890000000d49444154789c6360000002000001e221bc330000000049454e44ae426082'.replace(/ /g, ''), 'hex'), Buffer.alloc(3_000_000, 1)]));
    const [there] = await B.api('addAssets', R, [src]);
    ok('Datei liegt im Büro', there && fs.existsSync(there) && there.toLowerCase().startsWith(A.data.toLowerCase()) && fs.statSync(there).size === fs.statSync(src).size, there);
    const asset = await until(() => B.state((s, id) => s.assets.find((a) => a.projectId === id && a.name.startsWith('Bild für'))?.id, R), 20_000);
    ok('Bild ist hier zu sehen', asset && await B.page.evaluate((id) => new Promise((r) => { const i = new Image(); i.onload = () => r(i.naturalWidth > 0); i.onerror = () => r(false); i.src = `wb://asset/${encodeURIComponent(id)}`; }), asset));

    await recording(R, mine);

    /* Rechte zur Laufzeit */
    const peerId = (await A.peer()).id;
    await A.api('remoteUpdate', peerId, { share: { projects: 'auswahl', ids: [mine], level: 'lesen' } });
    await until(async () => (await B.peer()).granted?.level === 'lesen');
    const before = (await B.output(sh.ptyId)).length; await B.api('write', sh.ptyId, 'verboten'); await sleep(1500);
    ok('„Nur ansehen“: Tippen wirkt nicht mehr', !(await A.api('replay', sh.ptyId.replace(/^@[^~]+~/, ''))).includes('verboten'), `${(await B.output(sh.ptyId)).length - before} Zeichen`);
    ok('… und neue Terminals gehen nicht', !(await B.api('openShell', { projectId: R, cwd: ROOT, cols: 80, rows: 20 })).ok);
    ok('… und der Tunnel ist zu', !local || await fetch(local, { signal: AbortSignal.timeout(4000) }).then(() => false, () => true));
    ok('… und die Oberfläche sagt es', await until(() => B.page.evaluate(() => /can only view|only view/i.test(document.body.innerText)), 5000));
    await B.page.screenshot({ path: path.join(dir, 'nur-ansehen.png') });
    await A.api('remoteUpdate', peerId, { share: { projects: 'auswahl', ids: [mine], level: 'arbeiten' } }); await until(async () => (await B.peer()).granted?.level === 'arbeiten');
    const second = await B.shell(R, ROOT); await until(async () => /PS /.test(await B.output(second)), 60_000); await B.front('t:' + sh.ptyId);
    const both = async (f) => (await Promise.all([sh.ptyId, second].map((id) => B.tab('t:' + id)))).every(f), said = () => B.page.evaluate(() => document.body.innerText);
    await A.api('remoteUpdate', peerId, { share: { projects: 'keine', ids: [], level: 'lesen' } });
    ok('Freigabe weg: Projekt verschwindet drüben', await until(async () => !(await B.state((s) => s.projects.some((p) => p.peer))), 8000));
    ok('… und beide Terminals, vorne und dahinter, heißen „nicht mehr freigegeben“, nicht „beendet“', await until(() => both((x) => /werkbank.*no longer shared/.test(x.head) && /isn’t sharing/.test(x.foot)), 10_000), JSON.stringify([await B.tab('t:' + sh.ptyId), await B.tab('t:' + second)]));
    await B.page.screenshot({ path: path.join(dir, 'entzogen.png') });
    await B.api('write', second, 'ins Leere'); ok('… und Getipptes dorthin wird gemeldet', await until(async () => /9 characters for .* didn’t arrive/.test(await said()), 8000));
    await A.api('remoteUpdate', peerId, { share: { projects: 'alle', ids: [], level: 'arbeiten' } });
    let all, here; // zusammen gelesen: Das Büro liest seine Verläufe noch ein, die Liste wächst auf beiden Seiten
    const equal = await until(async () => { [all, here] = await Promise.all([B.state((s) => s.projects.filter((p) => p.peer).length), A.state((s) => s.projects.filter((p) => !p.hidden).length)]); return all > 3 && all === here; }, 20_000);
    ok('„Alle Projekte, immer“ zeigt alle', equal, `${all} von ${here}`);
    ok('… und beide Terminals gehen weiter', await until(() => both((x) => x.term && !/shared|ended/.test(x.head) && !x.foot), 15_000), JSON.stringify([await B.tab('t:' + sh.ptyId), await B.tab('t:' + second)]));
    for (const [id, word] of [[sh.ptyId, 'zurueck'], [second, 'dahinter']]) { await B.front('t:' + id); await B.api('write', id, `\x1becho ("${word.slice(0, 3)}" + "${word.slice(3)}")\r`); ok(`… Tippen kommt an (${word})`, await until(async () => (await B.output(id)).includes(word), 20_000), (await B.page.evaluate((i) => window.__werkbank.termText(i), id)).filter(Boolean).slice(-4).join(' | ')); }
    await B.page.screenshot({ path: path.join(dir, 'zurueckgegeben.png') });
    const late = await A.api('createProject', { name: 'Ganz neu', root: path.join(dir, 'neu') });
    ok('… auch eines, das erst jetzt entsteht', await until(() => B.state((s, id) => s.projects.some((p) => p.peer && p.id.endsWith('~' + id)), late), 10_000));

    /* Claude auf dem anderen PC */
    if (withClaude) {
      await A.api('saveSettings', { claudeArgs: '--dangerously-skip-permissions --model haiku' });
      const n = await B.api('newSession', { projectId: R, cwd: WORK, cols: 100, rows: 30, prompt: 'Antworte nur mit dem Wort: fern. Kein Werkzeug benutzen.' });
      ok('Agent auf dem anderen PC gestartet', n.ok, n.ok ? '' : JSON.stringify(n.error));
      if (n.ok) {
        ok('Er arbeitet und wird fertig', await finished(n.sessionId, 'fern'));
        ok('… und heißt nicht mehr „Neue Sitzung“', await until(() => B.state((s, id) => !['Neue Sitzung', 'New session', undefined].includes(s.sessions.find((x) => x.id === id)?.title), n.sessionId), 20_000), await B.state((s, id) => s.sessions.find((x) => x.id === id)?.title, n.sessionId));
        ok('Verlauf ist hier lesbar', await until(() => B.page.evaluate((id) => window.werkbank.history(id).then((h) => h.turns.some((t) => t.role === 'claude' && /fern/i.test(t.text))), n.sessionId), 20_000));
        await B.page.evaluate((id) => window.__werkbank.openSession(id), n.sessionId);
        // Claude zeichnet seine Eingabezeile über die volle Breite: Stimmt sie, kam das Neuzeichnen nach der Größenänderung auch hier an
        const line = () => B.page.evaluate((id) => { const w = window.__werkbank, s = w.termSize(id), t = w.termText(id); return s && { ...s, line: Math.max(0, ...t.map((x) => /─*/.exec(x.trim())[0].length)), last: t.findLastIndex((x) => x.trim()) + 1 }; }, n.ptyId);
        ok('Claude ist hier in voller Breite zu sehen', await until(async () => { const x = await line(); return x && x.line >= x.cols - 4; }, 20_000), JSON.stringify([await line(), (await A.app.evaluate(() => globalThis.termSizes())).find((x) => x.id === n.ptyId.replace(/^@[^~]+~/, ''))]));
        // Jetzt gleich große Fenster, und das Büro öffnet dieselbe Sitzung und übernimmt: Auch das Neuzeichnen danach muss hier ankommen
        await B.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ width: 1600, height: 1000 })); await sleep(2500);
        await A.page.evaluate((id) => window.__werkbank.openSession(id), bare(n.sessionId));
        await until(async () => /Notebook/.test(await hint(A)), 8000); await A.page.locator('.term-size:visible').click({ timeout: 5000 }).catch(() => {}); await sleep(3000);
        const text = (b, id) => b.page.evaluate((i) => window.__werkbank.termText(i).map((x) => x.trimEnd()).join('\n'), id);
        ok('Beide PCs zeigen dieselbe Sitzung Zeichen für Zeichen gleich', await until(async () => { const x = await line(); return x.line >= x.cols - 4 && (await text(A, bare(n.ptyId))) === (await text(B, n.ptyId)); }, 20_000), JSON.stringify([await line(), await sizeAt(A, bare(n.ptyId)), await real(n.ptyId)]));
        await B.page.screenshot({ path: path.join(dir, 'notebook.png') }); await A.page.screenshot({ path: path.join(dir, 'buero.png') });
        await A.page.evaluate((id) => window.__werkbank.dock().panels.find((p) => p.params?.sessionId === id)?.api.close(), bare(n.sessionId));
        await B.page.evaluate(() => window.__werkbank.dock().panels.find((p) => p.id.startsWith('t:'))?.api.setActive());
        ok('Parken von hier aus', (await B.api('park', [n.sessionId])) === 1);
      }
    }

    /* Leitung reißt */
    if (!given) {
      proxy.kill(); ok('Proxy weg: beide merken es', await until(async () => (await B.peer()).status !== 'verbunden' && (await A.peer()).status !== 'verbunden', 45_000), `${(await B.peer()).status}`);
      ok('Projekte bleiben blass stehen', await B.state((s) => s.projects.some((p) => p.peer && p.offline)));
      await startProxy(); ok('Proxy wieder da: von selbst verbunden', await until(async () => (await B.peer()).status === 'verbunden' && (await A.peer()).status === 'verbunden', 90_000));
      // Übertragen wird, was man sieht, und vorne liegt seit der entzogenen Freigabe das zweite Terminal
      await B.front('t:' + sh.ptyId);
      await B.api('write', sh.ptyId, '\x03'); await B.api('write', sh.ptyId, 'echo ("wieder" + "da")\r');
      ok('Dasselbe Terminal geht weiter', await until(async () => /wiederda/.test(await B.output(sh.ptyId)), 20_000));
    }
  }

  /* Neustart der Quelle: Was dort lief, ist zu Ende, auch wenn dem Tab hier gerade niemand zusieht */
  const old = await B.page.evaluate(() => window.__werkbank.dock().panels.filter((p) => p.id.startsWith('t:') && p.params.ptyId.startsWith('@')).map((p) => p.params.ptyId));
  if (ok('Zwei Terminals im Büro sind noch offen', old.length >= 2, `${old.length}`)) {
    const agents = []; if (withClaude) for (const word of ['vorne', 'hinten']) {
      const { sessionId: id } = await B.api('newSession', { projectId: R, cwd: WORK, cols: 100, rows: 30, prompt: `Antworte nur mit dem Wort: ${word}. Kein Werkzeug benutzen.` }); agents.push(id);
      await until(() => B.state((s, id) => s.sessions.some((x) => x.id === id), id)); await B.page.evaluate((id) => window.__werkbank.openSession(id), id);
      ok(`Agent im Büro ist fertig (${word})`, await finished(id, word));
    }
    if (withClaude) { await B.front('s:' + agents[0]); await sleep(1500); }
    // Was schon dasteht, zählt nicht: Die gewollte Meldung zu „ins Leere“ bleibt 9 s stehen
    await B.page.evaluate(() => { const all = () => [...document.querySelectorAll('.toast.error span')], old = new Map(all().map((x) => [x, x.textContent])), seen = window.__rot = new Set(); new MutationObserver(() => { for (const x of all()) if (old.get(x) !== x.textContent) seen.add(x.textContent); }).observe(document.querySelector('.toasts'), { childList: true, subtree: true }); });
    await A.stop(); await until(async () => (await B.peer()).status !== 'verbunden', 60_000); await A.start(); await until(async () => (await B.peer()).status === 'verbunden', 60_000);
    ok('Quelle neu gestartet: Jedes Terminal von vorhin heißt „beendet“, auch im Hintergrund', await until(async () => (await Promise.all(old.map((id) => B.tab('t:' + id)))).every((x) => /ended/.test(x.head)), 15_000), JSON.stringify(await Promise.all(old.map((id) => B.tab('t:' + id)))));
    await sleep(6000); const red = await B.page.evaluate(() => [...window.__rot]); ok('… und von selbst kommt dabei keine rote Meldung', red.length === 0, red.join(' | '));
    await B.api('write', old.at(-1), 'zu spaet'); ok('… und Getipptes dorthin wird gemeldet', await until(async () => /8 characters for .* didn’t arrive/.test(await B.page.evaluate(() => document.body.innerText)), 8000));
    for (const [i, id] of agents.entries()) {
      ok(`… und Sitzung ${i + 1} schläft, statt ihr altes Terminal zu zeigen`, await until(async () => { const x = await B.tab('s:' + id); return !x.term && x.waits; }, 15_000), JSON.stringify(await B.tab('s:' + id)));
      await B.front('s:' + id); await sleep(500); await B.page.screenshot({ path: path.join(dir, `schlaeft-${i + 1}.png`) });
    }
    if (agents[1]) {
      await B.page.locator('.composer textarea:visible').fill('Antworte nur mit dem Wort: wach. Kein Werkzeug benutzen.'); await B.page.keyboard.press('Enter');
      ok('… und eine Nachricht weckt sie', await until(() => B.page.evaluate((id) => window.werkbank.history(id).then((h) => h.turns.some((t) => t.role === 'claude' && /wach/i.test(t.text))), agents[1]), 240_000));
      await B.api('park', agents);
    }
  }

  /* Neustart */
  await B.stop(); ok('Büro sieht: Notebook ist weg', await until(async () => (await A.peer()).status === 'offline', 60_000));
  await B.start(); ok('Nach dem Neustart von selbst verbunden', await until(async () => (await B.peer())?.status === 'verbunden', 60_000));
  // Erst fertig laden lassen: Geht das Büro mittendrin aus, bricht der Ton zu Recht ab
  ok('Nach dem Neustart ist die Aufnahme wieder abspielbar', await until(() => B.page.evaluate(() => [...document.querySelectorAll('audio')].some((a) => /probe_mic/.test(a.currentSrc) && a.readyState === 4)), 30_000), JSON.stringify(await B.page.evaluate(() => [...document.querySelectorAll('audio, video')].map((a) => [a.currentSrc.slice(-30), a.readyState]))));
  const file = fs.readFileSync(path.join(B.data, 'remote.json'), 'utf8'); ok('Schlüssel liegt nicht lesbar auf der Platte', !/PRIVATE KEY/.test(file) && !file.includes('MIG'));

  /* Trennen, während die andere Seite aus ist */
  await A.stop(); await until(async () => (await B.peer()).status === 'offline', 60_000);
  await B.api('remoteRemove', (await B.peer()).id); ok('Notebook hat getrennt', await until(async () => !(await B.remote).peers.length, 5000));
  ok('Entfernte Projekte sind weg', !(await B.state((s) => s.projects.some((p) => p.peer))));
  await A.start(); ok('Büro erfährt es beim nächsten Start', await until(async () => (await A.peer())?.status === 'getrennt', 60_000), (await A.peer())?.status);
  await A.api('remoteEnable', false); ok('Ausschalten kappt den Proxy', await until(async () => (await A.remote).proxyStatus === 'aus', 5000));
  if (!given) ok('Proxy speichert keine Namen', !fs.readdirSync(proxyData, { recursive: true }).some((f) => { const p = path.join(proxyData, f); return fs.statSync(p).isFile() && /Büro|Notebook|werkbank\\/i.test(fs.readFileSync(p, 'utf8')); }));
  const noise = [...A.log, ...B.log].join('').split('\n').filter((l) => /SEITE|KONSOLE|Uncaught|Unhandled|Unerwartet/.test(l)); if (noise.length) fs.writeFileSync(path.join(dir, 'fehler.txt'), `Büro\n${A.log.join('')}\n\nNotebook\n${B.log.join('')}`); ok('Keine Fehler im Protokoll', !noise.length, noise.slice(0, 3).join(' / ').slice(0, 400));
} catch (e) { if (e !== ENOUGH) ok('Ablauf', false, e.stack); }
finally {
  app?.close(); await Promise.all([A.stop(), B.stop()]); proxy?.kill();
  if (!own) await sleep(1500).then(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }));
}
console.log(bad ? `${bad} Prüfungen fehlgeschlagen.` : 'Alle Prüfungen bestanden.');
process.exit(bad ? 1 : 0);
