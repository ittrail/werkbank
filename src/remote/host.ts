/**
 * Was gekoppelte Werkbanken an diesem PC benutzen dürfen: HTTP/2-Server im Tunnel (docs/VERBINDUNGEN.md, Abschnitt 3).
 * Geprüft wird mit share.ts bei jedem Aufruf gegen die Regel und den Stand, die in diesem Augenblick gelten, und bei offenen Strömen nach jeder Änderung daran.
 */
import { randomBytes } from 'node:crypto';
import http2, { type IncomingHttpHeaders, type ServerHttp2Session, type ServerHttp2Stream } from 'node:http2';
import net from 'node:net';
import { pipeline } from 'node:stream';
import type { TermInfo } from '../shared/api';
import { msg, type Msg } from '../shared/i18n';
import { systemOf } from '../shared/peer';
import type { PeerInfo, ShareRule } from '../shared/types';
import { isRel, Refused } from './routes';
import { showsLimits } from '../shared/verbrauch';
import { discreet, guard, guardFile, guardTerm, guardTunnel, guardUpload, release, removal, scope, shareTerm, UPLOAD_MAX, type Extra } from './share';
import { createDiffer } from './sync';
import { NotShown, PROTOCOL, type HostApi, type Secure, type Seen, type TermSink } from './types';
import { BEAT, budget, cut, DEAD, exactly, GRACE, H2, LINE_WINDOW, parse, PeerError, readAll, readLines, watchdog } from './wire';

export interface HostOptions {
  api: HostApi;
  version: string;
  name(): string;
  /** Die Freigabe für diese Gegenstelle, so wie sie jetzt gilt */
  rule(peerId: string): ShareRule;
  /** Jemand sieht zu oder nicht mehr, kommt oder geht */
  change(): void;
  /** Eine Gegenstelle hat sich vorgestellt, höchstens einmal je Leitung. role behauptet sie selbst; same = gleiche Protokollnummer */
  hello?(peerId: string, h: { role?: 'client'; same: boolean }): void;
  /** Löst Junctions auf */
  real?(path: string): string;
}

const STATE_MS = 400, MAX_BODY = 5e6, MAX_LINE = 12e6, /** je Gegenstelle zugleich im Speicher: Anfragen und noch nicht abgeholte Antworten */ MAX_HELD = 48e6, CALL_MS = 120_000, IDLE_MS = 90_000, FILE_IDLE_MS = 15 * 60_000;
/** So viele zugleich, je Gegenstelle */
const LIMITS = { ruf: 40, datei: 60, ablage: 6, tcp: 200, terminal: 40, hallo: 4, stand: 2, eingabe: 2 } as const;
type Area = keyof typeof LIMITS;
/** Was eine Anfrage hier an Rechenzeit kostet, auch wenn sie gleich wieder abgebrochen wird: Ein Standstrom baut den ganzen Stand, ein Terminal schickt seinen Inhalt. Ein Mensch kommt nie an das Maß */
const COST: Record<Area, number> = { stand: 100, terminal: 10, eingabe: 10, ruf: 5, datei: 1, hallo: 1, ablage: 0, tcp: 0 };
const INPUT = new Set(['write', 'resize', 'viewing']);
const NONE: ShareRule = { projects: 'keine', ids: [], level: 'lesen' };
const later = <T>(ms: number, e: () => Error): Promise<T> => new Promise((_, no) => setTimeout(() => no(e()), ms).unref());

/* ---------------------------------------------------------------- Terminal */

const CHUNK = 32_000, KEEP = 500_000, MAX_WAITING = 3_000_000;
type Item = string | [number, number];
const len = (x: Item): number => (typeof x === 'string' ? x.length : 1);
/**
 * Ein Terminal, dem eine Gegenstelle zusieht. Gezählt wird in Zeichen, eine Größe zählt 1. Wer nach einem Abriss mit derselben Kennung und seiner Stelle wiederkommt,
 * macht genau dort weiter. Ist die Leitung langsam, wächst nur der Vorrat; wird er zu groß, beginnt das Terminal mit vollem Inhalt neu.
 */
