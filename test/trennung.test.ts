/** Trennen über einen Proxy, dem man nicht traut: Nur wer gekoppelt ist, kann trennen, und niemand sonst, auch nicht der Proxy mit alten oder fremden Beweisen. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, test as run } from 'node:test';
import type { ShareRule, State } from '../src/shared/types';
import type { HubOptions } from '../src/remote/hub';
import type { HostApi, Identity, Secure } from '../src/remote/types';

// ws ist CommonJS und holt sich node-Module mit require; das gebündelte ES-Modul hat keins. Deshalb erst setzen, dann laden.
(globalThis as any).require ??= createRequire(import.meta.url);
createRequire(import.meta.url)('../test/speicher.cjs');
const { default: WebSocket, WebSocketServer } = await import('ws');
const { config } = await import('@proxy/config');
const { startProxy } = await import('@proxy/server');
const { Hub } = await import('../src/remote/hub');
const { PeerClient } = await import('../src/remote/client');
const { createIdentity } = await import('../src/remote/identity');
const { provePart, provesPart } = await import('../src/remote/parting');
const { blank } = await import('../src/remote/sync');

const test = (name: string, f: () => Promise<void> | void): unknown => run(name, { timeout: 90_000 }, f);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => unknown, ms = 20_000): Promise<void> { for (const end = Date.now() + ms; !(await ok()); await wait(5)) if (Date.now() > end) assert.fail('Nicht eingetreten: ' + what); }
const cleanup: (() => unknown)[] = [];
after(async () => { for (const f of cleanup.reverse()) await f(); });
const folder = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-trennung-')); cleanup.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d; };
const ALL: ShareRule = { projects: 'alle', ids: [], level: 'arbeiten' }, PAGES = folder();
fs.writeFileSync(path.join(PAGES, 'koppeln.html'), '<!doctype html><title>Koppeln</title>');

type Say = Record<string, any>;
/** Ein Proxy in fremder Hand: Er reicht alles an einen echten weiter und kann jede Nachricht der Steuerverbindungen lesen, ändern, verschlucken und erfinden */
class Liar {
  url = ''; heard: Say[] = [];
  up = (m: Say): Say | undefined => m; down = (m: Say, _to: string): Say | undefined => m;
  private lines = new Map<string, InstanceType<typeof WebSocket>>();
  static async start(o: { pickup?: number } = {}): Promise<Liar> {
    const l = new Liar(), proxy = await startProxy({ ...config({ PORT: '0', DATEN_ORDNER: folder() }, PAGES), log: () => {}, ...o }), server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
    await new Promise((r) => server.once('listening', r));
    l.url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    cleanup.push(async () => { for (const c of server.clients) c.terminate(); server.close(); await proxy.close(); });
    server.on('connection', (c, req) => {
      const u = new WebSocket(`ws://127.0.0.1:${proxy.port}${req.url}`, { headers: { host: req.headers.host! } }), control = req.url === '/geraet', early: (() => void)[] = []; let id = '';
      const pass = (to: typeof c, d: Buffer, binary: boolean, change: (m: Say) => Say | undefined): void => {
        if (!control) return to.send(d, { binary });
        const m = change(JSON.parse(String(d)));
        if (m) to.send(JSON.stringify(m));
      };
      c.on('message', (d: Buffer, b) => { const go = (): void => pass(u, d, b, (m) => { if (m.t === 'anmeldung') l.lines.set(id = m.id, c); l.heard.push({ von: id, ...m }); return l.up(m); }); if (u.readyState === u.OPEN) go(); else early.push(go); });
      u.on('open', () => { for (const go of early) go(); }).on('message', (d: Buffer, b) => { if (c.readyState === c.OPEN) pass(c, d, b, (m) => l.down(m, id)); });
      const bye = (to: typeof c) => (code: number): void => { if (code === 1000 || code >= 4000) to.close(code); else to.terminate(); };
      c.on('close', bye(u)).on('error', () => {}); u.on('close', bye(c)).on('error', () => c.terminate());
    });
    return l;
  }
  say(id: string, m: Say): void { this.lines.get(id)!.send(JSON.stringify(m)); }
  cut(id: string): void { this.lines.get(id)!.terminate(); }
  receipts(id: string): number { return this.heard.filter((m) => m.von === id && m.t === 'quittung').length; }
  /** Was dieses Gerät zuletzt über seine Trennungen schrieb */
  proofs(id: string): Record<string, string> { return this.heard.findLast((m) => m.von === id && m.getrennt)?.getrennt ?? {}; }
}

