/**
 * Verwaltet alle Gegenstellen: Ausweis, Proxys, Kopplung, Freigaben, je Gegenstelle eine Leitung in jede Richtung (docs/VERBINDUNGEN.md).
 * Der Hauptprozess spricht nur mit dem Hub. Was Electron braucht, bekommt er übergeben, damit alles hier auch ohne Fenster läuft.
 */
import { createPrivateKey, X509Certificate } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import type { Result, TermExit, TermInfo } from '../shared/api';
import { msg, type Msg } from '../shared/i18n';
import { bare, peerKey, peerOf, systemOf, withPeer } from '../shared/peer';
import { kindOf } from '../shared/mining';
import { meetingId } from '../shared/projects';
import { JsonFile } from '../kern/speicher';
import type { Asset, FileList, Pairing, PairingEnd, PeerInfo, RemoteState, ShareRule, State } from '../shared/types';
import { HOLD, PeerClient, type FarFile, type FarSink, type Source, type Unsent } from './client';
import { AppPorts, AssetPages, Copies, fileSource, isRunnable, Outbox } from './files';
import { Host } from './host';
import { createIdentity, deviceId, isAccessCode } from './identity';
import { cleanName, createInvite, inviteOver, PairError, readLink, runInviter, runJoiner, type Invite, type Paired, type PairErrorCode, type PairUi } from './pairing';
import { provesPart } from './parting';
import { normalizeProxy } from './protocol';
import { createRelay, type AppRelay, type RelayTimes } from './relay-client';
import { EXIT, fit, merge, peersIn, Refused, route, safeName, split, tag, TERM, type Shape } from './routes';
import { apply, blank, clean, mixIn, type Overrides } from './sync';
import { secureClient, secureServer, TunnelError } from './tunnel';
import { DEFAULT_PROXY, RelayError, accessFor, ownCode, type FileKind, type HostApi, type Identity, type Line, type Parting, type PeerRecord, type RelayErrorCode, type RemoteFile, type Secure, type Standard } from './types';
import { PeerError } from './wire';

export interface HubEvents {
  /** Verbindungen oder der Stand einer Gegenstelle haben sich geändert; gebündelt. Danach mix() neu fragen */
  change(): void;
  /** left wie bei Api.onTermData */
  termData(ptyId: string, data: string, left?: number): void;
  termInfo(t: TermInfo): void;
  termExit(e: TermExit): void;
  termSize(e: { ptyId: string; cols: number; rows: number; mine: boolean; by: string }): void;
  toast(kind: 'info' | 'error', text: Msg): void;
  /** Eine Aufnahme ist vollständig bei ihrer Gegenstelle angekommen */
  recorded(meetingId: string, projectId: string): void;
}
export interface HubOptions {
  /** Datenordner: remote.json und wartende Aufnahmen */
  dir: string;
  /** Ordner für Kopien entfernter Dateien, darf jederzeit geleert werden */
  cache: string;
  version: string;
  /** Name dieses PCs, solange der Mensch keinen vergeben hat */
  deviceName: string;
  api: HostApi;
  on: HubEvents;
  /** Mit dem Windows-Konto verschlüsseln; '' = geht nicht */
  encrypt(text: string): string;
  decrypt(blob: string): string;
  /** Räumt eine übertragene Aufnahme weg, am besten in den Papierkorb */
  discard?(dir: string): Promise<void>;
  /** In diesem Aufnahmeordner arbeitet der Recorder noch */
  recording?(dir: string): boolean;
  real?(path: string): string;
  now?(): number;
  times?: RelayTimes;
  /** Nur für Tests: ein Standardproxy, den es wirklich nicht gibt */
  standard?: Standard;
  /** false = bedient andere, wählt selbst aber niemanden an: für den Dienst ohne Fenster, an dem niemand sitzt, der etwas von drüben sehen wollte */
  dials?: boolean;
}
type Rec = PeerRecord & { /** Ungewiss, ob die andere Seite gespeichert hat; die erste Verbindung klärt es */ pending?: true };
interface Saved extends RemoteFile {
  peers: Rec[];
  /** Ansichtssache entfernter Projekte, unter der Kennung samt Kurznamen */
  looks: Record<string, { hue?: number; pinned?: boolean; hidden?: boolean }>;
  /** Zugangscodes je Proxy, mit dem Windows-Konto verschlüsselt */
  codes: Record<string, string>;
  hues: Record<string, number>;
  /** Proxys, die noch nicht wissen, dass hier jemand getrennt wurde */
  farewell: string[];
  /** Was sie ausrichten sollen */
  partings: (Parting & { proxy: string })[];
}
interface Pair { view: Pairing; proxy: string; /** Nummer der Einladung */ no: string; /** Zugangscode aus dem Link; bleibt erst, wenn die Kopplung steht */ code?: string; abort: AbortController; invite?: Invite; peerId?: string; /** Leitung, deren Ziffern zu sehen sind */ shown?: Secure; running: number; answer?(same: boolean): void; timer?: NodeJS.Timeout }

const NONE: ShareRule = { projects: 'keine', ids: [], level: 'lesen' };
const RESET = '\x1bc';
/** Danach fragt die Oberfläche von selbst, oft im Takt: Was nicht geht, zeigt sie an Ort und Stelle */
const QUIET = new Set(['seen', 'usage', 'listFiles']);
/** So lange bleibt die Leitung zu einem fremden Proxy nach einer gescheiterten Kopplung noch stehen */
const FAREWELL_MS = 2000;
/** Aufrufe an mehrere warten auf keine Gegenstelle länger als das */
const SPREAD_MS = 6000;
const PAIR: Record<PairErrorCode, Msg> = {
  kaputt: msg('remote.errLinkBroken'), zuNeu: msg('remote.errLinkTooNew'), eigene: msg('remote.errLinkOwn'), abgelaufen: msg('remote.errLinkExpired'), verbraucht: msg('remote.errLinkUsed'),
  beweisFalsch: msg('remote.errPairProof'), codeUngleich: msg('remote.errPairDiffers'), abgebrochen: msg('remote.errPairCancelled'), abgesagt: msg('remote.errPairDeclined'), zeit: msg('remote.errPairTime'),
  getrennt: msg('remote.errPairLost'), protokoll: msg('remote.errPairLost'),
};
const RELAY: Record<Exclude<RelayErrorCode, 'proxyWeg'>, Msg> = {
  offline: msg('remote.errInviterAway'), nichtGekoppelt: msg('remote.errPairLost'), einladungUnbekannt: msg('remote.errLinkExpired'), ueberlastet: msg('remote.errProxyBusy'), abgelehnt: msg('remote.errPairLost'),
};
const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return url; } };

/** Eine gekoppelte Gegenstelle mit allem, was gerade an ihr hängt */
class Far {
  readonly key: string;
  /** Nur bei Gegenstellen, die dieser PC anwählt; ports genauso */
  client?: PeerClient;
  ports?: AppPorts;
  last?: State;
  /** Zuletzt gemeldeter Zustand. Ohne client ist er es, der gilt, siehe derive() */
  was: PeerClient['status'] = 'offline';
  hold?: NodeJS.Timeout;
  /** Terminals, denen hier jemand zusieht, mit der Funktion zum Abhängen */
  terms = new Map<string, () => void>();
  sizes = new Map<string, [number, number]>();
  /** Gewünschte Größen, die drüben noch niemand kennt: Die Leitung war weg, oder es galt „nur ansehen“ */
  owed = new Set<string>();
  /** Terminals, die die Oberfläche hält, auch in Tabs im Hintergrund */
  held = new Set<string>();
  /** Wie die Sitzungen in den Terminals heißen, auch wenn der Stand sie nicht mehr nennt: Eine Meldung über Getipptes kommt oft erst danach */
  titles = new Map<string, string>();
  /** Drüben sicher zu Ende */
  over = new Set<string>();
  /** Drüben gerade nicht zu haben, siehe lose() */
  away = new Set<string>();
  /** Wovon abhängt, welche Terminals es drüben für uns gibt, beim letzten Nachfragen, siehe check() */
  asked = '';
  asking = false;
  fed = new Set<string>();
  looks = '';
  /** Der Proxy behauptet ohne Beweis, sie habe getrennt */
  said = false;
  constructor(public rec: Rec) { this.key = peerKey(rec.id); }
  get state(): State { return this.client?.state ?? (this.last ??= apply(blank(), clean({ projects: { set: this.rec.projects, del: [] } }))); }
  get name(): string { return this.rec.name || this.rec.theirName || this.key; }
  get works(): boolean { return !!this.client?.connected && this.client.granted?.level === 'arbeiten'; }
}