class Feed {
  id = '';
  private items: Item[] = [];
  /** Stelle des ersten noch gehaltenen Zeichens, des nächsten zu sendenden und des Endes */
  private from = 0; private at = 0; private to = 0;
  private i = 0; private o = 0;
  private code?: number;
  private off?: () => void;
  private stale = false;
  /** Marke der Frage und die zuletzt geschickte; marked: In diesem Strom ging schon eine hinaus */
  private mark = ''; private told?: string; private marked = false;
  /** Der bisherige Inhalt kommt gerade herein */
  private filling = false;
  private limit = 0;
  out?: ServerHttp2Stream;
  constructor(private attach: (sink: TermSink) => () => void, private over: () => void) {}

  private fresh(): void {
    this.off?.();
    const mine = this.id = randomBytes(9).toString('base64url'), on = (f: () => void) => { if (this.id === mine && !this.stale) f(); };
    this.items = []; this.from = this.at = this.to = this.i = this.o = 0; this.code = undefined; this.stale = false; this.limit = Infinity;
    this.say({ n: mine });
    this.mark = this.told = ''; this.marked = false;
    // Erst sagen, wie weit der Verlauf reicht, dann ihn schicken: Die Gegenstelle weiß sonst nicht, ab wann es läuft
    this.filling = true;
    let past: number | undefined;
    this.off = this.attach({ live: () => on(() => { past ??= this.to; }), data: (d) => on(() => { if (d) this.push(d); }), size: (c, r) => on(() => this.push([c, r])), asks: (m) => on(() => { this.mark = m; this.pump(); }), end: (code) => on(() => { this.code = code; this.pump(); }) });
    this.filling = false;
    this.say({ v: past ?? this.to });
    this.limit = Math.max(MAX_WAITING, 2 * this.to); // der bisherige Inhalt allein darf nie zu viel sein, sonst finge es ewig neu an
  }
  private push(x: Item): void {
    const last = this.items.length - 1, tail = this.items[last];
    if (typeof x === 'string' && typeof tail === 'string' && tail.length < 8000) this.items[last] = tail + x; else this.items.push(x);
    this.to += len(x);
    if (this.to - this.at > (this.out ? this.limit : KEEP)) { this.stale = true; this.items = []; this.off?.(); this.off = undefined; } else this.pump();
  }

  /** at = Kennung und Stelle, bis zu der die Gegenstelle schon alles hat */
  open(s: ServerHttp2Stream, at: string): void {
    const m = /^([\w-]{12}):(\d{1,15})$/.exec(at), pos = Number(m?.[2]);
    cut(this.out);
    this.out = s;
    s.on('drain', () => this.pump()).once('close', () => { if (this.out === s) this.out = undefined; });
    if (m && m[1] === this.id && !this.stale && pos >= this.from && pos <= this.to) {
      for (this.i = 0, this.o = 0, this.at = this.from; this.at < pos;) {
        const n = len(this.items[this.i]);
        if (this.at + n <= pos && this.i < this.items.length - 1) { this.at += n; this.i++; } else { this.o = pos - this.at; this.at = pos; }
      }
      this.say({ w: this.id });
      if (this.marked) this.told = undefined; // drüben kam sie vielleicht nicht mehr an, auch nicht, dass keine mehr offen ist
      this.say({ v: this.to });
    } else this.fresh();
    this.pump();
  }
  private say(x: object): void { this.out?.write(JSON.stringify(x) + '\n'); }

