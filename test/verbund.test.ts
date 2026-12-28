/** Zwei und mehr Werkbanken ohne Fenster, verbunden über den echten Proxy. Davor sitzt ein Weiterleiter, der die Leitung kappen, sperren und drosseln kann. */
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import fs from 'node:fs';
import http from 'node:http';
import http2 from 'node:http2';
import { createRequire } from 'node:module';
import net, { type AddressInfo, type Socket } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import tls from 'node:tls';
import { Readable } from 'node:stream';
import { after, test as run } from 'node:test';
import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';
import type { TermExit, TermInfo } from '../src/shared/api';
import type { Asset, Meeting, Project, RunningApp, Session, ShareRule, State } from '../src/shared/types';
import type { HubOptions } from '../src/remote/hub';
import type { HostApi, HostFile, TermSink } from '../src/remote/types';

// ws ist CommonJS und holt sich node-Module mit require; das gebündelte ES-Modul hat keins. Deshalb erst setzen, dann laden.
(globalThis as any).require ??= createRequire(import.meta.url);
// Bremst auch ohne --require: Ein Fehler im Rückstau belegt sonst in Sekunden den ganzen PC, und ein Zeitlimit greift nicht, wenn Node im nativen Teil festhängt
createRequire(import.meta.url)('../test/speicher.cjs');
const { default: WebSocket, WebSocketServer } = await import('ws');
const { config } = await import('@proxy/config');
const { startProxy } = await import('@proxy/server');
const { Hub } = await import('../src/remote/hub');
const { Host } = await import('../src/remote/host');
const { PeerClient } = await import('../src/remote/client');
const { createIdentity } = await import('../src/remote/identity');
const { secureClient, secureServer } = await import('../src/remote/tunnel');
const { readLink, runJoiner, writeLink } = await import('../src/remote/pairing');
const { createRelay } = await import('../src/remote/relay-client');
const { DEFAULT_PROXY, PUBLIC_CODE, accessFor } = await import('../src/remote/types');
const { blank } = await import('../src/remote/sync');
const { safeName } = await import('../src/remote/routes');
const { peerKey, withPeer, bare } = await import('../src/shared/peer');
const { line } = await import('./leitung');

const test = (name: string, f: () => Promise<void>): unknown => run(name, { timeout: 90_000 }, f);
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => unknown, ms = 20_000): Promise<void> { for (const end = Date.now() + ms; !(await ok()); await wait(5)) if (Date.now() > end) assert.fail('Nicht eingetreten: ' + what); }
const cleanup: (() => unknown)[] = [];
after(async () => { for (const f of cleanup.reverse()) await f(); });
const folder = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-verbund-')); cleanup.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d; };
const PAGES = folder();
fs.writeFileSync(path.join(PAGES, 'koppeln.html'), '<!doctype html><title>Koppeln</title>');
const sha = (b: Buffer): string => createHash('sha256').update(b).digest('hex');
const ALL: ShareRule = { projects: 'alle', ids: [], level: 'arbeiten' }, LOOK: ShareRule = { ...ALL, level: 'lesen' }, NOTHING: ShareRule = { projects: 'keine', ids: [], level: 'lesen' };
const only = (...ids: string[]): ShareRule => ({ projects: 'auswahl', ids, level: 'arbeiten' });

/* ---------------------------------------------------------------- Netz */

