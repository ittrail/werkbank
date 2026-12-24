/**
 * Die Seite der App gegenüber dem Proxy: hält die Steuerverbindung, wählt an, nimmt Anrufe entgegen.
 * Der Proxy gilt als Gegner. Was er schickt, wird geprüft, und eine Leitung ist erst nach TLS (tunnel.ts) etwas wert.
 */
import { Duplex } from 'node:stream';
import WebSocket, { type ClientOptions } from 'ws';
import type { Key, Msg } from '../shared/i18n';
import { LATELY } from './client';
import { accessProof, signFor, spkiOf } from './identity';
import { provePart } from './parting';
import { BEAT, CHUNK, CLOSE, DEAD, GO, LOGIN_PURPOSE, MAX_ALLOW, MAX_CONTROL, MAX_FRAME, MAX_PARTINGS, PATHS, PIECES, RELAY_PROTOCOL, normalizeProxy, readFromProxy, type FromProxy, type ToProxy } from './protocol';
import { RelayError, accessFor, type Identity, type Line, type Parting, type Relay, type RelayErrorCode, type RelayEvents } from './types';

export interface AppRelay extends Relay {
  /** Nach dem Aufwachen des PCs oder einem Netzwechsel: sofort prüfen und neu verbinden, statt auf den nächsten Versuch zu warten */
  wakeUp(): void;
  /** Muss gleich zeigen, dass sie noch lebt */
  probe(): void;
  /** Seit eben wartet jemand: Der Abstand bis zum nächsten Versuch gilt neu */
  nudge(): void;
}
/** Nur für Tests: kürzere Zeiten */
export interface RelayTimes { first?: number; max?: number; beat?: number; dead?: number; answer?: number; pickup?: number; wake?: number }

/** Warum es keine Verbindung zum Proxy gibt. Alle Texte mit {host}. */
const FAULTS = {
  Address: 'remote.relayAddress', Unreachable: 'remote.relayUnreachable', Certificate: 'remote.relayCertificate', NotProxy: 'remote.relayNotProxy', Busy: 'remote.relayBusy',
  Version: 'remote.relayVersion', Refused: 'remote.relayRefused', Duplicate: 'remote.relayDuplicate', CodeNeeded: 'remote.relayCodeNeeded', CodeWrong: 'remote.relayCodeWrong', CodeExpired: 'remote.relayCodeExpired',
} satisfies Record<string, Key>;
type Fault = keyof typeof FAULTS;
/**
 * Der längste Abstand zwischen zwei Versuchen, solange jemand wartet und der Proxy vor weniger als LATELY noch da war: Unterwegs reißt es alle paar Sekunden ab, und wer gerade tippt, soll davon nicht immer länger warten.
 * Mehr als eine Anmeldung je Sekunde nimmt er nicht an, darum ist es länger, wenn er erreichbar ist und selbst auflegt.
 */
const HURRY_AWAY = 1000, HURRY = 3000, /** Kam so lange nichts, lohnt sich vor einer Anwahl die Frage, ob er noch da ist */ SILENT = 4000;
/** Dauert länger als die üblichen Pausen: Von selbst bessert sich hier so schnell nichts, und zwei gleiche Ausweise würden sich im Kreis verdrängen. */
const SLOW = 5 * 60_000, MAX_OPENING = 100, /** Mehr als der Proxy je Gerät zulässt; ein boshafter könnte sonst klingeln, bis der Speicher voll ist */ MAX_OPEN = 500;
const noop = (): void => {};
const options = (maxPayload: number): ClientOptions => ({ perMessageDeflate: false, followRedirects: false, handshakeTimeout: 15_000, maxPayload, ...PIECES });

export const createRelay = (url: string, identity: Identity, events: RelayEvents, times: RelayTimes = {}, /** Zugangscode, siehe accessFor */ code = '', /** Es ist der öffentliche */ shared = !!code && code === accessFor(url, '')): AppRelay => new Client(url, identity, events, times, code, shared);

class Client implements AppRelay {
  readonly url: string;
  status: Relay['status'] = 'verbindet';
  error?: Msg;
  private host = '';
  private t: Required<RelayTimes>;
  private ws?: WebSocket;
  private heard = 0;
  private since = 0;
  private tries = 0;
  private retry?: NodeJS.Timeout;
  /** Der nächste Versuch: seit wann er aussteht, wie lange er wartet und wie lange höchstens, falls jemand wartet */
  private next?: { at: number; wait: number; hurry: number };
  /** Wann der Proxy zuletzt noch da war */
  private stood = 0;
  private asking = false;
  private tick?: NodeJS.Timeout;
  private closed = false;
  /** undefined = noch nie gesetzt. Dann darf auch nichts hinaus, denn eine leere Liste hieße: alle trennen. */
  private allowed?: Set<string>;
  private partings: Parting[] = [];
  private online = new Set<string>();
  private invites = new Map<string, number>();
  private asked = new Map<number, { ok(m: FromProxy): void; no(e: RelayError): void; timer: NodeJS.Timeout }>();
  private count = 0;
  private opening = new Set<WebSocket>();
  private open = new Set<LineStream>();