  private pump(): void {
    while (!this.filling && this.out && !this.out.destroyed && !this.out.writableNeedDrain) {
      if (this.stale) this.fresh();
      const x = this.next();
      if (x) { this.say(x); continue; }
      // Erst, wenn alles davor hinaus ist: Die Marke heißt, dass die Frage dort zu sehen ist. Gezählt wird sie nicht, sonst verzählte sich eine ältere Werkbank
      if (this.mark !== this.told) { this.say({ q: this.told = this.mark }); this.marked = true; }
      if (this.code !== undefined) { this.out.end(JSON.stringify({ e: this.code }) + '\n'); this.out = undefined; this.over(); }
      return;
    }
  }
  private next(): object | undefined {
    let d = '';
    for (let x = this.items[this.i]; x !== undefined && d.length < CHUNK; x = this.items[this.i]) {
      if (typeof x !== 'string') {
        if (d) break;
        this.i++;
        if (this.o) { this.o = 0; continue; } // nach dem Wiederkommen schon erledigt
        this.at++; this.trim();
        return { s: x };
      }
      const part = x.slice(this.o, this.o + CHUNK - d.length);
      d += part; this.o += part.length; this.at += part.length;
      if (this.o < x.length) break;
      if (this.i === this.items.length - 1) break; // an das letzte Stück hängt sich noch etwas an
      this.i++; this.o = 0;
    }
    this.trim();
    return d ? { d } : undefined;
  }
  /** Schon Gesendetes bleibt noch eine Weile, falls es beim Abriss unterwegs war */
  private trim(): void {
    let n = 0;
    while (n < this.i && this.at - this.from - len(this.items[n]) >= KEEP) this.from += len(this.items[n++]);
    if (n) { this.items.splice(0, n); this.i -= n; }
  }
  stop(): void { this.stale = true; this.items = []; this.off?.(); this.off = undefined; const s = this.out; this.out = undefined; cut(s); }
}

/* ---------------------------------------------------------------- Eine Gegenstelle */

interface Open { area: Area; /** wirft, wenn es nicht mehr erlaubt ist */ check?(): void; stop(): void; /** Die andere Seite hat ihn beendet, hier hängt er noch */ left(): boolean }

class Viewer {
  session?: ServerHttp2Session;
  feeds = new Map<string, Feed>();
  open = new Set<Open>();
  /** Was sie entfernt hat, damit nur sie es zurückholen kann */
  removed = new Map<string, string>();
  /** Lauf des Clients und die letzte ausgeführte Eingabe: So kommt nach einem Abriss nichts doppelt an */
  /** no: zuletzt abgelehntes Getipptes. Bleibt stehen, falls die Leitung reißt, bevor es drüben ist */
  /** q: ebenso, was eine Frage beantwortet hätte, die dort noch nicht zu sehen war */
  input = { run: '', last: 0, no: [] as number[], q: [] as number[] };
  tail: Promise<unknown> = Promise.resolve();
  purse = { left: MAX_HELD };
  pay = budget(1000, 100);
  greeted = false;
  /** Hat sich auf dieser Leitung schon vorgestellt */
  met = false;
  idle?: NodeJS.Timeout;
  rule = '';
  /** Stößt den Standstrom an */
  push?: (now?: boolean) => void;
  tell?: (key: string, line: object) => void;
  constructor(readonly id: string) {}
  get watching(): number { let n = 0; for (const f of this.feeds.values()) if (f.out) n++; return n; }
}

export class Host {
  private viewers = new Map<string, Viewer>();
  private terms = new Map<string, TermInfo>();
  private off: (() => void)[];
  /** Wann dieses Programm zuletzt sicher lief */
  private beat = Date.now();
  private tick = setInterval(() => this.awake(), BEAT).unref();

  constructor(private o: HostOptions) {
    const { api } = o;
    this.off = [
      // Wer den Stand nicht abonniert, könnte sonst einem ausgeblendeten Projekt oder einer verschobenen Sitzung weiter zusehen
      api.onState(() => { for (const v of this.viewers.values()) if (v.push) v.push(); else if (v.open.size || v.feeds.size) this.recheck(v); }),
      api.onTermInfo((t) => { this.terms.set(t.id, t); for (const v of this.viewers.values()) { const x = v.tell && shareTerm(t, o.rule(v.id), api.state()); if (x) v.tell!(`term ${t.id}`, { t: 'term', x }); } }),
      api.onTermExit((e) => {
        const t = this.terms.get(e.ptyId);
        // Bleibt in der Liste, bis der Hauptprozess es vergisst: Wer zusieht, bekommt noch den letzten Rest
        if (t) this.terms.set(t.id, { ...t, exited: true });
        if (t) for (const v of this.viewers.values()) if (v.tell && shareTerm(t, o.rule(v.id), api.state())) v.tell(`ende ${t.id}`, { t: 'ende', x: { ptyId: e.ptyId, sessionId: e.sessionId, code: e.code, early: e.early } });
      }),
    ];
  }

