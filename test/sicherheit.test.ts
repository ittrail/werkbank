/** Angriffe auf die Verbindungen der App, die mit wenig Aufwand viel Schaden anrichten würden. Jeder Test hier hat einmal einen gelungenen Angriff gezeigt. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test as run } from 'node:test';

// ws ist CommonJS und holt sich node-Module mit require; das gebündelte ES-Modul hat keins. Deshalb erst setzen, dann laden.
(globalThis as any).require ??= createRequire(import.meta.url);
const { WebSocketServer } = await import('ws');
const { createRelay } = await import('../src/remote/relay-client');
const { createIdentity, idFromBytes } = await import('../src/remote/identity');
const { Hub } = await import('../src/remote/hub');

const test = (name: string, f: () => Promise<void>): unknown => run(name, { timeout: 40_000 }, f);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => unknown, ms = 10_000): Promise<void> { for (const end = Date.now() + ms; !(await ok()); await wait(5)) if (Date.now() > end) assert.fail('Nicht eingetreten: ' + what); }
const cleanup: (() => unknown)[] = [];
after(async () => { for (const f of cleanup.reverse()) await f(); });
const folder = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-sicher-')); cleanup.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d; };
const ids = (n: number): string[] => Array.from({ length: n }, () => idFromBytes(randomBytes(32)));

/* ---------------------------------------------------------------- App */

test('Ein boshafter Proxy lässt es endlos klingeln: Die App hebt nur begrenzt oft ab', async () => {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' }), friend = ids(1)[0], CALLS = 1500; let lines = 0, now = 0, most = 0;
  cleanup.push(() => { for (const c of server.clients) c.terminate(); server.close(); });
  server.on('connection', (ws, req) => {
    ws.on('error', () => {});
    if (req.url !== '/geraet') { lines++; most = Math.max(most, ++now); ws.on('close', () => now--); return ws.send('los'); }
    ws.send(JSON.stringify({ t: 'frage', v: 1, nonce: randomBytes(32).toString('base64url') }));
    ws.on('message', (d) => {
      const m = JSON.parse(String(d)); if (m.t === 'anmeldung') ws.send(JSON.stringify({ t: 'willkommen' }));
      let n = 0; const ring = (): void => { for (let i = 0; i < 50 && n < CALLS; i++, n++) ws.send(JSON.stringify({ t: 'anruf', id: friend, key: randomBytes(32).toString('base64url') })); if (n < CALLS) setTimeout(ring, 60); };
      if (m.t === 'erlaubt') ring();
    });
  });
  await until('Port', () => server.address());
  const relay = createRelay(`http://127.0.0.1:${(server.address() as { port: number }).port}`, createIdentity(), { status() {}, line() {}, presence() {}, removed: () => true });
  cleanup.push(() => relay.close());
  relay.allow([friend]); await until('es klingelt', () => lines > 100); await wait(3500);
  assert.ok(most <= 600, `${most} Leitungen zugleich`);
});

const peer = () => { const x = createIdentity(); return { id: x.id, cert: x.cert, theirName: 'Alt', name: '', color: '', proxy: 'https://proxy.example', since: 1, lastSeen: 1, share: { projects: 'alle', ids: [], level: 'arbeiten' }, projects: [] }; };
function hub(dir: string) {
  const toasts: unknown[] = [], h = new Hub({ dir, cache: path.join(dir, 'cache'), version: '1', deviceName: 'PC', api: {} as any, encrypt: (t) => t, decrypt: (t) => t, on: { change() {}, termData() {}, termInfo() {}, termExit() {}, termSize() {}, recorded() {}, toast: (_k, m) => { toasts.push(m); } } });
  cleanup.push(() => h.close());
  return { h, toasts };
}
/** So oft scheitert das Umbenennen von remote.json, wie wenn ein Virenscanner sie gerade festhält */
async function locked(times: number, f: () => Promise<void>): Promise<void> {
  const real = fs.renameSync; let left = times;
  fs.renameSync = (a, b) => { if (String(b).endsWith('remote.json') && left-- > 0) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' }); real(a, b); };
  try { await f(); } finally { fs.renameSync = real; }
}

test('Trennen bleibt getrennt, auch wenn die Datei gerade festgehalten wird: Nach dem Neustart ist niemand wieder drin', async () => {
  const dir = folder(), file = path.join(dir, 'remote.json'), [a, b] = [peer(), peer()], left = (): string[] => JSON.parse(fs.readFileSync(file, 'utf8')).peers.map((p: { id: string }) => p.id);
  fs.writeFileSync(file, JSON.stringify({ enabled: false, deviceName: '', proxy: 'https://proxy.example', identity: null, peers: [a, b] }));
  await locked(2, async () => { const { h } = hub(dir); assert.equal(h.state().peers.length, 2); h.remove(a.id); assert.deepEqual(h.state().peers.map((p) => p.id), [b.id]); await until('gespeichert', () => left().length === 1); assert.deepEqual(left(), [b.id]); });
  // Und wenn Werkbank gleich danach beendet wird
  await locked(3, async () => { const { h } = hub(dir); h.remove(b.id); h.close(); assert.deepEqual(left(), []); });
  assert.equal(hub(dir).h.state().peers.length, 0);
});

test('Lässt sich gar nicht speichern, erfährt es der Mensch', async () => {
  const dir = folder(), a = peer(); fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify({ enabled: false, deviceName: '', proxy: 'https://proxy.example', identity: null, peers: [a] }));
  await locked(40, async () => {
    const { h, toasts } = hub(dir), told: boolean[] = []; h.disk.onTrouble = (t) => { told.push(t); };
    // Wer trennt, bekommt es als Antwort; getrennt ist trotzdem
    assert.throws(() => h.remove(a.id), (e: any) => e.msg.k === 'main.notSaved'); assert.equal(h.state().peers.length, 0); await until('Meldung', () => told.length); assert.deepEqual([told, toasts], [[true], []]);
    h.close();
  });
});