  constructor(url: string, private me: Identity, private events: RelayEvents, times: RelayTimes, private code: string, private shared: boolean) {
    this.t = { first: 1000, max: 60_000, beat: BEAT, dead: DEAD, answer: 15_000, pickup: 20_000, wake: 5000, ...times };
    const good = normalizeProxy(url);
    this.url = good ?? url;
    if (!good) { this.status = 'offline'; this.error = this.text('Address'); this.closed = true; return; }
    this.host = new URL(good).host;
    let last = Date.now();
    this.tick = setInterval(() => {
      const now = Date.now(), slept = now - last > this.t.beat * 2.5; // Im Schlaf stehen auch die Uhren
      last = now;
      if (slept) return this.wakeUp();
      if (this.ws?.readyState === WebSocket.OPEN) { if (now - this.heard > this.t.dead) this.ws.terminate(); else this.ws.ping(); }
      for (const l of this.open) l.check(this.t.dead);
    }, this.t.beat);
    this.connect();
  }

  /* ---------------------------------------------------------------- Steuerverbindung */

  private text(f: Fault): Msg { return { k: FAULTS[f], p: { host: this.host || String(this.url).slice(0, 80) } }; }
  private set(status: Relay['status'], error?: Msg): void {
    if (this.status === status && JSON.stringify(this.error) === JSON.stringify(error)) return;
    this.status = status; this.error = error;
    this.events.status();
  }
  private say(m: ToProxy): void { if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(m)); }

  private connect(): void {
    clearTimeout(this.retry); this.next = undefined;
    if (this.closed) return;
    const ws = this.ws = new WebSocket(this.url.replace(/^http/, 'ws') + PATHS.control, options(MAX_CONTROL));
    let fault: Fault = 'Unreachable', signed = false;
    const alive = (): void => { this.heard = Date.now(); };
    ws.on('unexpected-response', (_req, res) => { fault = res.statusCode === 429 || res.statusCode === 503 ? 'Busy' : res.statusCode! >= 500 ? 'Unreachable' : 'NotProxy'; ws.terminate(); });
    ws.on('error', (e: NodeJS.ErrnoException) => { if (/CERT|SELF_SIGNED|ERR_TLS|UNABLE_TO/.test(e.code ?? '')) fault = 'Certificate'; });
    // Wer die Verbindung annimmt und dann schweigt, ist kein Proxy
    ws.on('open', () => { alive(); const t = setTimeout(() => { if (this.status !== 'verbunden' && this.ws === ws) { fault = 'NotProxy'; ws.terminate(); } }, this.t.answer); ws.once('close', () => clearTimeout(t)); });
    ws.on('ping', alive).on('pong', alive);
    ws.on('message', (data, binary) => {
      if (this.ws !== ws) return;
      alive();
      const m = binary ? undefined : readFromProxy(String(data));
      if (!m) return; // Unbekanntes darf ein neuerer Proxy schicken
      if (m.t === 'frage') {
        if (signed) return;
        signed = true;
        if (m.v !== RELAY_PROTOCOL) { fault = 'Version'; return ws.close(CLOSE.version); }
        this.say({ t: 'anmeldung', v: RELAY_PROTOCOL, id: this.me.id, host: this.host, spki: spkiOf(this.me.cert).toString('base64url'), sig: signFor(this.me, LOGIN_PURPOSE, [this.host, m.nonce, this.me.id]).toString('base64url'), ...(this.code ? { zugang: accessProof(this.code, this.host, m.nonce, this.me.id).toString('base64url') } : {}) });
      } else if (m.t === 'willkommen') { if (signed && this.status !== 'verbunden') this.welcome(); } else if (this.status === 'verbunden') this.handle(m);
    });
    ws.on('close', (code) => this.lost(ws, code, fault));
  }

  private welcome(): void {
    this.since = Date.now();
    this.tellAllowed();
    for (const [no, until] of this.invites) if (until > Date.now()) this.ask({ t: 'einladung', invite: no, ttl: until - Date.now() }).catch(noop); else this.invites.delete(no);
    this.set('verbunden');
  }

  private lost(ws: WebSocket, code: number, fault: Fault): void {
    if (this.ws !== ws) return;
    this.ws = undefined;
    const was = this.status === 'verbunden';
    if (was) this.stood = Date.now();
    if (was && Date.now() - this.since > 30_000) this.tries = 0; // sonst wächst der Abstand weiter, wenn der Proxy annimmt und gleich wieder auflegt
    const why: Fault | undefined = code === CLOSE.replaced ? 'Duplicate' : code === CLOSE.version ? 'Version' : code === CLOSE.access ? (this.shared ? 'CodeExpired' : this.code ? 'CodeWrong' : 'CodeNeeded') : code === CLOSE.denied || code === CLOSE.protocol ? 'Refused' : code === CLOSE.limit ? 'Busy' : was || code === CLOSE.ending ? undefined : fault;
    const part = 0.5 + Math.random() / 2, wait = Math.min(this.t.max, this.t.first * 2 ** Math.min(this.tries++, 10)) * part;
    this.next = { at: Date.now(), hurry: (why === undefined ? HURRY : why === 'Unreachable' ? HURRY_AWAY : Infinity) * part, wait: why === 'Duplicate' || why === 'Version' || why === 'CodeNeeded' || why === 'CodeWrong' || why === 'CodeExpired' ? SLOW * (1 + Math.random() / 2) : why === 'Busy' || why === 'Refused' ? Math.max(wait, this.t.max / 4) : wait };
    this.plan();
    for (const [n, a] of this.asked) { clearTimeout(a.timer); this.asked.delete(n); a.no(new RelayError('proxyWeg')); }
    this.set(why ? 'offline' : was ? 'verbindet' : this.status, why ? this.text(why) : was ? undefined : this.error);
    // Ohne Proxy weiß niemand, wer da ist. Nach dem Wiederverbinden kommt jede Anwesenheit neu.
    for (const id of this.online) { this.online.delete(id); this.events.presence(id, false); }
  }

  private handle(m: FromProxy): void {
    switch (m.t) {
      case 'da': {
        const now = new Set(m.ids.filter((id) => this.allowed?.has(id)));
        for (const id of this.online) if (!now.has(id)) this.seen(id, false);
        for (const id of now) this.seen(id, true);
        return;
      }
      case 'anwesend': return this.seen(m.id, m.da);
      case 'getrennt':
        // Quittiert wird nur, was gilt. Alles andere sagt der Proxy beim nächsten Verbinden wieder.
        if (this.allowed?.has(m.id)) { this.seen(m.id, false); if (!this.events.removed(m.id, m.beweis)) return; }
        return this.say({ t: 'quittung', id: m.id });
      case 'anruf': {
        const { id, invite } = m;
        if (id === this.me.id || (invite ? !((this.invites.get(invite) ?? 0) > Date.now()) : !this.allowed?.has(id)) || this.opening.size >= MAX_OPENING || this.open.size >= MAX_OPEN) return;
        this.line(m.key, id, !!invite).then((l) => { if (this.closed || (!invite && !this.allowed?.has(id))) l.stream.destroy(); else this.events.line(l, invite); }, noop);
        return;
      }
      case 'leitung': case 'ok': case 'fehler': {
        const a = this.asked.get(m.n);
        if (!a) return;
        this.asked.delete(m.n); clearTimeout(a.timer);
        if (m.t === 'fehler') a.no(new RelayError(m.code)); else a.ok(m);
      }
    }
  }
  private seen(id: string, on: boolean): void {
    if (!this.allowed?.has(id) || this.online.has(id) === on) return;
    if (on) this.online.add(id); else this.online.delete(id);
    this.events.presence(id, on);
  }

  private ask(m: { t: 'waehlen'; id: string } | { t: 'einladungWaehlen'; invite: string } | { t: 'einladung'; invite: string; ttl: number }): Promise<FromProxy> {
    return new Promise((ok, no) => {
      if (this.ws?.readyState !== WebSocket.OPEN || !this.since) return no(new RelayError('proxyWeg'));
      const n = ++this.count;
      if (Date.now() - this.heard > SILENT) this.probe();
      this.asked.set(n, { ok, no, timer: setTimeout(() => { this.asked.delete(n); no(new RelayError('proxyWeg')); }, this.t.answer) });
      this.say({ ...m, n });
    });
  }

  /* ---------------------------------------------------------------- Was die App benutzt */

  private tellAllowed(): void {
    if (!this.allowed) return;
    const getrennt = Object.fromEntries(this.partings.map((p) => [p.id, provePart(this.me, p)]));
    this.say({ t: 'erlaubt', ids: [...this.allowed], ...(this.partings.length ? { getrennt } : {}) });
  }
  allow(peerIds: string[], partings: Parting[] = []): void {
    this.allowed = new Set(peerIds.slice(0, MAX_ALLOW));
    this.partings = partings.filter((p) => !this.allowed!.has(p.id)).slice(-MAX_PARTINGS);
    for (const id of this.online) if (!this.allowed.has(id)) this.online.delete(id);
    for (const l of this.open) if (l.peerId && !this.allowed.has(l.peerId) && !l.invited) l.destroy();
    if (this.status === 'verbunden') this.tellAllowed();
  }
  async dial(peerId: string): Promise<Line> { return this.dialed(await this.ready({ t: 'waehlen', id: peerId }), peerId); }
  async dialInvite(invite: string): Promise<Line> { return this.dialed(await this.ready({ t: 'einladungWaehlen', invite })); }
  private ready(m: Parameters<Client['ask']>[0]): Promise<FromProxy> { return this.status === 'verbunden' ? this.ask(m) : Promise.reject(new RelayError('proxyWeg')); }
  private dialed(m: FromProxy, wanted?: string): Promise<Line> {
    return m.t === 'leitung' && (!wanted || m.id === wanted) ? this.line(m.key, m.id, !wanted) : Promise.reject(new RelayError('abgelehnt'));
  }
  async openInvite(invite: string, expires: number): Promise<void> {
    if (expires <= Date.now()) throw new RelayError('abgelehnt');
    this.invites.set(invite, expires); // vor der Antwort, denn der erste Anruf kann im selben Paket wie sie kommen
    try { await this.ready({ t: 'einladung', invite, ttl: expires - Date.now() }); } catch (e) { this.invites.delete(invite); throw e; }
  }
  closeInvite(invite: string): void { if (this.invites.delete(invite)) this.say({ t: 'einladungZu', invite }); }

  wakeUp(): void {
    if (this.closed) return;
    this.tries = 0;
    for (const l of this.open) l.probe(this.t.wake);
    const ws = this.ws;
    if (this.status !== 'verbunden' || ws?.readyState !== WebSocket.OPEN) {
      ws?.terminate();
      if (ws && this.status === 'verbunden') this.lost(ws, 1006, 'Unreachable'); else this.ws = undefined;
      return this.connect();
    }
    // Nach dem Schlaf sieht eine Verbindung oft noch heil aus und ist es nicht
    this.check(ws, () => this.connect());
  }
  private check(ws: WebSocket, then?: () => void): void {
    const asked = Date.now();
    ws.ping();
    setTimeout(() => { this.asking = false; if (this.ws === ws && this.heard < asked) { ws.terminate(); this.lost(ws, 1006, 'Unreachable'); then?.(); } }, this.t.wake).unref();
  }
  probe(): void { if (!this.asking && this.status === 'verbunden' && this.ws?.readyState === WebSocket.OPEN) { this.asking = true; this.check(this.ws); } }
  nudge(): void { this.plan(); }
  private plan(): void {
    const n = this.next;
    if (!n || this.closed) return;
    const wait = Date.now() - this.stood < LATELY && this.events.wanted?.() ? Math.min(n.wait, n.hurry) : n.wait;
    clearTimeout(this.retry);
    this.retry = setTimeout(() => this.connect(), Math.max(0, n.at + wait - Date.now()));
  }

  close(): void {
    clearTimeout(this.retry); clearInterval(this.tick);
    this.closed = true; this.online.clear(); this.invites.clear();
    const ws = this.ws;
    this.ws = undefined;
    if (ws) { const t = setTimeout(() => ws.terminate(), 1000); ws.once('close', () => clearTimeout(t)); ws.close(1000); }
    for (const a of this.asked.values()) { clearTimeout(a.timer); a.no(new RelayError('proxyWeg')); }
    this.asked.clear();
    for (const o of this.opening) o.terminate();
    for (const l of this.open) l.destroy();
    this.status = 'offline';
  }

  /* ---------------------------------------------------------------- Leitungen */

  /** Löst einen Einmalschlüssel ein. Erfüllt, sobald auch die andere Seite an der Leitung ist. */
  private line(key: string, peerId: string, invited = false): Promise<Line> {
    return new Promise((ok, no) => {
      const ws = new WebSocket(this.url.replace(/^http/, 'ws') + PATHS.line + key, options(MAX_FRAME));
      const done = (): boolean => { clearTimeout(timer); return this.opening.delete(ws); };
      const fail = (code: RelayErrorCode): void => { if (done()) { ws.terminate(); no(new RelayError(code, code === 'offline')); } };
      const timer = setTimeout(() => fail('offline'), this.t.pickup);
      this.opening.add(ws);
      ws.on('error', noop);
      ws.on('unexpected-response', (_req, res) => fail(res.statusCode === 429 || res.statusCode === 503 ? 'ueberlastet' : 'abgelehnt'));
      ws.on('close', (code) => fail(code === CLOSE.notPicked ? 'offline' : code === CLOSE.limit ? 'ueberlastet' : 'proxyWeg'));
      ws.once('message', (data, binary) => {
        if (binary || String(data) !== GO) return fail('abgelehnt');
        if (!done()) return;
        // Hier und nicht später: Schon im selben Paket können die ersten Daten folgen
        const stream = new LineStream(ws, peerId, invited);
        this.open.add(stream);
        stream.once('close', () => this.open.delete(stream));
        ok({ stream, peerId });
      });
    });
  }
}