  watching(peerId: string): number { return this.viewers.get(peerId)?.watching ?? 0; }
  /** Hat gerade eine Leitung hierher und spricht dieselbe Sprache */
  connected(peerId: string): boolean { const v = this.viewers.get(peerId); return !!v?.session && v.greeted; }

  /**
   * false = dieser PC stand eben länger still, als die andere Seite auf ein Lebenszeichen wartet, etwa im Schlaf. Sie hat dann jede Leitung aufgegeben und gemeldet, es sei abgerissen.
   * Was noch ungelesen darin liegt, geschähe sonst beim Aufwachen doch noch: Darum sind die Leitungen jetzt auch hier zu.
   */
  private awake(): boolean {
    const now = Date.now(), ok = now - this.beat <= DEAD;
    this.beat = now;
    if (!ok) for (const v of this.viewers.values()) v.session?.destroy();
    return ok;
  }

  /** Bedient eine bewiesene Gegenstelle. Eine ältere Leitung von ihr endet, die Terminals machen auf der neuen weiter. */
  serve(sec: Secure): void {
    if (sec.socket.destroyed) return; // HTTP/2 meldete von ihr nie ein Ende
    const v = this.viewers.get(sec.peerId) ?? new Viewer(sec.peerId);
    this.viewers.set(v.id, v);
    clearTimeout(v.idle);
    const old = v.session;
    // Auf der Serverseite meldet Node die TLS-Leitung sonst als noch nicht fertig, und HTTP/2 wartet ewig
    (sec.socket as { secureConnecting?: boolean }).secureConnecting = false;
    const session = v.session = http2.performServerHandshake(sec.socket, H2);
    v.greeted = v.met = false;
    old?.destroy();
    session.setLocalWindowSize(LINE_WINDOW);
    const quiet = watchdog(() => sec.socket.bytesRead, () => session.destroy());
    session.on('error', () => { /* close folgt */ });
    session.on('stream', (s, h) => { s.on('error', () => { /* close folgt */ }); if (this.awake() && v.session === session && !session.destroyed) void this.handle(v, s, h); else cut(s); });
    session.once('close', () => {
      quiet(); sec.socket.destroy();
      if (v.session !== session) return;
      v.session = undefined; v.push = v.tell = undefined;
      for (const o of v.open) o.stop();
      v.idle = setTimeout(() => this.forget(v), GRACE);
      this.o.change();
    });
    this.o.change();
  }

  /** Die Freigabe wurde geändert: wirkt sofort, auch auf alles, was gerade offen ist */
  ruleChanged(peerId: string): void { const v = this.viewers.get(peerId); if (v) { this.recheck(v); v.push?.(true); } }
  /** Dieser PC heißt jetzt anders */
  renamed(): void { for (const v of this.viewers.values()) v.push?.(); }
  /** Trennt sofort und behält nichts */
  drop(peerId: string): void { const v = this.viewers.get(peerId); if (v) this.forget(v); }
  close(): void { clearInterval(this.tick); for (const v of [...this.viewers.values()]) this.forget(v); for (const f of this.off) f(); }

  private forget(v: Viewer): void {
    clearTimeout(v.idle);
    if (this.viewers.get(v.id) === v) this.viewers.delete(v.id);
    const s = v.session;
    v.session = undefined; v.push = v.tell = undefined;
    for (const f of v.feeds.values()) f.stop();
    v.feeds.clear();
    for (const o of v.open) o.stop();
    s?.destroy();
    this.o.api.viewerGone(v.id);
    this.o.change();
  }

