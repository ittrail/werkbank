/**
 * Eine Gegenstelle, wie ich sie benutze: HTTP/2-Client im Tunnel (docs/VERBINDUNGEN.md, Abschnitt 3). Hält die Leitung, verbindet nach einem Abriss neu,
 * führt den Stand von drüben und hängt offene Terminals von selbst wieder an. Alle Kennungen hier sind die der Gegenstelle, ohne Kurznamen.
 */
import { randomBytes } from 'node:crypto';
import http2, { type ClientHttp2Session, type ClientHttp2Stream, type OutgoingHttpHeaders } from 'node:http2';
import { pipeline, type Readable } from 'node:stream';
import type { TermExit, TermInfo } from '../shared/api';
import { msg, type Msg } from '../shared/i18n';
import { systemOf } from '../shared/peer';
import { ITSELF } from '../shared/terminal';
import type { PeerInfo, PeerSystem, State } from '../shared/types';
import { EXIT, fit, one, TERM, type Fit } from './routes';
import { apply, blank, clean } from './sync';
import { PROTOCOL, RelayError, type Secure, type TermSink } from './types';
import { budget, cut, exactly, GRACE, H2, LINE_WINDOW, over, parse, PeerError, readAll, readLines, watchdog } from './wire';

export interface ClientOptions {
  /** Neue, bewiesene Leitung. Scheitert mit RelayError oder TunnelError */
  dial(): Promise<Secure>;
  /** Wie die Gegenstelle in Meldungen heißt */
  name(): string;
  /** Verbindung, Freigabe oder Stand haben sich geändert */
  change(): void;
  /** system fehlt, wenn nur der Name gewechselt hat */
  hello(h: { name: string; version: string; system?: PeerSystem }): void;
  term(t: TermInfo): void;
  exit(e: TermExit): void;
  /** Die Gegenstelle ist bewiesen und will diesen PC nicht (mehr) kennen */
  refused(): void;
  /** Der Proxy behauptet ohne Beweis, sie habe getrennt */
  doubted?(): boolean;
  /** Sie kennt von diesem PC noch keine oder keine Eingabe mehr: Was hier zu sehen ist, muss man ihr sagen */
  forgotten(): void;
  /** Das kam nicht an, oder niemand weiß, ob es ankam. Was kurz hintereinander kam, zusammen. */
  unsent?(lost: Unsent[]): void;
  /** Steht die Verbindung zum Proxy? Nur dann heißt sein „nicht da“ auch, dass sie weg ist */
  relayed?(): boolean;
  /** Ab jetzt wartet hier jemand, und es steht keine Leitung */
  waits?(): void;
  /** Die Leitung bestätigt nichts mehr. Ist sie tot, ist es die Verbindung zum Proxy meist auch */
  doubtRelay?(): void;
}
/** Getipptes, das nicht ankam. text kann ein Passwort enthalten: nie zeigen, nie ins Protokoll. maybe = Es riss dabei ab, vielleicht kam es noch an. Sonst ging es nie hinaus. gone = Es kam an, aber das Terminal ist zu Ende oder nicht mehr freigegeben. asked = Dort stand schon eine andere Frage als hier. */
export interface Unsent { ptyId: string; text: string; chars: number; maybe: boolean; why?: 'gone' | 'asked' }
/** Ein Terminal beim Zusehen. fresh: Ab hier kommt der ganze Inhalt noch einmal, das Bisherige gehört weg. */
export interface FarSink extends Omit<TermSink, 'live' | 'asks'> {
  fresh(): void;
  /** left wie bei Api.onTermData */
  data(d: string, left?: number): void;
  /** Die andere Seite gibt es nicht her: nicht mehr freigegeben, oder längst zu Ende. Welches, sagt sie nicht */
  away(): void;
}
export interface FarFile { status: number; type: string; length: number; range?: string; body: Readable }
export interface Source { size: number; stream(): NodeJS.ReadableStream }