export class Hub {
  /** remote.json */
  readonly disk: JsonFile<Saved>;
  private me?: Identity;
  private on = false;
  /** Warum es trotz Einschalten keine Verbindungen gibt */
  private fault?: Msg;
  private host?: Host;
  private relays = new Map<string, { relay: AppRelay; allowed: string; code: string }>();
  private codes = new Map<string, string>();
  private relayWaits = new Set<() => void>();
  private fars = new Map<string, Far>();
  private pair?: Pair;
  private ended?: PairingEnd;
  private turn = 0;
  private shown: { ids: string[]; session: string } = { ids: [], session: '' };
  private bundle?: NodeJS.Timeout;
  private told = new Map<string, number>();
  private sent = new Map<string, Promise<string>>();
  private closed = false;
  private readonly copies: Copies;
  private readonly pages: AssetPages;
  private readonly outbox: Outbox;

  constructor(private o: HubOptions) {
    this.disk = this.load();
    this.copies = new Copies(o.cache);
    this.pages = new AssetPages((id, range) => { const [of, file] = id.split('\n'); return file ? this.fileOf('file', of, file, range) : this.fileOf('asset', id, undefined, range); });
    this.outbox = new Outbox(path.join(o.dir, 'Unterwegs'), {
      send: async (key, project, name, from, meeting) => this.far(key).client!.upload(project, name, from, meeting),
      ready: (key) => !!this.fars.get(key)?.works,
      busy: (dir) => !!o.recording?.(dir), discard: o.discard,
      done: (key, project, name, dir) => {
        o.on.toast('info', msg('remote.statusRecordingSent', { recording: name, name: this.fars.get(key)?.name ?? key }));
        o.on.recorded(withPeer(key, meetingId(dir)), withPeer(key, project));
      },
      log: (...a) => console.error(...a),
    });
    for (const rec of this.file.peers) if (!rec.removedByThem) this.fars.set(peerKey(rec.id), new Far(rec));
  }

  private get now(): number { return this.o.now?.() ?? Date.now(); }

  /* ---------------------------------------------------------------- Gespeichertes */

  private get file(): Saved { return this.disk.data; }
  private load(): JsonFile<Saved> {
    const keys = new Set<string>(), text = (x: unknown): x is string => typeof x === 'string';
    const good = (p: Rec | null): boolean => text(p?.id) && text(p?.cert) && !!normalizeProxy(String(p?.proxy)) && !keys.has(peerKey(p!.id)) && !!keys.add(peerKey(p!.id));
    const disk = new JsonFile<Saved>(path.join(this.o.dir, 'remote.json'), { enabled: false, deviceName: '', proxy: this.standard, identity: null, peers: [], looks: {}, codes: {}, hues: {}, farewell: [], partings: [] }, (f) => {
      const lost: (keyof Saved)[] = [], had = f.peers.length, id = f.identity, proxy = normalizeProxy(f.proxy);
      if (!proxy) lost.push('proxy');
      f.proxy = proxy ?? this.standard;
      f.peers = f.peers.filter(good).map(({ role, system, ...p }) => ({ ...p, share: rule(p.share), projects: Array.isArray(p.projects) ? p.projects : [], ...(role === 'client' ? { role } : {}), ...(system ? { system: systemOf(system) } : {}) }));
      if (f.peers.length < had) lost.push('peers');
      f.partings = f.partings.filter((p) => text(p?.id) && text(p.proxy) && text(p.pairing) && Number.isSafeInteger(p.at));
      if (id && !(text(id.id) && text(id.cert) && text(id.key))) { f.identity = null; lost.push('identity'); }
      return lost;
    });
    // Mit einer kürzeren Liste oder einem neuen Ausweis hörten die fehlenden Geräte vom Proxy, sie seien getrennt worden. Mit der Vorgabe statt des eigenen Proxys ginge es an die falsche Adresse
    if ((['identity', 'peers', 'proxy'] as const).some((k) => disk.lost.has(k)) && disk.data.enabled) { disk.data.enabled = false; disk.save(0); }
    return disk;
  }
  /** War remote.json beim Start beschädigt? Dann steht hier, was es für die Verbindungen heißt */
  get damage(): Msg | undefined {
    const { lost, copy } = this.disk;
    return copy ? msg(lost.has('identity') ? 'remote.damagedIdentity' : lost.has('peers') || lost.has('proxy') ? 'remote.damagedPeers' : 'remote.damagedKept', { copy }) : undefined;
  }
  /** ms = so lange darf es warten. Was niemand noch einmal eingeben könnte, geht mit 0 sofort auf die Platte. */
  private save(ms = 400): void { this.disk.save(ms); }
  /** Vor einer Kopplung: Ließe sie sich nicht speichern, wüsste nach dem nächsten Start nur noch die andere Seite davon */
  private sure(): void { this.save(0); this.disk.keep(); }
  /** Schreibt, was noch aussteht */
  flush(): void { this.disk.keep(); }
  /** Viele kleine Änderungen werden eine Meldung */
  private touch(): void { if (!this.closed) this.bundle ??= setTimeout(() => { this.bundle = undefined; this.o.on.change(); }, 50); }

  /* ---------------------------------------------------------------- Ein und aus */

  /** Nach dem Start von Werkbank: verbindet, wenn es zuletzt eingeschaltet war */
  start(): void {
    if (this.file.enabled) try { this.turnOn(false); } catch (e) { this.fault = this.text(e); }
    void this.copies.tidy();
    this.touch();
  }
  /** Wirft wie update und remove Unsaved, wenn es gilt, aber nicht gespeichert ist. Alles andere, was schiefgeht, wird zur Meldung */
  enable(on: boolean): void {
    try { if (on) this.turnOn(true); else this.turnOff(); } catch (e) { this.toast(e); }
    this.touch();
    this.disk.keep();
  }
  private turnOn(fresh: boolean): void {
    if (this.on || this.closed) return;
    this.me = this.identity(fresh);
    this.fault = undefined;
    this.on = true;
    if (!this.file.enabled) { this.file.enabled = true; this.save(0); }
    this.host = new Host({
      api: this.o.api, version: this.o.version, name: () => this.deviceName, real: this.o.real,
      change: () => { for (const f of this.fars.values()) this.derive(f); this.touch(); }, hello: (id, h) => this.met(id, h),
      rule: (id) => { const r = this.record(id); return r && !r.removedByThem ? r.share : NONE; },
    });
    for (const f of this.fars.values()) this.startFar(f);
    this.sync();
  }
  private turnOff(): void {
    this.cancelPairing();
    this.on = false; this.fault = undefined;
    if (this.file.enabled) { this.file.enabled = false; this.save(0); }
    this.stop();
  }
  private stop(): void {
    for (const f of this.fars.values()) this.stopFar(f);
    this.host?.close(); this.host = undefined;
    for (const { relay } of this.relays.values()) relay.close();
    this.relays.clear();
    for (const w of [...this.relayWaits]) w();
    this.pages.close();
  }
  /** Beim Beenden von Werkbank */
  close(): void {
    if (this.closed) return;
    this.cancelPairing();
    this.closed = true; this.on = false;
    this.stop(); this.outbox.close();
    clearTimeout(this.bundle);
    this.disk.close();
  }
  /** Der PC ist aufgewacht: Leitungen von vorher sind tot, auch wenn sie noch offen aussehen */
  wakeUp(): void { for (const { relay } of this.relays.values()) relay.wakeUp(); for (const f of this.fars.values()) f.client?.kick(); }

