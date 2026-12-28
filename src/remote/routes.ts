/**
 * Alle Methoden der Api in einer Tabelle: welche Kennungen wo stecken, welches Recht eine Gegenstelle braucht, wohin der Aufruf geht.
 * Dieselben Formen prüfen auf der einen Seite, was hereinkommt, und stellen auf der anderen den Kurznamen voran. Fehlt eine Methode, meldet es der Compiler.
 */
import type { Api } from '../shared/api';
import type { ShareLevel } from '../shared/types';
import { AREAS } from '../shared/i18n';
import { bare, peerKey, peerOf, withPeer } from '../shared/peer';
import { MAX_EDGES } from '../shared/verbrauch';
import { MAX_PROMPT, TIME } from '../shared/plan';
import { MOST, rank } from '../shared/suche';

/** unbekannt = keine solche Methode; recht = Freigabe erlaubt es nicht; fremd = Kennung gehört nicht zum Freigegebenen; form = Typ oder Länge;
 *  ordner = außerhalb des Projekts; gemischt = Kennungen verschiedener PCs in einem Aufruf; antwort = die Gegenstelle antwortet Unsinn */
export type Reason = 'unbekannt' | 'recht' | 'fremd' | 'form' | 'ordner' | 'gemischt' | 'antwort';
export class Refused extends Error { constructor(public reason: Reason) { super(reason); } }

/* ---------------------------------------------------------------- Formen */

/** entry = irgendein entfernter Eintrag (undo); folder = Ordner, der vorne sagt, auf welchem PC er liegt; peer = ganze Kennung einer Gegenstelle */
export type Kind = 'session' | 'project' | 'pty' | 'asset' | 'link' | 'site' | 'contact' | 'meeting' | 'app' | 'plan' | 'entry' | 'folder' | 'peer';
export type Shape = { opt?: true } & (
  | { t: 'id'; of: Kind; empty?: true }
  /** raw: Steuerzeichen bleiben, auch wenn es von drüben kommt. Nur für Inhalt, der gezeigt und nirgends eingefügt wird */
  | { t: 'text'; max: number; re?: RegExp; raw?: true }
  | { t: 'num'; min: number; max: number; whole: boolean }
  | { t: 'flag' }
  /** Das erste gilt, wenn eine Gegenstelle etwas Unbekanntes schickt */
  | { t: 'one'; of: readonly string[] }
  /** full: genau so viele, sonst passt es nicht */
  | { t: 'list'; of: Shape; max: number; full?: true }
  | { t: 'obj' | 'result'; of: Record<string, Shape> }
  /** loose: „a.at/x“ ohne https:// ist erlaubt und wird ergänzt */
  | { t: 'url'; schemes: RegExp; empty?: true; loose?: true }
  /** file = einzelner Dateiname, rel = Pfad innerhalb eines Ordners */
  | { t: 'file' }
  | { t: 'rel'; empty?: true }
  | { t: 'msg' });

const WEB = /^https?:$/, LINK = /^(https?|mailto):$/;
export const id = (of: Kind): Shape => ({ t: 'id', of });
export const maybe = (of: Kind): Shape => ({ t: 'id', of, empty: true });
export const text = (max: number, re?: RegExp): Shape => ({ t: 'text', max, re });
export const num = (min: number, max: number): Shape => ({ t: 'num', min, max, whole: false });
export const int = (min: number, max: number): Shape => ({ t: 'num', min, max, whole: true });
export const flag: Shape = { t: 'flag' };
export const one = (...of: string[]): Shape => ({ t: 'one', of });
export const list = (of: Shape, max: number): Shape => ({ t: 'list', of, max });
export const obj = (of: Record<string, Shape>): Shape => ({ t: 'obj', of });
export const opt = (s: Shape): Shape => ({ ...s, opt: true });
export const web: Shape = { t: 'url', schemes: WEB }, webOrNone: Shape = { t: 'url', schemes: WEB, empty: true }, linkUrl: Shape = { t: 'url', schemes: LINK };
export const file: Shape = { t: 'file' }, rel: Shape = { t: 'rel' }, relOrNone: Shape = { t: 'rel', empty: true };
export const time: Shape = num(0, 8.64e15);
const typed: Shape = { t: 'url', schemes: WEB, loose: true }, result = (of: Record<string, Shape> = {}): Shape => ({ t: 'result', of });
const PATH = text(1000);