/** So lange darf eine Leitung weg sein, bevor es jemand erfährt */
export const HOLD = 6000;
/** Wer so lange nicht angewählt wurde, wird wieder sofort angewählt, sobald er da ist. RARE = wenn kaum Aussicht besteht */
const RESTED = 60_000, RARE = 10 * 60_000;
const WAIT = 8000, CONNECT = 25_000, INPUT_AGE = 15_000, MAX_REPLY = 64e6, /** Name, Version und Freigabe */ MAX_HELLO = 100_000, MAX_STATE = 64e6, MAX_UNSAID = 16e6, UPLOAD_IDLE = 90_000;
/** Der längste Abstand zwischen zwei Versuchen, solange jemand wartet und die Leitung vor weniger als LATELY noch stand */
const HURRY = 2000;
export const LATELY = 120_000;
/** Ist eine Eingabe so lange nicht bestätigt, muss die Leitung in PROBE Schlägen zeigen, dass sie noch lebt. Im Funkloch stirbt sie sonst unbemerkt und reißt alles Getippte mit. GATHER = so lange sammelt sich, was zu melden ist */
const UNHEARD = 2000, PROBE = 4, GATHER = 700, MAX_TOLD = 1e6;
const SAME: Fit = { strict: false, id: (_of, id) => id };
const isMsg = (v: unknown): Msg => (fit({ t: 'msg' }, v, SAME) as Msg | undefined) ?? msg('remote.errFailed');

class Reader {
  id = ''; pos = 0;
  /** Bis zu dieser Stelle ist es Verlauf. Eine Werkbank bis 1.1 sagt es nicht, dort gilt alles als laufend */
  past = 0;
  /** Marke der Frage, die hier zu sehen ist, siehe src/kern/fragen.ts. Eine ältere Werkbank schickt keine */
  asks = '';
  stream?: ClientHttp2Stream;
  retry?: NodeJS.Timeout;
  constructor(readonly ptyId: string, public sink: FarSink) {}
}

export class PeerClient {
  /** So wie die Oberfläche es zeigt: Ein Aussetzer von ein paar Sekunden ist keine Meldung wert */
  status: 'verbunden' | 'verbindet' | 'offline' | 'versionen' = 'offline';
  granted: PeerInfo['granted'] = null;
  /** Was sie über den Anfang hinaus kann, seit der letzten Begrüßung */
  can: string[] = [];
  state?: State;
  lastSeen = 0;
  private session?: ClientHttp2Session;
  private busy = false;
  private closed = false;
  private there = false;
  /** Vergebliche Anwahlen in Folge und wann die letzte endete */
  private tries = 0;
  private tried = 0;
  private timer?: NodeJS.Timeout;
  private hold?: NodeJS.Timeout;
  /** Seit wann die jetzige Leitung steht. Jede neue hat einen anderen Wert */
  since = 0;
  private waiting = new Set<() => void>();
  private readers = new Map<string, Reader>();
  /** Kennung dieses Laufs: Der Host merkt sich dazu, bis zu welcher Eingabe er gekommen ist */
  private readonly run = randomBytes(12).toString('base64url');
  private count = 0;
  private unsaid: { n: number; line: string; at: number; /** ging schon einmal hinaus */ sent: boolean; /** nur Getipptes */ typed?: [id: string, text: string] }[] = [];
  private held = 0;
  private pipe?: ClientHttp2Stream;
  /** Wann zuletzt eine Leitung stand und riss */
  private torn = 0;
  private heard: () => number = () => 0;
  private ear?: NodeJS.Timeout;
  /** Hier wurde etwas verworfen, das die Gegenstelle nie bekam */
  private dropped = false;
  private missed: Unsent[] = [];
  private telling?: NodeJS.Timeout;

  constructor(private o: ClientOptions) {}

  get connected(): boolean { return !!this.session; }
  /** Eingaben sind noch nicht bestätigt, oder jemand hat ein Terminal offen */
  get wanted(): boolean { return !this.closed && (this.unsaid.length > 0 || [...this.readers.values()].some((r) => r.sink !== NOBODY)); }

  /* ---------------------------------------------------------------- Verbinden */