/** Eine Werkbank ohne eigene Projekte */
class Pc implements HostApi {
  st: State = blank(); toasts: string[] = []; hub!: InstanceType<typeof Hub>; clock = 0;
  constructor(readonly name: string, readonly dir = folder()) { fs.writeFileSync(this.path, JSON.stringify({ proxy: 'http://127.0.0.1:9' })); this.make(); cleanup.push(() => this.hub.close()); }
  get path(): string { return path.join(this.dir, 'remote.json'); }
  get saved(): any { this.hub.flush(); return JSON.parse(fs.readFileSync(this.path, 'utf8')); }
  get key(): Identity { const i = this.saved.identity; return { ...i, key: Buffer.from(i.key, 'base64').toString() }; }
  make(o: Partial<HubOptions> = {}): void {
    this.hub = new Hub({
      dir: this.dir, cache: path.join(this.dir, 'cache'), version: '1', deviceName: this.name, api: this, encrypt: (t) => Buffer.from(t).toString('base64'), decrypt: (b) => Buffer.from(b, 'base64').toString(), now: () => Date.now() + this.clock, times: { first: 40, max: 400 },
      on: { change() {}, termData() {}, termInfo() {}, termExit() {}, termSize() {}, toast: (_k, m) => { this.toasts.push(typeof m === 'string' ? m : m.k); }, recorded() {} }, ...o,
    });
  }
  /** Beendet, ändert die gespeicherten Kopplungen und startet neu */
  edit(f: (peer: any) => void): void { this.hub.close(); const s = this.saved; s.peers.forEach(f); fs.writeFileSync(this.path, JSON.stringify(s)); this.make(); this.hub.start(); }
  get id(): string { return this.hub.state().deviceId; }
  peer(o: Pc) { return this.hub.state().peers.find((p) => p.id === o.id); }
  state() { return this.st; } onState() { return () => {}; } onTermInfo() { return () => {}; } onTermExit() { return () => {}; }
  async call() { return undefined; } attach() { return () => {}; } async file() { return undefined; } async receive() { return ''; } async folders() { return { dir: '', parent: '', dirs: [] }; } viewerGone() {}
}
async function pair(a: Pc, b: Pc, url: string): Promise<void> {
  assert.deepEqual(await a.hub.setup({ proxy: url }), { ok: true });
  const inv = await a.hub.invite(ALL); assert.ok(inv.ok, JSON.stringify(inv));
  assert.deepEqual(await b.hub.join(inv.link, ALL), { ok: true });
  await until('Ziffern', () => a.hub.state().pairing?.code && a.hub.state().pairing?.code === b.hub.state().pairing?.code);
  a.hub.confirm(true); b.hub.confirm(true); await joined(a, b);
}
const joined = (a: Pc, b: Pc): Promise<void> => until('beide verbunden', () => a.peer(b)?.status === 'verbunden' && b.peer(a)?.status === 'verbunden');
const doubts = (b: Pc, a: Pc): boolean => !!b.peer(a)?.saidRemoved && b.peer(a)!.status !== 'getrennt';

test('Ein Beweis gilt nur für diese beiden, in dieser Richtung und für diese Kopplung', () => {
  const [A, B, C] = [createIdentity(), createIdentity(), createIdentity()], old = { id: A.id, since: 1000 }, now = { ...old, pairing: 'zwei' }, good = provePart(A, { id: B.id, pairing: 'zwei', at: 5000 });
  assert.ok(good.length <= 300 && provesPart(good, now, B.id));
  assert.ok(provesPart(provePart(A, { id: B.id, pairing: 'zwei', at: 1 }), now, B.id), 'mit Nummer zählt die Uhr nicht');
  for (const [why, proof, from] of [
    ['erfunden', good.replace(/[^.]+$/, 'A'.repeat(86)), now], ['fremder Schlüssel', provePart(C, { id: B.id, pairing: 'zwei', at: 5000 }), now], ['vertauscht', provePart(B, { id: A.id, pairing: 'zwei', at: 5000 }), now],
    ['für einen anderen', provePart(A, { id: C.id, pairing: 'zwei', at: 5000 }), now], ['alte Kopplung', provePart(A, { id: B.id, pairing: 'eins', at: 5000 }), now], ['Zeitpunkt geändert', good.replace(/^5000/, '5001'), now],
    ['Nummer weggelassen', good.replace('.zwei.', '..'), now], ['ohne Nummer, zu alt', provePart(A, { id: B.id, pairing: '', at: 1000 }), now], ['ohne Nummer, zu alt, beide', provePart(A, { id: B.id, pairing: '', at: 999 }), old],
    ['nichts', undefined, now], ['leer', '', now], ['Unsinn', '1.2.3.4', now], ['zu viele Teile', good + '.x', now], ['zu wenige', good.split('.').slice(0, 3).join('.'), now], ['Zeitpunkt', good.replace(/^5000/, '5e3'), now],
  ] as const) assert.equal(provesPart(proof, from, B.id), false, why);
  for (const [a, b] of [['', 'zwei'], ['zwei', undefined], ['', undefined]] as const) assert.ok(provesPart(provePart(A, { id: B.id, pairing: a, at: 1001 }), { ...old, pairing: b }, B.id), 'fehlt eine Nummer, entscheidet der Zeitpunkt');
});