  private rule(v: Viewer): ShareRule { return this.viewers.get(v.id) === v ? this.o.rule(v.id) : NONE; }
  private granted(v: Viewer): NonNullable<PeerInfo['granted']> { const r = this.rule(v); return { projects: r.projects, level: r.level, limits: showsLimits(r) }; }
  private extra(v: Viewer): Extra { return { terms: [...this.terms.values()], removed: v.removed, real: this.o.real }; }
  private async loadTerms(v: Viewer): Promise<void> { this.terms = new Map(((await this.o.api.call(v.id, 'terms', [])) as TermInfo[]).map((t) => [t.id, t])); }
  private recheck(v: Viewer): void {
    v.rule = JSON.stringify(this.rule(v));
    for (const o of [...v.open]) try { o.check?.(); } catch { o.stop(); }
    for (const [id, f] of v.feeds) try { guardTerm(id, this.rule(v), this.o.api.state(), this.extra(v)); } catch { f.stop(); v.feeds.delete(id); this.o.change(); }
  }

  private async handle(v: Viewer, s: ServerHttp2Stream, h: IncomingHttpHeaders): Promise<void> {
    let entry: Open | undefined, ends = 0;
    // Zählt, bis beides vorbei ist: Strom und Arbeit. Sonst ließen sich mit Abbrechen beliebig viele Aufrufe zugleich starten
    const done = (): void => { if (++ends === 2) v.open.delete(entry!); };
    try {
      const [path, query = ''] = String(h[':path']).split('?'), [area, ...rest] = path.slice(1).split('/').map(decodeURIComponent), want = `${h[':method']} ${area}`;
      if (!Object.hasOwn(LIMITS, area)) throw new Refused('unbekannt');
      let n = 0;
      // Beendet sie einen Strom ohne Grund, während der Rest der Antwort noch wartet, sagt Node 22 nichts und hält ihn offen
      for (const o of v.open) if (o.left()) o.stop(); else if (o.area === area) n++;
      if (n >= LIMITS[area as Area] || !v.pay(COST[area as Area])) throw new PeerError(msg('remote.errBusy'));
      entry = { area: area as Area, stop: () => cut(s), left: () => s.closed && !s.destroyed };
      v.open.add(entry);
      // Wer abbricht, gibt seinen Platz frei, auch wenn er keinen Grund nennt und hier noch Antwort wartet
      s.once('close', done).once('aborted', () => cut(s));
      if (area !== 'hallo' && !v.greeted) throw new Refused('unbekannt');
      switch (want) {
        case 'GET hallo':
          v.greeted = h['x-protokoll'] === String(PROTOCOL);
          if (!v.met) { v.met = true; this.o.hello?.(v.id, { ...(h['x-rolle'] === 'client' ? { role: 'client' } : {}), same: v.greeted }); this.o.change(); }
          return answer(s, 200, { protocol: PROTOCOL, version: this.o.version, name: this.o.name(), granted: this.granted(v), system: systemOf(process.platform), can: ['submit', 'verbrauch', 'antworten', 'plan', 'agenten', 'dateien'] });
        case 'GET stand': return this.stand(v, s);
        case 'POST ruf': return answer(s, 200, { v: await this.call(v, s, rest[0]) }, v.purse);
        case 'POST eingabe': return this.input(v, s, h);
        case 'GET terminal': return await this.terminal(v, s, rest[0], String(h['x-ab'] ?? ''));
        case 'GET datei': return await this.file(v, s, h, entry, rest);
        case 'PUT ablage': return await this.upload(v, s, h, entry, new URLSearchParams(query));
        case 'POST tcp': return await this.tunnel(v, s, entry, rest[0]);
        default: throw new Refused('unbekannt');
      }
    } catch (e) { const [status, { e: m }] = problem(e, this.rule(v).level === 'arbeiten'); answer(s, status, { e: discreet(m, this.rule(v), this.o.api.state()) }); } finally { if (entry) done(); }
  }