  /**
   * Der Proxy sagt, ob die Gegenstelle da ist. Eine Leitung, die noch steht, glaubt ihm das Gegenteil nicht. Den Abstand zwischen zwei Anwahlen hebt sein Wort nicht auf,
   * sonst ließe er diesen PC mit „weg“ und „da“ im Wechsel ohne Pause wählen; erst nach RESTED zählt sie wieder als neu.
   */
  online(there: boolean): void {
    this.there = there;
    if (this.session || this.busy) return;
    if (!there) return this.settle();
    if (Date.now() - this.tried > RESTED) this.tries = 0;
    const rest = this.tried + this.pace() - Date.now();
    if (rest > 0) this.plan(rest); else this.dial();
  }
  /** Der Proxy sagt, sie habe getrennt, und kann es nicht belegen: selten nachsehen, ob es stimmt */
  doubt(): void { this.there = false; if (!this.session && !this.busy) { this.settle(); this.plan(RARE); } }
  /** Nach dem Aufwachen: Was vorher stand, ist fast immer tot */
  kick(): void { this.tries = 0; if (this.session) this.session.destroy(); else this.dial(); }
  close(): void {
    this.closed = true;
    clearTimeout(this.timer); clearTimeout(this.hold); clearInterval(this.ear); clearTimeout(this.telling);
    for (const r of this.readers.values()) clearTimeout(r.retry);
    this.readers.clear();
    const s = this.session;
    this.session = undefined;
    s?.destroy();
    this.status = 'offline';
    for (const w of [...this.waiting]) w();
  }

  private set(s: PeerClient['status']): void {
    if (s === 'verbunden' || s === 'versionen') { clearTimeout(this.hold); this.hold = undefined; }
    if (this.status === s) return;
    this.status = s;
    this.o.change();
  }
  /** Keine Leitung: nach einer Schonfrist zeigen, wie es steht */
  private settle(): void {
    if (this.closed || this.hold) return;
    const show = (): void => { this.hold = undefined; if (!this.session && this.status !== 'versionen') this.set(this.there ? 'verbindet' : 'offline'); };
    if (this.status === 'verbunden') this.hold = setTimeout(show, HOLD); else show();
  }
  private dial(): void {
    clearTimeout(this.timer);
    if (!this.closed && !this.busy && !this.session) void this.connect();
  }
  /** So lange nach der letzten Anwahl kommt frühestens die nächste */
  private pace(): number { return this.tries && Math.min(this.wanted && Date.now() - this.torn < LATELY ? HURRY : 30_000, 300 * 2 ** Math.min(this.tries - 1, 8)) * (0.6 + Math.random() * 0.4); }
  /** Seit eben wartet jemand: Der Abstand bis zum nächsten Versuch gilt neu, hier und am Proxy */
  private hurry(): void {
    if (this.session || this.closed) return;
    if (this.there && !this.busy) this.plan(Math.max(0, this.tried + this.pace() - Date.now()));
    this.o.waits?.();
  }
  private again(ms?: number): void {
    this.tries++; this.tried = Date.now();
    // Ist sie nicht da, meldet der Proxy ihre Rückkehr. Der seltene Versuch ist nur für den Fall, dass die Meldung verloren ging
    this.plan(ms ?? (this.there ? this.pace() : this.o.doubted?.() ? RARE : 60_000));
  }
  private plan(ms: number): void {
    clearTimeout(this.timer);
    if (this.closed) return;
    this.timer = setTimeout(() => this.dial(), ms);
    this.timer.unref();
  }

