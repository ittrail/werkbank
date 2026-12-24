/**
 * Einladungslink und Kopplung (docs/VERBINDUNGEN.md, Abschnitt 2). A lädt ein, B tritt bei.
 *
 *   B → A  BEITRITT    Beweis, Prüfsumme(ZufallB), Name
 *   A → B  EINLADUNG   Beweis, ZufallA, Name
 *   B → A  AUFDECKEN   ZufallB                      beide zeigen jetzt sechs Ziffern
 *   B → A  JA          der Mensch an B sagt „gleich“
 *   A → B  SPEICHERN   auch der Mensch an A hat „gleich“ gesagt; ab hier gilt es
 *   B → A  FERTIG
 *
 * **Beide** Menschen bestätigen. Hat jemand den Link ausgetauscht (etwa die Seite /koppeln), sitzt B mit ihm allein in der Leitung, und er
 * würde B jede Zustimmung vorspielen. Nur der Mensch an B kann dann sagen, dass die Ziffern nicht stimmen.
 *
 * Reißt die Leitung vor SPEICHERN, bleibt auf keiner Seite etwas zurück. Danach kann nur A im Ungewissen sein: Es bekommt pending und behält B
 * unter Vorbehalt. Die nächste normale Verbindung klärt es: Kommt sie zustande, gilt die Kopplung; sagt B dort „abgelehnt“, räumt A auf.
 */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { TLSSocket } from 'node:tls';
import { idBytes, idFromBytes, isAccessCode, pack, sameId } from './identity';
import { PATHS, normalizeProxy } from './protocol';
import type { Identity, Secure } from './types';

/**
 * Link: kaputt, zuNeu, eigene. Einladung: abgelaufen, verbraucht. Kopplung: beweisFalsch (falscher Link oder jemand mischt mit),
 * codeUngleich (ein Mensch sagt nein), abgebrochen (hier), abgesagt (drüben), zeit, getrennt, protokoll (unverständliche Nachricht).
 */
export type PairErrorCode = 'kaputt' | 'zuNeu' | 'eigene' | 'abgelaufen' | 'verbraucht' | 'beweisFalsch' | 'codeUngleich' | 'abgebrochen' | 'abgesagt' | 'zeit' | 'getrennt' | 'protokoll';
export class PairError extends Error { constructor(public code: PairErrorCode) { super(code); } }

/* ---------------------------------------------------------------- Einladung und Link */

/** Was im Link steht */
export interface Invitation { proxy: string; /** 16 Byte als Hex, kein Geheimnis */ inviteId: string; secret: Buffer; /** der Einladende */ peerId: string; /** Zugangscode des Proxys, falls er einen verlangt: Wer beitritt, soll ihn nicht abtippen müssen */ code?: string }
/** Die eigene, offene Einladung. Alle Leitungen dazu teilen sich dieses eine Objekt, sonst zählen die Fehlversuche nicht. */
export interface Invite extends Invitation { link: string; expires: number; wrong: number; spent: boolean }

export const INVITE_MS = 15 * 60_000, MAX_WRONG = 5;
const VERSION = 1, SIZE = 1 + 16 + 32 + 32, CHARS = SIZE / 3 * 4;

/**
 * Der Zugangscode hängt mit „~“ hinten am Link: Länge (1 Byte), Anfang der Prüfsumme (4), Code. Ohne Code sieht der Link aus wie immer.
 * Länge und Prüfsumme zeigen, wo er im Fließtext endet und ob ein Chat etwas abgeschnitten hat.
 */