  /** Dauerstrom: der Stand als Unterschiede, dazu Ereignisse. Ist die Leitung langsam, entsteht der nächste Unterschied erst, wenn wieder Platz ist, und fasst alles zusammen. */
  private stand(v: Viewer, s: ServerHttp2Stream): void {
    const differ = createDiffer(), events = new Map<string, object>();
    let last = -STATE_MS, timer: NodeJS.Timeout | undefined, dirty = false, first = true, granted = '';
    const line = (x: object): void => { s.write(JSON.stringify(x) + '\n'); };
    const send = (now = false): void => {
      clearTimeout(timer); timer = undefined;
      if (s.destroyed || v.push !== push) return;
      if (dirty || JSON.stringify(this.rule(v)) !== v.rule) this.recheck(v);
      if (s.writableNeedDrain) return;
      const x = { ...this.granted(v), name: this.o.name() }, g = JSON.stringify(x);
      if (g !== granted) { granted = g; line({ t: 'freigabe', x }); }
      for (const [k, x] of events) { events.delete(k); line(x); }
      if (!dirty) return;
      const wait = last + STATE_MS - performance.now();
      if (wait > 0 && !now) { timer = setTimeout(send, wait); return; }
      dirty = false; last = performance.now();
      const d = differ(scope(this.o.api.state(), this.rule(v)));
      if (d || first) line({ t: 'stand', x: d ?? {} });
      first = false;
    };
    const push = (now = false): void => { dirty = true; if (now || !timer) send(now); };
    v.push = push;
    v.tell = (k, x) => { events.delete(k); events.set(k, x); send(); };
    s.on('drain', () => { if (dirty || events.size) send(); });
    s.once('close', () => { clearTimeout(timer); if (v.push === push) v.push = v.tell = undefined; });
    s.respond({ ':status': 200, 'content-type': 'application/x-ndjson' });
    push(true);
  }

  private async call(v: Viewer, s: ServerHttp2Stream, method: string): Promise<unknown> {
    const args = parse((await readAll(s, MAX_BODY, v.purse)).toString('utf8')) as unknown, since = Date.now();
    if (method !== 'submit') return this.run(v, s, method, args);
    // In derselben Schlange wie die Eingaben, sonst landete Getipptes zwischen Einfügen und Enter. Aufgegeben wird nur, solange noch nichts geschrieben ist
    const turn = v.tail.then(() => { if (Date.now() - since > CALL_MS) throw new PeerError(msg('remote.errSlow')); return this.run(v, s, method, args); });
    v.tail = turn.catch(() => { /* steht in der Antwort */ });
    return turn;
  }
  private async run(v: Viewer, s: ServerHttp2Stream, method: string, args: unknown): Promise<unknown> {
    const { api } = this.o;
    await this.loadTerms(v);
    if (s.destroyed) throw new Error('abgerissen'); // drüben heißt es schon, die Verbindung sei dabei abgerissen
    // Ab hier ohne Pause bis zum Aufruf: Dazwischen kann sich die Freigabe nicht ändern
    const good = guard(method, args, this.rule(v), api.state(), this.extra(v)), gone = removal(method, good, api.state());
    const run = method === 'folders' ? api.folders(good[1] as string) : api.call(v.id, method, good);
    const out = method === 'submit' ? await run : await Promise.race([run, later(CALL_MS, () => new PeerError(msg('remote.errSlow')))]);
    if (gone) { v.removed.delete(gone.id); v.removed.set(gone.id, gone.projectId); if (v.removed.size > 500) v.removed.delete(v.removed.keys().next().value!); }
    return release(method, good, out, this.rule(v), api.state(), this.extra(v));
  }