  private async connect(): Promise<void> {
    this.busy = true;
    if (this.status === 'offline' && this.there) this.set('verbindet');
    let session: ClientHttp2Session | undefined, slow: NodeJS.Timeout | undefined;
    try {
      const sec = await this.o.dial();
      if (this.closed) return void sec.socket.destroy();
      if (sec.socket.destroyed) throw new Error('abgerissen'); // HTTP/2 merkt das sonst erst nach zwanzig Sekunden
      const s = session = http2.connect('https://werkbank', { ...H2, createConnection: () => sec.socket });
      s.on('error', () => { /* close folgt */ }).on('stream', (x) => cut(x));
      s.once('connect', () => s.setLocalWindowSize(LINE_WINDOW));
      const quiet = watchdog(() => sec.socket.bytesRead, () => s.destroy(), () => { if (!s.destroyed) s.ping(() => { /* zählt als Lebenszeichen */ }); });
      s.once('close', () => { quiet(); sec.socket.destroy(); this.lost(s); });
      // Die Frist gilt für sich: Käme von der Leitung nie ein Ende, wählte sonst bis zum Neustart niemand mehr. Mit jedem Stück des ersten Stands beginnt sie neu,
      // denn über ein schwaches Netz braucht ein großer länger, und jeder Versuch finge wieder von vorn an
      let more = (): void => {};
      const late = new Promise<never>((_, no) => { more = () => { clearTimeout(slow); slow = setTimeout(() => { s.destroy(); no(new Error('zu langsam')); }, CONNECT); }; more(); });
      const hello = parse((await Promise.race([this.ask(s, { ':path': '/hallo', 'x-protokoll': String(PROTOCOL) }, undefined, MAX_HELLO), late])).toString('utf8'));
      const version = String(hello?.version ?? '').slice(0, 40);
      this.o.hello({ name: String(hello?.name ?? ''), version, system: systemOf(hello?.system) });
      if (hello?.protocol !== PROTOCOL) { s.destroy(); this.granted = null; this.set('versionen'); return this.again(RARE); }
      this.can = Array.isArray(hello.can) ? hello.can.filter((x: unknown) => typeof x === 'string' && /^\w{1,40}$/.test(x)).slice(0, 50) : [];
      this.grant(hello.granted);
      await Promise.race([this.stand(s, version, more), late]);
      if (s.destroyed || this.closed) throw new Error('abgerissen');
      this.session = s; this.since = this.lastSeen = Date.now(); this.heard = () => sec.socket.bytesRead;
      this.startInput(s);
      for (const r of this.readers.values()) this.watch(r);
      this.set('verbunden');
      this.o.change();
      for (const w of [...this.waiting]) w();
    } catch (e) {
      session?.destroy();
      if (this.closed) return;
      if ((e as { code?: string }).code === 'abgelehnt' && !(e instanceof RelayError)) this.o.refused();
      if (e instanceof RelayError && e.code === 'offline' && !e.there) this.there = false;
      this.settle(); this.again();
    } finally { clearTimeout(slow); this.busy = false; }
  }
  private lost(s: ClientHttp2Session): void {
    if (this.session !== s) return;
    this.session = undefined; this.pipe = undefined;
    this.lastSeen = this.torn = Date.now();
    if (Date.now() - this.since > 10_000) this.tries = 0;
    this.settle(); this.again();
  }
  private grant(g: any): void {
    const level = fit(one('lesen', 'arbeiten'), g?.level, SAME) as 'lesen' | 'arbeiten', projects = fit(one('keine', 'auswahl', 'alle'), g?.projects, SAME) as 'keine' | 'auswahl' | 'alle';
    const limits = typeof g?.limits === 'boolean' ? { limits: g.limits as boolean } : {};
    if (this.granted?.level !== level || this.granted.projects !== projects || this.granted.limits !== limits.limits) { this.granted = { projects, level, ...limits }; this.o.change(); }
  }

  /** Erfüllt, sobald der erste ganze Stand da ist. more meldet bis dahin jedes Stück davon */
  private stand(s: ClientHttp2Session, version: string, more: () => void): Promise<void> {
    return new Promise((ok, no) => {
      const r = s.request({ ':path': '/stand' });
      let state: State | undefined, got = 0;
      // Eine Gegenstelle schickt höchstens alle 400 ms einen Unterschied. Jeder kostet hier Rechenzeit, egal wie klein er ist
      const pay = budget(5000, 500);
      r.on('data', (d: Buffer) => { got += d.length; if (!state) more(); });
      r.on('error', no).once('close', () => { no(new Error('abgerissen')); s.destroy(); }); // ohne Stand ist die Leitung nichts wert
      readLines(r, MAX_STATE, (x) => {
        if (!pay(x?.t === 'stand' ? 50 : 1)) return cut(r);
        if (x?.t === 'stand') {
          state = apply(state ?? blank(), clean(x.x));
          // Was auf einmal zu groß wäre, ist es auch in Stücken
          if (got > MAX_STATE) { if (JSON.stringify(state).length > MAX_STATE) return cut(r); got = 0; }
          this.state = state; this.lastSeen = Date.now(); ok(); if (this.session === s) this.o.change();
        }
        else if (x?.t === 'freigabe') { this.grant(x.x); if (typeof x.x?.name === 'string') this.o.hello({ name: x.x.name, version }); }
        else if (x?.t === 'term') { const t = fit(TERM, x.x, SAME) as TermInfo | undefined; if (t) this.o.term(t); }
        else if (x?.t === 'ende') { const e = fit(EXIT, x.x, SAME) as TermExit | undefined; if (e) this.ended(e); }
      });
    });
  }