test('Erfundene, vertauschte, fremde und alte Trennungen heben nichts auf, und danach geht es von selbst weiter', async () => {
  const l = await Liar.start(), a = new Pc('Büro'), b = new Pc('Laptop'), c = new Pc('Tablet');
  // Eine echte alte Trennung: a hat schon einmal getrennt, b hat es quittiert, und beide haben neu gekoppelt
  await pair(a, b, l.url); a.hub.remove(b.id);
  await until('b weiß es', () => b.peer(a)?.status === 'getrennt');
  const past = l.proofs(a.id)[b.id]; assert.ok(past); assert.deepEqual(b.toasts, ['remote.statusRemoved']);
  await pair(a, b, l.url); await pair(a, c, l.url); await pair(b, c, l.url);
  const rec = b.saved.peers[0], A = a.key, B = b.key, C = c.key, at = Date.now() + 1000, own = { pairing: rec.pairing, at }, spki = (p: string, of: string): string => p.replace(/^([^.]*\.[^.]*)\.[^.]+/, (_, x) => `${x}.${of.split('.')[2]}`);
  assert.ok(rec.pairing && a.saved.peers.find((p: any) => p.id === b.id).pairing === rec.pairing, 'beide merken sich dieselbe Nummer');
  const lies: Record<string, string | undefined> = {
    'ohne Beweis': undefined, erfunden: spki(provePart(C, { id: b.id, ...own }), past), vertauscht: provePart(B, { id: a.id, ...own }), 'vertauscht, mit dem Schlüssel von a': spki(provePart(B, { id: a.id, ...own }), past),
    'fremd: a trennt c': provePart(A, { id: c.id, ...own }), 'fremd: c trennt b': provePart(C, { id: b.id, ...own }), alt: past, 'alt, mit neuer Nummer': past.replace(/\.[^.]*\./, `.${rec.pairing}.`), 'alt, ohne Nummer': provePart(A, { id: b.id, pairing: '', at: rec.since }),
  };
  const attack = async (): Promise<void> => {
    const before = l.receipts(b.id);
    for (const [why, beweis] of Object.entries(lies)) {
      l.say(b.id, { t: 'getrennt', id: a.id, beweis }); await wait(60);
      assert.notEqual(b.peer(a)?.status, 'getrennt', why); assert.equal(b.saved.peers[0].removedByThem, undefined, why);
    }
    assert.deepEqual([l.receipts(b.id), b.toasts.length], [before, 1], 'nichts davon ist quittiert oder gemeldet');
  };
  await attack();
  assert.deepEqual([b.peer(a)!.status, b.peer(a)!.saidRemoved], ['verbunden', undefined], 'eine Leitung, die steht, glaubt es nicht');
  a.hub.enable(false); await until('weg', () => b.peer(a)!.status === 'offline');
  await attack(); assert.ok(doubts(b, a));
  a.hub.enable(true); await joined(a, b); assert.equal(b.peer(a)!.saidRemoved, undefined);
  // Und die echte wirkt, auch wenn b gerade weg ist und sie nur vom Proxy erfahren kann
  b.hub.enable(false); await until('weg', () => a.peer(b)!.status === 'offline');
  const before = l.receipts(b.id);
  a.hub.remove(b.id); await until('beim Proxy', () => l.proofs(a.id)[b.id] !== past); b.hub.enable(true);
  await until('b weiß es', () => b.peer(a)?.status === 'getrennt'); await until('quittiert', () => l.receipts(b.id) === before + 1);
});