const codeSum = (code: string): Buffer => createHash('sha256').update(code).digest().subarray(0, 4);
const writeCode = (code: string): string => '~' + Buffer.concat([Buffer.of(code.length), codeSum(code), Buffer.from(code)]).toString('base64url');
function readCode(rest: string): string | undefined {
  const m = /^(\s*)~((?:\s*[\w-]){2,})/.exec(rest);
  if (!m) return undefined;
  const text = m[2].replace(/\s+/g, ''), size = 5 + Buffer.from(text.slice(0, 2) + 'AA', 'base64url')[0], b = Buffer.from(text.slice(0, Math.ceil(size * 4 / 3)), 'base64url'), code = b.toString('latin1', 5);
  if (b.length === size && isAccessCode(code) && b.subarray(1, 5).equals(codeSum(code))) return code;
  if (!m[1] && /^[\w-]/.test(m[2])) throw new PairError('kaputt');
  return undefined; // ein „~“ mit Abstand gehört zum Text drumherum
}

export function writeLink(i: Invitation, form: 'https' | 'werkbank' = 'https'): string {
  const data = Buffer.concat([Buffer.of(VERSION), Buffer.from(i.inviteId, 'hex'), i.secret, idBytes(i.peerId)]).toString('base64url');
  return `${form === 'https' ? i.proxy + PATHS.pair : `werkbank:/${PATHS.pair}/${new URL(i.proxy).host}`}#${data}${i.code ? writeCode(i.code) : ''}`;
}

export function createInvite(proxy: string, me: Identity, code = ''): Invite {
  const origin = normalizeProxy(proxy);
  if (!origin) throw new PairError('kaputt');
  const i: Invitation = { proxy: origin, inviteId: randomBytes(16).toString('hex'), secret: randomBytes(32), peerId: me.id, ...(code ? { code } : {}) };
  return { ...i, link: writeLink(i), expires: Date.now() + INVITE_MS, wrong: 0, spent: false };
}
/** Warum die Einladung nicht mehr gilt. Sobald hier etwas steht, gehört sie auch am Proxy geschlossen. */
export const inviteOver = (i: Invite): 'verbraucht' | 'abgelaufen' | undefined => (i.spent || i.wrong >= MAX_WRONG ? 'verbraucht' : Date.now() >= i.expires ? 'abgelaufen' : undefined);

/**
 * Liest den Link aus eingefügtem Text, auch mit Anrede davor, Satzzeichen dahinter und Umbrüchen mittendrin, wie Chat und Mail sie machen.
 * Ob er abgelaufen ist, steht nicht darin; das weiß erst der Proxy oder der Einladende.
 */