  private identity(fresh: boolean): Identity {
    if (this.me) return this.me;
    const s = this.file.identity;
    if (s) {
      const key = this.o.decrypt(s.key);
      try { if (key && deviceId(s.cert) === s.id && new X509Certificate(s.cert).checkPrivateKey(createPrivateKey(key))) return { id: s.id, cert: s.cert, key }; } catch { /* unlesbar */ }
      // Etwa nach dem Umzug auf ein anderes Windows-Konto. Von selbst entsteht kein neuer Ausweis, denn damit sind alle Kopplungen hinfällig
      if (!fresh) throw new PeerError(msg('remote.errKeyUnreadable'));
      fs.copyFileSync(this.disk.file, `${this.disk.file}.alt-${this.now}`);
    }
    const me = createIdentity(), key = this.o.encrypt(me.key);
    if (!key) throw new PeerError(msg('remote.errNoVault'));
    this.file.identity = { id: me.id, cert: me.cert, key }; this.file.partings = [];
    for (const r of this.file.peers) { r.removedByThem = true; this.fars.delete(peerKey(r.id)); }
    this.save(0);
    return me;
  }

  /* ---------------------------------------------------------------- Proxys */

  private record(id: string): Rec | undefined { return this.file.peers.find((p) => p.id === id); }
  private active(): Rec[] { return this.file.peers.filter((p) => !p.removedByThem); }
  private get standard(): string { return this.o.standard?.proxy ?? DEFAULT_PROXY; }
  /** Eigener Zugangscode für diesen Proxy oder ''. Der öffentliche zählt nicht, auch wenn ihn eine ältere Werkbank gespeichert hat */
  private codeOf(url: string): string {
    if (this.pair?.code && this.pair.proxy === url) return this.pair.code;
    let c = this.codes.get(url);
    if (c === undefined) { const blob = this.file.codes[url], open = typeof blob === 'string' ? this.o.decrypt(blob) : ''; this.codes.set(url, c = isAccessCode(open) ? ownCode(url, open, this.o.standard) : ''); }
    return c;
  }
  private keepCode(url: string, code: string): void {
    const blob = code && this.o.encrypt(code);
    if (code && !blob) throw new PeerError(msg('remote.errNoVault'));
    if (blob) this.file.codes[url] = blob; else delete this.file.codes[url];
    this.codes.set(url, code);
  }
  /** Bringt Proxys und Durchlassliste auf den Stand der Gegenstellen */
  private sync(): void {
    if (!this.on) return;
    const need = new Set([this.file.proxy, ...this.active().map((p) => p.proxy), ...this.file.farewell, ...(this.pair ? [this.pair.proxy] : [])]);
    for (const [url, r] of this.relays) if (!need.has(url)) { this.relays.delete(url); r.relay.close(); }
    for (const url of need) {
      const own = this.codeOf(url), code = accessFor(url, own, this.o.standard);
      let r = this.relays.get(url);
      if (r && r.code !== code) { this.relays.delete(url); r.relay.close(); r = undefined; }
      if (!r) {
        const relay = createRelay(url, this.me!, {
          status: () => this.relayStatus(url),
          line: (l, invite) => { if (this.relays.get(url)?.relay !== relay) l.stream.destroy(); else void (invite ? this.guest(l, invite) : this.incoming(l)); },
          presence: (id, there) => { const f = this.fars.get(peerKey(id)); if (f?.rec.id === id && f.rec.proxy === url) { if (there) this.trust(f); f.client?.online(there); } },
          removed: (id, proof) => this.parted(url, id, proof),
          wanted: () => [...this.fars.values()].some((f) => f.rec.proxy === url && f.client?.wanted),
        }, this.o.times, code, !!code && !own);
        this.relays.set(url, r = { relay, allowed: '', code });
      }
      const ids = this.active().filter((p) => p.proxy === url).map((p) => p.id), key = ids.join(' ') || '-';
      if (r.allowed !== key) { r.allowed = key; r.relay.allow(ids, this.file.partings.filter((p) => p.proxy === url)); }
    }
  }
  /**
   * Der Proxy sagt, sie habe getrennt. Das gilt nur mit ihrer Unterschrift, sonst könnte er allein jede Kopplung aufheben. Ohne sie (ältere App, lügender Proxy) bleibt alles
   * stehen, und dieser PC sieht selten nach, ob es stimmt. Quittiert wird das nicht: So sagt es der Proxy nach jedem Verbinden wieder, und niemand muss es sich merken.
   */
  private parted(url: string, id: string, proof?: string): boolean {
    const f = this.fars.get(peerKey(id));
    if (f?.rec.id !== id || f.rec.proxy !== url) return true;
    if (provesPart(proof, f.rec, this.me!.id)) { this.gone(f.rec); return true; }
    f.said = true; f.client?.doubt(); this.touch();
    return false;
  }
  private trust(f?: Far): void { if (f?.said) { f.said = false; this.touch(); } }
  private relayStatus(url: string): void {
    for (const w of [...this.relayWaits]) w();
    this.touch();
    const r = this.relays.get(url);
    // Was der Proxy vor dieser Anmeldung behauptet hat, müsste er jetzt noch einmal sagen
    if (r?.relay.status === 'verbunden') for (const f of this.fars.values()) if (f.rec.proxy === url) this.trust(f);
    // Mit der Anmeldung ging auch die neue Durchlassliste hinaus; ein paar Sekunden genügen, damit sie sicher ankommt
    if (r?.relay.status === 'verbunden' && this.file.farewell.includes(url)) setTimeout(() => {
      if (this.relays.get(url) !== r || r.relay.status !== 'verbunden') return;
      this.file.farewell = this.file.farewell.filter((x) => x !== url); this.file.partings = this.file.partings.filter((x) => x.proxy !== url);
      this.save(); this.sync();
    }, 3000).unref();
  }
  private relayReady(url: string, ms = 12_000): Promise<AppRelay> {
    return new Promise((ok, no) => {
      const relay = this.relays.get(url)?.relay, done = (f: () => void): void => { clearTimeout(t); this.relayWaits.delete(look); f(); };
      const down = (): void => done(() => no(new PeerError(relay?.error ?? msg('remote.errProxyDown', { host: hostOf(url) }))));
      const look = (): void => { if (!relay || this.relays.get(url)?.relay !== relay || relay.status === 'offline') down(); else if (relay.status === 'verbunden') done(() => ok(relay)); };
      const t = setTimeout(down, ms);
      this.relayWaits.add(look);
      // War er zuletzt weg, zählt der alte Befund nicht: gleich noch einmal versuchen
      if (relay?.status === 'offline') relay.wakeUp(); else look();
    });
  }
  private async incoming(l: Line): Promise<void> {
    try {
      const sec = await secureServer(l.stream, this.me!, (id) => this.on && this.active().some((p) => p.id === id));
      if (!this.host || !this.record(sec.peerId)) return void sec.socket.destroy();
      this.settled(sec.peerId);
      this.host.serve(sec);
    } catch { /* wer es war, weiß niemand; die Leitung ist zu */ }
  }

  /* ---------------------------------------------------------------- Gegenstellen */

  private far(key: string): Far { const f = this.fars.get(key); if (!f?.client) throw new PeerError(msg('remote.errOffline', { name: f?.name ?? key })); return f; }
  private settled(id: string): void { const r = this.record(id); if (!r) return; this.trust(this.fars.get(peerKey(id))); r.lastSeen = this.now; delete r.pending; this.save(5000); }