  /** Die Leitung, solange auf ihr noch etwas hinausgeht. Ist sie zu und hat es nur noch nicht gemeldet, gilt sie ab jetzt als verloren */
  private usable(): ClientHttp2Session | undefined { if (this.session?.destroyed) this.lost(this.session); return this.session; }
  /** Wartet kurz, falls gerade neu verbunden wird */
  private ready(ms = WAIT): Promise<ClientHttp2Session> {
    return new Promise((ok, no) => {
      const s = this.usable(), from = Date.now();
      if (s) return ok(s);
      // Nach der Uhr, denn im Schlaf stehen Zeitgeber: Was vor dem Zuklappen wartete, ginge sonst Stunden später hinaus
      const done = (): void => { clearTimeout(t); this.waiting.delete(done); const s = this.usable(); if (s && Date.now() - from <= ms) ok(s); else no(new PeerError(msg('remote.errOffline', { name: this.o.name() }))); };
      const t = setTimeout(done, this.closed || (this.status !== 'verbunden' && !this.there) ? 0 : ms);
      this.waiting.add(done);
      if (!this.busy && this.there) this.dial();
    });
  }

  /**
   * Kopf der Antwort abwarten. Alles ab 400 kommt als PeerError mit dem Text der Gegenstelle. send schickt den Inhalt, ohne send gibt es keinen.
   * Endet die Leitung im selben Durchgang, in dem der Kopf kommt, ist 'close' schon vorbei, bis hier jemand weiterliest, und käme nie mehr: Wer darauf wartete, hinge für immer.
   * Eine leere Antwort ist da ebenfalls schon zu Ende, aber ganz.
   */
  private async open(s: ClientHttp2Session, h: OutgoingHttpHeaders, send?: (r: ClientHttp2Stream) => void): Promise<{ r: ClientHttp2Stream; head: http2.IncomingHttpHeaders }> {
    const x = await this.head(s, h, send);
    if (over(x.r) === 'abgerissen') throw new PeerError(msg('remote.errLost', { name: this.o.name() }));
    return x;
  }
  private head(s: ClientHttp2Session, h: OutgoingHttpHeaders, send?: (r: ClientHttp2Stream) => void): Promise<{ r: ClientHttp2Stream; head: http2.IncomingHttpHeaders }> {
    return new Promise((ok, no) => {
      const lost = (): void => no(new PeerError(msg('remote.errLost', { name: this.o.name() })));
      let r: ClientHttp2Stream;
      try { r = s.request(h, { endStream: !send }); } catch { return lost(); }
      r.on('error', lost).once('close', lost);
      send?.(r);
      r.once('response', (head) => {
        r.off('close', lost);
        if (Number(head[':status']) < 400 || head[':status'] === 416) return ok({ r, head });
        readAll(r, 100_000).then((b) => no(Object.assign(new PeerError(isMsg(JSON.parse(b.toString('utf8')).e)), { status: head[':status'] })), lost).catch(lost).finally(() => cut(r));
      });
    });
  }
  private async ask(s: ClientHttp2Session, h: OutgoingHttpHeaders, body?: string, max = MAX_REPLY): Promise<Buffer> {
    const { r } = await this.open(s, h, body === undefined ? undefined : (q) => q.end(body));
    try { return await readAll(r, max); } catch { throw new PeerError(msg('remote.errLost', { name: this.o.name() })); }
  }

  /* ---------------------------------------------------------------- Aufrufe und Eingaben */

  /** Ruft eine Methode drüben auf. Wiederholt wird nie: Der Befehl könnte angekommen sein, bevor die Leitung riss. wait = so lange höchstens auf eine Leitung warten; wer früher aufgibt, muss es nennen, sonst geht der Befehl danach noch hinaus */
  async call(method: string, args: readonly unknown[], wait?: number): Promise<unknown> {
    const s = await this.ready(wait), b = await this.ask(s, { ':method': 'POST', ':path': `/ruf/${encodeURIComponent(method)}` }, JSON.stringify(args));
    try { return parse(b.toString('utf8')).v; } catch { throw new PeerError(msg('remote.errFailed')); }
  }