  /** Dauerstrom aufwärts: Eine Eingabe wartet auf die vorige. Jede wird bestätigt; was nach einem Abriss ein zweites Mal kommt, wird übergangen. */
  private input(v: Viewer, s: ServerHttp2Stream, h: IncomingHttpHeaders): void {
    const run = String(h['x-lauf'] ?? '');
    let waiting = 0, told = -1;
    // Eine Bestätigung gilt auch für alle davor. Holt die andere Seite sie nicht ab, stapelt sich deshalb nichts
    const ack = (): void => {
      if (told === v.input.last || v.input.run !== run || s.destroyed || s.writableEnded || s.writableNeedDrain) return;
      const [no, q] = [v.input.no, v.input.q].map((x) => x.filter((n) => n > told));
      s.write(JSON.stringify({ a: told = v.input.last, ...(no.length ? { no } : {}), ...(q.length ? { q } : {}) }) + '\n');
    };
    s.on('drain', ack);
    s.respond({ ':status': 200, 'content-type': 'application/x-ndjson' });
    v.tail = v.tail.then(() => { if (v.input.run !== run) v.input = { run, last: 0, no: [], q: [] }; ack(); });
    readLines(s, MAX_LINE, (x) => {
      if (!this.awake() || s.destroyed) return;
      const [n, method, args, s4] = Array.isArray(x) ? x : [];
      // Wer es nicht mitschickt, ist älter: Dort gilt eine Taste wie bisher dem, was gerade gefragt wird
      const seen: Seen[] = method === 'write' && typeof s4?.q === 'string' ? [{ q: s4.q.slice(0, 200), once: s4.once === true }] : [];
      if (!Number.isSafeInteger(n) || !INPUT.has(method)) return cut(s);
      if (++waiting > 500) s.pause();
      v.tail = v.tail.then(async () => {
        if (--waiting < 100 && s.isPaused()) s.resume();
        if (v.input.run !== run || n <= v.input.last) return;
        v.input.last = n;
        try { await this.loadTerms(v); await this.o.api.call(v.id, method, [...guard(method, args, this.rule(v), this.o.api.state(), this.extra(v)), ...seen]); }
        // Nicht mehr erlaubt, oder das Terminal ist eben zu Ende gegangen. Wer tippte, erfährt es; die Zeile bleibt unter den 1000 Zeichen, die drüben gelesen werden
        catch (e) { const list = e instanceof NotShown ? v.input.q : v.input.no; if (method === 'write' && list.push(n) > 50) list.shift(); }
        ack();
      });
    });
    s.once('end', () => { if (!s.destroyed) s.end(); });
  }

  private async terminal(v: Viewer, s: ServerHttp2Stream, id: string, at: string): Promise<void> {
    await this.loadTerms(v);
    if (s.destroyed) return;
    guardTerm(id, this.rule(v), this.o.api.state(), this.extra(v));
    let f = v.feeds.get(id);
    if (!f) {
      const made: Feed = f = new Feed((sink) => this.o.api.attach(v.id, id, sink), () => { if (v.feeds.get(id) === made) v.feeds.delete(id); this.o.change(); });
      v.feeds.set(id, f);
    }
    const feed = f;
    s.respond({ ':status': 200, 'content-type': 'application/x-ndjson' });
    feed.open(s, at);
    this.o.change();
    s.once('close', () => {
      this.o.change();
      // Weggeklickt oder abgerissen? Beides sieht hier gleich aus. Kommt sie nicht wieder, lohnt das Mithören nicht
      setTimeout(() => { if (!feed.out && v.feeds.get(id) === feed) { feed.stop(); v.feeds.delete(id); } }, GRACE).unref();
    });
  }

  private async file(v: Viewer, s: ServerHttp2Stream, h: IncomingHttpHeaders, entry: Open, [kind, id, rel]: string[]): Promise<void> {
    const check = (real?: Extra['real']) => guardFile(kind, id, rel, this.rule(v), this.o.api.state(), real), g = check(this.o.real);
    entry.check = () => check();
    const f = await this.o.api.file(g.kind, g.id, g.rel, (real) => void check(real));
    if (s.destroyed) return void f?.close?.();
    if (!f) throw new Refused('fremd');
    s.once('close', () => f.close?.());
    const m = /^bytes=(\d{0,15})-(\d{0,15})$/.exec(String(h.range ?? '')), ranged = !!m && !!(m[1] || m[2]) && f.size > 0, tail = ranged && !m[1];
    const from = !ranged ? 0 : tail ? Math.max(0, f.size - Number(m[2])) : Number(m[1]), to = ranged && !tail && m[2] ? Math.min(Number(m[2]), f.size - 1) : f.size - 1;
    if (ranged && (from >= f.size || from > to)) return void (s.respond({ ':status': 416, 'content-range': `bytes */${f.size}` }), s.end());
    s.respond({ ':status': ranged ? 206 : 200, 'content-type': f.type, 'content-length': f.size ? to - from + 1 : 0, 'accept-ranges': 'bytes', ...(ranged ? { 'content-range': `bytes ${from}-${to}/${f.size}` } : {}) });
    if (!f.size) return void s.end();
    s.setTimeout(FILE_IDLE_MS, () => cut(s));
    pipeline(ranged ? f.stream(from, to) : f.stream(), s, () => { /* abgebrochen: close räumt auf */ });
  }