/**
 * Eine Leitung als Duplex. Nicht ws.createWebSocketStream: Das macht aus einem Abriss ein ordentliches Ende, schickt Riesenstücke am Stück
 * und merkt nicht, wenn die Gegenseite verstummt. end() schließt wie dort beide Richtungen, sobald alles Geschriebene draußen ist.
 */
class LineStream extends Duplex {
  private heard = Date.now();
  constructor(private ws: WebSocket, readonly peerId: string, readonly invited: boolean) {
    super({ allowHalfOpen: false, readableHighWaterMark: 4 * CHUNK, writableHighWaterMark: 4 * CHUNK });
    const alive = (): void => { this.heard = Date.now(); };
    this.on('error', noop); // Ein Abriss, bevor jemand zuhört, soll die App nicht beenden
    ws.on('ping', alive).on('pong', alive);
    ws.on('message', (data: Buffer, binary) => {
      alive();
      if (this.destroyed || this.readableEnded) return;
      if (!binary) return void this.destroy(new Error('Unerwartete Nachricht vom Proxy'));
      if (!this.push(data) && !this.writableEnded) ws.pause(); // nach end() muss die Antwort auf das Schließen noch durch
    });
    ws.on('close', (code) => { if (code === 1000 || this.writableFinished) this.push(null); else this.destroy(Object.assign(new Error('Leitung abgerissen'), { code: 'ECONNRESET' })); });
  }
  override _read(): void { if (this.ws.isPaused) { this.heard = Date.now(); this.ws.resume(); } }
  override _write(chunk: Buffer, _enc: BufferEncoding, cb: (e?: Error | null) => void): void {
    const next = (at: number): void => {
      // Legt die andere Seite gerade auf, geht Geschriebenes verloren wie bei TCP auch. Ein Fehler würde mitreißen, was von ihr noch ungelesen ist.
      if (this.ws.readyState === WebSocket.CLOSED) return cb(Object.assign(new Error('Leitung geschlossen'), { code: 'EPIPE' }));
      if (this.ws.readyState !== WebSocket.OPEN) return cb();
      const end = at + CHUNK;
      this.ws.send(chunk.subarray(at, end), { binary: true }, (e) => { if (e) cb(this.ws.readyState === WebSocket.CLOSING ? null : e); else if (end < chunk.length) next(end); else cb(); });
    };
    next(0);
  }
  override _final(cb: (e?: Error | null) => void): void { this.ws.close(1000); this.ws.resume(); cb(); }
  override _destroy(e: Error | null, cb: (e?: Error | null) => void): void {
    if (e) this.ws.terminate();
    else if (this.ws.readyState !== WebSocket.CLOSED) { const t = setTimeout(() => this.ws.terminate(), 2000); this.ws.once('close', () => clearTimeout(t)); this.ws.close(1000); this.ws.resume(); }
    cb(e);
  }
  /** Angehalten kommt auch kein Ping durch; dann sagt die Stille nichts. */
  check(dead: number): void { if (this.ws.isPaused) this.heard = Date.now(); else if (Date.now() - this.heard > dead) this.destroy(Object.assign(new Error('Leitung verstummt'), { code: 'ETIMEDOUT' })); }
  probe(ms: number): void {
    const asked = Date.now();
    if (this.ws.readyState !== WebSocket.OPEN) return;
    this.ws.ping();
    setTimeout(() => { if (!this.destroyed && !this.ws.isPaused && this.heard < asked) this.destroy(Object.assign(new Error('Leitung verstummt'), { code: 'ETIMEDOUT' })); }, ms).unref();
  }
}