  /** write, resize und viewing in genau dieser Reihenfolge. Was bei einem Abriss offen ist, kommt nach dem Wiederverbinden, aber nichts Altes und nichts doppelt. false = verworfen */
  input(method: 'write' | 'resize' | 'viewing', args: readonly unknown[]): boolean {
    // Nach einem Abriss gilt Getipptes so lange, wie es auch auf die Leitung warten dürfte. Nur wenn sie nachweislich nicht da ist, hat das keinen Sinn
    const soon = Date.now() - this.torn < INPUT_AGE && (this.there || !this.o.relayed?.());
    if (this.closed || !(this.session || soon || this.status === 'verbunden')) return false;
    const x: PeerClient['unsaid'][number] = { n: this.count + 1, line: '', at: Date.now(), sent: !!this.pipe };
    // Eine ältere Werkbank überliest das Vierte
    x.line = JSON.stringify(method === 'write' ? [x.n, method, args, { q: this.readers.get(String(args[0]))?.asks ?? '' }] : [x.n, method, args]) + '\n';
    if (method === 'write') x.typed = args as [string, string];
    // So viel unbestätigte Eingabe heißt: Drüben hört niemand mehr zu
    if (this.held + x.line.length > MAX_UNSAID) return false;
    this.count++;
    this.held += x.line.length;
    this.unsaid.push(x);
    this.pipe?.write(x.line);
    this.listen();
    if (!this.session) this.hurry();
    return true;
  }
  /** Getipptes. Was nicht hinausgeht, wird gemeldet */
  write(id: string, text: string): void {
    for (let i = 0; i < text.length; i += 200_000) {
      if (this.input('write', [id, text.slice(i, i + 200_000)])) continue;
      // Der Rest geht dann auch nicht mehr hinaus, sonst käme die Mitte eines Textes an
      return this.miss(id, text.slice(i));
    }
  }
  /** Diese Eingabe kommt nicht an. Gemeldet wird gebündelt: Wer ohne Leitung tippt, bekommt sonst je Taste eine Meldung */
  miss(id: string, text: string, maybe = false, why?: Unsent['why']): void {
    if (!text || ITSELF.test(text) || this.closed) return;
    let u = this.missed.find((m) => m.ptyId === id && m.maybe === maybe && m.why === why);
    if (!u) this.missed.push(u = { ptyId: id, text: '', chars: 0, maybe, ...(why ? { why } : {}) });
    u.text += text.slice(0, MAX_TOLD - u.text.length); u.chars += [...text].length;
    this.telling ??= setTimeout(() => { const all = this.missed; this.missed = []; this.telling = undefined; this.o.unsent?.(all); }, GATHER);
  }
  /** Getipptes von vor einer Minute will niemand mehr losschicken */
  private drop(which = this.unsaid): void {
    const gone = new Set(which);
    this.unsaid = this.unsaid.filter((u) => !gone.has(u)); this.held = this.unsaid.reduce((n, u) => n + u.line.length, 0); this.dropped = true;
    for (const u of gone) if (u.typed) this.miss(...u.typed, true);
  }
  /** Solange etwas unbestätigt ist: Bleibt es zu lange still, ist die Leitung tot. Steht gar keine, verfällt es */
  private listen(): void {
    if (this.ear) return;
    let last = -1, quiet = 0;
    // Gezählt werden Schläge, nicht Zeit, wie bei watchdog
    this.ear = setInterval(() => {
      const s = this.session, u = this.unsaid[0];
      if (!u) { clearInterval(this.ear); this.ear = undefined; return; }
      if (!s) { if (Date.now() - u.at > INPUT_AGE) this.drop(); return; }
      if (Date.now() - u.at < UNHEARD) { quiet = 0; return; }
      const n = this.heard();
      if (n !== last) { last = n; quiet = 0; }
      if (!quiet++) { if (!s.destroyed) s.ping(() => { /* zählt als Lebenszeichen */ }); this.o.doubtRelay?.(); } else if (quiet > PROBE) s.destroy();
    }, 1000);
    this.ear.unref();
  }
  private startInput(s: ClientHttp2Session): void {
    const r = s.request({ ':method': 'POST', ':path': '/eingabe', 'x-lauf': this.run }, { endStream: false });
    let first = true;
    this.pipe = undefined;
    r.on('error', () => { /* close folgt */ }).once('close', () => { if (this.pipe === r) this.pipe = undefined; if (this.session === s && !s.destroyed) s.destroy(); });
    readLines(r, 1000, (x) => {
      if (!Number.isSafeInteger(x?.a) || this.session !== s) return;
      let k = 0;
      // no: angekommen, aber das Terminal gab es nicht mehr, oder es ist nicht mehr freigegeben. q: Es hätte eine Frage beantwortet, die hier noch nicht zu sehen war. Eine ältere Werkbank sagt es nicht
      const why = (n: number): Unsent['why'] => (Array.isArray(x.no) && x.no.includes(n) ? 'gone' : Array.isArray(x.q) && x.q.includes(n) ? 'asked' : undefined);
      while (k < this.unsaid.length && this.unsaid[k].n <= x.a) { const u = this.unsaid[k++]; this.held -= u.line.length; const w = why(u.n); if (u.typed && w) this.miss(...u.typed, false, w); }
      this.unsaid.splice(0, k);
      if (!first) return;
      first = false;
      // Erst jetzt steht fest, was angekommen ist
      const old = Date.now() - INPUT_AGE;
      if (this.unsaid.some((u) => u.at < old)) this.drop();
      // Drüben weiß niemand mehr, wie weit es war: Was schon einmal hinausging, könnte ausgeführt sein und stünde sonst doppelt da
      else if (x.a === 0 && this.unsaid.some((u) => u.sent)) this.drop(this.unsaid.filter((u) => u.sent));
      for (const u of this.unsaid) { r.write(u.line); u.sent = true; }
      this.pipe = r;
      const again = x.a === 0 || this.dropped;
      this.dropped = false;
      if (again) this.o.forgotten();
    });
  }