  private async upload(v: Viewer, s: ServerHttp2Stream, h: IncomingHttpHeaders, entry: Open, q: URLSearchParams): Promise<void> {
    const size = Number(h['content-length'] ?? NaN), meeting = q.get('aufnahme') ?? undefined;
    if (!Number.isSafeInteger(size) || size > UPLOAD_MAX) throw new PeerError(msg('remote.errTooBig'));
    const check = () => guardUpload({ projectId: q.get('projekt'), name: q.get('name'), size, meeting }, this.rule(v), this.o.api.state()), g = check();
    entry.check = check;
    // Eine Aufnahme hat Unterordner; guardUpload lässt nur den letzten Teil des Namens stehen
    const raw = q.get('name')!, name = g.meeting !== undefined && isRel(raw) ? raw : g.name;
    s.setTimeout(IDLE_MS, () => cut(s));
    const body = exactly(size), sent = new Promise<never>((_, no) => pipeline(s, body, (e) => { if (e) no(e); }));
    // Auch wer beim Ablegen nicht auf Fehler im Strom achtet, darf hier nicht hängen bleiben
    answer(s, 200, { v: await Promise.race([this.o.api.receive(g.projectId, name, body, g.meeting), sent]) });
  }

  private async tunnel(v: Viewer, s: ServerHttp2Stream, entry: Open, raw: string): Promise<void> {
    const check = () => guardTunnel(raw, this.rule(v), this.o.api.state()), port = check();
    const sock = await dialLocal(port);
    if (s.destroyed) return void sock.destroy();
    s.once('close', () => sock.destroy());
    sock.on('error', () => cut(s)).once('close', () => { if (!s.destroyed && !s.writableEnded) s.end(); });
    entry.check = check;
    check(); // während des Verbindens kann sich die Freigabe geändert haben
    s.respond({ ':status': 200 });
    s.pipe(sock); sock.pipe(s);
  }
}

/** Manche Webserver hören nur auf ::1, etwa Vite unter „localhost“ */
function dialLocal(port: number): Promise<net.Socket> {
  const dial = (host: string): Promise<net.Socket> => new Promise((ok, no) => { const c = net.connect({ port, host, noDelay: true, allowHalfOpen: true }); c.once('connect', () => { c.off('error', no); ok(c); }).once('error', no); });
  return dial('127.0.0.1').catch(() => dial('::1')).catch(() => { throw new PeerError(msg('remote.errAppGone')); });
}

function answer(s: ServerHttp2Stream, status: number, body: object, purse?: { left: number }): void {
  if (s.destroyed || s.headersSent) { if (status >= 400) cut(s); return; }
  const b = Buffer.from(JSON.stringify(body));
  if (purse) {
    if (purse.left < b.length && purse.left < MAX_HELD) return answer(s, 503, { e: msg('remote.errBusy') }); // eine allein darf größer sein
    purse.left -= b.length;
    s.once('close', () => { purse.left += b.length; });
  }
  s.respond({ ':status': status, 'content-type': 'application/json', 'content-length': b.length });
  s.end(b);
  // Nach einer Absage will niemand mehr hören, was die andere Seite noch schicken wollte
  if (status >= 400) setTimeout(() => cut(s), 2000).unref();
}
/** Eine Ablehnung sagt nicht, ob es das Verlangte gibt. Fehlertexte von Windows können Pfade enthalten; die sieht nur, wer hier ohnehin arbeiten darf. */
function problem(e: unknown, works: boolean): [number, { e: Msg }] {
  if (e instanceof PeerError) return [503, { e: e.msg }];
  if (e instanceof Refused) return [e.reason === 'recht' ? 403 : 404, { e: msg(e.reason === 'recht' ? 'remote.errRight' : e.reason === 'ordner' ? 'remote.errFolder' : 'remote.errRefused') }];
  return [500, { e: works && e instanceof Error && e.message ? e.message.slice(0, 500) : msg('remote.errFailed') }];
}
