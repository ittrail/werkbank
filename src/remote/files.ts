/** Dateien zwischen zwei Werkbanken: lokale Adressen für Web-Apps und Assets von drüben, Kopien, und Aufnahmen, die auf ihre Gegenstelle warten. */
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net, { type AddressInfo } from 'node:net';
import path from 'node:path';
import { pipeline as piped, Transform, type Duplex, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { system } from '../kern/system';
import { peerOf } from '../shared/peer';
import { msg } from '../shared/i18n';
import type { FarFile, Source } from './client';
import { settle } from './share';
import { cut, PeerError } from './wire';

const noop = (): void => {};
export function fileSource(file: string): Source {
  const size = fs.statSync(file).size;
  // Genau so viel, wie eben gemessen: Die Datei kann während des Hochladens noch wachsen
  return { size, stream: () => fs.createReadStream(file, size ? { end: size - 1 } : { end: 0 }) };
}
/** Wo ein Pfad auf der Platte endet. Manches Laufwerk unter Windows kann das nicht sagen; dort zählt, wie in der Prüfung (settle), der letzte Ordner, der es kann. Anderswo heißt ein Fehler, dass es ihn nicht gibt. */
export const located = (p: string): string => (p.startsWith('/') ? system().real(p) : settle(system().real)(p));
/** Eine Pipe hielte das Öffnen sonst auf, bis jemand hineinschreibt. Die letzten beiden Schalter kennt Windows nicht */
const LOOK = fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0) | (fs.constants.O_NONBLOCK ?? 0);
/**
 * Liegt unter diesem Weg genau die Datei, die offen ist? Verglichen wird mit einem zweiten Griff: Auf welcher Platte eine Datei liegt, sagen lstat und stat unter Windows nicht in jeder
 * Laufzeit (Node 22.14 nennt 0), und ihre Nummer gilt nur dort. lstat kommt dazu, weil Öffnen unter Windows einer Verknüpfung folgt.
 */
export function sameFile(at: string, open: fs.BigIntStats): boolean {
  if (fs.lstatSync(at, { bigint: true }).ino !== open.ino) return false;
  const fd = fs.openSync(at, LOOK);
  try { const there = fs.fstatSync(fd, { bigint: true }); return there.ino === open.ino && there.dev === open.dev; } finally { fs.closeSync(fd); }
}
/**
 * Öffnet eine Datei, die eine Gegenstelle sehen will, und prüft, was dabei wirklich offen ist. check bekommt ihren aufgelösten Pfad und wirft, wenn er nicht freigegeben ist.
 * Zwischen Prüfen und Öffnen kann ein Ordner oder die Datei zur Verknüpfung werden, etwa bei einem „git checkout“; dann ist die offene Datei eine andere als die geprüfte.
 */
export async function pin(file: string, check: (real: string) => void): Promise<{ handle: fs.promises.FileHandle; at: string; size: number; changed: number }> {
  const at = located(file);
  check(at);
  const handle = await fs.promises.open(at, LOOK);
  try {
    const open = await handle.stat({ bigint: true });
    // Zweimal, vor und nach dem Blick auf den Weg: Wird ein Ordner davor zur Verknüpfung und gleich wieder zurück, ist der Weg in Ordnung und die offene Datei trotzdem die falsche
    if (!open.isFile() || !sameFile(at, open) || located(at) !== at || !sameFile(at, open)) throw new PeerError(msg('remote.errFailed'));
    return { handle, at, size: Number(open.size), changed: Number(open.mtimeMs) };
  } catch (e) { await handle.close(); throw e; }
}
const listen = (s: net.Server, port: number): Promise<number> => new Promise((ok, no) => { s.once('error', no).listen(port, '127.0.0.1', () => { s.off('error', no).on('error', noop); ok((s.address() as AddressInfo).port); }); });

/* ---------------------------------------------------------------- Web-Apps */

/**
 * Jede Webseite im Browser dieses PCs erreicht 127.0.0.1, auch unter einem eigenen Namen, den sie darauf zeigen lässt, und per WebSocket sogar lesend. Darum muss jede
 * Anfrage diesen Port meinen und darf nicht von einer anderen Seite stammen.
 */