  private startFar(f: Far): void {
    const { rec, key } = f, on = this.o.on;
    if (this.o.dials === false || rec.role) return;
    f.ports = new AppPorts((port, up) => (f.client ? f.client.tcp(port, up) : Promise.reject(new Error('getrennt'))));
    const client: PeerClient = f.client = new PeerClient({
      name: () => f.name,
      dial: async () => {
        const relay = this.relays.get(rec.proxy)?.relay;
        if (!relay) throw new RelayError('proxyWeg');
        return secureClient((await relay.dial(rec.id)).stream, this.me!, rec.id);
      },
      doubted: () => f.said,
      relayed: () => this.relays.get(rec.proxy)?.relay.status === 'verbunden',
      waits: () => this.relays.get(rec.proxy)?.relay.nudge(),
      doubtRelay: () => this.relays.get(rec.proxy)?.relay.probe(),
      unsent: (lost) => this.unsent(f, lost),
      change: () => { if (f.client === client) this.farChanged(f); },
      hello: (h) => {
        const n = cleanName(h.name) || rec.theirName, system = h.system ?? rec.system;
        if (n !== rec.theirName || system !== rec.system) { rec.theirName = n; rec.system = system; this.save(); this.touch(); }
      },
      term: (t) => { const x = tag(TERM, key, t) as TermInfo | undefined; if (x) on.termInfo(x); if (f.away.has(t.id)) void this.check(f, true); },
      exit: (e) => this.termOver(f, e),
      refused: () => { if (rec.pending) { this.erase(rec); this.toast(msg('remote.statusPairUndone', { name: f.name })); } else this.gone(rec); },
      forgotten: () => {
        client.input('viewing', this.viewOf(f));
        for (const id of f.terms.keys()) if (f.sizes.has(id)) f.owed.add(id);
        this.resize(f);
      },
    });
    client.state = f.last;
    this.follow(f);
  }
  private stopFar(f: Far): void {
    f.last = f.state;
    for (const off of f.terms.values()) off();
    f.terms.clear();
    const c = f.client;
    f.client = undefined;
    c?.close(); f.ports?.close(); f.ports = undefined;
    clearTimeout(f.hold); f.hold = undefined;
    f.was = 'offline';
  }
  /** Wen dieser PC nicht anwählt: Ob er da ist, sagt allein seine Leitung hierher. Auch hier ist ein kurzer Aussetzer keine Meldung wert. */
  private derive(f: Far): void {
    if (f.client || !this.on) return;
    if (this.host?.connected(f.rec.id)) { clearTimeout(f.hold); f.hold = undefined; f.was = 'verbunden'; }
    else if (f.was === 'verbunden' && !f.hold) {
      f.rec.lastSeen = this.now; this.save(5000);
      f.hold = setTimeout(() => { f.hold = undefined; f.was = 'offline'; this.touch(); }, HOLD);
    }
  }
  /** Eine Gegenstelle hat sich vorgestellt. Was sie über sich sagt, entscheidet nur, ob dieser PC sie anwählt. Ihre Rechte stehen allein in der Freigabe. */
  private met(id: string, h: { role?: 'client'; same: boolean }): void {
    const f = this.fars.get(peerKey(id)), r = f?.rec;
    if (!f || !r) return;
    if (r.role !== h.role) {
      this.stopFar(f);
      if (h.role) { r.role = h.role; r.projects = []; f.last = undefined; } else delete r.role;
      this.startFar(f);
      f.client?.online(true); // sie ruft gerade an, also ist sie da; der Proxy meldet das kein zweites Mal
      this.save();
    }
    if (!f.client && !h.same) { clearTimeout(f.hold); f.hold = undefined; f.was = 'versionen'; }
  }
  private farChanged(f: Far): void {
    const c = f.client!, r = f.rec;
    if (c.state && c.state.projects !== r.projects) { r.projects = c.state.projects; this.save(10_000); }
    if (c.status !== f.was) {
      f.was = c.status;
      r.lastSeen = Math.max(r.lastSeen, c.lastSeen);
      if (c.status === 'verbunden') this.settled(r.id); else this.save(5000);
    }
    for (const s of c.state?.sessions ?? []) if (s.ptyId) f.titles.set(s.ptyId, s.title);
    while (f.titles.size > 1000) f.titles.delete(f.titles.keys().next().value!);
    void this.check(f);
    if (f.works) { f.ports!.keep(new Set(c.state?.apps.map((a) => a.port))); this.outbox.kick(f.key); this.resize(f); } else f.ports!.pause();
    this.touch();
  }
  /** Die andere Seite hat aufgehoben: Der Eintrag bleibt mit Hinweis stehen, bis der Mensch ihn wegklickt */
  private gone(r: Rec): void {
    if (r.removedByThem) return;
    r.removedByThem = true; r.lastSeen = this.now;
    this.dropFar(r);
    this.save(0); this.sync();
    this.o.on.toast('info', msg('remote.statusRemoved', { name: r.name || r.theirName }));
    this.touch();
  }
  private dropFar(r: Rec): void {
    const key = peerKey(r.id), f = this.fars.get(key);
    if (f) { this.fars.delete(key); this.stopFar(f); }
    this.host?.drop(r.id);
    this.copies.forget(key); this.pages.forget(key);
  }
  private erase(r: Rec): void {
    const key = peerKey(r.id);
    this.file.peers = this.file.peers.filter((p) => p !== r);
    for (const m of [this.file.looks, this.file.hues]) for (const id of Object.keys(m)) if (peerOf(id) === key) delete m[id];
    this.dropFar(r);
    if (!r.removedByThem) {
      if (!this.file.farewell.includes(r.proxy)) this.file.farewell.push(r.proxy);
      this.file.partings.push({ id: r.id, proxy: r.proxy, pairing: r.pairing ?? '', at: this.now });
    }
    this.save(0); this.sync();
    if (this.relays.get(r.proxy)?.relay.status === 'verbunden') this.relayStatus(r.proxy);
    const left = this.outbox.list().find((x) => x.note.peer === key);
    if (left) this.o.on.toast('info', msg('remote.statusRecordingKept', { dir: path.dirname(left.dir) }));
    this.touch();
  }

  /* ---------------------------------------------------------------- Kopplung */

  /** Zwei Gegenstellen mit demselben Kurznamen ließen sich in Kennungen nicht unterscheiden */
  private clash(id: string): boolean { return id === this.me?.id || this.file.peers.some((p) => p.id !== id && peerKey(p.id) === peerKey(id)); }

  async invite(share: ShareRule): Promise<Result<{ link: string }>> {
    return this.result(async () => {
      this.turnOn(true); this.sure(); this.cancelPairing();
      // Am Standardproxy reist nur der öffentliche mit: Den eigenen behielte jeder Eingeladene, auch wenn der öffentliche einmal wechselt
      const turn = this.turn, proxy = this.file.proxy, own = this.codeOf(proxy), invite = createInvite(proxy, this.me!, accessFor(proxy, '', this.o.standard) || own), relay = await this.relayReady(proxy);
      try { await relay.openInvite(invite.inviteId, invite.expires); } catch (e) {
        relay.closeInvite(invite.inviteId);
        throw new PeerError(e instanceof RelayError && e.code !== 'proxyWeg' ? msg('remote.errProxyBusy') : msg('remote.errProxyDown', { host: hostOf(proxy) }));
      }
      if (this.turn !== turn) { relay.closeInvite(invite.inviteId); throw new PairError('abgebrochen'); }
      this.ended = undefined;
      const p: Pair = this.pair = { view: { role: 'eingeladen', step: 'wartet', link: invite.link, expires: invite.expires, share: rule(share), ...(own && proxy !== this.standard ? { ownCode: true } : {}) }, proxy, no: invite.inviteId, invite, abort: new AbortController(), running: 0 };
      p.timer = setTimeout(() => { relay.closeInvite(invite.inviteId); this.touch(); }, invite.expires - Date.now());
      this.touch();
      return { link: invite.link };
    });
  }
  /** Jemand hat den Link geöffnet. Mehrere zugleich sind möglich; wer den Beweis hat, verbraucht die Einladung. */
  private async guest(l: Line, no: string): Promise<void> {
    const p = this.pair, invite = p?.invite;
    if (!p || !invite || invite.inviteId !== no || inviteOver(invite)) return void l.stream.destroy();
    p.running++;
    let sec: Secure | undefined, why: unknown;
    try {
      sec = await secureServer(l.stream, this.me!, (id) => !this.clash(id));
      if (this.pair !== p) return void sec.socket.destroy();
      if (!p.shown) { p.view = { ...p.view, step: 'verbindet' }; this.touch(); }
      return this.adopt(await runInviter(sec, this.me!, this.deviceName, invite, this.ui(p, sec), { signal: p.abort.signal }), p);
    } catch (e) { why = e; } finally { p.running--; }
    if (this.pair !== p) return;
    if ((sec && p.shown === sec) || (!p.running && inviteOver(invite))) { this.endPair(p, { error: this.text(why) }); this.toast(why); } else if (!p.shown && !p.running) { p.view = { ...p.view, step: 'wartet' }; this.touch(); }
  }

