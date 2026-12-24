// Alte und neue Werkbank an altem und neuem Proxy, alle acht Mischungen: Koppeln, Trennen, solange die andere Seite weg ist und solange sie da ist, neu koppeln.
// Aufruf: node test/mischung.mjs <Ordner mit altem werkbank und werkbank-proxy> [<Ordner mit neuem>, sonst der von hier]. Alles läuft in diesem Prozess und auf diesem Rechner.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'esbuild';

const here = path.resolve(import.meta.dirname, '../..'), [old, now = here] = process.argv.slice(2).map((d) => path.resolve(d));
if (!old) { console.error('Ordner mit dem alten Stand fehlt'); process.exit(2); }
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-mischung-'));
async function load(root, name) {
  const outfile = path.join(work, `${name}.mjs`), src = path.join(root, 'werkbank/src'), proxy = path.join(root, 'werkbank-proxy');
  await build({
    stdin: { contents: `export { Hub } from '${src}/remote/hub'; export { blank } from '${src}/remote/sync'; export { startProxy } from '${proxy}/src/server'; export { config } from '${proxy}/src/config';`.replaceAll('\\', '/'), resolveDir: root, loader: 'ts' },
    outfile, bundle: true, platform: 'node', format: 'esm', target: 'node22', logLevel: 'warning', alias: { '@werkbank': src }, nodePaths: [path.join(root, 'werkbank/node_modules'), path.join(proxy, 'node_modules')], external: ['electron', 'node-pty', 'koffi'],
    banner: { js: "import { createRequire as __r } from 'node:module'; globalThis.require ??= __r(import.meta.url); const require = globalThis.require;" },
  });
  return { ...await import(pathToFileURL(outfile)), name, proves: { app: fs.existsSync(path.join(src, 'remote/parting.ts')), proxy: fs.readFileSync(path.join(proxy, 'src/server.ts'), 'utf8').includes('beweis') } };
}
// Was außerhalb des Bündels bleibt, liegt bei der Werkbank
const modules = (root) => fs.symlinkSync(path.join(root, 'werkbank/node_modules'), path.join(work, 'node_modules'), 'junction');
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(what, ok, ms = 20_000) { for (const end = Date.now() + ms; !ok(); await wait(10)) if (Date.now() > end) throw new Error('Nicht eingetreten: ' + what); }
let serial = 0;
const folder = () => { const d = path.join(work, String(serial++)); fs.mkdirSync(d); return d; };
const pages = folder(); fs.writeFileSync(path.join(pages, 'koppeln.html'), '<!doctype html><title>Koppeln</title>');
const port = () => new Promise((ok) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => ok(p)); }); });
const ALL = { projects: 'alle', ids: [], level: 'arbeiten' };

class Pc {
  constructor(v, name, url) {
    const dir = folder(), none = () => {}, st = v.blank();
    // Vorgabe ist ein toter Proxy auf diesem Rechner: Nichts hier wählt je einen echten an
    fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify({ proxy: url }));
    const api = { state: () => st, onState: () => none, onTermInfo: () => none, onTermExit: () => none, call: async () => undefined, attach: () => none, file: async () => undefined, receive: async () => '', folders: async () => ({ dir: '', parent: '', dirs: [] }), viewerGone: none };
    this.hub = new v.Hub({ dir, cache: path.join(dir, 'cache'), version: '1', deviceName: name, api, encrypt: (t) => Buffer.from(t).toString('base64'), decrypt: (b) => Buffer.from(b, 'base64').toString(), on: { change: none, termData: none, termInfo: none, termExit: none, termSize: none, toast: none, recorded: none } });
    this.v = v;
  }
  peer(o) { return this.hub.state().peers.find((p) => p.id === o.hub.state().deviceId); }
}
/** Was b über a zeigt: getrennt, zweifelt oder der Status */
const shown = (b, a) => { const p = b.peer(a); return p?.saidRemoved && p.status !== 'getrennt' ? 'zweifelt' : p?.status; };
async function pair(a, b, url) {
  assert.deepEqual(await a.hub.setup({ proxy: url }), { ok: true });
  const inv = await a.hub.invite(ALL); assert.ok(inv.ok, JSON.stringify({ ...inv, link: undefined }));
  assert.deepEqual(await b.hub.join(inv.link, ALL), { ok: true });
  await until('Ziffern', () => a.hub.state().pairing?.code && a.hub.state().pairing.code === b.hub.state().pairing?.code);
  a.hub.confirm(true); b.hub.confirm(true);
  await until('verbunden', () => a.peer(b)?.status === 'verbunden' && b.peer(a)?.status === 'verbunden');
}
const serve = (v, dir, p) => v.startProxy({ ...v.config({ PORT: String(p), DATEN_ORDNER: dir }, pages), log: () => {} });
/** a trennt, während b weg ist; between läuft, bevor b wiederkommt */
async function part(a, b, between) {
  b.hub.enable(false); await until('b weg', () => a.peer(b)?.status === 'offline');
  a.hub.remove(b.hub.state().deviceId); assert.equal(a.hub.state().peers.length, 0, 'hier wirkt es sofort');
  await wait(300); await between?.();
  b.hub.enable(true); await until('b weiß es', () => ['getrennt', 'zweifelt'].includes(shown(b, a)));
  await wait(300); return shown(b, a);
}