test('Ohne Beweis (alte App oder alter Proxy): Die Verbindung bleibt eingetragen, sagt es nach jedem Start wieder und lässt sich trennen oder neu koppeln', async () => {
  const l = await Liar.start(), a = new Pc('Büro'), b = new Pc('Laptop');
  await pair(a, b, l.url);
  l.up = ({ getrennt, ...m }) => m;
  a.hub.remove(b.id); await until('b zweifelt', () => doubts(b, a)); assert.deepEqual([l.receipts(b.id), b.toasts], [0, []]);
  b.hub.close(); b.make(); b.hub.start(); await until('nach dem Neustart wieder', () => doubts(b, a));
  await pair(a, b, l.url); assert.deepEqual([a.hub.state().peers.length, b.hub.state().peers.length, b.peer(a)!.saidRemoved], [1, 1, undefined]);
  a.hub.remove(b.id); await until('b zweifelt', () => doubts(b, a));
  b.hub.remove(a.id); assert.deepEqual(b.hub.state().peers, []);
});

test('Behauptet der Proxy es nur, solange a weg ist, kommt die Verbindung von selbst wieder, auch über eine neue Anmeldung', async () => {
  const l = await Liar.start(), a = new Pc('Büro'), b = new Pc('Laptop');
  await pair(a, b, l.url); a.hub.enable(false); await until('weg', () => b.peer(a)!.status === 'offline');
  l.say(b.id, { t: 'getrennt', id: a.id }); await until('b zweifelt', () => doubts(b, a));
  l.cut(b.id); await until('neue Anmeldung ohne die Behauptung', () => !b.peer(a)!.saidRemoved);
  a.hub.enable(true); await joined(a, b);
});

test('Falsche Uhr: mit Nummer egal, ohne Nummer bleibt die Verbindung im Zweifel stehen', async () => {
  const l = await Liar.start(), a = new Pc('Büro'), b = new Pc('Laptop'); a.clock = -86_400_000;
  await pair(a, b, l.url); a.hub.remove(b.id); await until('b weiß es', () => b.peer(a)?.status === 'getrennt');
  // Kopplungen einer älteren Werkbank kennen keine Nummer
  for (const [clock, ok] of [[-86_400_000, () => doubts(b, a)], [0, () => b.peer(a)?.status === 'getrennt']] as const) {
    a.clock = 0; await pair(a, b, l.url);
    for (const pc of [a, b]) pc.edit((p) => { delete p.pairing; });
    await joined(a, b); a.clock = clock; a.hub.remove(b.id); await until(`Uhr ${clock}`, ok);
    await wait(200); assert.ok(ok()); b.hub.remove(a.id);
  }
});

test('Hebt nur niemand ab, weil der Proxy eine tote Verbindung noch für lebendig hält, kommt der nächste Versuch bald', async () => {
  const l = await Liar.start({ pickup: 400 }), a = new Pc('Büro'), b = new Pc('Laptop');
  await pair(a, b, l.url);
  let lost = 0; l.down = (m, to) => { if (to !== a.id || m.t !== 'anruf') return m; lost++; return undefined; };
  b.hub.wakeUp(); await until('Anrufe gehen verloren', () => lost >= 2);
  // Dass a wieder erreichbar ist, erfährt b vom Proxy nicht: Für ihn war a nie weg
  l.down = (m) => m; await joined(a, b);
});

test('Der Proxy kann mit „weg“ und „da“ im Wechsel keine Anwahlen erzwingen', async () => {
  let dials = 0;
  const c = new PeerClient({ dial: async (): Promise<Secure> => { dials++; throw new Error('geht nicht'); }, name: () => 'Fern', change() {}, hello() {}, term() {}, exit() {}, refused() {}, forgotten() {} });
  cleanup.push(() => c.close());
  c.online(true); assert.equal(dials, 1, 'wer kommt, wird sofort angewählt');
  for (const end = Date.now() + 4000; Date.now() < end; await wait(10)) { c.online(false); c.online(true); }
  assert.ok(dials >= 4 && dials <= 7, `${dials} Anwahlen in 4 s`);
  const n = dials; c.kick(); assert.equal(dials, n + 1, 'nach dem Aufwachen sofort');
});
