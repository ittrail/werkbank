/** Zugfahrt: Tippen in ein Terminal drüben, während das Netz zwei Minuten lang alle paar Sekunden weg ist. Mit gestellter Uhr, sie dauert hier Sekunden. */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import net, { type AddressInfo } from 'node:net';
import { test as run } from 'node:test';
import type { TermInfo } from '../src/shared/api';
import type { ShareRule, State } from '../src/shared/types';
import type { Unsent } from '../src/remote/client';
import type { HostApi, TermSink } from '../src/remote/types';
import { line, type Pair } from './leitung';

(globalThis as any).require ??= createRequire(import.meta.url);
const { PeerClient } = await import('../src/remote/client');
const { Host } = await import('../src/remote/host');
const { createIdentity } = await import('../src/remote/identity');
const { createRelay } = await import('../src/remote/relay-client');
const { blank } = await import('../src/remote/sync');
const { secureClient, secureServer } = await import('../src/remote/tunnel');
const { RelayError } = await import('../src/remote/types');

const test = (name: string, f: () => Promise<void>): unknown => run(name, { timeout: 120_000 }, async () => { try { await f(); } finally { for (const c of cleanup.splice(0)) c(); go(); } });
/** Auch nach einem roten Lauf, sonst endet der Prozess nie */
const cleanup: (() => unknown)[] = [];
const real = setTimeout, rest = (ms: number): Promise<void> => new Promise((r) => real(r, ms));
/** Alle Uhren stehen, bis tick sie weiterstellt. Eigene, weil die von node:test in Node 22 einen fremden Wecker vergisst, sobald sich ein Intervall in seinem eigenen Aufruf löscht */
class Alarm { constructor(readonly f: (...a: unknown[]) => void, readonly a: unknown[], public at: number, readonly every?: number) {} ref(): this { return this; } unref(): this { return this; } hasRef(): boolean { return true; } }
const G = globalThis as any, genuine = { setTimeout, setInterval, clearTimeout, clearInterval, now: Date.now, high: performance.now };
let clock = 0, alarms = new Set<Alarm>();
function stop(): void {
  clock = 1_800_000_000_000; alarms = new Set();
  const add = (f: Alarm['f'], ms = 0, repeat: boolean, a: unknown[]): Alarm => { const x = new Alarm(f, a, clock + Math.max(1, ms), repeat ? Math.max(1, ms) : undefined); alarms.add(x); return x; };
  G.setTimeout = (f: Alarm['f'], ms?: number, ...a: unknown[]) => add(f, ms, false, a); G.setInterval = (f: Alarm['f'], ms?: number, ...a: unknown[]) => add(f, ms, true, a);
  G.clearTimeout = G.clearInterval = (x: unknown) => { if (x instanceof Alarm) alarms.delete(x); else genuine.clearTimeout(x as NodeJS.Timeout); };
  Date.now = () => clock; performance.now = () => clock - 1_799_999_000_000;
}
function go(): void { const { now, high, ...rest } = genuine; Object.assign(G, rest); Date.now = now; performance.now = high; }
function tick(ms: number): void {
  for (const end = clock + ms; ;) {
    let x: Alarm | undefined;
    for (const y of alarms) if (y.at <= end && (!x || y.at < x.at)) x = y;
    if (!x) { clock = end; return; }
    clock = Math.max(clock, x.at);
    if (x.every) x.at += x.every; else alarms.delete(x);
    x.f(...x.a);
  }
}
/** Lässt alles zu Ende laufen, was ohne Uhr läuft */
const settle = async (n: number): Promise<void> => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
/** Zufall mit Saat: Jede Fahrt ist wiederholbar */
const dice = (seed: number) => (n: number): number => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor((seed / 2147483648) * n); };

const ALL: ShareRule = { projects: 'alle', ids: [], level: 'arbeiten' };
class Pc implements HostApi {
  st: State = { ...blank(), projects: [{ id: 'p', name: 'p', root: 'C:\\p', dirs: [], hue: 1, mark: 'P', pinned: false, hidden: false, lastActivity: 1 }] };
  typed: string[] = [];
  state(): State { return this.st; } onState() { return () => {}; } onTermInfo() { return () => {}; } onTermExit() { return () => {}; }
  async call(_v: string, method: string, args: readonly unknown[]): Promise<unknown> {
    if (method === 'terms') return [{ id: 't', kind: 'shell', sessionId: '', projectId: 'p', name: 't', icon: '', exited: false } satisfies TermInfo];
    if (method === 'write') this.typed.push(String(args[1]));
    return undefined;
  }
  attach(_v: string, _id: string, _s: TermSink) { return () => {}; }
  async file() { return undefined; } async receive() { return ''; } async folders() { return { dir: '', parent: '', dirs: [] }; } viewerGone(): void {}
}