export interface Fit {
  /** true: Unpassendes wird abgelehnt. false: Es wird gekürzt, ersetzt oder weggelassen, ohne zu werfen */
  strict: boolean;
  /** Bildet jede Kennung ab; null = weglassen */
  id(of: Kind, id: string): string | null;
}
/** Namen, Pfade und Notizen landen per Klick in der Eingabe eines Agents oder in der Zwischenablage. Ein ESC darin beendete dort das Einfügen, und der Rest wäre schon getippt */
const CONTROL = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
const cut = (s: string, max: number): string => s.slice(0, max).replace(/[\ud800-\udbff]$/, '');
const RESERVED = /^(con|prn|aux|nul|conin\$|conout\$|com[0-9¹²³]|lpt[0-9¹²³])\s*(\.|$)/i;
const bytes = (s: string): number => new TextEncoder().encode(s).length;
/** So viele Zeichen, wie in max Bytes passen, ohne eines zu zerteilen */
function fitting(s: string, max: number): string { let n = 0, out = ''; for (const c of s) { n += bytes(c); if (n > max) break; out += c; } return out; }
/**
 * Dateiname, den Windows, Linux und macOS annehmen, gleich auf welchem davon dieser Code läuft: Die Datei kann morgen auf einem anderen liegen. Ohne Ordner, Gerätenamen und Zeichen,
 * die die Endung umkehren. Windows zählt 255 Zeichen, Linux 255 Bytes. Gültige Namen bleiben, wie sie sind.
 */