function own(all: (name: string) => string[], port: number): boolean {
  const here = [`127.0.0.1:${port}`, `localhost:${port}`], host = all('host'), site = all('sec-fetch-site')[0] ?? '';
  if (host.length !== 1 || !here.includes(host[0]) || (site === 'cross-site' && all('sec-fetch-mode')[0] !== 'navigate')) return false;
  return all('origin').every((o) => here.includes(o.replace(/^https?:\/\//, '')) || (o === 'null' && site === 'same-origin'));
}
/**
 * Liest den Kopf der Anfrage und legt ihn zurück. Heraus kommt, wie viele Bytes zu ihr gehören, 0 heißt abgelehnt. Mehr trägt eine Verbindung nicht: Browser schicken über eine
 * offene sonst auch Anfragen ganz anderer Seiten, und die prüfte niemand. „Connection: close“ sagt das der Web-App und mit ihrer Antwort auch dem Browser.
 * Einen Inhalt ohne Länge schickt kein Browser, dort endet die Verbindung allein damit. In TLS lässt sich nicht hineinsehen: Eine https-App ist für fremde Seiten so offen wie am
 * eigenen PC, sobald jemand ihr Zertifikat im Browser angenommen hat.
 */
function admitted(c: net.Socket, port: number): Promise<number> {
  return new Promise((ok) => {
    let got = Buffer.alloc(0);
    const end = (size: number): void => { c.off('data', more).off('end', no).off('close', no).pause(); if (size) c.unshift(got); ok(size); }, no = (): void => end(0);
    const more = (d: Buffer): void => {
      got = Buffer.concat([got, d]);
      if (got[0] === 0x16) return end(Infinity);
      const i = got.indexOf('\r\n\r\n');
      if (i < 0) { if (got.length > 65_536) no(); return; }
      let head = got.toString('latin1', 0, i);
      const all = (name: string): string[] => [...head.matchAll(new RegExp(`^${name}:[ \\t]*(.*?)[ \\t]*$`, 'gim'))].map((m) => m[1].toLowerCase());
      if (!own(all, port)) return no();
      const body = all('transfer-encoding').length ? Infinity : Number(all('content-length')[0] ?? 0);
      if (!all('upgrade').includes('websocket')) head = head.replace(/\r\n(connection|keep-alive):[^\r]*/gi, '') + '\r\nConnection: close';
      got = Buffer.concat([Buffer.from(head, 'latin1'), got.subarray(i)]);
      end(head.length + 4 + body);
    };
    c.on('data', more).once('end', no).once('close', no).resume();
  });
}

/** Je Web-App einer Gegenstelle ein Port auf 127.0.0.1. Er bleibt nach einer Unterbrechung derselbe, damit eine offene Seite sich einfach neu laden lässt. */
export class AppPorts {
  private live = new Map<number, { server: net.Server; port: Promise<number>; socks: Set<net.Socket> }>();
  private was = new Map<number, number>();
  /** up fließt in die Strecke hinein, heraus kommt die Antwort der App */
  constructor(private tcp: (port: number, up: Readable) => Promise<Duplex>) {}

  local(port: number): Promise<number> {
    const have = this.live.get(port);
    if (have) return have.port;
    const socks = new Set<net.Socket>(), server = net.createServer({ allowHalfOpen: true, noDelay: true, pauseOnConnect: true }, (c) => {
      socks.add(c);
      c.on('error', noop).once('close', () => socks.delete(c));
      entry.port.then((p) => admitted(c, p)).then(async (size) => {
        if (!size) { if (!c.destroyed) c.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n', () => c.destroy()); return; }
        if (c.destroyed) return;
        let left = size, start = '';
        const one = new Transform({ transform(d: Buffer, _e, next) {
          const mine = d.subarray(0, left); left -= mine.length;
          // Nach der Antwort noch eine Anfrage: Die App hat „close“ überhört. Reißt die Verbindung, wählt der Browser neu, und auch diese Anfrage wird geprüft
          if (mine.length < d.length && c.bytesWritten) c.destroy();
          next(null, mine);
        } });
        // Gibt der Browser auf, während die Leitung weg ist, geht die Anfrage auch später nicht mehr hinaus
        c.once('close', () => one.destroy());
        const far = await this.tcp(port, c.pipe(one));
        far.on('error', noop);
        // Ist die Strecke schon zu, meldet sie es nicht noch einmal
        if (c.destroyed || far.destroyed) { c.destroy(); return cut(far); }
        far.once('close', () => { if (c.writableEnded) setTimeout(() => c.destroy(), 5000).unref(); else c.destroy(); });
        // cut statt destroy: Ohne Grund beendet, hält Node 22 den Strom drüben offen, solange dort noch Antwort ungesendet ist
        c.once('close', () => cut(far));
        // Erst wenn die App den Wechsel zu WebSocket annimmt, geht alles Weitere durch
        const answer = (d: Buffer): void => { start += d.toString('latin1', 0, 12 - start.length); if (start.length === 12) { far.off('data', answer); if (start === 'HTTP/1.1 101') left = Infinity; } };
        far.on('data', answer);
        far.pipe(c);
      }).catch(() => c.destroy());
    });
    const entry = { server, socks, port: listen(server, this.was.get(port) ?? 0).catch(() => listen(server, 0)) };
    this.live.set(port, entry);
    entry.port.then((p) => this.was.set(port, p), () => this.live.delete(port));
    return entry.port;
  }
  /** Nur diese Apps laufen drüben noch. Was schon einmal offen war und wieder läuft, geht wieder auf. */
  keep(running: ReadonlySet<number>): void {
    for (const p of this.live.keys()) if (!running.has(p)) this.shut(p);
    for (const p of this.was.keys()) if (running.has(p) && !this.live.has(p)) this.local(p).catch(noop);
  }
  private shut(port: number): void { const x = this.live.get(port); if (!x) return; this.live.delete(port); x.server.close(); for (const c of x.socks) c.destroy(); }
  pause(): void { for (const p of [...this.live.keys()]) this.shut(p); }
  close(): void { this.pause(); this.was.clear(); }
}

/* ---------------------------------------------------------------- HTML und PDF */

/**
 * Seiten von drüben sind fremder Inhalt. Sie laufen in einem abgeschotteten Rahmen ohne Netz: Eigene Skripte dürfen zeichnen, aber nichts laden und nichts verschicken.
 * Eine PDF bekommt keine Regeln: Mit ihnen verweigert die eingebaute Anzeige den Dienst, und Skripte führt sie ohnehin nicht aus.
 */
const HTML_RULES = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; sandbox allow-scripts";
export class AssetPages {
  private server?: http.Server;
  private port?: Promise<number>;
  private byId = new Map<string, string>();
  private pages = new Map<string, { id: string; type: 'html' | 'pdf' }>();
  constructor(private file: (id: string, range?: string) => Promise<FarFile>) {}

  async url(id: string, name: string, type: 'html' | 'pdf'): Promise<string> {
    this.port ??= listen(this.server = http.createServer((q, a) => void this.serve(q, a)), 0);
    const port = await this.port, token = this.byId.get(id) ?? randomBytes(24).toString('base64url');
    this.byId.delete(id); this.byId.set(id, token); this.pages.set(token, { id, type });
    if (this.byId.size > 300) { const [old, t] = this.byId.entries().next().value!; this.byId.delete(old); this.pages.delete(t); }
    return `http://127.0.0.1:${port}/${token}/${encodeURIComponent(name)}`;
  }
  private async serve(q: http.IncomingMessage, a: http.ServerResponse): Promise<void> {
    // Der Vergleich des Hosts wehrt Webseiten ab, die ihren eigenen Namen auf 127.0.0.1 zeigen lassen
    const page = q.headers.host === `127.0.0.1:${await this.port}` && q.method === 'GET' ? this.pages.get(q.url!.split('/')[1]) : undefined;
    const base = { 'x-content-type-options': 'nosniff', 'referrer-policy': 'no-referrer', 'cache-control': 'no-store', 'cross-origin-resource-policy': 'same-origin' };
    if (!page) return void a.writeHead(404, base).end();
    try {
      const f = await this.file(page.id, q.headers.range);
      a.writeHead(f.status, { ...base, 'content-type': page.type === 'pdf' ? 'application/pdf' : 'text/html; charset=utf-8', 'content-length': f.length, 'accept-ranges': 'bytes', ...(f.range ? { 'content-range': f.range } : {}), ...(page.type === 'html' ? { 'content-security-policy': HTML_RULES } : {}) });
      piped(f.body, a, noop);
    } catch { if (!a.headersSent) a.writeHead(502, base); a.end(); }
  }
  /** Seiten dieser Gegenstelle */
  forget(key: string): void { for (const [id, t] of this.byId) if (peerOf(id) === key) { this.byId.delete(id); this.pages.delete(t); } }
  close(): void { this.server?.close(); this.server?.closeAllConnections(); this.server = this.port = undefined; this.byId.clear(); this.pages.clear(); }
}

/* ---------------------------------------------------------------- Kopien */

/** Diese Dateien startet Windows, macOS oder ein Linux-Desktop, statt sie zu zeigen. Von einem anderen PC kommend öffnet sie Werkbank nicht. */
const RUNS = /\.(exe|com|scr|pif|bat|cmd|ps1|psm1|psd1|vbs|vbe|js|jse|mjs|cjs|wsf|wsh|hta|msi|msp|mst|msix|msixbundle|appx|appxbundle|appinstaller|lnk|url|website|cpl|jar|reg|inf|chm|hlp|gadget|application|appref-ms|settingcontent-ms|library-ms|search-ms|searchconnector-ms|theme|themepack|deskthemepack|diagcab|diagcfg|diagpkg|iso|img|vhd|vhdx|xll|scf|sct|msc|py|pyw|pyz|pyzw|rb|pl|sh|vb|vbscript|ws|wsc|ps1xml|ps2|ps2xml|psc1|psc2|msh|msh1|msh2|rdp|jnlp|xbap|appcontent-ms|cab|mht|mhtml|slk|iqy|oqy|rqy|dqy|udl|ade|adp|mda|mde|mdt|mdw|mdz|accda|accde|accdr|one|onepkg|grp|vsto|ahk|au3|shb|shs|ins|isp|prg|crt|der|its|webpnp|printerexport|vsix|wsb|command|tool|app|pkg|mpkg|dmg|sparsebundle|sparseimage|terminal|workflow|action|scpt|scptd|applescript|osax|webloc|inetloc|fileloc|ftploc|afploc|mobileconfig|prefpane|saver|qlgenerator|kext|desktop|appimage|run|deb|rpm|flatpak|flatpakref|flatpakrepo|snap|bash|zsh|csh|tcsh|ksh|fish)$/i;
export const isRunnable = (name: string): boolean => RUNS.test(name.replace(/[. ]+$/, ''));

export class Copies {
  private busy = new Map<string, Promise<string>>();
  constructor(readonly dir: string) {}
  /** Holt eine Datei einmal und behält sie, solange sie sich drüben nicht ändert */
  get(key: string, a: { id: string; name: string; at: number; size: number }, load: () => Promise<FarFile>): Promise<string> {
    const sign = createHash('sha256').update(JSON.stringify([a.id, a.at, a.size])).digest('hex').slice(0, 16), file = path.join(this.dir, key, sign, a.name), have = this.busy.get(file);
    if (have) return have;
    const p = (async () => {
      if (fs.existsSync(file)) { fs.utimesSync(path.dirname(file), new Date(), new Date()); return file; }
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const part = path.join(path.dirname(file), `.teil-${randomBytes(6).toString('hex')}`);
      // Bilder aus dem Chat nennen keine Größe, und eine Datei darf seit der letzten Meldung gewachsen sein, aber nicht beliebig
      const f = await load();
      if (f.length > Math.max(2 * a.size, 200e6)) { f.body.destroy(); throw new PeerError(msg('remote.errFailed')); }
      try { await pipeline(f.body, fs.createWriteStream(part)); fs.renameSync(part, file); } catch (e) { fs.rmSync(part, { force: true }); throw e; }
      await system().quarantine(file);
      return file;
    })();
    this.busy.set(file, p);
    return p.finally(() => this.busy.delete(file));
  }
  forget(key: string): void { fs.rm(path.join(this.dir, key), { recursive: true, force: true }, noop); }
  /** Räumt weg, was zwei Wochen niemand gebraucht hat */
  async tidy(days = 14): Promise<void> {
    for (const key of await names(this.dir)) for (const d of await names(path.join(this.dir, key))) {
      const p = path.join(this.dir, key, d);
      try { if (Date.now() - (await fs.promises.stat(p)).mtimeMs > days * 864e5) await fs.promises.rm(p, { recursive: true, force: true }); } catch { /* gerade offen */ }
    }
  }
}
const names = (d: string): Promise<string[]> => fs.promises.readdir(d).catch(() => []);

/* ---------------------------------------------------------------- Aufnahmen */

interface Note { peer: string; project: string; sent: string[] }
export interface OutboxOptions {
  /** Legt eine Datei der Aufnahme drüben ab und liefert ihren Pfad dort */
  send(peer: string, project: string, name: string, from: Source, meeting: string): Promise<string>;
  ready(peer: string): boolean;
  /** Der Recorder braucht den Ordner noch: Name und Beschreibungen lassen sich dort bis zuletzt ändern */
  busy(dir: string): boolean;
  /** Alles ist drüben; dir = Ordner der Aufnahme dort */
  done(peer: string, project: string, name: string, dir: string): void;
  log(...a: unknown[]): void;
  /** Räumt den übertragenen Ordner weg; ohne wird er gelöscht */
  discard?(dir: string): Promise<void>;
}
const NOTE = '.ziel';
/** input.jsonl enthält jeden Tastendruck, auch Passwörter, und verlässt den PC nie. PROTOKOLL.md nennt Pfade von hier; drüben entsteht es neu. */
const STAYS = /^(\.ziel(\.neu)?|input\.jsonl|protokoll\.md)$/i;
/**
 * Aufnahmen für Projekte auf einem anderen PC: <Datenordner>/Unterwegs/<Kurzname>/<Aufnahme>. Ein Zettel im Ordner sagt, wohin sie gehört und was schon drüben ist.
 * So übersteht sie Neustart und Abriss. Gelöscht wird sie hier erst, wenn alles angekommen ist.
 */
export class Outbox {
  private busy = new Set<string>();
  private told = new Set<string>();
  private looked = new Map<string, number>();
  private retry?: NodeJS.Timeout;
  private closed = false;
  constructor(readonly dir: string, private o: OutboxOptions) {}

  /** Hierher nimmt der Recorder auf */
  folder(peer: string): string { const d = path.join(this.dir, peer); fs.mkdirSync(d, { recursive: true }); return d; }
  add(dir: string, peer: string, project: string): void { this.note(dir, { peer, project, sent: [] }); this.kick(); }
  list(): { dir: string; note: Note }[] {
    const sub = (d: string): string[] => { try { return fs.readdirSync(d, { withFileTypes: true }).filter((x) => x.isDirectory()).map((x) => path.join(d, x.name)); } catch { return []; } };
    return sub(this.dir).flatMap(sub).flatMap((dir) => {
      try { const n = JSON.parse(fs.readFileSync(path.join(dir, NOTE), 'utf8')) as Note; return typeof n.peer === 'string' && typeof n.project === 'string' && Array.isArray(n.sent) ? [{ dir, note: n }] : []; } catch { return []; }
    });
  }
  private note(dir: string, n: Note): void { const f = path.join(dir, NOTE); fs.writeFileSync(f + '.neu', JSON.stringify(n)); fs.renameSync(f + '.neu', f); }

  /** Schickt, was gerade geht. Aufruf, wenn sich bei einer Gegenstelle etwas tut; die Platte fragt er dann höchstens alle zehn Sekunden */
  kick(peer = ''): void {
    if (this.closed || (peer && performance.now() - (this.looked.get(peer) ?? -1e9) < 10_000)) return;
    if (peer) this.looked.set(peer, performance.now());
    for (const x of this.list()) {
      if (this.busy.has(x.dir) || !this.o.ready(x.note.peer)) continue;
      if (this.o.busy(x.dir)) { this.later(3000); continue; }
      this.busy.add(x.dir);
      void this.send(x.dir, x.note).finally(() => this.busy.delete(x.dir));
    }
  }
  private later(ms: number): void { clearTimeout(this.retry); this.retry = setTimeout(() => this.kick(), ms); this.retry.unref(); }
  private async send(dir: string, n: Note): Promise<void> {
    try {
      const files = fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((f) => f.isFile() && !STAYS.test(f.name)).map((f) => path.relative(dir, path.join(f.parentPath, f.name)).split(path.sep).join('/'));
      // Ton und Beschreibung zuletzt: Erst durch sie wird der Ordner drüben zur Aufnahme
      const rank = (f: string): number => (/^session\.json$/i.test(f) ? 2 : f.includes('/') ? 0 : 1), name = path.basename(dir);
      let there = '';
      for (const f of files.sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))) {
        const last = f === files.at(-1);
        if (n.sent.includes(f) && !last) continue; // die letzte noch einmal, sie verrät den Ordner
        const at = await this.o.send(n.peer, n.project, f, fileSource(path.join(dir, f)), name);
        there = at.slice(0, Math.max(0, at.length - f.length - 1));
        n.sent.push(f); this.note(dir, n);
      }
      if (this.closed) return;
      // Der Zettel geht zuerst: Bricht das Löschen ab, schickt niemand die Reste noch einmal
      fs.rmSync(path.join(dir, NOTE), { force: true });
      // Nicht rmSync: In der Laufzeit der App folgt es unter Windows einer Verknüpfung im Ordner und leert, was dahinter liegt
      await (this.o.discard?.(dir) ?? Promise.reject()).catch(() => fs.promises.rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
      this.o.done(n.peer, n.project, name, there);
    } catch (e) {
      if (this.closed) return;
      if (this.o.ready(n.peer) && !this.told.has(dir) && this.told.add(dir)) this.o.log('Aufnahme noch nicht übertragen:', e instanceof Error ? e.message : e);
      this.later(60_000);
    }
  }
  close(): void { this.closed = true; clearTimeout(this.retry); }
}