  async join(link: string, share: ShareRule): Promise<Result> {
    return this.result(async () => {
      const inv = readLink(link, this.me?.id ?? this.file.identity?.id ?? ''), old = this.record(inv.peerId);
      // Hat sie laut Proxy getrennt, darf ein neuer Link die alte Kopplung ersetzen; er kommt von ihr
      if (old && !old.removedByThem && !this.fars.get(peerKey(old.id))?.said) throw new PeerError(msg('remote.errAlready', { name: old.name || old.theirName }));
      if (this.clash(inv.peerId)) throw new PeerError(msg('remote.errSameKey'));
      this.turnOn(true); this.sure(); this.cancelPairing();
      // Geht es hier schon, zählt der Zugangscode aus dem Link nicht. Am Standardproxy verdrängt er auch sonst keinen eigenen, anderswo hat vielleicht der Code gewechselt
      const kept = inv.proxy === this.standard && !!this.codeOf(inv.proxy), code = kept || this.relays.get(inv.proxy)?.relay.status === 'verbunden' ? undefined : ownCode(inv.proxy, inv.code ?? '', this.o.standard);
      this.ended = undefined;
      const p: Pair = this.pair = { view: { role: 'beigetreten', step: 'verbindet', share: rule(share) }, proxy: inv.proxy, no: inv.inviteId, code, peerId: inv.peerId, abort: new AbortController(), running: 0 };
      const live = (): void => { if (this.pair !== p) throw new PairError('abgebrochen'); };
      this.sync(); this.touch();
      try {
        const relay = await this.relayReady(inv.proxy);
        live();
        const line = await relay.dialInvite(inv.inviteId), sec = await secureClient(line.stream, this.me!, inv.peerId);
        if (this.pair !== p) sec.socket.destroy();
        live();
        // Fertig, sobald die Ziffern dastehen; alles Weitere hängt an zwei Menschen
        await new Promise<void>((ok, no) => {
          const ui = this.ui(p, sec), show = ui.code;
          ui.code = (code, name) => { show(code, name); ok(); };
          runJoiner(sec, this.me!, this.deviceName, inv, ui, { signal: p.abort.signal }).then((r) => { this.adopt(r, p); ok(); }, (e) => {
            if (this.pair === p && p.shown) { this.endPair(p, { error: this.text(e) }); this.toast(e); }
            no(e);
          });
        });
      } catch (e) {
        const why = e instanceof RelayError ? new PeerError(e.code === 'proxyWeg' ? msg('remote.errProxyDown', { host: hostOf(inv.proxy) }) : RELAY[e.code]) : e;
        this.endPair(p, { error: this.text(why) });
        throw why;
      }
      return {};
    });
  }
  private ui(p: Pair, sec: Secure): PairUi {
    return {
      code: (code, peerName) => { p.shown = sec; p.peerId = sec.peerId; p.view = { ...p.view, step: 'bestaetigen', code, peerName }; this.touch(); },
      confirmed: () => new Promise((r) => { p.answer = r; }),
    };
  }
  /** Antwort auf den Zahlenvergleich. Beide Seiten müssen zustimmen, die Begründung steht in pairing.ts */
  confirm(same: boolean): void {
    const p = this.pair;
    if (!p?.answer) return;
    p.answer(same); p.answer = undefined;
    if (same) { p.view = { ...p.view, step: 'warteAufAndere' }; this.touch(); }
  }
  cancelPairing(): void { this.turn++; const p = this.pair; if (p) { p.abort.abort(); this.endPair(p, { error: PAIR.abgebrochen }); } }
  /** Wer schon aufgehört hat, ändert am Ergebnis nur noch etwas, wenn am Ende doch gekoppelt ist */
  private endPair(p: Pair, how: { peerId: string } | { error: Msg }): void {
    clearTimeout(p.timer);
    if (this.pair === p || (!this.pair && 'peerId' in how)) this.ended = { role: p.view.role, at: this.now, ...how };
    if (p.invite) this.relays.get(p.proxy)?.relay.closeInvite(p.invite.inviteId);
    if (this.pair === p) this.pair = undefined;
    // Die Absage muss noch hinaus. Sonst liest die andere Seite „abgerissen, versuch es noch einmal“, wo „die Ziffern stimmen nicht überein“ stehen müsste.
    if ('peerId' in how) this.sync(); else setTimeout(() => this.sync(), FAREWELL_MS).unref();
    this.touch();
  }
  private adopt(r: Paired, p: Pair): void {
    // Wer im letzten Augenblick abbricht, während drüben schon gespeichert ist, hat trotzdem gekoppelt; trennen kann er danach
    if (!this.on || this.clash(r.peerId)) return this.endPair(p, { error: PAIR.getrennt });
    const old = this.record(r.peerId), rec: Rec = {
      id: r.peerId, cert: r.peerCert, theirName: r.peerName, name: old?.name ?? '', color: old?.color ?? '', proxy: p.proxy, since: this.now, pairing: p.no, lastSeen: this.now, share: p.view.share, projects: [], ...(r.pending ? { pending: true } : {}),
    };
    if (p.code) try { this.keepCode(p.proxy, p.code); } catch (e) { this.toast(e); }
    if (old) this.dropFar(old);
    this.file.peers = [...this.file.peers.filter((x) => x !== old), rec];
    this.file.partings = this.file.partings.filter((x) => x.id !== rec.id); // Nach dem neuen Anfang gibt es über das alte Ende nichts mehr zu sagen
    const f = new Far(rec);
    this.fars.set(f.key, f); this.startFar(f);
    this.save(0);
    this.endPair(p, { peerId: rec.id });
  }

  /* ---------------------------------------------------------------- Einstellungen */