export function readLink(text: string, myId: string): Invitation {
  const s = String(text).slice(0, 20_000).replace(/\p{Cf}/gu, '').replace(/%23/g, '#');
  for (const { index } of s.matchAll(/#/g)) {
    const head = /(?:(https?:\/\/[a-z0-9.:[\]-]+)\/koppeln|werkbank:\/\/koppeln\/([a-z0-9.:[\]-]+))\/?$/i.exec(s.slice(Math.max(0, index - 500), index).replace(/\s+/g, ''));
    const proxy = head && normalizeProxy(head[1] ?? head[2]);
    if (!proxy) continue;
    const rest = s.slice(index + 1), start = /^(?:\s*[\w-]){2}/.exec(rest)?.[0].replace(/\s+/g, '');
    const v = start ? Buffer.from(start + 'AA', 'base64url')[0] : 0;
    if (v > VERSION && v < 32) throw new PairError('zuNeu'); // vor der Länge, die sich ändern darf; größere Zahlen sind eher Müll als Zukunft
    // Klebt noch ein Buchstabe dran, ist der Link verändert; _ und - können Auszeichnung aus dem Chat sein
    const m = new RegExp(`^(?:\\s*[\\w-]){${CHARS}}(?![A-Za-z0-9])`).exec(rest);
    const b = Buffer.from(m?.[0].replace(/\s+/g, '') ?? '', 'base64url');
    if (b.length !== SIZE || b[0] !== VERSION) continue;
    const peerId = idFromBytes(b.subarray(49));
    if (sameId(peerId, myId)) throw new PairError('eigene');
    const code = readCode(rest.slice(m![0].length));
    return { proxy, inviteId: b.toString('hex', 1, 17), secret: Buffer.from(b.subarray(17, 49)), peerId, ...(code ? { code } : {}) };
  }
  throw new PairError('kaputt');
}

/* ---------------------------------------------------------------- Namen */

const NAME_CHARS = 40, NAME_BYTES = 4 * NAME_CHARS;
/** Name eines Geräts, wie er angezeigt werden darf: eine Zeile, nichts Unsichtbares, nichts, was die Schreibrichtung dreht oder Zeichen auftürmt. */
export const cleanName = (s: unknown): string => [...(typeof s === 'string' ? s : '').slice(0, 1000).normalize('NFC')
  .replace(/[\p{Cf}\p{Cs}\p{Co}\u115f\u1160\u2800\u3164\uffa0]/gu, '').replace(/[\s\p{Cc}]+/gu, ' ').replace(/(\p{M}{3})\p{M}+/gu, '$1').trim()]
  .slice(0, NAME_CHARS).join('').trim();

/* ---------------------------------------------------------------- Bausteine der Kopplung */

const LABEL = 'werkbank-kopplung-1';
/** Rolle und beide Kennungen stecken darin: Ein Beweis lässt sich weder zurückwerfen noch unter anderem Schlüssel weiterreichen. a lädt ein, b tritt bei. */
const proof = (secret: Buffer, role: 'beitritt' | 'einladung', a: Buffer, b: Buffer): Buffer => createHmac('sha256', secret).update(pack(LABEL, role, a, b)).digest();
/** B legt sich damit auf seinen Zufall fest, bevor es den von A kennt. Sonst könnte ein Mittelsmann so lange probieren, bis die Ziffern passen. */
const commit = (a: Buffer, b: Buffer, randB: Buffer): Buffer => createHash('sha256').update(pack(LABEL, 'zufall', a, b, randB)).digest();
/** Rest der ganzen 256-Bit-Zahl: Die Ungleichverteilung liegt bei 2^-236 */
const digits = (a: Buffer, b: Buffer, randA: Buffer, randB: Buffer): string =>
  String(BigInt('0x' + createHash('sha256').update(pack(LABEL, 'code', a, b, randA, randB)).digest('hex')) % 1_000_000n).padStart(6, '0');

const T = { join: 1, invite: 2, reveal: 3, yes: 4, store: 5, done: 6, no: 7 } as const;
/** Gründe einer Absage auf der Leitung, als Stelle in dieser Liste. Nur hinten anfügen. */
const REASONS: PairErrorCode[] = ['abgesagt', 'abgelaufen', 'verbraucht', 'beweisFalsch', 'codeUngleich', 'zeit', 'protokoll', 'eigene'];
const MAX_BODY = 64 + NAME_BYTES, LINGER = 2000;
const noop = (): void => {};

export interface PairUi {
  /** Ziffern und Namen zeigen */
  code(code: string, peerName: string): void;
  /** Wartet auf den Menschen: true = die Ziffern sind gleich. Wird danach die Kopplung hinfällig, zählt die Antwort nicht mehr. */
  confirmed(): Promise<boolean>;
}
export interface PairOptions { /** Abbrechen von außen, wirkt bis SPEICHERN */ signal?: AbortSignal; /** Zeit für eine Nachricht */ step?: number; /** Zeit für beide Menschen zusammen */ human?: number }
/** pending: Es ist ungewiss, ob die andere Seite gespeichert hat; die nächste normale Verbindung klärt es. Kommt nur beim Einladenden vor. */
export interface Paired { peerId: string; peerCert: string; peerName: string; pending?: true }

/** Nachrichten über den Tunnel: Art (1 Byte), Länge (2 Byte), Inhalt. Mehr als zwei (AUFDECKEN und JA) können nie zugleich unterwegs sein. */
class Wire {
  private buf: Buffer = Buffer.alloc(0);
  private ready: { type: number; body: Buffer }[] = [];
  private wake?: () => void;
  private error?: PairError;
  private kill!: (e: PairError) => void;
  /** Scheitert, sobald die Kopplung hinfällig ist, egal worauf gerade gewartet wird */
  private readonly dead = new Promise<never>((_, reject) => { this.kill = reject; });
  private timer?: NodeJS.Timeout;
  private told = false;
  /** Die andere Seite hat ausdrücklich abgesagt */
  refused = false;
  private readonly step: number;
  private readonly human: number;
  private readonly abort = (): void => this.fail('abgebrochen');
  private readonly gone = (): void => this.fail('getrennt', true);

  constructor(private s: TLSSocket, private o: PairOptions) {
    this.step = o.step ?? 20_000; this.human = o.human ?? 5 * 60_000;
    this.dead.catch(noop);
    s.on('data', (d: Buffer) => this.data(d)).once('end', this.gone).once('close', this.gone);
    if (s.destroyed || s.readableEnded) this.gone();
    if (o.signal?.aborted) this.abort(); else o.signal?.addEventListener('abort', this.abort, { once: true });
    this.wait('step');
  }

  private data(d: Buffer): void {
    if (this.error) return;
    this.buf = Buffer.concat([this.buf, d]);
    while (this.buf.length >= 3 && !this.error) {
      const type = this.buf[0], n = this.buf.readUInt16BE(1);
      if (n > MAX_BODY) return this.fail('protokoll');
      if (this.buf.length < 3 + n) return;
      const body = this.buf.subarray(3, 3 + n);
      this.buf = this.buf.subarray(3 + n);
      if (type === T.no) { this.refused ||= !this.error; this.fail(REASONS[body[0]] ?? 'abgesagt', true); }
      else if (this.ready.push({ type, body }) > 2) this.fail('protokoll');
      else this.wake?.();
    }
  }

  /** told: Die andere Seite weiß es schon oder ist weg */
  fail(code: PairErrorCode, told = false): void {
    if (this.error) return;
    this.error = new PairError(code); this.told = told;
    this.kill(this.error);
  }
  wait(what: 'step' | 'human'): void { clearTimeout(this.timer); this.timer = setTimeout(() => this.fail('zeit'), this[what]); }
  race<X>(p: Promise<X>): Promise<X> { return Promise.race([p, this.dead]); }

  /** Die nächste Nachricht muss genau von dieser Art sein und diese Länge haben. Was vor einem Abriss noch ankam, gilt. */
  async next(type: number, min: number, max = min): Promise<Buffer> {
    if (!this.ready.length) await this.race(new Promise<void>((r) => { this.wake = r; }));
    const m = this.ready.shift()!;
    if (m.type !== type || m.body.length < min || m.body.length > max) { this.fail('protokoll'); throw new PairError('protokoll'); }
    return m.body;
  }
  send(type: number, ...parts: Uint8Array[]): void {
    const body = Buffer.concat(parts), head = Buffer.of(type, body.length >> 8, body.length & 255);
    if (!this.s.destroyed && !this.s.writableEnded) this.s.write(Buffer.concat([head, body]));
  }
  /** Ab hier zählt kein Abbrechen mehr. Wirft, wenn es schon vorher vorbei war. */
  settle(): void {
    if (this.error) throw this.error;
    this.o.signal?.removeEventListener('abort', this.abort);
    this.wait('step');
  }
  /** Legt auf, sagt vorher ab, wenn es einen Grund gibt, und löst auf, sobald alles hinausgeschrieben ist */
  close(code?: PairErrorCode): Promise<void> {
    clearTimeout(this.timer);
    this.o.signal?.removeEventListener('abort', this.abort);
    if (code && !this.told) this.send(T.no, Buffer.of(Math.max(0, REASONS.indexOf(code))));
    this.error ??= new PairError('getrennt');
    const t = setTimeout(() => this.s.destroy(), LINGER);
    this.s.once('close', () => clearTimeout(t));
    return new Promise((r) => {
      if (this.s.destroyed) { clearTimeout(t); return r(); }
      this.s.once('finish', r).once('close', r);
      this.s.end();
    });
  }
}

async function run(s: Secure, o: PairOptions, steps: (w: Wire) => Promise<Paired>): Promise<Paired> {
  const w = new Wire(s.socket, o);
  try { const r = await steps(w); await w.close(); return r; } catch (e) { void w.close(e instanceof PairError ? e.code : 'abgesagt'); throw e; }
}

const nameBytes = (name: string): Buffer => Buffer.from(cleanName(name));
function nameOf(b: Buffer, peerId: string): string {
  try { return cleanName(new TextDecoder('utf-8', { fatal: true }).decode(b)) || peerId.slice(0, 10); } catch { throw new PairError('protokoll'); }
}

/** Seite A. Vorher nimmt secureServer jede Kennung an, hier entscheidet allein der Beweis. Schließt die Leitung in jedem Fall. */
export const runInviter = (s: Secure, me: Identity, myName: string, invite: Invite, ui: PairUi, o: PairOptions = {}): Promise<Paired> => run(s, o, async (w) => {
  if (sameId(s.peerId, me.id)) throw new PairError('eigene');
  const a = idBytes(me.id), b = idBytes(s.peerId), hello = await w.next(T.join, 64, MAX_BODY);
  // Von hier bis spent ohne await: Zwei Leitungen zugleich dürfen die Einladung nicht beide verbrauchen
  const over = inviteOver(invite);
  if (over) throw new PairError(over);
  if (!timingSafeEqual(hello.subarray(0, 32), proof(invite.secret, 'beitritt', a, b))) { invite.wrong++; throw new PairError('beweisFalsch'); }
  invite.spent = true;
  const peerName = nameOf(hello.subarray(64), s.peerId), randA = randomBytes(32);
  w.wait('step');
  w.send(T.invite, proof(invite.secret, 'einladung', a, b), randA, nameBytes(myName));
  const randB = await w.next(T.reveal, 32);
  if (!timingSafeEqual(hello.subarray(32, 64), commit(a, b, randB))) throw new PairError('beweisFalsch');

  w.wait('human');
  const yes = w.next(T.yes, 0);
  yes.catch(noop);
  ui.code(digits(a, b, randA, randB), peerName);
  if (await w.race(ui.confirmed()) !== true) throw new PairError('codeUngleich');
  await yes;

  w.settle();
  const r: Paired = { peerId: s.peerId, peerCert: s.peerCert, peerName };
  w.send(T.store);
  try { await w.next(T.done, 0); } catch (e) { if (!w.refused && e instanceof PairError && (e.code === 'getrennt' || e.code === 'zeit')) r.pending = true; else throw e; }
  return r;
});

/** Seite B, nach secureClient(…, invitation.peerId). Schließt die Leitung in jedem Fall. */
export const runJoiner = (s: Secure, me: Identity, myName: string, invitation: Invitation, ui: PairUi, o: PairOptions = {}): Promise<Paired> => run(s, o, async (w) => {
  if (!sameId(s.peerId, invitation.peerId)) throw new PairError('beweisFalsch');
  const a = idBytes(s.peerId), b = idBytes(me.id), randB = randomBytes(32);
  w.send(T.join, proof(invitation.secret, 'beitritt', a, b), commit(a, b, randB), nameBytes(myName));
  const hello = await w.next(T.invite, 64, MAX_BODY);
  if (!timingSafeEqual(hello.subarray(0, 32), proof(invitation.secret, 'einladung', a, b))) throw new PairError('beweisFalsch');
  const peerName = nameOf(hello.subarray(64), s.peerId);
  w.send(T.reveal, randB);

  w.wait('human');
  let agreed = false;
  const store = w.next(T.store, 0);
  store.then(() => { if (!agreed) w.fail('protokoll'); }, noop); // SPEICHERN vor dem eigenen Ja schickt nur jemand, der etwas vorspielt
  ui.code(digits(a, b, hello.subarray(32, 64), randB), peerName);
  if (await w.race(ui.confirmed()) !== true) throw new PairError('codeUngleich');
  agreed = true;
  w.send(T.yes);
  await store;
  w.send(T.done);
  return { peerId: s.peerId, peerCert: s.peerCert, peerName };
});