  /* ---------------------------------------------------------------- Terminals */

  /** Sieht einem Terminal zu, auch über Abrisse hinweg. Liefert das Abhängen; wer bald wiederkommt, macht dort weiter, wo er war. */
  attach(ptyId: string, sink: FarSink): () => void {
    let r = this.readers.get(ptyId);
    if (r) { r.sink = sink; clearTimeout(r.retry); } else this.readers.set(ptyId, r = new Reader(ptyId, sink));
    const mine = r;
    if (!mine.stream) this.watch(mine);
    this.hurry();
    return () => {
      if (mine.sink !== sink) return;
      const s = mine.stream;
      mine.stream = undefined;
      cut(s);
      clearTimeout(mine.retry);
      mine.sink = NOBODY;
      mine.retry = setTimeout(() => { if (mine.sink === NOBODY && this.readers.get(ptyId) === mine) this.readers.delete(ptyId); }, GRACE);
      mine.retry.unref();
    };
  }
  /** Beim nächsten Anhängen kommt der ganze Inhalt */
  forget(ptyId: string): void { const r = this.readers.get(ptyId); if (r) { const s = r.stream; r.stream = undefined; r.id = ''; cut(s); } }

  private watch(r: Reader): void {
    const s = this.session;
    if (!s || s.destroyed || r.sink === NOBODY || this.readers.get(r.ptyId) !== r) return;
    clearTimeout(r.retry);
    let q: ClientHttp2Stream;
    try { q = s.request({ ':path': `/terminal/${encodeURIComponent(r.ptyId)}`, ...(r.id ? { 'x-ab': `${r.id}:${r.pos}` } : {}) }); } catch { return; }
    r.stream = q;
    const on = (): boolean => r.stream === q, gone = (code?: number): void => { if (on()) { r.stream = undefined; this.readers.delete(r.ptyId); if (code === undefined) r.sink.away(); else r.sink.end(code); } };
    q.on('error', () => { /* close folgt */ });
    q.once('response', (h) => { if (Number(h[':status']) === 404 || Number(h[':status']) === 403) { gone(); cut(q); } });
    q.once('close', () => { if (!on()) return; r.stream = undefined; if (this.session === s) r.retry = setTimeout(() => this.watch(r), 500); });
    readLines(q, 20e6, (x) => {
      if (!on()) return;
      if (typeof x?.d === 'string') {
        const d: string = x.d, old = Math.min(d.length, Math.max(0, r.past - r.pos));
        r.pos += d.length;
        if (old) r.sink.data(d.slice(0, old), Math.max(0, r.past - r.pos));
        if (old < d.length || !d) r.sink.data(d.slice(old));
      }
      else if (typeof x?.q === 'string') r.asks = x.q.slice(0, 200);
      else if (Number.isSafeInteger(x?.v)) r.past = x.v;
      else if (Array.isArray(x?.s)) { r.pos++; const [c, rows] = x.s; if (Number.isInteger(c) && Number.isInteger(rows) && c > 1 && rows > 1 && c <= 2000 && rows <= 2000) r.sink.size(c, rows); }
      else if (typeof x?.n === 'string') { r.id = x.n.slice(0, 40); r.pos = r.past = 0; r.asks = ''; r.sink.fresh(); }
      else if (Number.isFinite(x?.e)) gone(x.e);
    });
  }
  /** Das Ende über den Stand kann den letzten Rest des Terminals überholen: erst den abwarten */
  private ended(e: TermExit): void {
    const until = Date.now() + 2000, look = (): void => { if (this.readers.get(e.ptyId)?.stream && Date.now() < until) setTimeout(look, 60); else this.o.exit(e); };
    look();
  }