  private get deviceName(): string { return this.file.deviceName || cleanName(this.o.deviceName) || 'Werkbank'; }
  /** code gilt für den Proxy, der danach eingestellt ist; '' entfernt ihn */
  async setup(p: { deviceName?: string; proxy?: string; code?: string }): Promise<Result> {
    return this.result(async () => {
      const name = p.deviceName === undefined ? undefined : cleanName(p.deviceName), proxy = p.proxy === undefined ? undefined : p.proxy.trim() ? normalizeProxy(p.proxy) : this.standard;
      if (name === '') throw new PeerError(msg('remote.errNameEmpty'));
      if (p.proxy !== undefined && !proxy) throw new PeerError(msg('remote.errProxyAddress'));
      if (p.code && !isAccessCode(p.code)) throw new PeerError(msg('remote.errProxyCode'));
      if (name) this.file.deviceName = name;
      if (proxy) this.file.proxy = proxy;
      const code = p.code && ownCode(this.file.proxy, p.code, this.o.standard);
      if (code !== undefined && code !== this.codeOf(this.file.proxy)) {
        if (this.pair?.proxy === this.file.proxy) this.cancelPairing(); // Die offene Einladung hängt an der alten Anmeldung
        this.keepCode(this.file.proxy, code);
      }
      this.save(); this.sync(); this.host?.renamed(); this.touch();
      this.disk.keep();
      return {};
    });
  }
  update(id: string, p: { name?: string; color?: string; share?: ShareRule }): void {
    const r = this.record(id);
    if (!r) return;
    if (p.name !== undefined) r.name = cleanName(p.name);
    if (p.color !== undefined && /^(#[0-9a-f]{6})?$/i.test(p.color)) r.color = p.color;
    if (p.share) { r.share = rule(p.share); this.host?.ruleChanged(id); }
    this.save(0); this.touch();
    this.disk.keep();
  }
  /** Trennt für beide Seiten. Ist die andere gerade weg, richtet der Proxy es aus, sobald sie wiederkommt. */
  remove(id: string): void { const r = this.record(id); if (r) { this.erase(r); this.disk.keep(); } }

  state(): RemoteState {
    const relay = this.relays.get(this.file.proxy)?.relay, error = this.fault ?? relay?.error;
    return {
      enabled: this.file.enabled, deviceName: this.deviceName, deviceId: this.me?.id ?? this.file.identity?.id ?? '', proxy: this.file.proxy,
      proxyStatus: this.fault ? 'offline' : relay?.status ?? 'aus', proxyCode: !!this.codeOf(this.file.proxy), ...(error ? { proxyError: error } : {}),
      peers: this.file.peers.map((r) => this.info(r)), pairing: this.pair?.view ?? null, ...(this.ended ? { pairingEnd: this.ended } : {}),
    };
  }
  private info(r: Rec): PeerInfo {
    const f = this.fars.get(peerKey(r.id)), c = f?.client, status = r.removedByThem ? 'getrennt' : c?.status ?? f?.was ?? 'offline', trouble = r.proxy === this.file.proxy ? undefined : this.relays.get(r.proxy)?.relay.error;
    return {
      id: r.id, name: r.name || r.theirName || peerKey(r.id), color: r.color, ...(r.role ? { role: r.role } : {}), ...(r.system ? { system: r.system } : {}), status, ...(f?.said && status !== 'verbunden' ? { saidRemoved: true as const } : {}), since: r.since, lastSeen: Math.max(r.lastSeen, c?.lastSeen ?? 0),
      proxy: r.proxy, ...(trouble ? { proxyError: trouble } : {}), share: r.share, granted: c?.granted ?? null, watching: this.host?.watching(r.id) ?? 0, ...(c?.can.length ? { can: c.can } : {}),
    };
  }
  /** Der gemeinsame Stand für die Oberfläche */
  mix(local: State): State {
    const { hues, looks } = this.file, before = Object.keys(hues).length;
    const out = mixIn({ ...local, remote: this.state() }, [...this.fars.values()].map((f) => ({ key: f.key, peer: this.info(f.rec), state: f.state, overrides: looks as Overrides })), hues);
    if (Object.keys(hues).length !== before) this.save();
    return out;
  }

  /* ---------------------------------------------------------------- Aufrufe weiterleiten */

  /** Geht (auch) ein anderer PC etwas davon an? Sonst führt der Hauptprozess den Aufruf aus wie immer. */
  isFar(method: string, args: readonly unknown[]): boolean {
    const r = route(method);
    if (r.kind === 'lokal' || r.kind === 'ereignis') return false;
    return (r.to === 'alle' && this.fars.size > 0) || peersIn(method, args).some(Boolean);
  }
  /**
   * Führt einen Aufruf der Oberfläche dort aus, wo er hingehört; local übernimmt den Teil für diesen PC. Fehler der Gegenstelle werfen nicht: Sie werden zur Meldung
   * oder, wo die Methode es vorsieht, zu { ok: false, error }. Nur submit wirft auch von drüben.
   */
  async call(method: string, args: readonly unknown[], local: (...a: any[]) => unknown): Promise<unknown> {
    if (!this.isFar(method, args)) return local(...args);
    const r = route(method);
    try {
      if (method === 'viewing') return this.look(args[0] as string[], String(args[1] ?? ''), local);
      if (method === 'write' || method === 'resize') return this.type(method, args);
      if (method === 'replay') return this.again(String(args[0]));
      if (r.kind === 'besonders') throw new PeerError(msg('remote.errNotHere'));
      const parts = split(method, args, [...this.fars.values()].filter((f) => f.client?.connected).map((f) => f.key));
      if (r.kind === 'verteilt') {
        const done = await Promise.all(parts.map(async (c) => {
          if (!c.peer) return { peer: '', value: await local(...c.args) };
          try { return { peer: c.peer, value: await Promise.race([this.ask(c.peer, method, c.args, SPREAD_MS / 2), late()]) }; } catch (e) { if (r.to === 'genannte') this.toast(e); return undefined; }
        }));
        return merge(method, done.filter((x) => x !== undefined));
      }
      let out: unknown;
      for (const c of parts) {
        if (c.view) this.setLook(String(c.args[0]), c.args[1] as object);
        else out = merge(method, [{ peer: c.peer, value: await this.ask(c.peer, method, c.args) }]);
      }
      return out;
    } catch (e) {
      if (method === 'submit' || method === 'fileText') throw e; // der leere Wert hieße 'pasted', und geschrieben ist nichts; oder die Datei wäre leer
      if (r.result?.t === 'result') return { ok: false, error: this.text(e) };
      // Von selbst fragt die Oberfläche auch: „gesehen“, wo man nur ansehen darf, und den Verlauf, wo der andere PC nach einem Neustart seine Sitzungen noch nicht wieder kennt
      // Beim Verbrauch und beim Ordner eines Projekts steht auf der Seite, was fehlt
      if (!QUIET.has(method) && !((method === 'history' || method === 'agentHistory') && (e as { status?: number }).status === 404)) this.toast(e);
      return r.result ? empty(r.result) : undefined;
    }
  }
  private async ask(key: string, method: string, args: readonly unknown[], wait?: number): Promise<unknown> {
    const c = this.far(key).client!;
    if (route(method).right === 'arbeiten' && c.granted?.level === 'lesen') throw new PeerError(msg('remote.errRight'));
    return c.call(method, args, wait);
  }
  private setLook(id: string, p: object): void { this.file.looks[id] = { ...this.file.looks[id], ...p }; this.save(); this.touch(); this.disk.keep(); }

  /* ---------------------------------------------------------------- Terminals */

  private look(ids: string[], session: string, local: (...a: any[]) => unknown): unknown {
    this.shown = { ids: ids.filter((x) => peerOf(x)), session: peerOf(session) ? session : '' };
    for (const f of this.fars.values()) {
      const v = this.viewOf(f), s = JSON.stringify(v);
      this.follow(f);
      if (s !== f.looks) { f.looks = s; f.client?.input('viewing', v); this.resize(f); if (v[0].some((id) => f.away.has(id))) void this.check(f, true); }
    }
    return local(ids.filter((x) => !peerOf(x)), peerOf(session) ? '' : session);
  }
  private viewOf(f: Far): [string[], string] { return [this.shown.ids.filter((x) => peerOf(x) === f.key).map(bare), peerOf(this.shown.session) === f.key ? bare(this.shown.session) : '']; }
  /** Hängt sich an genau die Terminals, die hier zu sehen sind */
  private follow(f: Far): void {
    const want = new Set(this.viewOf(f)[0]);
    for (const [id, off] of f.terms) if (!want.has(id)) { f.terms.delete(id); off(); }
    for (const id of want) if (f.client && !f.terms.has(id) && !f.over.has(id) && !f.away.has(id)) { this.hold(f, id); f.terms.set(id, f.client.attach(id, this.sink(f, id))); }
  }
  private hold(f: Far, id: string): boolean {
    if (f.held.has(id) || f.over.has(id)) return false;
    f.held.add(id); if (f.held.size > 1000) f.held.delete(f.held.values().next().value!);
    return true;
  }
  /**
   * Lebt ein Terminal noch? Das sagt die Liste von drüben, nicht die Leitung dorthin: Einem Tab im Hintergrund sieht keine zu, und ein Ende während eines Abrisses hat niemand gemeldet.
   * Gefragt wird auf jeder neuen Leitung und immer, wenn sich Freigabe oder Sitzungen geändert haben.
   */
  private async check(f: Far, now = false): Promise<void> {
    const c = f.client, ids = [...f.held];
    if (!c?.connected || !ids.length) return;
    const sign = JSON.stringify([c.since, c.granted, c.state?.projects.map((p) => p.id), c.state?.sessions.flatMap((s) => s.ptyId ?? [])]);
    if (now) f.asked = ''; // läuft gerade eine Frage, folgt danach noch eine
    if (f.asking || sign === f.asked) return;
    f.asked = sign; f.asking = true;
    let list: Map<string, TermInfo> | undefined;
    try { list = new Map((merge('terms', [{ peer: f.key, value: await c.call('terms', []) }]) as TermInfo[]).map((t) => [bare(t.id), t])); } catch (e) {
      if ([403, 404].includes((e as { status?: number }).status!)) list = new Map(); // ist gar nichts freigegeben, lehnt sie schon die Frage ab
    }
    f.asking = false;
    if (f.client !== c || this.fars.get(f.key) !== f) return;
    if (!list) { f.asked = ''; setTimeout(() => void this.check(f), 2000).unref(); return; } // ist die Leitung weg, fragt die nächste
    let back = false;
    for (const id of ids) {
      const t = list.get(id);
      if (t && !t.exited) { if (f.away.delete(id)) { back = true; if (f.sizes.has(id)) f.owed.add(id); this.o.on.termInfo(t); } }
      else if (f.terms.has(id)) continue; // seine Leitung sagt es selbst, nach dem letzten Rest
      else if (t) this.termOver(f, { ptyId: id, sessionId: bare(t.sessionId), code: 0, early: false });
      else this.lose(f, id);
    }
    // Solange es nicht freigegeben war, zählte unser Blick dort nicht, und die Sitzung könnte geparkt werden
    if (back) { c.input('viewing', this.viewOf(f)); this.follow(f); this.resize(f); }
    void this.check(f); // inzwischen geändert?
  }
  /** Drüben nicht mehr zu haben. Entzogen oder unbemerkt zu Ende: Das zu sagen verriete, was es in einem nicht freigegebenen Projekt gibt. Also fragt check() weiter, bis es wiederkommt */
  private lose(f: Far, id: string): void {
    if (f.over.has(id) || f.away.has(id) || this.fars.get(f.key) !== f) return;
    f.away.add(id); f.terms.get(id)?.(); f.terms.delete(id);
    this.o.on.termExit({ ptyId: withPeer(f.key, id), sessionId: '', code: 0, early: false, away: true });
  }
  private sink(f: Far, id: string): FarSink {
    const ptyId = withPeer(f.key, id), on = this.o.on;
    return {
      fresh: () => { if (f.fed.has(id)) on.termData(ptyId, RESET); f.fed.add(id); }, // was schon dasteht, kommt gleich noch einmal
      data: (d, left) => on.termData(ptyId, d, left),
      size: (cols, rows) => { const m = f.sizes.get(id); on.termSize({ ptyId, cols, rows, mine: m?.[0] === cols && m[1] === rows, by: f.name }); },
      // Meist kommt gleich noch das ausführlichere Ende über den Stand, nach einem Abriss nicht mehr
      end: (code) => { setTimeout(() => this.termOver(f, { ptyId: id, sessionId: '', code, early: false }), 1500).unref(); },
      away: () => this.lose(f, id),
    };
  }
  private termOver(f: Far, e: TermExit): void {
    if (f.over.has(e.ptyId) || this.fars.get(f.key) !== f) return;
    f.over.add(e.ptyId); if (f.over.size > 1000) f.over.delete(f.over.values().next().value!);
    f.terms.get(e.ptyId)?.(); f.terms.delete(e.ptyId); for (const s of [f.sizes, f.owed, f.fed, f.held, f.away]) s.delete(e.ptyId);
    const x = tag(EXIT, f.key, e) as TermExit | undefined;
    if (x) this.o.on.termExit(x);
  }
  /** Tippen und Größe: in genau der Reihenfolge, in der es hier geschah */
  private type(method: 'write' | 'resize', args: readonly unknown[]): void {
    const id = String(args[0]), f = this.fars.get(peerOf(id)), pty = bare(id);
    if (method === 'resize') { f?.sizes.set(pty, [Number(args[1]), Number(args[2])]); f?.owed.add(pty); }
    if (!f?.client) return;
    const work = f.client.granted?.level !== 'lesen';
    const gone = f.over.has(pty) || f.away.has(pty);
    if (method === 'write') { if (work && !gone) f.client.write(pty, String(args[1])); else f.client.miss(pty, String(args[1]), false, gone ? 'gone' : undefined); }
    else if (work && f.client.input(method, [pty, ...args.slice(1)])) f.owed.delete(pty);
  }
  /** Getipptes ging verloren: Terminal und Länge, nie der Text selbst, er kann ein Passwort sein */
  private unsent(f: Far, lost: Unsent[]): void {
    for (const u of lost) this.o.on.toast('error', msg(u.maybe ? 'remote.errTypedLost' : u.why === 'gone' ? 'remote.errTypedGone' : u.why ? 'remote.errTypedAsked' : 'remote.errTyped', { n: u.chars, title: f.titles.get(u.ptyId) || 'Terminal', name: f.name }));
  }
  /** Was beim Ziehen nicht hinausging, kommt nach: Die Oberfläche meldet eine Größe nur, wenn sie sich ändert */
  private resize(f: Far): void {
    if (f.works) for (const id of f.owed) if (f.terms.has(id) && f.client!.input('resize', [id, ...f.sizes.get(id)!])) f.owed.delete(id);
  }
  /** Die Oberfläche hat neu geladen und fängt leer an: noch einmal alles schicken, gleich nachdem sie zuhört */
  private again(id: string): string {
    const f = this.fars.get(peerOf(id)), pty = bare(id);
    f?.terms.get(pty)?.(); f?.terms.delete(pty); f?.client?.forget(pty);
    // Ein Tab von gestern: Vielleicht gibt es sein Terminal längst nicht mehr
    if (f && this.hold(f, pty)) void this.check(f, true);
    if (f) setTimeout(() => this.follow(f), 50);
    return '';
  }

  /* ---------------------------------------------------------------- Dateien */

  /** Datei einer Gegenstelle für wb://. Kennungen tragen ihren Kurznamen. Wirft, wenn es nicht geht. */
  async fileOf(kind: FileKind, id: string, rel?: string, range?: string): Promise<FarFile> { return this.far(peerOf(id)).client!.file(kind, bare(id), rel, range); }
  private asset(id: string): Asset {
    const a = this.fars.get(peerOf(id))?.state.assets.find((x) => x.id === bare(id));
    if (!a) throw new PeerError(msg('remote.errRefused'));
    return a;
  }
  private copyOf(id: string): Promise<string> { return this.copies.get(peerOf(id), this.asset(id), () => this.fileOf('asset', id)); }
  /** Lokale Kopie eines entfernten Assets zum Öffnen. '' = geht nicht, gemeldet ist es dann schon */
  async openable(id: string): Promise<string> {
    return this.tell(async () => { const { name } = this.asset(id); if (isRunnable(name)) throw new PeerError(msg('remote.errRunnable', { file: name })); return this.copyOf(id); });
  }
  /** Dasselbe für eine Datei aus dem Ordner eines Projekts. Wie alt und wie groß sie ist, sagt die Liste ihres Ordners: Unverändert ist die Kopie von vorhin noch gut */
  async openableFile(projectId: string, file: string): Promise<string> {
    return this.tell(async () => {
      const key = peerOf(projectId), name = safeName(file), cutAt = Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\'));
      if (isRunnable(name)) throw new PeerError(msg('remote.errRunnable', { file: name }));
      const { entries } = merge('listFiles', [{ peer: key, value: await this.ask(key, 'listFiles', [bare(projectId), file.slice(0, cutAt + 1)]) }]) as FileList, e = entries.find((x) => x.name === file.slice(cutAt + 1));
      return this.copies.get(key, { id: `${projectId}\n${file}`, name, at: e?.at ?? Date.now(), size: e?.size ?? 0 }, () => this.fileOf('file', projectId, file));
    });
  }
  /**
   * Pfad eines Assets, den der Agent dieser Sitzung lesen kann. Liegt es auf einem anderen PC, entsteht dort eine Kopie.
   * Ohne Sitzung der Pfad auf dem PC des Assets. local liefert den Pfad eigener Assets.
   */
  async assetFile(id: string, session: string | undefined, local: (id: string) => string | Promise<string>): Promise<string> {
    return this.tell(async () => {
      const from = peerOf(id), to = session === undefined ? from : peerOf(session);
      if (from === to) return from ? String(merge('assetFile', [{ peer: from, value: await this.ask(from, 'assetFile', [bare(id), ...(session ? [bare(session)] : [])]) }])) : local(id);
      if (!to) return this.copyOf(id);
      const file = from ? await this.copyOf(id) : await local(id), project = this.fars.get(to)?.state.sessions.find((s) => s.id === bare(session!))?.projectId;
      if (!file) return '';
      if (!project) throw new PeerError(msg('remote.errRefused'));
      // Dasselbe Bild zweimal eingefügt ist drüben eine Datei
      const s = fs.statSync(file), key = [to, project, file, s.size, s.mtimeMs].join('|'), have = this.sent.get(key) ?? this.put(to, project, path.basename(file), fileSource(file));
      this.sent.set(key, have);
      return have.catch((e) => { this.sent.delete(key); throw e; });
    });
  }
  private async put(key: string, project: string, name: string, from: Source): Promise<string> {
    const c = this.far(key).client!;
    if (c.granted?.level === 'lesen') throw new PeerError(msg('remote.errRight'));
    return c.upload(project, name, from);
  }
  /** Legt Dateien in einem entfernten Projekt ab. Liefert ihre Pfade dort; was nicht ging, fehlt und ist gemeldet. */
  async addFiles(projectId: string, files: readonly string[]): Promise<string[]> {
    const out: string[] = [];
    for (const file of files) {
      const p = await this.tell(async () => (fs.statSync(file).isFile() ? this.put(peerOf(projectId), bare(projectId), safeName(path.basename(file)), fileSource(file)) : ''));
      if (p) out.push(p);
    }
    return out;
  }
  /** Legt Inhalt aus dem Speicher ab, etwa ein Bild aus der Zwischenablage */
  async addData(projectId: string, name: string, data: Buffer): Promise<string> {
    return this.tell(() => this.put(peerOf(projectId), bare(projectId), safeName(name), { size: data.length, stream: () => Readable.from(data.length ? [data] : [], { objectMode: false }) }));
  }
  /**
   * Adresse, unter der etwas von einem entfernten Projekt hier erreichbar ist: eine laufende Web-App über den Tunnel,
   * HTML und PDF (als wb://asset/<Kennung> oder wb://file/<Projekt>/<Pfad>) über den eigenen kleinen Server. Alles andere bleibt, wie es ist.
   */
  async localUrl(projectId: string, url: string): Promise<string> {
    return this.tell(async () => {
      const key = peerOf(projectId), page = /^wb:\/\/asset\/([^/?#]+)/.exec(url), [, of, file] = /^wb:\/\/file\/([^/?#]+)\/([^?#]+)/.exec(url)?.map(decodeURIComponent) ?? [];
      if (!key) return url;
      if (file) {
        const kind = kindOf(file);
        if (kind !== 'html' && kind !== 'pdf') throw new PeerError(msg('remote.errNotHere'));
        return this.pages.url(`${of}\n${file}`, safeName(file), kind);
      }
      if (page) {
        const id = decodeURIComponent(page[1]), a = this.asset(id);
        if (a.kind !== 'html' && a.kind !== 'pdf') throw new PeerError(msg('remote.errNotHere'));
        return this.pages.url(id, a.name, a.kind);
      }
      const u = new URL(url), f = this.fars.get(key);
      if (!/^https?:$/.test(u.protocol) || !isLocalHost(u.hostname)) return url;
      const port = Number(u.port || (u.protocol === 'https:' ? 443 : 80));
      if (!f?.client?.connected) throw new PeerError(msg('remote.errOffline', { name: f?.name ?? key }));
      if (!f.works) throw new PeerError(msg('remote.errRight'));
      if (!f.state.apps.some((a) => a.port === port)) throw new PeerError(msg('remote.errAppGone'));
      u.hostname = '127.0.0.1'; u.port = String(await f.ports!.local(port));
      return u.href;
    });
  }

  /* ---------------------------------------------------------------- Aufnahmen */

  /** Ordner, in den der Recorder für ein entferntes Projekt aufnimmt */
  recordingDir(projectId: string): string { return this.outbox.folder(peerOf(projectId)); }
  /** Aufnahme fertig: Sie geht hinüber, sobald die Gegenstelle da ist und der Recorder den Ordner nicht mehr braucht */
  recorded(dir: string, projectId: string): void {
    const key = peerOf(projectId), f = this.fars.get(key);
    this.outbox.add(dir, key, bare(projectId));
    if (!f?.works) this.o.on.toast('info', msg('remote.statusRecordingWaits', { name: f?.name ?? key }));
  }

  /* ---------------------------------------------------------------- Meldungen */

  private text(e: unknown): Msg {
    if (typeof e === 'object' && e !== null && 'k' in e) return e as Msg;
    if (e instanceof PeerError) return e.msg;
    if (e instanceof PairError) return PAIR[e.code];
    if (e instanceof TunnelError) return msg(e.code === 'falscheKennung' ? 'remote.errPairProof' : 'remote.errPairLost');
    if (e instanceof Refused) return msg(e.reason === 'gemischt' ? 'remote.errMixed' : e.reason === 'recht' ? 'remote.errRight' : 'remote.errFailed');
    return e instanceof Error && e.message ? e.message : msg('remote.errFailed');
  }
  /** Dieselbe Meldung nicht im Sekundentakt: Beim Abriss scheitert oft vieles auf einmal */
  private toast(e: unknown): void {
    if (e instanceof PairError && e.code === 'abgebrochen') return;
    const m = this.text(e), key = JSON.stringify(m), now = performance.now();
    if (now - (this.told.get(key) ?? -1e9) < 5000) return;
    if (this.told.size > 50) this.told.clear();
    this.told.set(key, now);
    this.o.on.toast('error', m);
  }
  private async tell(f: () => Promise<string>): Promise<string> { try { return await f(); } catch (e) { this.toast(e); return ''; } }
  private async result<T extends object>(f: () => Promise<T>): Promise<Result<T>> { try { return { ok: true, ...(await f()) }; } catch (e) { return { ok: false, error: this.text(e) }; } }
}

/** Alles, was auf diesen PC selbst zeigt, in jeder Schreibweise */
const isLocalHost = (h: string): boolean => /^((.+\.)?localhost\.?|127\.\d+\.\d+\.\d+|0\.0\.0\.0|\[::1?\]|\[::ffff:(7f[0-9a-f]{2}:[0-9a-f]{1,4}|0:0)\])$/i.test(h);
const late = (): Promise<never> => new Promise((_, no) => { setTimeout(() => no(new PeerError(msg('remote.errSlow'))), SPREAD_MS).unref(); });
const rule = (s: ShareRule): ShareRule => ({
  projects: s?.projects === 'alle' || s?.projects === 'auswahl' ? s.projects : 'keine', level: s?.level === 'arbeiten' ? 'arbeiten' : 'lesen',
  ids: Array.isArray(s?.ids) ? [...new Set(s.ids.filter((x) => typeof x === 'string' && !peerOf(x)))] : [], ...(typeof s?.limits === 'boolean' ? { limits: s.limits } : {}),
});
/** Leere Antwort nach der Form der Methode, wenn es keine gibt */
const empty = (s: Shape): unknown => fit(s, {}, { strict: false, id: () => null }) ?? '';