/** Alle 2 bis 8 Sekunden ein Loch von 2 bis 8 Sekunden, und dabei tippt jemand ohne Pause. silent = Es verschluckt alles, ohne dass es jemand merkt */
async function ride(seed: number, silent: boolean, watching: boolean): Promise<{ typed: number; lost: number; refused: number; holes: number }> {
  stop();
  const d = dice(seed), A = createIdentity(), B = createIdentity(), pc = new Pc(), told: Unsent[] = [], open = new Set<{ q: Pair; mute: boolean; done: boolean }>();
  const host = new Host({ api: pc, version: '1', name: () => 'Büro', rule: () => ALL, change: () => {} });
  let up = true, holes = 0, relayed = true;
  const client = new PeerClient({
    name: () => 'Büro', change() {}, hello() {}, term() {}, exit() {}, refused: () => assert.fail('abgewiesen'), forgotten() {}, unsent: (l) => told.push(...l), relayed: () => relayed,
    dial: async () => {
      // Merkt das Gerät nichts vom Loch, bleibt die Anwahl liegen, bis der Proxy wieder antwortet oder als tot gilt
      for (const from = Date.now(); silent && !up;) { if (Date.now() - from > 5000) throw new RelayError('proxyWeg'); await new Promise((r) => setTimeout(r, 250)); }
      if (!relayed) throw new RelayError('proxyWeg');
      const l = { q: undefined as unknown as Pair, mute: false, done: false }; l.q = line((c) => (l.mute ? Buffer.alloc(0) : c)); open.add(l);
      secureServer(l.q.b, B, () => true).then((s) => host.serve(s), () => {});
      const s = await secureClient(l.q.a, A, B.id);
      l.done = true;
      return s;
    },
  });
  cleanup.push(() => { client.close(); host.close(); });
  const step = async (ms: number): Promise<void> => { for (let t = 0; t < ms; t += 50) { tick(50); await settle(12); } };
  client.online(true);
  for (let i = 0; !client.connected; i++) { assert.ok(i < 100, 'nicht verbunden'); await step(50); }
  if (watching) client.attach('t', { data() {}, size() {}, end() {}, away() {}, fresh() {} });
  await step(3000);
  const sent: string[] = [];
  let turn = Date.now() + 3000;
  for (const end = Date.now() + 120_000; Date.now() < end;) {
    await step(50 + d(8) * 50);
    const text = `${sent.length};`;
    sent.push(text); client.write('t', text);
    if (Date.now() < turn) continue;
    turn = Date.now() + 2000 + d(6000);
    up = !up;
    if (!up) { holes++; for (const l of open) { if (silent && l.done) l.mute = true; else { l.q.a.destroy(); l.q.b.destroy(); } } open.clear(); if (!silent) { relayed = false; client.online(false); } }
    // Bis die Verbindung zum Proxy wieder steht, vergeht etwa eine Sekunde
    else if (!silent) setTimeout(() => { if (up) { relayed = true; client.online(true); } }, 300 + d(700));
  }
  up = relayed = true; client.online(true);
  await step(30_000);
  const at = pc.typed.map((x) => sent.indexOf(x));
  assert.ok(at.every((n, i) => n >= 0 && (i === 0 || n > at[i - 1])), 'doppelt oder vertauscht: ' + pc.typed.join(' '));
  // Nie still: Was nicht ankam, wurde mit seinem Text gemeldet. Gemeldet und doch angekommen darf nur sein, was beim Abriss unterwegs war
  const said = new Set(told.flatMap((u) => { assert.equal(u.chars, u.text.length); return u.text.split(/(?<=;)/); })), came = new Set(pc.typed);
  for (const x of sent) assert.ok(came.has(x) || said.has(x), `${x} verschwand still`);
  for (const u of told) if (!u.maybe) for (const x of u.text.split(/(?<=;)/)) assert.ok(!came.has(x), `${x} abgelehnt und doch angekommen`);
  const count = (maybe: boolean): number => told.filter((u) => u.maybe === maybe).reduce((n, u) => n + u.text.split(';').length - 1, 0);
  const out = { typed: sent.length, lost: count(true), refused: count(false), holes };
  console.log(`Saat ${seed}, ${silent ? 'still' : 'hörbar'}, ${watching ? 'Terminal offen' : 'ohne Terminal'}: ${holes} Löcher, ${out.typed} Eingaben, ${out.lost} verloren, ${out.refused} abgelehnt`);
  for (const c of cleanup.splice(0)) c();
  go();
  return out;
}