  /* ---------------------------------------------------------------- Dateien, Ablage, Tunnel */

  async file(kind: 'asset' | 'thumb' | 'meeting', id: string, rel?: string, range?: string): Promise<FarFile> {
    const s = await this.ready(), path = ['datei', kind, id, ...(rel === undefined ? [] : [rel])].map(encodeURIComponent).join('/');
    const { r, head } = await this.open(s, { ':path': `/${path}`, ...(range ? { range } : {}) });
    const status = Number(head[':status']), length = status === 416 ? 0 : Number(head['content-length'] ?? NaN);
    if (!Number.isSafeInteger(length)) { cut(r); throw new PeerError(msg('remote.errFailed')); }
    // Abgebrochen wird drüben sofort, sonst liefe ein großes Video ungesehen weiter durch die Leitung
    const body = exactly(length);
    body.once('close', () => cut(r));
    pipeline(r, body, () => { /* Fehler stehen in body */ });
    return { status, type: String(head['content-type'] ?? 'application/octet-stream').slice(0, 200), length, range: head['content-range'] as string | undefined, body };
  }

  /** Lädt eine Datei ins Projekt und liefert ihren Pfad drüben */
  async upload(projectId: string, name: string, from: Source, meeting?: string): Promise<string> {
    const s = await this.ready(), q = new URLSearchParams({ projekt: projectId, name, ...(meeting === undefined ? {} : { aufnahme: meeting }) });
    const body = from.stream() as Readable;
    try {
      const { r: reply } = await this.open(s, { ':method': 'PUT', ':path': `/ablage?${q}`, 'content-length': from.size }, (r) => {
        r.setTimeout(UPLOAD_IDLE, () => cut(r));
        pipeline(body, exactly(from.size), r, () => { /* open meldet, wie es ausging */ });
      }), v = JSON.parse((await readAll(reply, 100_000)).toString('utf8')).v;
      if (typeof v !== 'string' || !v || v.length > 1000 || /[\x00-\x1f]/.test(v)) throw new PeerError(msg('remote.errFailed'));
      return v;
    } catch (e) { throw e instanceof PeerError ? e : new PeerError(msg('remote.errLost', { name: this.o.name() })); } finally { body.destroy(); }
  }

  /** Strecke zu einer Web-App. Was hineinfließt, reist gleich mit und wartet drüben, bis die App abgehoben hat: Jede Anfrage hat ihre eigene Strecke, und erst die Zusage abzuwarten kostete jede einen Umlauf mehr. */
  async tcp(port: number, up: Readable): Promise<ClientHttp2Stream> {
    const s = await this.ready();
    if (up.destroyed) throw new PeerError(msg('remote.errLost', { name: this.o.name() }));
    return (await this.open(s, { ':method': 'POST', ':path': `/tcp/${port}` }, (r) => up.pipe(r))).r;
  }
}
const NOBODY: FarSink = { data() {}, size() {}, end() {}, away() {}, fresh() {} };