export function safeName(s: string): string {
  const all = s.split(/[\\/]/).pop()!.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/[<>:"|?*\x00-\x1f\x7f-\x9f]|\p{Cs}/gu, '_').replace(/[. ]+$/, '');
  if (!all) return 'Datei';
  const n = RESERVED.test(all) ? `_${all}` : all, e = /\.[^.]{1,12}$/.exec(n)?.[0] ?? '';
  return bytes(n) <= 255 ? n : e ? fitting(n.slice(0, -e.length), 255 - bytes(e)) + e : fitting(n, 255).replace(/[. ]+$/, '');
}
export const isRel = (s: string): boolean => s.length <= 500 && s.split(/[\\/]/).every((x) => x === safeName(x));
const schemeOf = (u: string): string => { try { return new URL(u).protocol; } catch { return ''; } };

/** Baut einen Wert nach seiner Form neu auf: Nur bekannte Felder kommen durch. undefined = fehlt oder passt nicht. */
export function fit(s: Shape, v: unknown, f: Fit): unknown {
  if (s.opt && (v === undefined || v === null)) return undefined; // Aus undefined in einer Argumentliste macht JSON null
  switch (s.t) {
    case 'id': {
      if (typeof v !== 'string' || v.length > 5000 || /[\x00-\x1f\x7f]/.test(v) || (!v && !s.empty)) return bad(f, undefined);
      return (v && f.id(s.of, v)) || (s.empty && !(v && s.opt) ? '' : undefined);
    }
    case 'text': {
      if (typeof v !== 'string') return bad(f, s.opt || s.re ? undefined : '');
      if (s.re && !s.re.test(v)) return bad(f, undefined);
      const x = v.length > s.max ? bad(f, cut(v, s.max)) : v;
      return f.strict || s.raw ? x : x.replace(CONTROL, '');
    }
    case 'num': {
      const n = typeof v === 'number' && !Number.isNaN(v) ? Math.min(s.max, Math.max(s.min, s.whole ? Math.round(v) : v)) : s.opt ? undefined : Math.max(s.min, Math.min(s.max, 0));
      return n === v ? n : bad(f, n);
    }
    case 'flag': return typeof v === 'boolean' ? v : bad(f, s.opt ? undefined : false);
    case 'one': return s.of.includes(v as string) ? v : bad(f, s.opt ? undefined : s.of[0]);
    case 'list': {
      if (!Array.isArray(v)) return bad(f, s.opt || s.full ? undefined : []);
      if (s.full && v.length !== s.max) return bad(f, undefined);
      if (v.length > s.max) bad(f, 0);
      const out: unknown[] = [];
      for (let i = 0; i < v.length && i < s.max; i++) { const x = fit(s.of, v[i], f); if (x !== undefined) out.push(x); }
      return out;
    }
    case 'result': case 'obj': {
      if (!isObj(v)) return bad(f, undefined);
      if (s.t === 'result' && v.ok !== true) return v.ok === false ? { ok: false, error: fit({ t: 'msg' }, v.error, f) ?? '' } : bad(f, undefined);
      const out: Record<string, unknown> = s.t === 'result' ? { ok: true } : {};
      for (const k in s.of) {
        const x = fit(s.of[k], Object.hasOwn(v, k) ? v[k] : undefined, f);
        if (x !== undefined) out[k] = x; else if (!s.of[k].opt) return undefined;
      }
      return out;
    }
    case 'url': {
      if (s.empty && v === '') return '';
      const u = typeof v === 'string' && s.loose && !/^[a-z]+:\/\//i.test(v) ? `https://${v}` : v;
      return typeof u === 'string' && u.length <= 4000 && !/[\x00-\x1f]/.test(u) && s.schemes.test(schemeOf(u)) ? u : bad(f, s.empty ? '' : undefined);
    }
    case 'file': return typeof v !== 'string' ? bad(f, undefined) : v === safeName(v) ? v : bad(f, safeName(v));
    case 'rel': return s.empty && v === '' ? '' : typeof v === 'string' && isRel(v) ? v : bad(f, s.empty ? '' : undefined);
    case 'msg': {
      if (typeof v === 'string') return cut(v, 2000);
      // Ein Baustein muss einer sein können: „constructor.x“ brächte sonst beim Übersetzen die Oberfläche zu Fall
      const [area, key] = isObj(v) && typeof v.k === 'string' && /^\w{1,40}\.\w{1,60}$/.test(v.k) ? v.k.split('.') : [];
      if (!key || !(AREAS as string[]).includes(area) || key in {}) return bad(f, undefined);
      const p = Object.entries(isObj((v as { p?: unknown }).p) ? (v as { p: object }).p : {}).slice(0, 12).filter(([k, x]) => /^\w{1,40}$/.test(k) && (typeof x === 'string' || Number.isFinite(x))).map(([k, x]) => [k, typeof x === 'string' ? cut(x, 1000) : x]);
      return p.length ? { k: `${area}.${key}`, p: Object.fromEntries(p) } : { k: `${area}.${key}` };
    }
  }
}
function bad<T>(f: Fit, soft: T): T { if (f.strict) throw new Refused('form'); return soft; }
const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/* ---------------------------------------------------------------- Tabelle */

interface Far {
  /** fern = an die Gegenstelle, der die Kennung gehört; verteilt = an mehrere; besonders = der Hauptprozess kümmert sich, sobald etwas Entferntes im Spiel ist */
  kind: 'fern' | 'verteilt' | 'besonders';
  /** Was eine Gegenstelle hier dafür braucht. Fehlt es, darf sie es nie. */
  right?: ShareLevel;
  result?: Shape;
  /** Warum besonders */
  as?: 'datei' | 'zwischenablage' | 'explorer' | 'recorder' | 'fenster' | 'tunnel';
  /** verteilt: nur an die in den Argumenten genannten oder an alle verbundenen */
  to?: 'genannte' | 'alle';
  join?: 'summe' | 'liste' | 'neueste' | 'beste';
  /** Ansichtssache: Diese Felder des zweiten Arguments bleiben auch bei entfernten Projekten hier */
  view?: string[];
  /** Entfernt den Eintrag aus dem ersten Argument so, dass undo ihn zurückholt */
  removes?: true;
}
export interface Route extends Omit<Far, 'kind'> { kind: Far['kind'] | 'lokal' | 'ereignis'; args?: readonly Shape[] }
/** So viele Formen, wie die Methode Argumente hat: Auch ein neues Argument meldet der Compiler */
type Shapes<P extends unknown[]> = { [I in keyof P]-?: Shape };
type RouteOf<K extends keyof Api> = K extends `on${string}` ? { kind: 'ereignis' } : { kind: 'lokal' } | (Far & { args: Shapes<Parameters<Api[K]>> });

const event = { kind: 'ereignis' } as const, local = { kind: 'lokal' } as const;
const look = { kind: 'fern', right: 'lesen' } as const, work = { kind: 'fern', right: 'arbeiten' } as const, special = { kind: 'besonders' } as const;
const size = { cols: int(2, 2000), rows: int(2, 2000) }, prompt = opt(text(MAX_PROMPT)), LONG: Shape = { t: 'text', max: 4_000_000, raw: true };
const TOKENS: Shape = { t: 'list', of: int(0, 1e15), max: 5, full: true };
/** Wann ein Plan läuft. Unbekanntes von einer neueren Werkbank wird „einmal“, und wann es wirklich so weit ist, sagt next */
export const WHEN = { time: text(5, TIME), repeat: one('einmal', 'taeglich', 'werktags', 'woechentlich'), days: list(int(1, 7), 7) };
export const TERM = obj({ id: id('pty'), kind: one('shell', 'claude'), sessionId: maybe('session'), projectId: id('project'), name: text(1000), icon: text(8), exited: flag });
const AGENT = obj({ id: text(64, /^[\w-]+$/), title: text(300), type: text(100), model: text(100), at: time, until: time, state: one('fertig', 'laeuft', 'abgebrochen'), steps: int(0, 1e6) });
const HISTORY = obj({
  turns: list(obj({ role: one('claude', 'du'), text: LONG, at: time, tools: opt(int(0, 1e6)), images: opt(int(0, 1e4)), agents: opt(list(AGENT, 200)), assets: opt(list(id('asset'), 12)) }), 20_000), before: int(0, 2 ** 50),
  now: opt(obj({ at: time, tools: int(0, 1e6), agents: list(AGENT, 200) })),
});
export const EXIT = obj({ ptyId: id('pty'), sessionId: maybe('session'), code: int(-(2 ** 32), 2 ** 32), early: flag });

export const ROUTES = {
  state: local, // reist als Strom, nicht als Aufruf
  onPatch: event, onTermData: event, onTermExit: event, onTermInfo: event, onTermSize: event, onPreview: event, onToast: event, onShortcut: event, onOpenUrl: event, onOpenSession: event, onRecorded: event, onJoinLink: event,

  openSession: { ...work, args: [obj({ sessionId: id('session'), prompt, ...size })], result: result({ ptyId: id('pty'), pasted: opt(flag) }) },
  newSession: { ...work, args: [obj({ projectId: id('project'), cwd: PATH, prompt, ...size })], result: result({ ptyId: id('pty'), sessionId: id('session') }) },
  openShell: { ...work, args: [obj({ projectId: id('project'), cwd: PATH, command: opt(text(20_000)), ...size })], result: result({ ptyId: id('pty') }) },
  park: { kind: 'verteilt', right: 'arbeiten', to: 'genannte', join: 'summe', args: [list(id('session'), 5000)], result: int(0, 5000) },
  endExternal: { kind: 'verteilt', right: 'arbeiten', to: 'genannte', join: 'liste', args: [list(id('session'), 5000)], result: list(id('session'), 5000) },
  terms: { kind: 'verteilt', right: 'lesen', to: 'alle', join: 'liste', args: [], result: list(TERM, 1000) },
  write: { ...work, args: [id('pty'), text(2_000_000)] },
  // Unbekanntes gilt als „nicht abgeschickt“
  submit: { ...work, args: [id('pty'), text(2_000_000)], result: one('pasted', 'sent') },
  resize: { ...work, args: [id('pty'), int(0, 2000), int(0, 2000)] },
  replay: { ...look, args: [id('pty')], result: LONG }, firstLook: local, showTerm: local, windowsBuild: local, system: local, recording: local,
  closeTerm: { ...work, args: [id('pty')] },
  // An alle, damit auch die Gegenstelle davon erfährt, deren Terminal gerade verdeckt wurde
  viewing: { kind: 'verteilt', right: 'lesen', to: 'alle', args: [list(id('pty'), 200), maybe('session')] },

  history: { ...look, args: [id('session'), opt(int(0, 2 ** 50))], result: HISTORY },
  agentHistory: { ...look, args: [id('session'), text(64, /^[\w-]+$/), opt(int(0, 2 ** 50))], result: HISTORY },
  search: { kind: 'verteilt', right: 'lesen', to: 'alle', join: 'neueste', args: [text(1000)], result: list(obj({ sessionId: id('session'), text: text(500), at: time }), 200) },
  // Eine ältere Werkbank kennt das nicht und antwortet 404: Ihre Treffer fehlen dann, ohne Meldung
  searchAnswers: { kind: 'verteilt', right: 'lesen', to: 'alle', join: 'beste', args: [text(1000)], result: list(obj({ sessionId: id('session'), text: text(500), at: time, before: int(0, 2 ** 50), exact: opt(flag) }), MOST) },
  usage: { ...look, args: [maybe('peer'), list(time, MAX_EDGES)], result: obj({
    since: time, ready: num(0, 1), bars: list(TOKENS, MAX_EDGES), projects: list(obj({ id: maybe('project'), name: text(200), sum: TOKENS }), 3000),
    sessions: list(obj({ id: id('session'), projectId: maybe('project'), title: text(1000), sum: TOKENS }), 100), models: list(obj({ model: text(100), sum: TOKENS }), 100),
  }) },
  seen: { ...work, args: [id('session')] }, // nimmt der Gegenstelle ihren Hinweis weg, also mehr als ansehen
  setKeep: { ...work, args: [id('session'), flag] },
  setGoOn: { ...work, args: [id('session'), flag], result: result() },
  moveSession: { ...work, args: [id('session'), id('project')] },
  hideSession: { ...work, removes: true, args: [id('session')] },
  undo: { ...work, args: [id('entry')] },
  dismissLost: local, dismissTrouble: local, badge: local,

  savePlan: { ...work, args: [obj({ id: opt(id('plan')), projectId: id('project'), title: text(200), prompt: text(MAX_PROMPT), ...WHEN, days: opt(WHEN.days), date: opt(text(10)), on: flag })], result: result({ id: id('plan') }) },
  setPlan: { ...work, args: [id('plan'), flag], result: result() },
  removePlan: { ...work, removes: true, args: [id('plan')] },

  createProject: { ...work, args: [obj({ name: text(200), root: id('folder') })], result: id('project') },
  updateProject: { ...work, view: ['hue', 'pinned', 'hidden'], args: [id('project'), obj({ name: opt(text(200)), dirs: opt(list(PATH, 100)) })] },
  cwds: { ...work, args: [id('project')], result: list(PATH, 100) },
  pickFolder: local,

  pickAssets: { ...special, as: 'datei', args: [id('project')] },
  addAssets: { ...special, as: 'datei', args: [id('project'), list(PATH, 5000)] },
  pasteImage: { ...special, as: 'zwischenablage', args: [id('project')] },
  clipboardText: local,
  assetText: { ...look, args: [id('asset')], result: LONG },
  // Legt für Bilder aus dem Chat drüben eine Datei an, darum „arbeiten“
  assetFile: { ...special, as: 'datei', right: 'arbeiten', args: [id('asset'), opt(id('session'))], result: PATH },
  // Der Ordner zeigt auch, was kein Fund ist, etwa Zugangsdaten in .env. Darum „arbeiten“
  listFiles: { ...work, args: [id('project'), PATH], result: obj({ dir: PATH, entries: list(obj({ name: text(1000), folder: flag, size: int(0, 2 ** 50), at: time, link: opt(flag) }), 5000), rest: int(0, 1e9) }) },
  fileText: { ...work, args: [id('project'), PATH], result: LONG },
  openFile: { ...special, as: 'datei', args: [id('project'), PATH] },
  hideAsset: { ...work, removes: true, args: [id('asset')] },
  openAsset: { ...special, as: 'datei', args: [id('asset')] },
  revealAsset: { ...special, as: 'explorer', args: [id('asset')] },

  saveLink: { ...work, args: [obj({ id: opt(id('link')), projectId: id('project'), url: typed, title: opt(text(1000)) })] },
  pinLink: { ...work, args: [id('link'), flag] },
  removeLink: { ...work, removes: true, args: [id('link')] },

  saveSite: { ...work, args: [obj({ id: opt(id('site')), projectId: id('project'), name: text(300), url: typed, password: opt(text(1000)) })] },
  removeSite: { ...work, removes: true, args: [id('site')] },
  sitePassword: { ...work, args: [id('site')], result: text(1000) },
  copySitePassword: { ...special, as: 'zwischenablage', args: [id('site')] },
  unlockSite: { ...special, as: 'fenster', args: [id('site'), int(0, 2 ** 31)] },

  saveContact: { ...work, args: [obj({ id: maybe('contact'), projectId: id('project'), name: text(300), role: text(300), company: text(300), email: text(320), phone: text(100), note: text(20_000) })] },
  removeContact: { ...work, removes: true, args: [id('contact')] },

  linkMeeting: { ...special, as: 'fenster', args: [id('project')] },
  removeMeeting: { ...work, args: [id('meeting')], result: flag },
  meetingProtocol: { ...work, args: [id('meeting')], result: PATH }, // schreibt PROTOKOLL.md neu
  meetingText: { ...look, args: [id('meeting')], result: LONG },
  revealMeeting: { ...special, as: 'explorer', args: [id('meeting')] },
  renameMeeting: { ...work, args: [id('meeting'), text(255)], result: result({ id: id('meeting') }) },

  recorderOpen: local, recorderClose: local, recorderCmd: local, recorderRemoveRegion: local, recorderEditShot: local,
  recorderStart: { ...special, as: 'recorder', args: [id('project')] },

  saveSettings: local, loadLayout: local, saveLayout: local, copy: local, openExternal: local, revealPath: local, setTheme: local, pathOf: local,
  remoteEnable: local, remoteSetup: local, remoteInvite: local, remoteJoin: local, remoteConfirm: local, remoteCancelPairing: local, remoteUpdate: local, remoteRemove: local,
  localUrl: { ...special, as: 'tunnel', args: [id('project'), text(4000)] },
  folders: { ...work, args: [obj({ projectId: opt(maybe('project')), peerId: opt(maybe('peer')) }), PATH], result: obj({ dir: PATH, parent: PATH, dirs: list(PATH, 20_000) }) },
} satisfies { [K in keyof Api]: RouteOf<K> };

export function route(method: string): Route {
  if (typeof method !== 'string' || !Object.hasOwn(ROUTES, method)) throw new Refused('unbekannt');
  return ROUTES[method as keyof Api];
}

/* ---------------------------------------------------------------- Aufteilen und Zusammensetzen */

export interface Call {
  /** Kurzname der Gegenstelle, '' = dieser PC */
  peer: string;
  args: unknown[];
  /** Ansichtssache eines entfernten Projekts: bleibt hier. Die Kennung in args trägt noch ihren Kurznamen. */
  view?: true;
}

/** Kurznamen aller PCs, deren Kennungen in den Argumenten stecken; '' steht für diesen */
export function peersIn(method: string, args: readonly unknown[]): string[] {
  const at = new Set<string>();
  (route(method).args ?? []).forEach((s, i) => fit(s, args[i], { strict: false, id: (of, x) => { at.add(of === 'peer' ? peerKey(x) : peerOf(x)); return x; } }));
  return [...at];
}

/** Welche Aufrufe mit welchen nackten Kennungen an wen gehen. peers = Kurznamen der verbundenen Gegenstellen, für alles, was an alle geht. */
export function split(method: string, args: readonly unknown[], peers: readonly string[] = []): Call[] {
  const r = route(method);
  if (r.kind === 'ereignis') throw new Refused('unbekannt');
  if (r.kind === 'lokal') return [{ peer: '', args: [...args] }];
  const at = peersIn(method, args);
  const take = (peer: string): unknown[] => r.args!.map((s, i) => fit(s, args[i], { strict: true, id: (of, x) => (of !== 'peer' && peerOf(x) === peer ? bare(x) : null) }));
  if (r.kind === 'verteilt') {
    const to = new Set(r.to === 'alle' ? ['', ...peers, ...at] : at.length ? at : ['']);
    return [...to].map((peer) => ({ peer, args: take(peer) }));
  }
  if (at.length > 1) throw new Refused('gemischt');
  const peer = at[0] ?? '';
  if (!peer) return [{ peer, args: [...args] }];
  if (!r.view) return [{ peer, args: take(peer) }];
  const given = (args[1] ?? {}) as Record<string, unknown>, mine = Object.fromEntries(r.view.filter((k) => given[k] !== undefined).map((k) => [k, given[k]])), rest = take(peer);
  return [...(Object.keys(mine).length ? [{ peer: '', args: [args[0], mine], view: true as const }] : []), ...(Object.keys(rest[1] as object).length ? [{ peer, args: rest }] : [])];
}

/** Prüft, was eine Gegenstelle schickt, und stellt ihren Kurznamen vor jede Kennung. undefined = unbrauchbar. */
export const tag = (s: Shape, peer: string, value: unknown): unknown => fit(s, value, { strict: false, id: (_of, x) => (peer ? withPeer(peer, x) : x) });

/** Setzt die Antworten zusammen. Wer nicht erreichbar war, fehlt einfach in results. */
export function merge(method: string, results: readonly { peer: string; value: unknown }[]): unknown {
  const r = route(method), all = results.map(({ peer, value }) => (!peer ? value : r.result && tag(r.result, peer, value)));
  if (r.kind !== 'verteilt') {
    if (r.result && results[0]?.peer && all[0] === undefined) throw new Refused('antwort');
    return all[0];
  }
  const good = all.filter((x) => x !== undefined && x !== null); // Eine Gegenstelle, die Unsinn schickt, verdirbt nicht die Antwort der anderen
  if (r.join === 'summe') return (good as number[]).reduce((a, b) => a + b, 0);
  if (r.join === 'liste') return good.flat();
  if (r.join === 'beste') return good.length < 2 ? good[0] ?? [] : (good.flat() as { at: number; exact?: true }[]).sort((a, b) => rank(b) - rank(a)).slice(0, MOST);
  if (r.join === 'neueste') return good.length < 2 ? good[0] ?? [] : (good.flat() as { at: number }[]).sort((a, b) => b.at - a.at).slice(0, 80);
  return undefined;
}