test('Zug im Tunnel: Bei vielen kurzen Abrissen kommt jede Eingabe an, einmal und der Reihe nach', async () => {
  let bad = 0;
  for (let seed = 1; seed <= 6; seed++) for (const watching of [true, false]) { const t = await ride(seed, false, watching); assert.ok(t.holes >= 10); bad += t.lost + t.refused; }
  assert.equal(bad, 0, 'Eingaben gingen nicht hinaus');
});
test('Zug im Tunnel, und niemand sagt dem Gerät, dass die Leitung tot ist: Was verloren geht, wird gemeldet', async () => {
  let all = 0, bad = 0;
  for (let seed = 1; seed <= 6; seed++) { const t = await ride(seed, true, true); all += t.typed; bad += t.lost + t.refused; }
  console.log(`${bad} von ${all} Eingaben kamen nicht sicher an, jede wurde gemeldet`);
  assert.ok(bad * 5 < all, `${bad} von ${all}`);
});

test('Der Proxy ist kurz weg: Solange jemand wartet, kommt der nächste Versuch bald, sonst wächst der Abstand', async () => {
  const { WebSocketServer } = await import('ws');
  for (const wanted of [true, false]) {
    stop();
    const calls: number[] = [], server = net.createServer((c) => c.destroy()), ws = new WebSocketServer({ noServer: true });
    // Einmal anmelden, dann ist er weg: Ohne eine Anmeldung vorher gäbe es nichts, woran sich die Eile messen ließe
    const first = (await import('node:http')).createServer().on('upgrade', (q, s, h) => ws.handleUpgrade(q, s, h, (c) => { c.on('message', () => c.send('{"t":"willkommen"}')); c.send(JSON.stringify({ t: 'frage', v: 1, nonce: 'n'.repeat(43) })); }));
    await new Promise<void>((r) => first.listen(0, '127.0.0.1', () => r()));
    const { port } = first.address() as AddressInfo, dial = net.connect;
    // Gezählt wird beim Wählen: Angenommen wird erst ein paar gestellte Zehntel später, je nachdem, wie viel der Rechner sonst zu tun hat
    Object.assign(net, { connect: (...a: Parameters<typeof dial>) => { calls.push(Date.now()); return dial(...a); } });
    cleanup.push(() => { Object.assign(net, { connect: dial }); relay.close(); first.close(); first.closeAllConnections(); server.close(); ws.close(); });
    const relay = createRelay(`http://127.0.0.1:${port}`, createIdentity(), { status() {}, line() {}, presence() {}, removed: () => true, wanted: () => wanted });
    for (let i = 0; relay.status !== 'verbunden'; i++) { assert.ok(i < 2000, 'nicht angemeldet'); await rest(2); }
    await new Promise<void>((r) => { first.close(() => server.listen(port, '127.0.0.1', () => r())); for (const c of ws.clients) c.terminate(); first.closeAllConnections(); });
    const from = Date.now(); calls.length = 0;
    while (Date.now() < from + 100_000) { tick(100); await rest(2); }
    const gaps = calls.slice(1).map((t, i) => t - calls[i]), most = Math.max(...gaps), least = Math.min(...gaps);
    console.log(`${wanted ? 'jemand wartet' : 'niemand wartet'}: ${calls.length} Versuche in 100 s, Abstand ${least} bis ${most} ms`);
    if (wanted) { assert.ok(calls.length > 60 && calls.length < 220, `${calls.length} Versuche`); assert.ok(most < 4000 && least >= 400, `${least} bis ${most}`); } else assert.ok(calls.length < 15 && most > 15_000, `${calls.length} Versuche, höchstens ${most}`);
    for (const c of cleanup.splice(0)) c();
    go();
  }
});