modules(now);
const V = { alt: await load(old, 'alt'), neu: await load(now, 'neu') }, both = ['alt', 'neu'];
assert.deepEqual([V.alt.proves, V.neu.proves], [{ app: false, proxy: false }, { app: true, proxy: true }], 'alt kennt keine Beweise, neu schon');
let bad = 0;
const check = async (name, f) => { const t = Date.now(); try { console.log('OK    ', name, await f(), `${((Date.now() - t) / 1000).toFixed(1)} s`); } catch (e) { bad++; console.log('FEHLT ', name, e.message.split('\n')[0]); } };
for (const x of both) for (const p of both) for (const y of both) await check(`${x} trennt, Proxy ${p}, ${y} erfährt es:`, async () => {
  const at = await port(), proxy = await serve(V[p], folder(), at), url = `http://127.0.0.1:${at}`, a = new Pc(V[x], 'Büro', url), b = new Pc(V[y], 'Laptop', url);
  try {
    const want = y === 'alt' || (x === 'neu' && p === 'neu') ? 'getrennt' : 'zweifelt';
    await pair(a, b, url); assert.equal(await part(a, b), want, 'solange b weg ist');
    await pair(a, b, url);
    a.hub.remove(b.hub.state().deviceId); await until('b weiß es', () => shown(b, a) === want || shown(b, a) === 'getrennt');
    // Umgekehrt räumt b auf und lädt selbst ein
    b.hub.remove(a.hub.state().deviceId); await pair(b, a, url);
    return want;
  } finally { a.hub.close(); b.hub.close(); await proxy.close(); }
});
for (const [first, then] of [['alt', 'neu'], ['neu', 'alt']]) await check(`Proxy wird ${then}, während eine Trennung wartet:`, async () => {
  const at = await port(), dir = folder(), url = `http://127.0.0.1:${at}`, a = new Pc(V.neu, 'Büro', url), b = new Pc(V.neu, 'Laptop', url), c = new Pc(V.alt, 'Alt', url);
  let proxy = await serve(V[first], dir, at);
  try {
    await pair(a, b, url); await pair(a, c, url); c.hub.enable(false); await until('c weg', () => a.peer(c)?.status === 'offline');
    a.hub.remove(c.hub.state().deviceId);
    // Drei Sekunden lang sagt es a nach jedem Anmelden noch einmal, samt Beweis. Danach hat es nur noch der Proxy
    const was = await part(a, b, async () => { await wait(3600); await proxy.close(); proxy = await serve(V[then], dir, at); });
    assert.equal(was, 'zweifelt', 'der Beweis ist unterwegs verloren, die Trennung nicht');
    c.hub.enable(true); await until('c weiß es', () => shown(c, a) === 'getrennt');
    await pair(a, b, url);
    return was;
  } finally { a.hub.close(); b.hub.close(); c.hub.close(); await proxy.close(); }
});
fs.unlinkSync(path.join(work, 'node_modules')); await fs.promises.rm(work, { recursive: true, force: true, maxRetries: 5 }); // erst die Verknüpfung auf die echten node_modules, und nie mit rmSync: In Electron leerte es unter Windows, was dahinter liegt
console.log(bad ? `${bad} Mischungen fehlerhaft` : 'alle Mischungen gehen');
process.exit(bad ? 1 : 0);