const connect = (url: string): net.Socket => net.connect(Number(new URL(url).port), '127.0.0.1');
interface Road { url: string; /** Was der Proxy ins Protokoll schreibt */ log: string[]; count: number; /** Byte je Sekunde und Richtung, 0 = ungebremst */ rate: number; closed: boolean; cut(): void }
async function road(ZUGANGSCODE = ''): Promise<Road> {
  const log: string[] = [], proxy = await startProxy({ ...config({ PORT: '0', DATEN_ORDNER: folder(), ZUGANGSCODE }, PAGES), log: (x) => { log.push(x); } }), socks = new Set<net.Socket>();
  const r: Road = { url: '', log, count: 0, rate: 0, closed: false, cut: () => { for (const s of socks) s.destroy(); } };
  const flow = (from: net.Socket, to: net.Socket): void => {
    let at = 0;
    from.on('data', (d) => {
      const go = (): void => { if (to.destroyed) return; if (!to.write(d)) { from.pause(); to.once('drain', () => from.resume()); } };
      if (!r.rate) return go();
      from.pause(); at = Math.max(at, performance.now()) + d.length / r.rate * 1000;
      setTimeout(() => { from.resume(); go(); }, at - performance.now()).unref(); // eine gekappte langsame Leitung darf den Testlauf nicht offen halten
    });
    from.on('error', () => {}).once('close', () => { socks.delete(from); to.destroy(); }).once('end', () => to.end());
  };
  const srv = net.createServer({ allowHalfOpen: true }, (c) => {
    r.count++;
    if (r.closed) return void c.destroy();
    const up = net.connect(proxy.port, '127.0.0.1');
    for (const s of [c, up]) { s.setNoDelay(true); socks.add(s); }
    flow(c, up); flow(up, c);
  }).listen(0, '127.0.0.1');
  await new Promise((ok) => srv.once('listening', ok));
  r.url = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`;
  cleanup.push(async () => { srv.close(); r.cut(); await proxy.close(); });
  return r;
}

/* ---------------------------------------------------------------- Ein PC */

interface Pty { info: TermInfo; text: string; sinks: Set<TermSink>; size: [number, number]; typed: string }
const project = (id: string, o: Partial<Project> = {}): Project => ({ id: `c:\\projects\\${id}`, name: id, root: `C:\\Projects\\${id}`, dirs: [], hue: 1, mark: id.slice(0, 2).toUpperCase(), pinned: false, hidden: false, lastActivity: 1000, ...o });
const session = (id: string, projectId: string, o: Partial<Session> = {}): Session => ({ id, projectId: `c:\\projects\\${projectId}`, cwd: `C:\\Projects\\${projectId}`, title: id, icon: '✳', lastPrompt: '', lastActivity: 1000, createdAt: 1, keep: false, ...o });

/** Eingestellter Proxy, solange ein Test nichts anderes sagt: hier, und dort hört niemand zu. Mit der Vorgabe der App klopfte jeder Testlauf beim echten Proxy an. */
const NOWHERE = 'http://127.0.0.1:9';
/** Der Hauptprozess, wie ihn die Gegenstellen sehen, und eine Oberfläche, die nur mitschreibt */
class Pc implements HostApi {
  st: State = blank();
  ptys = new Map<string, Pty>();
  calls: { viewer: string; method: string; args: any[] }[] = [];
  gone: string[] = [];
  files = new Map<string, { type: string; data: Buffer; /** statt data: so groß, erst beim Lesen erzeugt */ endless?: number }>();
  /** Wie viel von „endless“ schon jemand haben wollte */
  made = 0;
  got: { project: string; name: string; size: number; hash: string; meeting?: string }[] = [];
  seen = { data: new Map<string, string>(), raw: '', exits: [] as TermExit[], infos: [] as TermInfo[], sizes: [] as { ptyId: string; cols: number; rows: number; mine: boolean; by: string }[], toasts: [] as string[], told: [] as string[], recorded: [] as string[][], changes: 0 };
  private states = new Set<() => void>(); private infos = new Set<(t: TermInfo) => void>(); private exits = new Set<(e: TermExit) => void>();
  hub!: InstanceType<typeof Hub>;
  recording = false;
  constructor(readonly name: string, readonly dir = folder()) {
    fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify({ proxy: NOWHERE }));
    this.make(); assert.equal(this.hub.state().proxy, NOWHERE); cleanup.push(() => this.hub.close());
  }

  make(o: Partial<HubOptions> = {}): void {
    const s = this.seen;
    this.hub = new Hub({
      dir: this.dir, cache: path.join(this.dir, 'cache'), version: '1.1.0', deviceName: this.name, api: this,
      encrypt: (t) => 'v1:' + Buffer.from(t).toString('base64').split('').reverse().join(''), decrypt: (b) => Buffer.from(b.slice(3).split('').reverse().join(''), 'base64').toString(),
      recording: () => this.recording, times: { first: 40, max: 400 },
      on: {
        change: () => { s.changes++; }, termData: (id, d) => { s.raw += d; const was = d === '\x1bc' ? '' : (s.data.get(id) ?? '') + d; s.data.set(id, was); },
        termInfo: (t) => s.infos.push(t), termExit: (e) => s.exits.push(e), termSize: (e) => s.sizes.push(e),
        toast: (_k, m) => { s.toasts.push(typeof m === 'string' ? m : m.k); s.told.push(JSON.stringify(m)); }, recorded: (...a) => s.recorded.push(a),
      }, ...o,
    });
  }
  set(p: Partial<State>): void { this.st = { ...this.st, ...p }; for (const f of this.states) f(); }
  get mix(): State { return this.hub.mix(this.st); }
  get id(): string { return this.hub.state().deviceId; }
  /** So nennt die andere Seite etwas von hier */
  far(id: string): string { return withPeer(peerKey(this.id), id); }
  peer(other: Pc) { return this.hub.state().peers.find((p) => p.id === other.id); }

  term(id: string, projectId: string, sessionId = ''): Pty {
    const t: Pty = { info: { id, kind: sessionId ? 'claude' : 'shell', sessionId, projectId: `c:\\projects\\${projectId}`, name: id, icon: '', exited: false }, text: '', sinks: new Set(), size: [80, 24], typed: '' };
    this.ptys.set(id, t);
    for (const f of this.infos) f(t.info);
    return t;
  }
  print(id: string, d: string): void { const t = this.ptys.get(id)!; t.text += d; for (const s of t.sinks) s.data(d); }
  exit(id: string, code: number): void { const t = this.ptys.get(id)!; t.info = { ...t.info, exited: true }; for (const s of t.sinks) s.end(code); for (const f of this.exits) f({ ptyId: id, sessionId: t.info.sessionId, code, early: false }); }
  asset(id: string, projectId: string, name: string, data: Buffer, type = 'application/octet-stream', kind: Asset['kind'] = 'other'): Asset {
    this.files.set(id, { type, data });
    const a: Asset = { id, projectId: `c:\\projects\\${projectId}`, name, path: `C:\\Projects\\${projectId}\\${name}`, kind, by: 'claude', at: 1, size: data.length };
    this.set({ assets: [...this.st.assets, a] });
    return a;
  }

  state(): State { return this.st; }
  onState(f: () => void) { this.states.add(f); return () => { this.states.delete(f); }; }
  onTermInfo(f: (t: TermInfo) => void) { this.infos.add(f); return () => { this.infos.delete(f); }; }
  onTermExit(f: (e: TermExit) => void) { this.exits.add(f); return () => { this.exits.delete(f); }; }
  async call(viewer: string, method: string, args: any[]): Promise<unknown> {
    if (method === 'terms') return [...this.ptys.values()].map((t) => t.info);
    this.calls.push({ viewer, method, args });
    const t = this.ptys.get(args[0]);
    switch (method) {
      case 'write': if (t) t.typed += args[1]; return undefined;
      case 'resize': if (t) { t.size = [args[1], args[2]]; for (const s of t.sinks) s.size(args[1], args[2]); } return undefined;
      case 'openSession': { const s = this.st.sessions.find((x) => x.id === args[0].sessionId)!; this.term('neu-' + s.id, s.projectId.split('\\').pop()!, s.id); return { ok: true, ptyId: 'neu-' + s.id }; }
      case 'newSession': return { ok: false, error: { k: 'main.folderGone', p: { dir: args[0].cwd } } };
      case 'park': return args[0].length;
      case 'search': return [{ sessionId: this.st.sessions[0]?.id ?? '', text: `${args[0]} auf ${this.name}`, at: this.name.length }];
      case 'history': return { turns: [{ role: 'du', text: 'Frage', at: 5 }], before: 0 };
      case 'createProject': return args[0].root.toLowerCase();
      case 'assetFile': return this.st.assets.find((a) => a.id === args[0])!.path;
      case 'sitePassword': return 'geheim';
      default: return undefined;
    }
  }
  attach(_viewer: string, ptyId: string, sink: TermSink): () => void {
    const t = this.ptys.get(ptyId)!;
    sink.size(...t.size); if (this.fresh) sink.live?.(); if (t.text) sink.data(t.text);
    t.sinks.add(sink);
    return () => { t.sinks.delete(sink); };
  }
  async file(_kind: string, id: string, rel?: string): Promise<HostFile | undefined> {
    const f = this.files.get(rel ? `${id}/${rel}` : id);
    if (f?.endless) return { type: f.type, size: f.endless, stream: () => endless(f.endless!, (n) => { this.made += n; }) };
    return f && { type: f.type, size: f.data.length, stream: (a = 0, b = f.data.length - 1) => { const d = f.data.subarray(a, b + 1); let i = 0; return new Readable({ read() { this.push(i < d.length ? d.subarray(i, i += 65536) : null); } }); } };
  }
  /** Wer sich jetzt anhängt, ist der Erste und kommt gleich nach dem Start */
  fresh = false;
  /** Legt ab wie ein Linux-Rechner */
  posix = false;
  async receive(projectId: string, name: string, body: NodeJS.ReadableStream, meeting?: string): Promise<string> {
    const h = createHash('sha256'); let size = 0;
    for await (const d of body) { h.update(d as Buffer); size += (d as Buffer).length; }
    this.got.push({ project: projectId, name, size, hash: h.digest('hex'), meeting });
    if (this.posix) return ['/srv/Werkbank', ...(meeting ? ['Meetings', meeting] : ['Assets']), name].join('/');
    return `C:\\Werkbank\\${meeting ? `Meetings\\${meeting}\\` : 'Assets\\'}${name.replace(/\//g, '\\')}`;
  }
  async folders(dir: string) { return { dir, parent: '', dirs: dir ? [`${dir}Neu`] : ['C:\\', 'D:\\'] }; }
  viewerGone(v: string): void { this.gone.push(v); }
}

const ZERO = Buffer.alloc(65536);
const endless = (size: number, made: (n: number) => void): Readable => { let left = size; return new Readable({ read() { const n = Math.min(left, ZERO.length); left -= n; made(n); this.push(n ? ZERO.subarray(0, n) : null); } }); };
/** Koppelt zwei PCs so, wie es zwei Menschen täten */
async function pair(a: Pc, b: Pc, url: string, fromA = ALL, fromB = ALL): Promise<void> {
  assert.deepEqual(await a.hub.setup({ proxy: url }), { ok: true });
  const inv = await a.hub.invite(fromA);
  assert.ok(inv.ok, JSON.stringify(inv));
  assert.deepEqual(await b.hub.join(inv.link, fromB), { ok: true });
  await until('Ziffern', () => a.hub.state().pairing?.code && b.hub.state().pairing?.code);
  assert.equal(a.hub.state().pairing!.code, b.hub.state().pairing!.code);
  a.hub.confirm(true); b.hub.confirm(true);
  await ready(a, b);
}
const ready = (a: Pc, b: Pc): Promise<void> => until('beide verbunden', () => a.peer(b)?.status === 'verbunden' && b.peer(a)?.status === 'verbunden');
/** Zwei PCs: a mit den Projekten eins und zwei, b mit drei */
async function two(fromA = ALL, fromB = ALL): Promise<{ a: Pc; b: Pc; net: Road }> {
  const net = await road(), a = new Pc('Büro'), b = new Pc('Laptop');
  a.set({ projects: [project('eins'), project('zwei')], sessions: [session('s1', 'eins'), session('s2', 'zwei')] });
  b.set({ projects: [project('drei')], sessions: [session('s3', 'drei')] });
  await pair(a, b, net.url, fromA, fromB);
  return { a, b, net };
}
/** Eine App ohne eigene Projekte, nur mit dem, was im Protokoll steht: Sie benutzt andere und hebt selbst nie ab. calls zählt, wie oft es trotzdem klingelt. */
class Phone {
  readonly me = createIdentity(); calls = 0;
  private pc = ''; private session?: http2.ClientHttp2Session;
  private relay: ReturnType<typeof createRelay>;
  constructor(url: string) {
    this.relay = createRelay(url, this.me, { status() {}, presence() {}, removed: () => true, line: (l) => { this.calls++; l.stream.destroy(); } }, { first: 40, max: 400 });
    cleanup.push(() => { this.hangUp(); this.relay.close(); });
  }
  at(pc: Pc) { return pc.hub.state().peers.find((p) => p.id === this.me.id); }
  async pair(pc: Pc, share: ShareRule): Promise<void> {
    await until('Handy am Proxy', () => this.relay.status === 'verbunden');
    const inv = await pc.hub.invite(share); assert.ok(inv.ok);
    const i = readLink(inv.link, this.me.id), sec = await secureClient((await this.relay.dialInvite(i.inviteId)).stream, this.me, i.peerId); let code = '';
    const done = runJoiner(sec, this.me, 'Handy', i, { code: (c) => { code = c; }, confirmed: async () => true });
    await until('Ziffern', () => code && pc.hub.state().pairing?.code === code);
    pc.hub.confirm(true); await done;
    this.relay.allow([this.pc = i.peerId]);
  }
  /** Neue Leitung und die Vorstellung darauf */
  async hello(headers: http2.OutgoingHttpHeaders): Promise<any> {
    this.hangUp();
    let stream: import('node:stream').Duplex | undefined;
    await until('Leitung', async () => (stream = (await this.relay.dial(this.pc).catch(() => undefined))?.stream));
    const sec = await secureClient(stream!, this.me, this.pc);
    this.session = http2.connect('https://werkbank', { createConnection: () => sec.socket }).on('error', () => {});
    return (await this.ask('GET', '/hallo', headers)).body;
  }
  ask(method: string, url: string, headers: http2.OutgoingHttpHeaders = {}, body?: string): Promise<{ status: number; body: any }> {
    return new Promise((ok, no) => {
      const r = this.session!.request({ ':method': method, ':path': url, ...headers }); let status = 0, text = '';
      r.on('response', (h) => { status = h[':status']!; }).on('data', (d) => { text += d; }).on('end', () => ok({ status, body: JSON.parse(text) })).on('error', no).end(body);
    });
  }
  watch(ptyId: string): void { this.session!.request({ ':path': `/terminal/${ptyId}` }).on('error', () => {}).resume(); }
  hangUp(): void { this.session?.destroy(); this.session = undefined; }
}
const CLIENT = { 'x-protokoll': '1', 'x-rolle': 'client' };
const saved = (pc: Pc): any => { pc.hub.flush(); return JSON.parse(fs.readFileSync(path.join(pc.dir, 'remote.json'), 'utf8')); };
const local = (): never => assert.fail('darf nicht hier laufen');
const at = (id: string): string => `c:\\projects\\${id}`;

/* ---------------------------------------------------------------- Tests */

test('Kopplung: Link, Ziffern, gemeinsamer Stand, und was dabei schiefgehen kann', async () => {
  const { a, b, net } = await two(only(at('eins')), LOOK);
  await until('Projekte', () => a.mix.projects.length === 3 && b.mix.projects.length === 2);
  const drei = a.mix.projects.find((p) => p.name === 'drei')!, eins = b.mix.projects.find((p) => p.name === 'eins')!;
  assert.deepEqual([drei.id, drei.peer, drei.level, drei.offline], [b.far(at('drei')), b.id, 'lesen', undefined]);
  assert.deepEqual([eins.id, eins.level], [a.far(at('eins')), 'arbeiten']);
  assert.deepEqual(b.mix.sessions.map((s) => s.id).sort(), [a.far('s1'), 's3'].sort(), 'die Sitzung aus „zwei“ bleibt drüben');
  assert.deepEqual([a.peer(b)!.name, a.peer(b)!.granted, b.peer(a)!.granted], ['Laptop', { projects: 'alle', level: 'lesen', limits: true }, { projects: 'auswahl', level: 'arbeiten', limits: false }]);
  assert.equal(a.hub.state().pairing, null);

  // Änderungen kommen als Unterschied an, unveränderte Einträge bleiben dieselben Objekte
  const s3 = b.st.sessions[0];
  b.set({ sessions: [{ ...session('s4', 'drei'), title: 'Neu', lastActivity: 5000 }, s3] });
  const before = a.mix.sessions.find((s) => s.id === b.far('s3'));
  await until('s4', () => a.mix.sessions[0]?.title === 'Neu');
  assert.equal(a.mix.sessions.find((s) => s.id === b.far('s3')), before);

  const error = async (p: Promise<{ ok: boolean; error?: any }>): Promise<string> => { const r = await p; assert.equal(r.ok, false); return r.error.k; };
  const inv = await a.hub.invite(ALL);
  assert.ok(inv.ok);
  assert.equal(await error(a.hub.join(inv.link, ALL)), 'remote.errLinkOwn');
  assert.equal(await error(b.hub.join(inv.link, ALL)), 'remote.errAlready');
  assert.equal(await error(b.hub.join(inv.link.slice(0, -9), ALL)), 'remote.errLinkBroken');
  // Ein Dritter: erst sagt ein Mensch nein, dann ist der Link verbraucht
  const c = new Pc('Tablet');
  assert.ok((await c.hub.join(inv.link, NOTHING)).ok);
  await until('Ziffern bei a', () => a.hub.state().pairing?.code);
  a.hub.confirm(false);
  await until('abgelehnt', () => !c.hub.state().pairing && !a.hub.state().pairing);
  assert.ok(c.seen.toasts.includes('remote.errPairDiffers'), String(c.seen.toasts));
  assert.deepEqual([a.hub.state().peers.length, c.hub.state().peers.length], [1, 0]);
  assert.equal(await error(c.hub.join(inv.link, NOTHING)), 'remote.errLinkExpired');
  // Zurückgezogen, und Proxy nicht erreichbar
  const inv2 = await a.hub.invite(ALL); a.hub.cancelPairing();
  assert.ok(inv2.ok); assert.equal(await error(c.hub.join(inv2.link, ALL)), 'remote.errLinkExpired');
  net.closed = true; net.cut();
  assert.match(await error(c.hub.join(inv2.link, ALL)), /^remote\.(relayUnreachable|errProxyDown)$/);
});

test('Aufrufe laufen in beide Richtungen, und nur, was erlaubt ist', async () => {
  const { a, b } = await two(ALL, LOOK);
  const call = (pc: Pc, method: string, ...args: unknown[]) => pc.hub.call(method, args, local);
  assert.deepEqual(await call(b, 'openSession', { sessionId: a.far('s1'), cols: 100, rows: 30 }), { ok: true, ptyId: a.far('neu-s1') });
  // „viewing“ reist auf einer eigenen Leitung und darf jederzeit dazwischenkommen
  assert.deepEqual(a.calls.findLast((c) => c.method !== 'viewing'), { viewer: b.id, method: 'openSession', args: [{ sessionId: 's1', cols: 100, rows: 30 }] });
  assert.deepEqual(await call(b, 'newSession', { projectId: a.far(at('eins')), cwd: 'C:\\Projects\\eins', cols: 80, rows: 24 }), { ok: false, error: { k: 'main.folderGone', p: { dir: 'C:\\Projects\\eins' } } });
  assert.deepEqual(await call(a, 'history', b.far('s3')), { turns: [{ role: 'du', text: 'Frage', at: 5 }], before: 0 });
  await until('neues Terminal gemeldet', () => b.seen.infos.some((t) => t.id === a.far('neu-s1') && t.sessionId === a.far('s1')));

  // Verteilt: jeder PC bekommt nur seine eigenen Kennungen
  assert.equal(await b.hub.call('park', [[a.far('s1'), 's3', a.far('s2')]], (ids) => { assert.deepEqual(ids, ['s3']); return ids.length; }), 3);
  const hits = await b.hub.call('search', ['Pumpe'], () => [{ sessionId: 's3', text: 'hier', at: 1 }]) as { sessionId: string }[];
  assert.deepEqual(hits.map((h) => h.sessionId), [a.far('s1'), 's3']);
  assert.deepEqual((await b.hub.call('terms', [], () => []) as TermInfo[]).map((t) => t.id), [a.far('neu-s1')]);

  // Ansichtssache bleibt hier, der Name reist
  await call(b, 'updateProject', a.far(at('eins')), { name: 'Eins neu', pinned: true, hue: 7 });
  assert.deepEqual(a.calls.findLast((c) => c.method !== 'viewing')!.args, [at('eins'), { name: 'Eins neu' }]);
  await until('angeheftet', () => { const p = b.mix.projects.find((x) => x.id === a.far(at('eins')))!; return p.pinned && p.hue === 7; });

  assert.equal(await call(b, 'createProject', { name: 'Vier', root: a.far('C:\\Projects\\Vier') }), a.far('c:\\projects\\vier'));
  assert.deepEqual(await call(b, 'folders', { peerId: a.id }, ''), { dir: '', parent: '', dirs: ['C:\\', 'D:\\'] });

  // a darf bei b nur ansehen: Schon hier ist Schluss, und drüben kommt nichts an
  const n = b.calls.length;
  await call(a, 'setKeep', b.far('s3'), true);
  assert.deepEqual([b.calls.length, a.seen.toasts.at(-1)], [n, 'remote.errRight']);
  assert.equal(await call(a, 'sitePassword', b.far('x')), '');
  // Auch ein verändertes Programm kommt nicht weiter: am Hub vorbei direkt gefragt
  const raw = (a.hub as any).fars.get(peerKey(b.id)).client;
  await assert.rejects(raw.call('setKeep', ['s3', true]), (e: any) => e.msg.k === 'remote.errRight');
  await assert.rejects(raw.call('saveSettings', [{}]), (e: any) => e.msg.k === 'remote.errRefused' || e.msg.k === 'remote.errRight');
  await assert.rejects(raw.call('history', ['gibt-es-nicht']), (e: any) => e.msg.k === 'remote.errRefused');
  assert.equal(b.calls.length, n);
  assert.deepEqual(await b.hub.call('moveSession', [a.far('s1'), at('drei')], local), undefined);
  assert.equal(b.seen.toasts.at(-1), 'remote.errMixed');
  assert.equal(b.hub.isFar('setKeep', ['s3', true]), false);
});

test('Terminal: Inhalt, Tippen in Reihenfolge, Größe, Ende', async () => {
  const { a, b } = await two();
  const t = a.term('t1', 'eins', 's1'), id = a.far('t1');
  a.print('t1', 'Bisheriges\r\n');
  void b.hub.call('viewing', [[id], a.far('s1')], () => {});
  await until('Inhalt', () => b.seen.data.get(id) === 'Bisheriges\r\n');
  await until('a sieht den Zuschauer', () => a.peer(b)!.watching === 1);
  await until('Blick', () => JSON.stringify(a.calls.findLast((c) => c.method === 'viewing')?.args) === '[["t1"],"s1"]');
  void b.hub.call('resize', [id, 120, 40], local);
  let want = '';
  for (let i = 0; i < 2000; i++) { const k = `${i},`; want += k; void b.hub.call('write', [id, k], local); }
  await until('alles getippt', () => t.typed.length >= want.length);
  assert.equal(t.typed, want);
  assert.deepEqual(t.size, [120, 40]);
  await until('Größe zurück', () => b.seen.sizes.some((s) => s.cols === 120 && s.mine && s.by === 'Büro'));
  for (const s of t.sinks) s.size(90, 20);
  await until('fremde Größe', () => b.seen.sizes.some((s) => s.cols === 90 && !s.mine));

  // Viel Ausgabe: alles kommt an, in Reihenfolge
  for (let i = 0; i < 3000; i++) { a.print('t1', `Zeile ${i} ${'x'.repeat(400)}\r\n`); if (i % 300 === 0) await wait(1); }
  await until('alles da', () => b.seen.data.get(id)!.length === t.text.length);
  assert.equal(b.seen.data.get(id), t.text);

  // Weg und gleich wieder her: macht weiter, ohne den Inhalt noch einmal zu schicken
  void b.hub.call('viewing', [[], ''], () => {});
  await until('niemand sieht zu', () => a.peer(b)!.watching === 0);
  a.print('t1', 'inzwischen\r\n');
  const raw = b.seen.raw.length;
  void b.hub.call('viewing', [[id], ''], () => {});
  await until('Rest', () => b.seen.data.get(id) === t.text);
  assert.ok(b.seen.raw.length - raw < 100, `${b.seen.raw.length - raw} Zeichen statt nur der neuen`);
  // Die Oberfläche lädt neu und braucht alles
  b.seen.data.delete(id);
  assert.equal(await b.hub.call('replay', [id], local), '');
  await until('alles noch einmal', () => b.seen.data.get(id) === t.text);

  a.print('t1', 'letztes Wort'); a.exit('t1', 3);
  await until('Ende', () => b.seen.exits.length);
  assert.deepEqual(b.seen.exits, [{ ptyId: id, sessionId: a.far('s1'), code: 3, early: false }]);
  assert.ok(b.seen.data.get(id)!.endsWith('letztes Wort'));
  await wait(1700);
  assert.equal(b.seen.exits.length, 1, 'nur einmal gemeldet');
});

test('Größe eines Terminals: Was bei „nur ansehen“ oder ohne Leitung nicht hinausging, kommt nach', async () => {
  const { a, b, net } = await two(LOOK), t = a.term('t1', 'eins', 's1'), id = a.far('t1'); a.print('t1', 'da');
  await until('Projekte', () => b.mix.projects.length === 3); void b.hub.call('viewing', [[id], ''], () => {}); await until('Inhalt', () => b.seen.data.get(id) === 'da');
  void b.hub.call('resize', [id, 120, 40], local); await wait(300); assert.deepEqual(t.size, [80, 24]);
  a.hub.update(b.id, { share: ALL }); await until('nach dem Hochstufen', () => t.size.join() === '120,40');
  net.closed = true; net.cut(); await until('offline', () => b.peer(a)!.status === 'offline', 30_000); void b.hub.call('resize', [id, 101, 33], local); assert.deepEqual(t.size, [120, 40]);
  net.closed = false; await until('nach dem Abriss', () => t.size.join() === '101,33', 30_000);
  // Nachgereicht wird einmal: Zieht danach jemand anderer, gilt dessen Größe
  const n = a.calls.filter((c) => c.method === 'resize').length; a.hub.update(b.id, { share: LOOK }); await until('nur ansehen', () => b.peer(a)!.granted?.level === 'lesen'); a.hub.update(b.id, { share: ALL }); await until('wieder arbeiten', () => b.peer(a)!.granted?.level === 'arbeiten');
  await wait(300); assert.equal(a.calls.filter((c) => c.method === 'resize').length, n);
});

test('Eine geänderte Freigabe wirkt sofort auf alles, was offen ist', async () => {
  const { a, b } = await two();
  const t1 = a.term('t1', 'eins', 's1'), t2 = a.term('t2', 'zwei', 's2');
  const web = http.createServer((_q, r) => r.end('da')).listen(0, '127.0.0.1');
  await new Promise((r) => web.once('listening', r)); cleanup.push(() => web.close());
  const port = (web.address() as AddressInfo).port;
  a.asset('groß', 'zwei', 'film.mp4', randomBytes(30e6));
  a.set({ apps: [{ id: 'app', projectId: at('zwei'), port, url: `http://localhost:${port}/`, title: '', process: 'node', pid: 1 } satisfies RunningApp] });
  await until('App', () => b.mix.apps.length);
  void b.hub.call('viewing', [[a.far('t1'), a.far('t2')], ''], () => {});
  await until('beide offen', () => a.peer(b)!.watching === 2);
  const url = await b.hub.localUrl(a.far(at('zwei')), `http://localhost:${port}/x`), film = await b.hub.fileOf('asset', a.far('groß'));
  assert.equal(await (await fetch(url)).text(), 'da');
  const ws = net.connect(Number(new URL(url).port), '127.0.0.1'), shut = new Promise((r) => ws.once('close', r)); ws.on('error', () => {});
  await wait(100);
  const torn = new Promise((r) => film.body.once('error', r)); // noch nichts davon gelesen

  a.hub.update(b.id, { share: only(at('eins')) });
  await until('t2 zu', () => a.peer(b)!.watching === 1 && t2.sinks.size === 0);
  film.body.resume(); await torn; await shut;
  await until('Projekt weg', () => !b.mix.projects.some((p) => p.name === 'zwei') && !b.mix.assets.length && !b.mix.apps.length);
  assert.equal(await b.hub.localUrl(a.far(at('zwei')), `http://localhost:${port}/x`), '');
  await assert.rejects(b.hub.fileOf('asset', a.far('groß')));
  await until('Ende gemeldet', () => b.seen.exits.some((e) => e.ptyId === a.far('t2')));
  a.print('t1', 'geht weiter');
  await until('t1 lebt', () => b.seen.data.get(a.far('t1'))?.endsWith('geht weiter'));

  // Vom Arbeiten zum Ansehen: zusehen ja, tippen nein, auch nicht im selben Augenblick
  void b.hub.call('write', [a.far('t1'), 'ja'], local);
  await until('getippt', () => t1.typed === 'ja');
  a.hub.update(b.id, { share: { ...only(at('eins')), level: 'lesen' } });
  (b.hub as any).fars.get(peerKey(a.id)).client.input('write', ['t1', 'NEIN']);
  await until('Stufe bekannt', () => b.peer(a)!.granted?.level === 'lesen' && b.mix.projects.find((p) => p.name === 'eins')?.level === 'lesen');
  a.print('t1', '!');
  await until('sieht noch zu', () => b.seen.data.get(a.far('t1'))?.endsWith('!'));
  void b.hub.call('write', [a.far('t1'), 'NEIN'], local);
  await until('nicht still verworfen', () => b.seen.toasts.includes('remote.errTyped'));
  assert.equal(t1.typed, 'ja');
  a.hub.update(b.id, { share: NOTHING });
  await until('nichts mehr', () => b.mix.projects.length === 1 && a.peer(b)!.watching === 0);
});

/** So hält die Oberfläche ein Terminal: Beim Anlegen holt sie den Verlauf, hin sieht sie nur, solange der Tab vorne ist */
const hold = async (b: Pc, ...ids: string[]): Promise<void> => { for (const id of ids) await b.hub.call('replay', [id], local); };
const ends = (b: Pc, id: string): TermExit[] => b.seen.exits.filter((e) => e.ptyId === id);
/** Getipptes, das nirgends ankommt, wird gemeldet */
const unheard = async (b: Pc, id: string): Promise<void> => { b.seen.toasts.length = 0; void b.hub.call('write', [id, 'ins Leere'], local); await until('gemeldet', () => b.seen.toasts.includes('remote.errTypedGone')); };

test('Projekt entzogen und zurückgegeben: Terminals gehen weiter, auch im Hintergrund, und „beendet“ heißen sie erst, wenn sie es sind', async () => {
  const { a, b } = await two(), t = a.term('t2', 'zwei'), h = a.term('t3', 'zwei'), id = a.far('t2'), back = a.far('t3'), look = (...ids: string[]): void => void b.hub.call('viewing', [ids, ''], () => {});
  a.print('t2', 'vorher'); a.print('t3', 'dahinter'); await hold(b, id, back); look(id); await until('Inhalt', () => b.seen.data.get(id) === t.text);
  for (const share of [only(at('eins')), NOTHING]) {
    b.seen.exits.length = b.seen.infos.length = 0; t.typed = '';
    a.hub.update(b.id, { share }); await until('beide weg', () => ends(b, id).length && ends(b, back).length); assert.ok(b.seen.exits.every((e) => e.away), 'nicht zu Ende, nur nicht mehr freigegeben');
    await unheard(b, id); await unheard(b, back); await wait(700); a.print('t2', ' inzwischen');
    a.hub.update(b.id, { share: ALL }); await until('geht weiter', () => b.seen.data.get(id) === t.text); void b.hub.call('write', [id, 'ja'], local); await until('getippt', () => t.typed === 'ja');
    await until('auch im Hintergrund', () => b.seen.infos.some((x) => x.id === back && !x.exited)); void b.hub.call('write', [back, 'j'], local); await until('getippt', () => h.typed.endsWith('j'));
  }
  // Nur ansehen und zurück, und an der Quelle ganz aus und wieder ein: Dabei endet nichts
  b.seen.exits.length = 0; for (const share of [LOOK, ALL]) { a.hub.update(b.id, { share }); await until('Stufe', () => b.peer(a)!.granted?.level === share.level); a.print('t2', '.'); await until('sieht zu', () => b.seen.data.get(id) === t.text); }
  a.hub.enable(false); await until('aus', () => b.peer(a)!.status !== 'verbunden', 30_000); a.hub.enable(true); await ready(a, b);
  a.print('t2', '!'); await until('nach dem Einschalten', () => b.seen.data.get(id) === t.text); look(back); await until('das andere', () => b.seen.data.get(back) === h.text); assert.deepEqual(b.seen.exits, []);
  look(id); a.exit('t2', 3); await until('zu Ende', () => ends(b, id).length); await wait(1700); assert.deepEqual(b.seen.exits, [{ ptyId: id, sessionId: '', code: 3, early: false }]);
});

test('Quelle neu gestartet: Was dort nicht mehr läuft, ist auch in einem Tab im Hintergrund zu Ende, und Getipptes dorthin wird gemeldet', async () => {
  const { a, b, net } = await two(), ids = ['t1', 't2', 't3', 't4'].map((x) => { a.term(x, 'eins', x === 't3' ? '' : 's' + x); a.print(x, x); return a.far(x); }), [front, back, sh, still] = ids;
  await hold(b, ...ids); void b.hub.call('viewing', [[front], ''], () => {}); await until('Inhalt', () => b.seen.data.get(front) === 't1');
  // Ging es zu Ende, während die Leitung weg war, hat es niemand gesagt
  net.closed = true; net.cut(); await until('weg', () => a.peer(b)!.status !== 'verbunden' && b.peer(a)!.status !== 'verbunden', 30_000); a.exit('t4', 0); net.closed = false; await ready(a, b);
  await until('erfährt es', () => ends(b, still).length); assert.deepEqual(b.seen.exits, [{ ptyId: still, sessionId: a.far('st4'), code: 0, early: false }]); await unheard(b, still);
  a.hub.close(); a.ptys.clear(); a.make(); a.hub.start(); const t = a.term('neu', 'eins'); a.print('neu', 'neu');
  await until('alle zu Ende', () => [front, back, sh].every((x) => ends(b, x).length), 30_000); await ready(a, b); for (const id of [front, back, sh]) await unheard(b, id);
  void b.hub.call('viewing', [[a.far('neu')], ''], () => {}); await until('das neue', () => b.seen.data.get(a.far('neu')) === 'neu'); void b.hub.call('write', [a.far('neu'), 'x'], local); await until('getippt', () => t.typed === 'x');
  await wait(300); assert.deepEqual([front, back, sh, still].map((x) => ends(b, x).length), [1, 1, 1, 1], 'jedes einmal gemeldet');
});

test('Quelle neu gestartet, und sie kennt ihre Sitzungen noch nicht wieder: Der Verlauf, den die Ansicht von selbst holt, gibt keine Meldung, und Getipptes nennt die Sitzung beim Namen', async () => {
  const { a, b } = await two(), id = a.far('t1'), session = a.far('s1'), known = a.st.sessions, call = (method: string, ...args: unknown[]): unknown => b.hub.call(method, args, local);
  a.term('t1', 'eins', 's1'); a.set({ sessions: known.map((s) => (s.id === 's1' ? { ...s, title: 'Rechnung prüfen', ptyId: 't1' } : s)) }); await hold(b, id); await until('verknüpft', () => b.hub.mix(b.st).sessions.some((s) => s.ptyId === id));
  a.hub.close(); a.ptys.clear(); a.st = { ...a.st, sessions: [] }; a.make(); a.hub.start(); await until('zu Ende', () => ends(b, id).length, 30_000); await ready(a, b);
  b.seen.told.length = 0; assert.deepEqual(await call('history', session), { turns: [], before: 0 }); assert.deepEqual(b.seen.told, []);
  void b.hub.call('write', [id, 'ins Leere'], local); await until('gemeldet', () => b.seen.told.length); assert.match(b.seen.told[0], /errTypedGone.*Rechnung prüfen/);
  // Was jemand selbst angestoßen hat, sagt weiterhin, wenn es nicht ging
  b.seen.toasts.length = 0; await call('meetingProtocol', a.far('m1')); assert.deepEqual(b.seen.toasts, ['remote.errRefused']);
});

test('Getipptes an ein Terminal, das drüben im selben Augenblick zu Ende geht, verschwindet nicht still', async () => {
  const { a, b, net } = await two(), id = a.far('t1'), t = a.term('t1', 'eins'); a.print('t1', 'da'); await hold(b, id); void b.hub.call('viewing', [[id], ''], () => {}); await until('Inhalt', () => b.seen.data.get(id) === 'da');
  void b.hub.call('write', [id, 'gut'], local); await until('getippt', () => t.typed === 'gut'); await wait(300); assert.deepEqual(b.seen.toasts, []);
  a.ptys.delete('t1'); // hier weiß es noch niemand
  await unheard(b, id); b.seen.toasts.length = 0;
  // Was ein Terminal von selbst meldet, hat niemand getippt
  void b.hub.call('write', [id, '\x1b[I'], local); await wait(1500); assert.deepEqual(b.seen.toasts, []);
  net.cut(); await wait(300); await unheard(b, id);
});

test('Leitung reißt mitten im Betrieb: Terminals gehen weiter, nichts doppelt, nichts verloren', async () => {
  const { a, b, net } = await two();
  const t = a.term('t1', 'eins', 's1'), id = a.far('t1');
  a.print('t1', 'Anfang ' + 'a'.repeat(50_000));
  void b.hub.call('viewing', [[id], ''], () => {}); void b.hub.call('resize', [id, 100, 50], local);
  await until('offen', () => b.seen.data.get(id) === t.text);
  let typed = '', on = true;
  const busy = (async () => { for (let i = 0; on; i++) { a.print('t1', `[${i}]${'b'.repeat(i % 700)}`); const k = `${i};`; typed += k; void b.hub.call('write', [id, k], local); await wait(3); } })();
  const states = new Set<string>(), watch = setInterval(() => states.add(b.peer(a)!.status), 20);
  const t0 = performance.now();
  for (let i = 0; i < 4; i++) { await wait(500); net.cut(); await until('wieder da', () => (b.hub as any).fars.get(peerKey(a.id)).client.connected && !(b.hub as any).fars.get(peerKey(a.id)).client.busy); }
  await wait(300); on = false; await busy; clearInterval(watch);
  await until('Inhalt gleich', () => b.seen.data.get(id) === t.text);
  await until('Eingaben gleich', () => t.typed === typed);
  assert.deepEqual([...states], ['verbunden'], 'kurze Aussetzer sind keine Meldung wert');
  assert.ok(!b.seen.raw.includes('\x1bc'), 'kein Neuanfang nötig');
  console.log(`      4 Abrisse in ${Math.round(performance.now() - t0)} ms, ${t.text.length} Zeichen und ${typed.length} Tastendrücke stimmen`);

  // Länger weg: blass, aber da. Danach von selbst zurück, und Neues kommt nach
  net.closed = true; net.cut();
  await until('offline', () => b.peer(a)!.status !== 'verbunden', 15_000);
  assert.ok(b.mix.projects.find((p) => p.name === 'eins')!.offline);
  assert.equal((await b.hub.call('openSession', [{ sessionId: a.far('s1'), cols: 80, rows: 24 }], local) as any).error.k, 'remote.errOffline');
  a.print('t1', 'während du weg warst'); a.set({ sessions: [session('s9', 'eins', { lastActivity: 9000 }), ...a.st.sessions] });
  net.closed = false;
  await ready(a, b);
  await until('nachgeholt', () => b.seen.data.get(id) === t.text && b.mix.sessions.some((s) => s.id === a.far('s9')));
});

test('Was der Aufrufer schon aufgegeben hat, geht nach dem Wiederverbinden nicht doch noch hinaus', async () => {
  const { a, b, net } = await two(), end = (): Promise<unknown> => b.hub.call('endExternal', [[a.far('s1')]], local) as Promise<unknown>;
  net.closed = true; net.cut();
  await until('Leitung weg', () => !(b.hub as any).fars.get(peerKey(a.id)).client.connected);
  assert.deepEqual([b.peer(a)!.status, await end()], ['verbunden', []]);
  assert.equal(b.seen.toasts.length, 1, 'es hieß, es ging nicht');
  net.closed = false; await ready(a, b); await until('Leitung', () => (b.hub as any).fars.get(peerKey(a.id)).client.connected); await wait(500);
  assert.deepEqual(a.calls.filter((c) => c.method === 'endExternal'), [], 'die Sitzung wäre beendet worden, nachdem es hieß, es ging nicht');
  await end(); assert.equal(a.calls.filter((c) => c.method === 'endExternal').length, 1);

  // Zugeklappt, während ein Aufruf auf die Leitung wartet, und erst eine Stunde später wieder auf
  const real = Date.now;
  net.closed = true; net.cut(); await until('Leitung weg', () => !(b.hub as any).fars.get(peerKey(a.id)).client.connected);
  const open = b.hub.call('openSession', [{ sessionId: a.far('s1'), cols: 80, rows: 24 }], local) as Promise<any>;
  try { Date.now = () => real() + 3_600_000; net.closed = false; assert.equal((await open).error?.k, 'remote.errOffline'); } finally { Date.now = real; }
  await wait(300); assert.ok(!a.calls.some((c) => c.method === 'openSession'));
});

test('Abbruch mitten in einem Strom, dessen Rest niemand mehr abholt', async () => {
  // Hieran hängte sich Node 22 auf und belegte 42 GB (siehe cut in wire.ts). Je Richtung einmal: Der Sender bricht ab, während er auf Platz wartet
  const { a, b, net } = await two();
  a.files.set('film', { type: 'video/mp4', data: Buffer.alloc(0), endless: 1e9 });
  a.set({ assets: [{ ...a.asset('film', 'eins', 'film.mp4', Buffer.alloc(0)), size: 1e9 }] });
  a.files.set('film', { type: 'video/mp4', data: Buffer.alloc(0), endless: 1e9 });
  await until('Asset', () => b.mix.assets.length);
  const film = await b.hub.fileOf('asset', a.far('film')), over = new Promise((r) => film.body.once('error', r));
  await until('Fenster voll', () => a.made > 3e5); await wait(100);
  const stuck = a.made;
  a.hub.update(b.id, { share: NOTHING });
  film.body.resume(); await over;
  assert.ok(a.made - stuck < 1e6, 'nach dem Entzug wird nichts mehr gelesen');
  a.hub.update(b.id, { share: ALL });
  await until('wieder frei', () => b.peer(a)!.granted?.projects === 'alle' && b.mix.projects.length === 3);
  // Hochladen, das drüben niemand abnimmt, bis das Projekt verschwindet
  let sent = 0; const take = a.receive;
  a.receive = () => new Promise(() => {});
  const up = (b.hub as any).fars.get(peerKey(a.id)).client.upload(at('eins'), 'gross.bin', { size: 1e9, stream: () => endless(1e9, (n) => { sent += n; }) });
  await until('Fenster voll', () => sent > 3e5); await wait(100);
  const n = sent;
  a.hub.update(b.id, { share: only(at('zwei')) });
  await assert.rejects(up);
  assert.ok(sent - n < 1e6); a.receive = take;
  // Die Leitung hat es überlebt
  assert.equal(((await b.hub.call('terms', [], () => [])) as unknown[]).length, 0);
  assert.equal(b.peer(a)!.status, 'verbunden'); void net;
});

/**
 * MB, die nach dem Aufräumen noch jemand festhält: Objekte und Puffer. Der belegte RAM taugt dafür nicht: Er zählt den Müll mit, und wann V8 den wegräumt, hängt von Last und Vorgeschichte ab.
 * Räumt V8 spät auf, wächst er beim selben Stand um rund 290 statt 70 MB, während in beiden Fällen höchstens 18 MB an Objekten übrig bleiben.
 */
const gc = (setFlagsFromString('--expose_gc'), runInNewContext('gc') as () => void);
const held = (): number => { gc(); gc(); const m = process.memoryUsage(); return (m.heapUsed + m.external) / 1048576; };
test('Träge oder verschwundene Gegenstelle: Speicher und Vorrat bleiben begrenzt', async () => {
  const { a, b, net } = await two(), t = a.term('t1', 'eins', 's1'), P = a.far(at('eins'));
  // Gezählt wird, was die Werkbank von der Seite liest, nicht was der Server loswird: Windows nimmt auf 127.0.0.1 manchmal Hunderte MB an, die niemand liest
  const web = http.createServer((_q, r) => { endless(2e8, () => {}).pipe(r); r.on('close', () => r.destroy()); }), readers: Socket[] = [], served = (): number => readers.reduce((n, s) => n + s.bytesRead, 0); let sent = 0, took = 0;
  const seen = (m: unknown): void => { const { socket } = m as { socket: Socket }; socket.once('connect', () => { if (socket.remotePort === port) readers.push(socket); }); }; subscribe('net.client.socket', seen); cleanup.push(() => { unsubscribe('net.client.socket', seen); });
  await new Promise((r) => web.listen(0, '127.0.0.1', () => r(0))); cleanup.push(() => { web.closeAllConnections(); web.close(); });
  const port = (web.address() as AddressInfo).port;
  a.asset('film', 'eins', 'film.mp4', Buffer.alloc(0)); a.files.set('film', { type: 'video/mp4', data: Buffer.alloc(0), endless: 1e9 });
  a.set({ apps: [{ id: 'app', projectId: at('eins'), port, url: `http://localhost:${port}/`, title: '', process: 'node', pid: 1 }], sessions: Array.from({ length: 1500 }, (_, i) => session(`s${i}`, 'eins', { lastPrompt: 'x'.repeat(300) })) });
  await until('Stand', () => b.mix.apps.length && b.mix.sessions.length > 1400);
  void b.hub.call('viewing', [[a.far('t1')], ''], () => {});
  await until('offen', () => t.sinks.size === 1);
  const url = await b.hub.localUrl(P, `http://localhost:${port}/`), client = (b.hub as any).fars.get(peerKey(a.id)).client;
  const full = Buffer.alloc(60_000, 'y'); // jedes Mal ein eigener Text: repeat() setzt ihn nur aus geteilten Stücken zusammen, und gestaute 70 MB fielen nicht auf
  const base = held(); let top = base, look = 0, printed = 0;
  net.rate = 100_000; // 0,8 MBit/s
  const film = b.hub.fileOf('asset', a.far('film')).then((f) => f.body.on('error', () => {}).on('data', (d: Buffer) => { took += d.length; }), () => {});
  const page = http.get(url, (r) => { r.on('error', () => {}).resume(); }).on('error', () => {});
  const up = client.upload(at('eins'), 'gross.bin', { size: 1e9, stream: () => endless(1e9, (n) => { sent += n; }) }).catch(() => {});
  const flood = async (ms: number): Promise<void> => {
    for (const end = performance.now() + ms; performance.now() < end; await wait(2)) {
      const d = `${printed} ${full.toString('latin1')}\r\n`; printed += d.length;
      for (const s of t.sinks) s.data(d); // am Text des Terminals vorbei, sonst wächst der Speicher der Attrappe
      a.set({ sessions: a.st.sessions.map((s) => ({ ...s, lastActivity: printed })) });
      void b.hub.call('write', [a.far('t1'), 'k'.repeat(1000)], local); t.typed = '';
      if (performance.now() > look) { top = Math.max(top, held()); look = performance.now() + 250; }
    }
  };
  await flood(3000);
  const slow = [a.made, served(), sent];
  net.rate = 1; await flood(2500); // steht still, ohne abzureißen
  net.rate = 0; net.closed = true; net.cut(); await flood(1500); // ganz weg
  console.log(`      angeboten: ${Math.round(printed / 1e6)} MB Terminal, Datei, Seite und Hochladen ohne Ende. Gelesen: ${[a.made, served(), sent].map((n) => (n / 1e6).toFixed(1)).join(' / ')} MB. Festgehalten ${Math.round(base)} MB, höchstens ${Math.round(top)} MB; belegt ${Math.round(process.memoryUsage.rss() / 1048576)} MB`);
  assert.ok(readers.length > 0 && served() > 0, 'die Seite wurde gar nicht geladen'); assert.ok(Math.max(...slow, a.made, served(), sent) < 30e6, `ohne Rückstau gelesen: ${slow} dann ${[a.made, served(), sent]}`);
  // Allein das Terminal bot rund 70 MB an. Warten dürfen davon höchstens 3 Millionen Zeichen, dann beginnt es neu
  assert.ok(top - base < 30, `festgehalten wurden ${Math.round(top - base)} MB mehr`);
  page.destroy(); await film; await up;
  net.closed = false; await ready(a, b);
  t.text = 'frisch'; for (const s of t.sinks) s.data('frisch');
  await until('Terminal geht weiter', () => b.seen.data.get(a.far('t1'))?.endsWith('frisch'));
});

test('Große Dateien hoch und runter, während das Terminal flott bleibt', async () => {
  const { a, b, net } = await two();
  const film = randomBytes(12e6), hash = sha(film), t = a.term('t1', 'eins', 's1'), id = a.far('t1');
  a.asset('film', 'eins', 'film.mp4', film, 'video/mp4', 'video');
  await until('Asset', () => b.mix.assets.length);
  const read = async (f: { body: NodeJS.ReadableStream }): Promise<Buffer> => { const p: Buffer[] = []; for await (const d of f.body) p.push(d as Buffer); return Buffer.concat(p); };
  const part = await b.hub.fileOf('asset', a.far('film'), undefined, 'bytes=1000-1999');
  assert.deepEqual([part.status, part.length, part.range, part.type], [206, 1000, `bytes 1000-1999/${film.length}`, 'video/mp4']);
  assert.ok((await read(part)).equals(film.subarray(1000, 2000)));
  assert.ok((await read(await b.hub.fileOf('asset', a.far('film'), undefined, 'bytes=-500'))).equals(film.subarray(-500)));
  assert.equal((await b.hub.fileOf('asset', a.far('film'), undefined, `bytes=${film.length}-`)).status, 416);
  let t0 = performance.now();
  assert.equal(sha(await read(await b.hub.fileOf('asset', a.far('film')))), hash);
  const free = performance.now() - t0;

  // Echo: b tippt, a antwortet sofort. Gemessen wird bis zur Anzeige bei b
  void b.hub.call('viewing', [[id], ''], () => {});
  await until('offen', () => t.sinks.size === 1);
  const echo = async (n: number): Promise<number[]> => {
    const out: number[] = [];
    for (let i = 0; i < n; i++) {
      const mark = `<${randomBytes(4).toString('hex')}>`, s = performance.now();
      t.typed = ''; void b.hub.call('write', [id, mark], local);
      while (!t.typed.includes(mark)) await wait(1);
      a.print('t1', mark);
      while (!b.seen.raw.endsWith(mark)) await wait(1);
      out.push(performance.now() - s); await wait(20);
    }
    return out.sort((x, y) => x - y);
  };
  const mid = (l: number[]): string => `Mitte ${Math.round(l[l.length >> 1])} ms, längstens ${Math.round(l.at(-1)!)} ms`;
  net.rate = 5e6; // 40 MBit/s
  const calm = await echo(20), file = path.join(folder(), 'aufnahme.mp4');
  fs.writeFileSync(file, film);
  t0 = performance.now();
  let done = false;
  const both = Promise.all([b.hub.fileOf('asset', a.far('film')).then(read), b.hub.addFiles(a.far(at('eins')), [file])]).finally(() => { done = true; });
  const under: number[] = [];
  while (!done) under.push(...await echo(1));
  const [down, up] = await both, took = performance.now() - t0;
  under.sort((x, y) => x - y);
  assert.equal(sha(down), hash);
  assert.deepEqual(up, ['C:\\Werkbank\\Assets\\aufnahme.mp4']);
  assert.deepEqual(a.got, [{ project: at('eins'), name: 'aufnahme.mp4', size: film.length, hash, meeting: undefined }]);
  console.log(`      12 MB ungebremst in ${Math.round(free)} ms. Bei 40 MBit/s gleichzeitig hoch und runter in ${(took / 1000).toFixed(1)} s; Tastendruck bis Anzeige: in Ruhe ${mid(calm)}, unter Last ${mid(under)} (${under.length} Messungen)`);
  assert.ok(under[under.length >> 1] < 500, 'das Terminal muss bedienbar bleiben');

  // Abriss mitten in der Datei: ein Fehler, keine halbe Datei
  const half = read(await b.hub.fileOf('asset', a.far('film')));
  await wait(200); net.cut();
  await assert.rejects(half);
  // Aus der Zwischenablage, leer und mit gefährlichem Namen
  net.rate = 0;
  await until('wieder verbunden', () => (b.hub as any).fars.get(peerKey(a.id)).client.connected);
  assert.equal(await b.hub.addData(a.far(at('eins')), '..\\..\\Einfügung.png', Buffer.alloc(0)), 'C:\\Werkbank\\Assets\\Einfügung.png');
});

test('Web-App über den Tunnel, mit WebSocket, und Seiten aus Assets abgeschottet', async () => {
  const { a, b, net: way } = await two();
  const late: string[] = [];
  const web = http.createServer((q, r) => { if (q.url === '/spaet') late.push(q.method!); let n = 0; q.on('data', (d) => { n += d.length; }).on('end', () => r.writeHead(200, { 'x-pfad': q.url! }).end(q.method === 'POST' ? String(n) : 'x'.repeat(300_000))); });
  const wss = new WebSocketServer({ server: web });
  wss.on('connection', (s) => s.on('message', (m) => s.send('echo ' + m)));
  await new Promise((r) => web.listen(0, '127.0.0.1', () => r(0))); cleanup.push(() => { wss.close(); web.closeAllConnections(); web.close(); });
  const port = (web.address() as AddressInfo).port, app: RunningApp = { id: 'app', projectId: at('eins'), port, url: `http://localhost:${port}/`, title: 'Vite', process: 'node', pid: 1 };
  const P = a.far(at('eins'));
  assert.equal(await b.hub.localUrl(P, `http://localhost:${port}/`), '', 'steht nicht als App im Stand');
  assert.equal(await b.hub.localUrl(P, 'https://example.com/x'), 'https://example.com/x');
  a.set({ apps: [app] });
  await until('App', () => b.mix.apps.length);
  const url = new URL(await b.hub.localUrl(P, `http://localhost:${port}/pfad?q=1`));
  assert.deepEqual([url.hostname, url.pathname + url.search], ['127.0.0.1', '/pfad?q=1']);
  const r = await fetch(url);
  assert.deepEqual([r.status, r.headers.get('x-pfad'), (await r.text()).length], [200, '/pfad?q=1', 300_000]);
  assert.equal(await (await fetch(url, { method: 'POST', body: Buffer.alloc(3e6) })).text(), '3000000');
  assert.equal((await Promise.all(Array.from({ length: 30 }, () => fetch(url).then((x) => x.text())))).length, 30);
  const s = new WebSocket(url.href.replace('http', 'ws')), heard: string[] = [];
  s.on('error', () => {}).on('message', (m) => heard.push(String(m))).on('open', () => { s.send('eins'); s.send('zwei'); });
  await until('WebSocket', () => heard.length === 2);
  assert.deepEqual(heard, ['echo eins', 'echo zwei']);
  // Getrennt ist der Port zu, danach ist er wieder derselbe
  way.closed = true; way.cut();
  // Was der Browser abschickt, während die Leitung weg ist, und dann aufgibt, darf später nicht doch noch geschehen
  const given = fetch(new URL('/spaet', url), { method: 'POST', body: 'bestellt' }).then(() => 'angekommen', () => 'aufgegeben');
  await until('zu', () => s.readyState === WebSocket.CLOSED);
  await until('Port zu', () => fetchFails(url), 15_000);
  way.closed = false; await ready(a, b);
  const back = performance.now();
  await until('Port wieder offen', () => fetch(url).then((x) => x.text().then(() => x.status === 200), () => false), 15_000);
  assert.ok(performance.now() - back < 5000, 'nach dem Wiederverbinden sofort wieder da');
  assert.equal(await given, 'aufgegeben'); assert.deepEqual(late, [], 'eine aufgegebene Anfrage kam nach dem Wiederverbinden doch noch an');
  // Viele abgebrochene Antworten belegen drüben keine Plätze
  for (let i = 0; i < 5; i++) await Promise.all(Array.from({ length: 50 }, async () => { const stop = new AbortController(), x = await fetch(url, { signal: stop.signal }).catch(() => null); stop.abort(); await x?.text().catch(() => {}); }));
  await until('noch Platz', () => fetch(url).then((x) => x.text().then((y) => y.length === 300_000), () => false), 5000);
  a.set({ apps: [] });
  await until('App weg', () => !b.mix.apps.length); await wait(20);
  await assert.rejects(fetch(url));

  a.asset('seite', 'eins', 'bericht.html', Buffer.from('<h1>Bericht</h1>'), 'text/html', 'html'); a.asset('pdf', 'eins', 'plan.pdf', Buffer.from('%PDF-1.7'), 'application/pdf', 'pdf'); a.asset('exe', 'eins', 'setup.exe', Buffer.from('MZ'));
  await until('Assets', () => b.mix.assets.length === 3);
  const page = await b.hub.localUrl(P, `wb://asset/${encodeURIComponent(a.far('seite'))}`), res = await fetch(page);
  assert.match(page, /^http:\/\/127\.0\.0\.1:\d+\/[\w-]{32}\/bericht\.html$/);
  assert.equal(await res.text(), '<h1>Bericht</h1>');
  assert.match(res.headers.get('content-security-policy')!, /default-src 'none'.*sandbox allow-scripts$/);
  const pdf = await fetch(await b.hub.localUrl(P, `wb://asset/${encodeURIComponent(a.far('pdf'))}`));
  assert.deepEqual([pdf.headers.get('content-type'), await pdf.text()], ['application/pdf', '%PDF-1.7']);
  assert.equal((await fetch(page.replace(/\/[\w-]{32}\//, '/falsch/'))).status, 404);
  assert.equal(await raw(page, 'boese.example'), 404, 'fremder Name, der auf 127.0.0.1 zeigt');

  // Kopien: öffnen ja, Programme nie
  const copy = await b.hub.openable(a.far('seite'));
  assert.equal(fs.readFileSync(copy, 'utf8'), '<h1>Bericht</h1>');
  assert.equal(await b.hub.openable(a.far('exe')), '');
  assert.equal(b.seen.toasts.at(-1), 'remote.errRunnable');
  // Pfade für Agents: beide drüben, von hier nach drüben (einmal), von drüben nach hier
  const mine = path.join(folder(), 'bild.png'); fs.writeFileSync(mine, 'PNG');
  assert.equal(await b.hub.assetFile(a.far('seite'), a.far('s1'), local), 'C:\\Projects\\eins\\bericht.html');
  assert.equal(await b.hub.assetFile('eigenes', a.far('s1'), () => mine), 'C:\\Werkbank\\Assets\\bild.png');
  assert.equal(await b.hub.assetFile('eigenes', a.far('s1'), () => mine), 'C:\\Werkbank\\Assets\\bild.png');
  assert.equal(a.got.length, 1);
  assert.equal(await b.hub.assetFile(a.far('seite'), 's3', local), copy);
  assert.equal(await b.hub.assetFile('eigenes', 's3', () => mine), mine);
});

test('Zugangscode: Einmal eingetragen, reist er im Link mit, liegt verschlüsselt auf der Platte und übersteht den Wechsel', async () => {
  const net = await road('Werkstatt-7319!'), a = new Pc('Büro'), b = new Pc('Laptop'), file = (p: Pc) => fs.readFileSync(path.join(p.dir, 'remote.json'), 'utf8');
  a.set({ projects: [project('eins')] });
  const setup = async (p: Pc, o: object): Promise<string> => { const r = await p.hub.setup(o); return r.ok ? '' : (r.error as { k: string }).k; }, why = (p: Pc) => (p.hub.state().proxyError as { k: string } | undefined)?.k;
  assert.equal(await setup(a, { proxy: net.url }), '');
  const none = await a.hub.invite(ALL); assert.equal(!none.ok && (none.error as { k: string }).k, 'remote.relayCodeNeeded');
  assert.equal(await setup(a, { code: 'zu kurz' }), 'remote.errProxyCode');
  assert.equal(await setup(a, { code: 'falscher-code' }), ''); await until('falsch', () => why(a) === 'remote.relayCodeWrong');
  assert.equal(await setup(a, { code: 'Werkstatt-7319!' }), ''); await until('richtig', () => a.hub.state().proxyStatus === 'verbunden');
  // b hat nur den Link, nie einen Code eingetragen
  const inv = await a.hub.invite(ALL); assert.ok(inv.ok); assert.equal(readLink(inv.link, b.id).code, 'Werkstatt-7319!'); assert.equal(a.hub.state().pairing?.ownCode, true, 'die Oberfläche sagt dazu, was mitreist');
  assert.ok((await b.hub.join(inv.link, NOTHING)).ok); await until('Ziffern', () => a.hub.state().pairing?.code && b.hub.state().pairing?.code);
  a.hub.confirm(true); b.hub.confirm(true); await ready(a, b);
  await until('Projekt', () => b.mix.projects.some((p) => p.name === 'eins'));
  for (const p of [a, b]) { p.hub.flush(); assert.ok(!file(p).includes('Werkstatt') && !JSON.stringify(p.hub.state()).includes('Werkstatt')); }
  assert.deepEqual([a.hub.state().proxyCode, b.hub.state().proxyCode], [true, false], 'b hat einen anderen Proxy eingestellt, der Code gehört zu diesem');
  // Neustart: b meldet sich mit dem gemerkten Code von selbst wieder an
  b.hub.close(); b.make(); b.hub.start(); await ready(a, b);
  assert.equal(await setup(a, { code: '' }), ''); await until('entfernt', () => why(a) === 'remote.relayCodeNeeded' && !a.hub.state().proxyCode);
  assert.equal(await setup(a, { code: 'Werkstatt-7319!' }), ''); await ready(a, b);
});

test('Zugangscode: Ein Link mit falschem Code verdrängt den eigenen, richtigen nicht', async () => {
  const net = await road('Werkstatt-7319!'), a = new Pc('Büro'), b = new Pc('Laptop');
  for (const p of [a, b]) await p.hub.setup({ proxy: net.url, code: 'Werkstatt-7319!' });
  const inv = await a.hub.invite(ALL); assert.ok(inv.ok);
  const bad = writeLink({ ...readLink(inv.link, b.id), code: 'ganz-falsch' });
  b.hub.enable(true); await until('b da', () => b.hub.state().proxyStatus === 'verbunden');
  assert.ok((await b.hub.join(bad, NOTHING)).ok, 'der eigene Code gilt weiter');
  b.hub.cancelPairing(); await wait(50); assert.equal(b.hub.state().proxyStatus, 'verbunden');
});

/** Ein Standardproxy auf diesem Rechner, mit erfundenem öffentlichem Code */
const PUBLIC = 'oeffentlich-1', OWN = 'privat-4711!';
const fault = (p: Pc): string | undefined => (p.hub.state().proxyError as { k: string } | undefined)?.k, codes = (p: Pc): object => { p.hub.flush(); return JSON.parse(fs.readFileSync(path.join(p.dir, 'remote.json'), 'utf8')).codes; };
const near = (net: Road, name: string): Pc => { const p = new Pc(name); p.hub.close(); p.make({ standard: { proxy: net.url, code: PUBLIC } }); return p; };

test('Standardproxy: Ohne eigenen Code gilt der eingebaute, er reist im Link mit, und gespeichert wird er nirgends', async () => {
  const net = await road(`${OWN},${PUBLIC}`), a = near(net, 'Büro'), b = near(net, 'Laptop'); a.set({ projects: [project('eins')] });
  assert.ok((await a.hub.setup({ proxy: '' })).ok); assert.equal(a.hub.state().proxy, net.url); const inv = await a.hub.invite(ALL); assert.ok(inv.ok, JSON.stringify(inv));
  assert.deepEqual([readLink(inv.link, b.id).code, a.hub.state().proxyCode, a.hub.state().pairing?.ownCode], [PUBLIC, false, undefined]);
  // Eine ältere Werkbank tritt genau so bei: Sie kennt den Code nur aus dem Link
  const old = new Pc('Alt'); assert.deepEqual(await old.hub.join(inv.link, NOTHING), { ok: true }); a.hub.cancelPairing(); old.hub.cancelPairing();
  await pair(a, b, net.url); await until('Projekt', () => b.mix.projects.some((p) => p.name === 'eins'));
  await b.hub.setup({ proxy: net.url, code: PUBLIC }); assert.deepEqual([codes(a), codes(b), b.hub.state().proxyCode], [{}, {}, false], 'auch eingetippt nicht'); await ready(a, b);
  // 1.1.x hat ihn beim Beitreten gespeichert: Er zählt wie keiner
  b.hub.close(); const file = path.join(b.dir, 'remote.json'), kept = JSON.parse(fs.readFileSync(file, 'utf8')); b.make({ standard: { proxy: net.url, code: PUBLIC } });
  fs.writeFileSync(file, JSON.stringify({ ...kept, codes: { [net.url]: 'v1:' + Buffer.from(PUBLIC).toString('base64').split('').reverse().join('') } })); b.make({ standard: { proxy: net.url, code: PUBLIC } }); b.hub.start(); await ready(a, b); assert.equal(b.hub.state().proxyCode, false);
});

test('Standardproxy: Der eigene Code hat Vorrang und steht in keiner Einladung, weder im Link noch im QR-Code', async () => {
  const net = await road(OWN), a = near(net, 'Büro'), b = near(net, 'Laptop'); // nur der eigene öffnet: So zeigt sich, welcher benutzt wird
  await a.hub.setup({ proxy: net.url, code: OWN }); const inv = await a.hub.invite(ALL); assert.ok(inv.ok, JSON.stringify(inv));
  const { link, ownCode } = a.hub.state().pairing!; assert.equal(link, inv.link, 'der QR-Code entsteht aus genau diesem Link'); assert.deepEqual([readLink(link!, b.id).code, ownCode, a.hub.state().proxyCode], [PUBLIC, undefined, true]);
  const no = await b.hub.join(inv.link, NOTHING); assert.equal(!no.ok && (no.error as { k: string }).k, 'remote.relayCodeExpired'); assert.deepEqual(codes(b), {});
});

test('Ein Link verdrängt am Standardproxy keinen eigenen Code, auch wenn hier gerade alles aus ist; an einem fremden bringt er nach einem Wechsel den neuen mit', async () => {
  const net = await road(OWN), a = near(net, 'Büro'), b = near(net, 'Laptop'); for (const p of [a, b]) await p.hub.setup({ proxy: net.url, code: OWN });
  const inv = await a.hub.invite(ALL); assert.ok(inv.ok); assert.equal(b.hub.state().proxyStatus, 'aus'); const before = codes(b);
  assert.deepEqual(await b.hub.join(writeLink({ ...readLink(inv.link, b.id), code: 'ganz-falsch' }), NOTHING), { ok: true }); assert.deepEqual(codes(b), before);
  const other = await road('Zweiter-Code'), c = new Pc('Büro'), d = new Pc('Laptop'); await c.hub.setup({ proxy: other.url, code: 'Zweiter-Code' }); await d.hub.setup({ proxy: other.url, code: 'Erster-Code' });
  await pair(c, d, other.url); d.hub.close(); d.make(); d.hub.start(); await ready(c, d);
});

test('Standardproxy nimmt nach einem Wechsel den eingebauten Code nicht mehr: Die Meldung rät zum Aktualisieren, und ein eigener hilft', async () => {
  const net = await road('Neuer-Code-1'), a = near(net, 'Büro'); await a.hub.setup({ proxy: net.url }); a.hub.enable(true);
  await until('abgelehnt', () => fault(a) === 'remote.relayCodeExpired'); assert.deepEqual([a.hub.state().proxyCode, codes(a)], [false, {}]);
  await a.hub.setup({ code: 'auch-falsch' }); await until('eigener falsch', () => fault(a) === 'remote.relayCodeWrong');
  await a.hub.setup({ code: 'Neuer-Code-1' }); await until('eigener richtig', () => a.hub.state().proxyStatus === 'verbunden');
});

test('Ein fremder Proxy bekommt den öffentlichen Code nie zu sehen, auch nicht als Beweis, und der eingebaute gilt nur an einer Adresse', async () => {
  const net = await road('Fremder-Code-1'), a = new Pc('Büro'); a.make({ standard: { proxy: NOWHERE, code: PUBLIC } }); await a.hub.setup({ proxy: net.url }); a.hub.enable(true);
  await until('abgelehnt', () => fault(a) === 'remote.relayCodeNeeded'); assert.ok(net.log.some((x) => /kein Zugangscode/.test(x)) && !net.log.some((x) => /falscher/.test(x)), 'nicht einmal ein Beweis kam an');
  assert.equal(accessFor(DEFAULT_PROXY, ''), PUBLIC_CODE); assert.equal(accessFor(DEFAULT_PROXY, OWN), OWN); assert.equal(accessFor(net.url, OWN), OWN);
  for (const url of [net.url, 'http' + DEFAULT_PROXY.slice(5), DEFAULT_PROXY + ':8443', DEFAULT_PROXY + '.example.org', DEFAULT_PROXY.replace('://', '://www.'), '']) assert.equal(accessFor(url, ''), '', url);
});

test('Frisch installiert: Einschalten genügt, und die Werkbank steht am echten Standardproxy', async () => {
  // Wer zu ihm will, landet hier. Vor dem ersten Hub gesetzt und nie zurückgenommen: So kann dieser Prozess ihn gar nicht anwählen
  const net = await road(PUBLIC_CODE), { host } = new URL(DEFAULT_PROXY), dial = tls.connect; let n = 0;
  tls.connect = ((o: tls.ConnectionOptions, ...r: []) => (o.host === host ? (n++, connect(net.url)) : dial(o, ...r))) as typeof tls.connect;
  const a = new Pc('Büro'); a.hub.close(); fs.rmSync(path.join(a.dir, 'remote.json'), { force: true }); a.make(); assert.equal(a.hub.state().proxy, DEFAULT_PROXY);
  a.hub.enable(true); await until('verbunden', () => a.hub.state().proxyStatus === 'verbunden'); assert.ok(n); const inv = await a.hub.invite(ALL); assert.ok(inv.ok); assert.equal(readLink(inv.link, '').code, PUBLIC_CODE); a.hub.close();
});

let failing = false;
function fetchFails(u: URL): boolean { if (!failing) void fetch(u).then((r) => { void r.text().catch(() => {}); }, (e) => { if (e.cause?.code === 'ECONNREFUSED') failing = true; }); return failing; }
const raw = (url: string, host: string): Promise<number> => new Promise((ok, no) => http.get(url, { headers: { host } }, (r) => { r.resume(); ok(r.statusCode!); }).on('error', no));

test('Trennen gilt für beide, auch wenn die andere Seite gerade aus ist', async () => {
  const { a, b, net } = await two(), t = a.term('t1', 'eins', 's1');
  void b.hub.call('viewing', [[a.far('t1')], ''], () => {});
  await until('offen', () => t.sinks.size === 1);
  b.hub.remove(a.id);
  assert.deepEqual([b.hub.state().peers.length, b.mix.projects.length], [0, 1]);
  await until('a weiß es', () => a.peer(b)?.status === 'getrennt');
  assert.deepEqual([t.sinks.size, a.mix.projects.length, a.gone.at(-1)], [0, 2, b.id]);
  assert.ok(a.seen.toasts.includes('remote.statusRemoved'));
  // Wegklicken, neu koppeln: geht ohne Reste
  await pair(a, b, net.url);
  assert.deepEqual([a.hub.state().peers.length, b.hub.state().peers.length], [1, 1]);
  await until('Projekte wieder da', () => a.mix.projects.length === 3);

  // b ist aus, a trennt und wird beendet; b erfährt es beim nächsten Einschalten
  b.hub.enable(false);
  assert.equal(b.peer(a)!.status, 'offline');
  await until('a merkt es', () => a.peer(b)!.status !== 'verbunden', 15_000);
  a.hub.remove(b.id);
  await wait(300); a.hub.close();
  b.hub.enable(true);
  await until('b erfährt es', () => b.peer(a)?.status === 'getrennt');
});

test('Wer trennt, während er selbst aus ist, holt es nach dem Einschalten nach', async () => {
  const { a, b } = await two();
  a.hub.enable(false); a.hub.remove(b.id); a.hub.close();
  a.make({}); a.hub.start();
  assert.equal(a.hub.state().peers.length, 0);
  await wait(200);
  assert.equal(b.peer(a)!.status === 'getrennt', false, 'solange a aus ist, geht nichts hinaus');
  a.hub.enable(true);
  await until('b erfährt es', () => b.peer(a)?.status === 'getrennt');
});

test('Neustart, ausgeschaltet kein Paket, unlesbarer Schlüssel, zweiter Proxy', async () => {
  const { a, b, net } = await two();
  a.hub.update(b.id, { name: 'Mein Laptop', color: '#6DB8F2' });
  await b.hub.call('updateProject', [a.far(at('zwei')), { hidden: true }], local);
  await until('Projekte', () => a.mix.projects.length === 3);
  const hue = a.mix.projects.find((p) => p.peer)!.hue, id = a.id;
  a.hub.close(); b.hub.close();
  const saved = fs.readFileSync(path.join(a.dir, 'remote.json'), 'utf8');
  assert.ok(!saved.includes('PRIVATE KEY') && JSON.parse(saved).identity.key.startsWith('v1:'));
  const n = net.count;
  a.make(); a.hub.enable(false); a.hub.start();
  await wait(300);
  assert.equal(net.count, n, 'aus heißt: kein einziges Paket');
  assert.deepEqual([a.hub.state().proxyStatus, a.mix.projects.find((p) => p.peer)?.offline], ['aus', true], 'blass, aber da');
  a.hub.enable(true); b.make(); b.hub.start();
  await ready(a, b);
  assert.deepEqual([a.id, a.peer(b)!.name, a.peer(b)!.color, a.mix.projects.find((p) => p.peer)!.hue], [id, 'Mein Laptop', '#6DB8F2', hue]);
  assert.ok(b.mix.projects.find((p) => p.name === 'zwei')!.hidden);
  assert.ok((await a.hub.setup({ deviceName: ' Werk\u202estatt ' })).ok);
  await until('neuer Name', () => b.peer(a)!.name === 'Werkstatt');
  assert.deepEqual(await a.hub.setup({ deviceName: '  ' }), { ok: false, error: { k: 'remote.errNameEmpty', p: undefined } });

  // Eine dritte Gegenstelle über einen anderen Proxy, gleichzeitig
  const other = await road(), c = new Pc('Tablet');
  c.set({ projects: [project('vier')] });
  await pair(c, a, other.url);
  await until('alle drei', () => a.mix.projects.length === 4 && a.hub.state().peers.every((p) => p.status === 'verbunden'));
  assert.deepEqual(a.hub.state().peers.map((p) => p.proxy), [net.url, other.url]);

  // Anderes Windows-Konto: nichts geht von selbst kaputt, erst Aus und Ein legt einen neuen Schlüssel an
  a.hub.close(); a.make({ decrypt: () => '' }); a.hub.start();
  assert.equal((a.hub.state().proxyError as any).k, 'remote.errKeyUnreadable');
  assert.equal(a.hub.state().deviceId, id);
  a.hub.enable(false); a.hub.enable(true);
  assert.notEqual(a.hub.state().deviceId, id);
  assert.ok(a.hub.state().peers.every((p) => p.status === 'getrennt'));
  const d = new Pc('Alt'); d.make({ encrypt: () => '' }); d.hub.enable(true);
  assert.deepEqual([d.hub.state().enabled, d.seen.toasts.at(-1)], [false, 'remote.errNoVault']);
});

test('Reine App: Rolle kommt an und bleibt, niemand wählt sie an, ihr Zustand folgt ihrer Leitung', async () => {
  const net = await road(), a = new Pc('Büro'), phone = new Phone(net.url), me = () => phone.at(a)!;
  a.set({ projects: [project('eins')], sessions: [session('s1', 'eins')] }); a.term('t1', 'eins', 's1');
  await a.hub.setup({ proxy: net.url }); await phone.pair(a, LOOK);
  // Solange sie sich nicht vorgestellt hat, gilt sie als Werkbank, und es klingelt
  await until('angewählt', () => phone.calls > 0); assert.equal(me().role, undefined);
  assert.deepEqual((await phone.hello(CLIENT)).granted, { projects: 'alle', level: 'lesen', limits: true });
  await until('verbunden', () => me().status === 'verbunden');
  assert.deepEqual([me().role, me().granted, saved(a).peers[0].role, a.mix.projects.length], ['client', null, 'client', 1]);
  phone.watch('t1'); await until('sieht zu', () => me().watching === 1);

  // Die Rolle gibt kein Recht dazu
  const n = a.calls.length, no = await phone.ask('POST', '/ruf/setKeep', {}, JSON.stringify(['s1', true]));
  assert.deepEqual([no.status >= 400, a.calls.length], [true, n]);

  // Ein Aussetzer ist keine Meldung wert, ein längerer schon. Angewählt wird in der ganzen Zeit nicht.
  const calls = phone.calls, seen = Date.now();
  phone.hangUp(); await until('Leitung weg', () => me().watching === 0); await wait(300);
  assert.equal(me().status, 'verbunden'); await phone.hello(CLIENT); await wait(6500);
  assert.equal(me().status, 'verbunden', 'rechtzeitig zurück');
  phone.hangUp(); await until('offline', () => me().status === 'offline');
  assert.ok(me().lastSeen > seen + 6000 && me().lastSeen <= Date.now() - 5000, 'zuletzt gesehen heißt: als die Leitung riss');

  // Neustart: Die Rolle ist noch da, und ausgeschaltet ist sofort niemand mehr verbunden
  a.hub.close(); a.make(); a.hub.start();
  assert.deepEqual([me().role, me().status], ['client', 'offline']);
  await until('am Proxy', () => a.hub.state().proxyStatus === 'verbunden'); await wait(1500);
  assert.deepEqual([phone.calls, me().status], [calls, 'offline'], 'dass sie am Proxy angemeldet ist, zählt nicht');
  await phone.hello(CLIENT); await until('wieder da', () => me().status === 'verbunden');
  a.hub.enable(false); assert.equal(me().status, 'offline');
  a.hub.enable(true); await phone.hello(CLIENT); await until('noch einmal da', () => me().status === 'verbunden');
  assert.equal(phone.calls, calls);
  a.hub.remove(phone.me.id); assert.equal(a.hub.state().peers.length, 0);
});

test('Rolle: Nur „client“ zählt, einmal je Leitung, und fällt sie weg, ist das Gerät wieder eine Werkbank', async () => {
  const net = await road(), a = new Pc('Büro'), phone = new Phone(net.url), me = () => phone.at(a)!;
  await a.hub.setup({ proxy: net.url }); await phone.pair(a, ALL);
  for (const role of ['Client', 'handy', 'client, client', '']) { await phone.hello({ 'x-protokoll': '1', 'x-rolle': role }); assert.equal(me().role, undefined, JSON.stringify(role)); }
  await phone.hello(CLIENT); await until('App', () => me().role === 'client');
  await phone.ask('GET', '/hallo', { 'x-protokoll': '1' }); await wait(100); assert.equal(me().role, 'client', 'mitten in der Leitung ändert sich nichts');
  // Andere Protokollnummer: Das sagt auch der abgeleitete Zustand, und es bleibt stehen, bis es wieder passt
  await phone.hello({ ...CLIENT, 'x-protokoll': '2' }); await until('versionen', () => me().status === 'versionen');
  phone.hangUp(); await wait(300); assert.equal(me().status, 'versionen');
  await phone.hello(CLIENT); await until('passt wieder', () => me().status === 'verbunden');
  const calls = phone.calls;
  await phone.hello({ 'x-protokoll': '1' }); assert.equal(me().role, undefined);
  await until('wieder angewählt', () => phone.calls > calls); assert.ok(!('role' in saved(a).peers[0]));

  // Echte Werkbank, die hier noch als App eingetragen ist: Ihr erster Anruf genügt, und beide Richtungen stehen
  const { a: c, b } = await two(); await until('Projekte', () => c.mix.projects.length === 3);
  c.hub.close(); const file = path.join(c.dir, 'remote.json'), f = JSON.parse(fs.readFileSync(file, 'utf8'));
  f.peers[0].role = 'client'; f.peers[0].projects = []; fs.writeFileSync(file, JSON.stringify(f));
  c.make(); c.hub.start(); await ready(c, b); await until('Projekte wieder da', () => c.mix.projects.length === 3);
  assert.equal(c.peer(b)!.role, undefined);
  // Und Unsinn in der Datei zählt als Werkbank
  c.hub.close(); f.peers[0].role = 'server'; fs.writeFileSync(file, JSON.stringify(f)); c.make(); assert.equal(c.peer(b)!.role, undefined);
});

test('dials: false: Der Dienst wählt niemanden an, bedient aber alle und weiß, wer da ist', async () => {
  const net = await road(), a = new Pc('Server'), b = new Pc('Laptop');
  a.make({ dials: false }); a.set({ projects: [project('eins')], sessions: [session('s1', 'eins')] }); b.set({ projects: [project('drei')] });
  await pair(a, b, net.url); await until('b sieht a', () => b.mix.projects.length === 2);
  const idle = async (why: string): Promise<void> => { await wait(1000); assert.deepEqual([(b.hub as any).host.connected(a.id), a.peer(b)!.granted, a.mix.projects.length], [false, null, 1], why); };
  await idle('nach dem Koppeln'); assert.equal(a.peer(b)!.role, undefined);
  a.hub.close(); a.make({ dials: false }); a.hub.start(); await ready(a, b); await idle('nach dem Neustart');
  b.hub.enable(false); await until('offline', () => a.peer(b)!.status === 'offline'); b.hub.enable(true); await ready(a, b);
  b.hub.remove(a.id); await until('getrennt', () => a.peer(b)!.status === 'getrennt');
});

test('Ergebnis der Kopplung steht im Zustand, auch für jemanden, der keine Meldungen sieht', async () => {
  const net = await road(), a = new Pc('Server'), b = new Pc('Laptop'), end = (p: Pc) => p.hub.state().pairingEnd, why = (p: Pc) => (end(p)?.error as { k: string } | undefined)?.k;
  await a.hub.setup({ proxy: net.url }); assert.equal(end(a), undefined);
  const start = async (): Promise<string> => { const inv = await a.hub.invite(ALL); assert.ok(inv.ok); assert.equal(end(a), undefined, 'eine neue Kopplung beginnt ohne altes Ergebnis'); return inv.link; };
  const digits = async (): Promise<void> => { assert.ok((await b.hub.join(await start(), NOTHING)).ok); await until('Ziffern', () => a.hub.state().pairing?.code && b.hub.state().pairing?.code); };
  await start(); a.hub.cancelPairing(); assert.deepEqual([end(a)!.role, why(a)], ['eingeladen', 'remote.errPairCancelled']);
  // Zweimal hintereinander dasselbe: Die Meldung kommt nur einmal, das Ergebnis jedes Mal
  for (const _ of [1, 2]) { await digits(); a.hub.confirm(false); await until('beide zu Ende', () => end(a) && end(b)); assert.deepEqual([why(a), why(b), end(b)!.role], ['remote.errPairDiffers', 'remote.errPairDiffers', 'beigetreten']); }
  // Hört b auf, erfährt a den genauen Grund, obwohl b diesen Proxy danach nicht mehr braucht
  await digits(); b.hub.confirm(false); await until('a weiß es', () => end(a)); assert.deepEqual([why(a), why(b)], ['remote.errPairDiffers', 'remote.errPairDiffers']);
  await digits(); b.hub.cancelPairing(); await until('a weiß es', () => end(a)); assert.deepEqual([why(a), why(b)], ['remote.errPairDeclined', 'remote.errPairCancelled']);
  assert.notEqual(b.hub.state().proxy, a.hub.state().proxy);
  await digits(); a.hub.confirm(true); b.hub.confirm(true); await ready(a, b);
  assert.deepEqual([end(a)!.peerId, end(b)!.peerId, why(a), a.hub.state().pairing], [b.id, a.id, undefined, null]);
  assert.deepEqual(Object.keys(end(a)!).sort(), ['at', 'peerId', 'role']);
  assert.ok(!('pairingEnd' in saved(a)), 'nur im Speicher');
});

test('Terminalstrom: Der Host sagt nach jedem Anfang, bis wohin es Verlauf ist, auch beim Weitermachen und wenn der Leser nicht nachkam', async () => {
  const A = createIdentity(), B = createIdentity(), q = line(), [cs, ss] = await Promise.all([secureClient(q.a, A, B.id), secureServer(q.b, B, () => true)]), pc = new Pc('Host');
  pc.set({ projects: [project('eins')], sessions: [] }); const t = pc.term('t1', 'eins'); pc.print('t1', 'Verlauf 😀\r\n');
  new Host({ api: pc, version: '1.1.0', name: () => 'Host', rule: () => ALL, change: () => {} }).serve(ss);
  const h = http2.connect('https://werkbank', { createConnection: () => cs.socket }).on('error', () => {}); cleanup.push(() => h.destroy());
  await new Promise((ok, no) => h.request({ ':path': '/hallo', 'x-protokoll': '1' }).on('error', no).on('end', () => ok(0)).resume());
  const open = (ab?: string) => {
    const r = h.request({ ':path': '/terminal/t1', ...(ab ? { 'x-ab': ab } : {}) }).on('error', () => {}).setEncoding('utf8'), seen: any[] = []; let rest = '';
    r.on('data', (d: string) => { const l = (rest + d).split('\n'); rest = l.pop()!; seen.push(...l.map((x) => JSON.parse(x))); });
    return { r, seen, text: () => seen.map((x) => x.d ?? '').join('') };
  };
  /** Was ein Leser zählt: jede Einheit eines Textes eins, eine Größe eins */
  const count = (seen: any[]): number => seen.reduce((n, x) => n + (x.s ? 1 : x.d?.length ?? 0), 0);
  const first = open(); await until('Verlauf', () => first.text() === t.text);
  const id = first.seen[0].n, past = t.text.length + 1; assert.match(id, /^[\w-]{12}$/);
  assert.deepEqual(first.seen, [{ n: id }, { v: past }, { s: [80, 24] }, { d: 'Verlauf 😀\r\n' }], 'vor dem ersten Inhalt, und die Größe zählt mit');
  pc.print('t1', 'live'); await until('live', () => first.seen.length === 5); assert.deepEqual([first.seen[4], count(first.seen)], [{ d: 'live' }, past + 4]);
  first.r.close(http2.constants.NGHTTP2_CANCEL); await until('zu', () => t.sinks.size === 0 || first.r.destroyed); pc.print('t1', 'versäumt');
  const second = open(`${id}:${past + 4}`); await until('Rest', () => second.text() === 'versäumt'); assert.deepEqual(second.seen, [{ w: id }, { v: past + 12 }, { d: 'versäumt' }]);
  second.r.close(http2.constants.NGHTTP2_CANCEL); await wait(50);
  pc.fresh = true; const early = open(); await until('Anfang', () => early.text() === t.text); assert.deepEqual([early.seen[1], early.seen[2]], [{ v: 1 }, { s: [80, 24] }], 'eben gestartet: nur die Größe ist Verlauf'); pc.fresh = false;
  const third = open(`${early.seen[0].n}:${past + 12}`); await until('nichts nachzuholen', () => third.seen.length === 2); await wait(100); assert.deepEqual(third.seen, [{ w: early.seen[0].n }, { v: past + 12 }]);
  // Kommt der Leser nicht nach, beginnt es mitten im Strom neu, wieder mit seiner eigenen Grenze
  const late: any[] = third.seen; third.r.pause(); for (let i = 0; i < 120; i++) { pc.print('t1', `${i} `.padEnd(50_000, 'x')); if (i % 10 === 9) await wait(1); } third.r.resume();
  const all = (): any[] => late.slice(late.findLastIndex((x) => x.n)); await until('neu begonnen und ganz', () => late.some((x) => x.n) && all().map((x) => x.d ?? '').join('') === t.text);
  late.forEach((x, i) => { if (x.n || x.w) assert.ok(Number.isSafeInteger(late[i + 1].v), 'auf jeden Anfang folgt sie sofort'); else if ('v' in x) assert.ok(late[i - 1].n || late[i - 1].w, 'und sonst kommt sie nie'); });
  assert.ok(all()[1].v <= count(all())); pc.exit('t1', 0); await until('Ende', () => late.at(-1).e === 0);
});

test('Terminalstrom: Die Marke einer Frage kommt nach allem, was bis dahin zu sehen war, zählt nicht mit und kommt nach einem Abriss noch einmal, auch wenn keine Frage mehr offen ist', async () => {
  const A = createIdentity(), B = createIdentity(), q = line(), [cs, ss] = await Promise.all([secureClient(q.a, A, B.id), secureServer(q.b, B, () => true)]), pc = new Pc('Host');
  pc.set({ projects: [project('eins')], sessions: [] }); const t = pc.term('t1', 'eins'), asks = (m: string): void => { for (const s of t.sinks) s.asks?.(m); }; pc.print('t1', 'Frage 1');
  new Host({ api: pc, version: '1.3.0', name: () => 'Host', rule: () => ALL, change: () => {} }).serve(ss);
  const h = http2.connect('https://werkbank', { createConnection: () => cs.socket }).on('error', () => {}); cleanup.push(() => h.destroy());
  await new Promise((ok, no) => h.request({ ':path': '/hallo', 'x-protokoll': '1' }).on('error', no).on('end', () => ok(0)).resume());
  const open = (ab?: string) => { const r = h.request({ ':path': '/terminal/t1', ...(ab ? { 'x-ab': ab } : {}) }).on('error', () => {}).setEncoding('utf8'), seen: any[] = []; let rest = ''; r.on('data', (d: string) => { const l = (rest + d).split('\n'); rest = l.pop()!; seen.push(...l.map((x) => JSON.parse(x))); }); return { r, seen }; };
  const first = open(); await until('Verlauf', () => first.seen.length === 4); const id = first.seen[0].n, end = 'Frage 1'.length + 1;
  asks('m1'); asks('m1'); pc.print('t1', '!'); asks('m2'); await until('beide Marken', () => first.seen.some((x) => x.q === 'm2')); assert.deepEqual(first.seen.slice(4), [{ q: 'm1' }, { d: '!' }, { q: 'm2' }]);
  // Kommt der Leser nicht nach, wartet auch die Marke
  first.r.pause(); for (let i = 0; i < 40; i++) pc.print('t1', 'x'.repeat(20_000)); asks('m3'); await wait(50); first.r.resume(); await until('m3', () => first.seen.at(-1).q === 'm3'); assert.equal(first.seen.map((x) => x.d ?? '').join(''), t.text);
  first.r.close(http2.constants.NGHTTP2_CANCEL); await wait(50); asks('');
  const second = open(`${id}:${end + 1 + 800_000}`); await until('wieder da', () => second.seen.length === 3); await wait(50); assert.deepEqual(second.seen, [{ w: id }, { v: end + 1 + 800_000 }, { q: '' }]);
});

test('Ältere Werkbank drüben: Ohne system gilt Windows, ohne Grenze des Verlaufs läuft das Terminal, und unbekannte Zeilen stören nicht', async () => {
  for (const [greeting, extra, want] of [[{}, false, 'win32'], [{ system: 'linux' }, true, 'linux'], [{ system: 'darwin' }, true, 'darwin'], [{ system: 'amiga' }, true, 'win32'], [{ system: { a: 1 } }, true, 'win32']] as const) {
    const A = createIdentity(), B = createIdentity(), q = line(), [cs, ss] = await Promise.all([secureClient(q.a, A, B.id), secureServer(q.b, B, () => true)]); (ss.socket as any).secureConnecting = false;
    http2.performServerHandshake(ss.socket).on('error', () => {}).on('stream', (s, h) => {
      const p = h[':path']!, say = (...x: object[]): void => { for (const y of x) s.write(JSON.stringify(y) + '\n'); }; s.on('error', () => {}); s.respond({ ':status': 200 });
      if (p === '/hallo') s.end(JSON.stringify({ protocol: 1, version: '1.1.0', name: 'Alt', granted: ALL, ...greeting }));
      else if (p === '/stand') say({ t: 'stand', x: {} });
      else if (p.startsWith('/terminal/')) say({ n: 'abcdefghijkl' }, ...(extra ? [{ v: 8 }, { neu: true }] : []), { s: [90, 30] }, { d: 'Verl' }, { d: 'auflive' }, { d: 'mehr' });
    });
    let first = true; const got: unknown[] = [], hello: unknown[] = [];
    const c = new PeerClient({ dial: async () => { if (!first) throw new Error('nur einmal'); first = false; return cs; }, name: () => 'Alt', change: () => {}, hello: (x) => { hello.push(x.system); }, term: () => {}, exit: () => {}, refused: () => {}, forgotten: () => {} });
    c.online(true); await until('verbunden', () => c.connected); assert.deepEqual(hello, [want]);
    c.attach('t1', { fresh: () => got.push('neu'), size: (x, y) => got.push(`${x}x${y}`), data: (d, left) => got.push(d, left), end: () => got.push('Ende'), away() {} }); await until('Inhalt', () => got.at(-2) === 'mehr');
    assert.deepEqual(got, ['neu', '90x30', ...(extra ? ['Verl', 3, 'auf', 0, 'live', undefined] : ['Verl', undefined, 'auflive', undefined]), 'mehr', undefined]); c.close();
  }
});

test('Das System der Gegenstelle steht auch da, wenn sie offline ist, und nach einem Neustart', async () => {
  const { a, b, net } = await two(); assert.deepEqual([a.peer(b)!.system, b.peer(a)!.system], [process.platform, process.platform]);
  net.closed = true; net.cut(); b.hub.close(); await until('offline', () => a.peer(b)!.status === 'offline'); assert.equal(a.peer(b)!.system, process.platform);
  a.hub.close(); const file = path.join(a.dir, 'remote.json'), f = JSON.parse(fs.readFileSync(file, 'utf8')); assert.equal(f.peers[0].system, process.platform);
  // Von einer 1.1.0 gespeichert fehlt es noch: Dann ist es eine von Windows, bis sie sich wieder vorstellt
  for (const [was, now] of [['linux', 'linux'], ['amiga', 'win32'], [undefined, undefined]] as const) { f.peers[0].system = was; f.enabled = false; fs.writeFileSync(file, JSON.stringify(f)); a.make(); assert.equal(a.peer(b)!.system, now); a.hub.close(); }
});

test('Andere Protokollnummer: kein Stand, klarer Status', async () => {
  const A = createIdentity(), B = createIdentity(), pc = new Pc('Host'), p = line();
  // Zu neue Gegenstelle: Ihr Host nennt eine andere Nummer
  const [cs, ss] = await Promise.all([secureClient(p.a, A, B.id), secureServer(p.b, B, () => true)]);
  (ss.socket as any).secureConnecting = false;
  const asked: string[] = [];
  http2.performServerHandshake(ss.socket).on('stream', (s, h) => { asked.push(h[':path']!); s.respond({ ':status': 200 }); s.end(JSON.stringify({ protocol: 2, version: '9.0', name: 'Neu' })); }).on('error', () => {});
  let first = true;
  const c = new PeerClient({ dial: async () => { if (!first) throw new Error('nur einmal'); first = false; return cs; }, name: () => 'Neu', change: () => {}, hello: () => {}, term: () => {}, exit: () => {}, refused: () => assert.fail(), forgotten: () => {} });
  c.online(true);
  await until('versionen', () => c.status === 'versionen');
  assert.deepEqual(asked, ['/hallo']);
  c.close();
  // Zu alte Gegenstelle: Sie bekommt vom Host nur Auskunft über die Version
  const q = line(), [cs2, ss2] = await Promise.all([secureClient(q.a, A, B.id), secureServer(q.b, B, () => true)]);
  const host = new Host({ api: pc, version: '1.1.0', name: () => 'Host', rule: () => ALL, change: () => {} });
  host.serve(ss2);
  const h = http2.connect('https://werkbank', { createConnection: () => cs2.socket });
  h.on('error', () => {});
  const get = (path: string, extra = {}): Promise<[number, any]> => new Promise((ok, no) => { const r = h.request({ ':path': path, ...extra }); let st = 0, b = ''; r.on('response', (x) => { st = x[':status']!; }).on('data', (d) => { b += d; }).on('end', () => ok([st, JSON.parse(b)])).on('error', no); });
  assert.deepEqual(await get('/hallo', { 'x-protokoll': '0' }), [200, { protocol: 1, version: '1.1.0', name: 'Host', system: process.platform, granted: { projects: 'alle', level: 'arbeiten', limits: true }, can: ['submit', 'verbrauch', 'antworten', 'plan', 'agenten', 'dateien'] }]);
  assert.equal((await get('/stand'))[0], 404);
  assert.equal((await get('/gibtsnicht/../x'))[0], 404);
  assert.equal((await get('/%'))[0], 500);
  h.destroy(); host.close();
});

test('Eine Aufnahme wartet auf ihre Gegenstelle, auch über einen Neustart', async () => {
  const { a, b, net } = await two();
  await until('Projekte', () => b.mix.projects.length === 3);
  const P = a.far(at('eins'));
  net.closed = true; net.cut();
  await until('offline', () => b.peer(a)!.status !== 'verbunden', 15_000);
  const dir = path.join(b.hub.recordingDir(P), '2026-12-22_10-00-00');
  fs.mkdirSync(path.join(dir, 'videos'), { recursive: true });
  for (const [f, x] of Object.entries({ 'session.json': '{}', 'x_mic.mp3': 'ton', 'videos/v1.mp4': 'film', 'input.jsonl': 'passwort', 'PROTOKOLL.md': 'pfade von hier' })) fs.writeFileSync(path.join(dir, f), x);
  b.hub.recorded(dir, P);
  assert.equal(b.seen.toasts.at(-1), 'remote.statusRecordingWaits');
  b.hub.close(); b.make(); b.recording = true; net.closed = false; b.hub.start();
  await ready(a, b); await wait(300);
  assert.equal(a.got.length, 0, 'der Recorder hat den Ordner noch offen');
  b.recording = false;
  await until('drüben', () => b.seen.recorded.length);
  assert.deepEqual(a.got.map((g) => [g.project, g.meeting, g.name]), [[at('eins'), '2026-12-22_10-00-00', 'videos/v1.mp4'], [at('eins'), '2026-12-22_10-00-00', 'x_mic.mp3'], [at('eins'), '2026-12-22_10-00-00', 'session.json']]);
  assert.deepEqual(b.seen.recorded, [[a.far('c:\\werkbank\\meetings\\2026-12-22_10-00-00'), P]]);
  assert.ok(!fs.existsSync(dir));

  // Von einem Linux-Rechner kommt der Ordner so zurück, wie er heißt: Klein geschrieben wäre er dort ein anderer
  a.posix = true;
  const round = path.join(b.hub.recordingDir(P), 'Runde'); fs.mkdirSync(round); fs.writeFileSync(path.join(round, 'x_mic.mp3'), 'ton'); b.hub.recorded(round, P);
  await until('auch dort drüben', () => b.seen.recorded.length === 2); assert.deepEqual(b.seen.recorded[1], [a.far('/srv/Werkbank/Meetings/Runde'), P]);

  // Dateien einer Aufnahme von drüben ansehen, aber nie die Tastendrücke
  const m: Meeting = { id: 'm1', projectId: at('eins'), name: 'Treffen', dir: 'C:\\m1', at: 1, durationS: 1, audio: [{ kind: 'mic', file: 'mic.mp3', offsetS: 0 }], videos: [], shots: [], attention: [], transcript: '', linked: false };
  a.files.set('m1/mic.mp3', { type: 'audio/mpeg', data: Buffer.from('ton') }); a.files.set('m1/input.jsonl', { type: 'text/plain', data: Buffer.from('passwort') });
  a.set({ meetings: [m] });
  await until('Meeting', () => b.mix.meetings.length);
  assert.equal((await b.hub.fileOf('meeting', a.far('m1'), 'mic.mp3')).length, 3);
  await assert.rejects(b.hub.fileOf('meeting', a.far('m1'), 'input.jsonl'));
  assert.equal(bare(a.far('m1')), 'm1'); assert.equal(safeName('a/b.txt'), 'b.txt');
});
