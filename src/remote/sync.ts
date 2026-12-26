/** Der Stand reist als Unterschied je Eintrag, wird drüben gesäubert und dort mit dem eigenen zu einem gemischt. Stände sind unveränderlich: Gleiches Objekt heißt gleicher Inhalt. */
import type { Account, PeerInfo, Project, StartScript, State } from '../shared/types';
import { assignHues, HUES } from '../shared/projects';
import { withPeer } from '../shared/peer';
import { join } from '../shared/verbrauch';
import { file, fit, flag, id, int, linkUrl, list, num, obj, one, opt, rel, relOrNone, tag, text, time, web, webOrNone, WHEN, type Shape } from './routes';
import { byNext, MAX_PLANS, MAX_PROMPT, MAX_RUNS } from '../shared/plan';

export type Coll = 'projects' | 'sessions' | 'assets' | 'links' | 'sitebin' | 'contacts' | 'apps' | 'scripts' | 'meetings' | 'plans';
type Entry<C extends Coll> = State[C][number];
const PATH = text(1000), KIND = text(20, /^(five_hour|seven_day)$/), at = time, who = one('claude', 'du'), secs = num(-1e9, 1e9), project = id('project'), session = opt(id('session'));

/** Was je Eintrag reist. Beide Seiten bauen Einträge danach neu auf: Hier nicht Genanntes verlässt den PC nicht und kommt nicht herein. */
export const ENTRY: Record<Coll, Shape> = {
  projects: obj({ id: project, name: text(200), root: PATH, dirs: list(PATH, 100), hue: int(0, HUES - 1), mark: text(6), pinned: flag, hidden: flag, lastActivity: at, level: opt(one('lesen', 'arbeiten')) }),
  sessions: obj({
    id: id('session'), projectId: project, cwd: PATH, title: text(1000), icon: text(8), lastPrompt: text(400), lastActivity: at, createdAt: at, ptyId: opt(id('pty')), keep: flag,
    live: opt(obj({ pid: int(0, 2 ** 32), status: one('idle', 'busy', 'waiting', 'shell', 'starting'), waitingFor: opt(text(300)), where: one('extern', 'hier'), startedAt: at, statusAt: at, memMB: opt(num(0, 1e7)) })),
    attention: opt(obj({ reason: one('done', 'waiting'), at })), limit: opt(obj({ kind: KIND, resets: at, at, again: opt(at) })),
  }),
  assets: obj({ id: id('asset'), projectId: project, name: file, path: PATH, kind: one('other', 'image', 'pdf', 'markdown', 'html', 'text', 'table', 'office', 'video', 'audio', 'model'), by: who, at, size: num(0, 1e15), sessionId: session }),
  links: obj({ id: id('link'), projectId: project, url: linkUrl, title: text(1000), pinned: flag, manual: flag, by: who, at, sessionId: session }),
  sitebin: obj({ id: id('site'), projectId: project, name: text(300), url: web, domains: list(text(253, /^[^\s/\\@?#<>"']+$/), 50), isProtected: flag, hasPassword: flag, editUrl: webOrNone, at, manual: flag }),
  contacts: obj({ id: id('contact'), projectId: project, name: text(300), role: text(300), company: text(300), email: text(320), phone: text(100), note: text(20_000) }),
  apps: obj({ id: id('app'), projectId: project, port: int(1, 65535), url: web, title: text(200), process: text(100), pid: int(0, 2 ** 32), sessionId: session }),
  scripts: obj({ projectId: project, dir: PATH, name: text(100), command: text(1000) }),
  meetings: obj({
    id: id('meeting'), projectId: project, name: file, dir: PATH, at, durationS: num(0, 1e7), audio: list(obj({ kind: text(20), file: rel, offsetS: secs }), 20),
    videos: list(obj({ id: text(100), file: rel, startS: secs, stopS: secs, width: num(0, 1e5), height: num(0, 1e5) }), 500), shots: list(obj({ id: text(100), file: rel, annotated: relOrNone, t: secs, description: text(10_000) }), 5000),
    attention: list(obj({ start: secs, end: secs }), 2000), transcript: relOrNone, linked: flag,
  }),
  plans: obj({
    id: id('plan'), projectId: project, title: text(200), prompt: text(MAX_PROMPT), ...WHEN, date: text(10, /^(\d{4}-\d\d-\d\d)?$/), on: flag, next: at,
    runs: list(obj({ at, result: one('ausgelassen', 'gestartet', 'verpasst', 'fehlgeschlagen'), sessionId: session, why: opt({ t: 'msg' }) }), MAX_RUNS),
  }),
};
/** Ein Claude-Konto auf der Reise. Wo es benutzt wird, weiß, wer es empfängt */
export const ACCOUNT = obj({ id: text(64, /^[0-9a-f]{8,64}$/), name: text(100), plan: text(100), limits: list(obj({ kind: KIND, used: num(0, 1000), resets: at, at }), 5) });
const ACCOUNTS = list(ACCOUNT, 20);
export const COLLS = Object.keys(ENTRY) as Coll[];
/** Mehr reist nicht; was vorne steht, ist das Neueste */
export const LIMIT: Record<Coll, number> = { projects: 3000, sessions: 6000, assets: 20_000, links: 20_000, sitebin: 3000, contacts: 3000, apps: 500, scripts: 1000, meetings: 3000, plans: MAX_PLANS };
export const keyOf = (c: Coll, x: object): string => (c === 'scripts' ? `${(x as StartScript).projectId}|${(x as StartScript).dir}` : (x as { id: string }).id);

/** Ein Stand ohne Inhalt: Ausgangspunkt für apply und Füllung für alles, was niemanden sonst angeht. */
export const blank = (): State => ({
  projects: [], sessions: [], assets: [], links: [], sitebin: [], contacts: [], apps: [], scripts: [], meetings: [], plans: [], accounts: [], lostAt: 0, indexing: 1, answersReady: 1, troubles: [],
  recorder: { running: false, recording: false, starting: false, videoReady: false, projectId: '', error: '', loopbacks: [], mics: [], defaultLoopback: '', defaultMic: '', hotkeysBusy: [], dir: '', t: 0, levelSystem: 0, levelMic: 0, attentionSince: null, inputs: { mouse: 0, keyboard: 0, touch: 0 }, regions: [], shots: [], attention: [] },
  settings: { claudePath: '', claudeArgs: '', parkAfterMinutes: 0, roots: [], theme: 'auto', fontSize: 14, notify: 'aus', autostart: false, language: 'auto', dataDir: '', recorder: { loopback: '', mic: '', format: 'mp3', aec: false, noise: false, inputLog: false, cursor: false, fps: 10 } },
  remote: { enabled: false, deviceName: '', deviceId: '', proxy: '', proxyStatus: 'aus', proxyCode: false, peers: [], pairing: null },
});

/* ---------------------------------------------------------------- Unterschiede */

export interface Part<T> {
  /** Neu oder geändert. Neue stehen hinten, in dieser Reihenfolge, außer order sagt etwas anderes */
  set: T[];
  del: string[];
  /** Nur wer umzieht: [Eintrag, sein neuer Vorgänger], '' = ganz nach vorne */
  order?: [string, string][];
}
export type Delta = { [C in Coll]?: Part<Entry<C>> } & { indexing?: number; /** Immer alle */ accounts?: Omit<Account, 'on'>[] };

/** Merkt sich, was die Gegenstelle schon hat. Der erste Aufruf liefert immer den ganzen Stand, danach null, wenn sich nichts geändert hat. */
export function createDiffer(): (s: State) => Delta | null {
  const had = new Map<Coll, { list: readonly object[]; of: Map<string, { x: object; json: string }> }>();
  let indexing: number | undefined, accounts = '[]';
  return (s) => {
    const out: Record<string, unknown> = {};
    for (const c of COLLS) {
      const old = had.get(c), all: readonly object[] = s[c];
      if (old?.list === all || (!old && !all.length)) continue;
      const of = new Map<string, { x: object; json: string }>(), set: object[] = [], fresh: string[] = [];
      for (const x of all) {
        const k = keyOf(c, x), was = old?.of.get(k);
        if (of.has(k)) continue;
        const json = was?.x === x ? was.json : JSON.stringify(x);
        of.set(k, { x, json });
        if (was?.json !== json) set.push(x);
        if (!was) fresh.push(k);
      }
      had.set(c, { list: all, of });
      const kept: string[] = [], del: string[] = [];
      for (const k of old?.of.keys() ?? []) (of.has(k) ? kept : del).push(k);
      const order = moves([...kept, ...fresh], [...of.keys()]);
      if (set.length || del.length || order.length) out[c] = { set, del, ...(order.length ? { order } : {}) };
    }
    if (s.indexing !== indexing) out.indexing = indexing = s.indexing;
    const limits = JSON.stringify(s.accounts);
    if (limits !== accounts) { accounts = limits; out.accounts = s.accounts; }
    return Object.keys(out).length ? (out as Delta) : null;
  };
}

/** Wer umziehen muss, damit aus have die Reihenfolge want wird: alle außerhalb der längsten schon richtig gereihten Teilfolge. Eine Sitzung, die nach vorne rückt, ist so ein einziger Umzug. */
function moves(have: string[], want: string[]): [string, string][] {
  if (want.every((k, i) => have[i] === k)) return [];
  const pos = new Map(have.map((k, i) => [k, i])), seq = want.map((k) => pos.get(k)!), ends: number[] = [], prev: number[] = [];
  seq.forEach((v, i) => {
    let lo = 0, hi = ends.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (seq[ends[m]] < v) lo = m + 1; else hi = m; }
    prev[i] = lo ? ends[lo - 1] : -1; ends[lo] = i;
  });
  const stay = new Set<number>();
  for (let i = ends.at(-1) ?? -1; i >= 0; i = prev[i]) stay.add(i);
  return want.flatMap((k, i): [string, string][] => (stay.has(i) ? [] : [[k, i ? want[i - 1] : '']]));
}

/** Wendet einen gesäuberten Unterschied an. Unveränderte Einträge und Sammlungen bleiben dieselben Objekte. */
export function apply(state: State, d: Delta): State {
  const out: Record<string, unknown> = { ...state };
  for (const c of COLLS) if (d[c]) out[c] = patch(c, state[c], d[c]!);
  if (d.indexing !== undefined) out.indexing = d.indexing;
  if (d.accounts) out.accounts = d.accounts;
  return out as unknown as State;
}
function patch(c: Coll, old: readonly object[], p: Part<object>): object[] {
  const set = new Map(p.set.map((x) => [keyOf(c, x), x])), del = new Set(p.del), all = new Map<string, object>();
  for (const x of old) { const k = keyOf(c, x); if (!del.has(k)) all.set(k, set.get(k) ?? x); }
  for (const [k, x] of set) all.set(k, x);
  if (!p.order?.length) return [...all.values()].slice(0, LIMIT[c]);
  const next = new Map(p.order.map(([k, before]) => [before, k])), moved = new Set(p.order.map(([k]) => k)), out = new Map<string, object>();
  const chain = (from: string): void => {
    for (let k = next.get(from); k !== undefined; from = k, k = next.get(k)) { next.delete(from); const x = all.get(k); if (x) out.set(k, x); } // delete: ein Kreis von drüben endet so
  };
  chain('');
  for (const [k, x] of all) if (!moved.has(k)) { out.set(k, x); chain(k); }
  for (const [k, x] of all) if (!out.has(k)) out.set(k, x); // Vorgänger unbekannt: nur bei einer Gegenstelle, die Unsinn schickt
  return [...out.values()].slice(0, LIMIT[c]);
}

/** Prüft einen Unterschied von drüben: Unbekanntes fällt weg, Überlanges wird gekürzt, Adressen und Dateinamen sind danach harmlos. Wirft nie. */
export function clean(raw: unknown): Delta {
  const out: Record<string, unknown> = {};
  try {
    const d = raw as Record<string, unknown>, own = (o: unknown, k: string): unknown => (typeof o === 'object' && o !== null && Object.hasOwn(o, k) ? (o as Record<string, unknown>)[k] : undefined);
    const f = { strict: false, id: (_of: unknown, x: string) => x }, key = text(5000, /^[^\x00-\x1f]*$/);
    for (const c of COLLS) {
      const p = own(d, c), max = LIMIT[c];
      if (typeof p !== 'object' || p === null) continue;
      const set = fit(list(ENTRY[c], max), own(p, 'set'), f) as object[], order = fit(list(list(key, 2), max), own(p, 'order'), f) as string[][];
      if (c === 'apps') for (const a of set as State['apps']) a.url = here(a.url, a.port);
      const good = order.filter((o) => o.length === 2);
      out[c] = { set, del: fit(list(key, max), own(p, 'del'), f), ...(good.length ? { order: good } : {}) };
    }
    const n = own(d, 'indexing');
    if (typeof n === 'number') out.indexing = fit(num(0, 1), n, f);
    const a = own(d, 'accounts');
    if (Array.isArray(a)) out.accounts = fit(ACCOUNTS, a, f);
  } catch { /* was bis hierher brauchbar war, genügt */ }
  return out as Delta;
}
/** Eine laufende App ist immer eine auf jenem PC; alles andere wäre eine untergeschobene Adresse. */
function here(url: string, port: number): string {
  const u = new URL(url);
  return /^(localhost|127\.0\.0\.1|\[::1\])$/.test(u.hostname) && Number(u.port || (u.protocol === 'https:' ? 443 : 80)) === port ? url : `http://localhost:${port}/`;
}

/* ---------------------------------------------------------------- Mischen */

/** Ansichtssache je entferntem Projekt, unter der Kennung samt Kurznamen, wie split() sie mit view liefert */
export type Overrides = Readonly<Record<string, { hue?: number; pinned?: boolean; hidden?: boolean } | undefined>>;
export interface Remote { key: string; peer: PeerInfo; state: State; overrides: Overrides }

const byTime = (a: { lastActivity: number }, b: { lastActivity: number }): number => b.lastActivity - a.lastActivity, newest = (a: { at: number }, b: { at: number }): number => b.at - a.at;
const names = new Intl.Collator('de');
const SORT: { [C in Coll]?: (a: any, b: any) => number } = { projects: byTime, sessions: byTime, assets: newest, links: newest, sitebin: newest, meetings: newest, contacts: (a, b) => names.compare(a.name, b.name), apps: (a, b) => a.port - b.port, plans: byNext };

// Gemerkt wird je Objekt: Was sich nicht geändert hat, behält seine Identität, und die Oberfläche zeichnet es nicht neu
const tagged = new WeakMap<object, { sig: string; x: object }>(), tables = new WeakMap<readonly object[], { sig: string; list: object[] }>(), last = new Map<Coll, { from: (readonly object[])[]; list: object[] }>();
function once(x: object, sig: string, make: () => object): object {
  const hit = tagged.get(x);
  if (hit?.sig === sig) return hit.x;
  const n = make();
  tagged.set(x, { sig, x: n });
  return n;
}

const given: Record<string, number> = Object.create(null);
/**
 * Ein gemeinsamer Stand: Entferntes trägt seinen Kurznamen, Einstellungen, Recorder und Verbindungen sind die eigenen.
 * hues hält wie db.hues fest, welche Farbe ein entferntes Projekt bekommen hat, und wird hier ergänzt. Gespeichert behält es sie auch nach einem Neustart.
 */
export function mixIn(local: State, remotes: readonly Remote[], hues: Record<string, number> = given): State {
  if (!remotes.length) return local;
  const parts = remotes.map((r) => ({ ...r, off: r.peer.status !== 'verbunden', ids: r.state.projects.map((p) => p.id).join('|') }));
  const hueOf = paint(local, parts, hues), out: Record<string, unknown> = { ...local, accounts: join([...local.accounts, ...parts.flatMap((r) => r.state.accounts.map((a) => ({ ...a, on: [r.peer.id] })))]) };
  for (const c of COLLS) {
    const from: (readonly object[])[] = [local[c], ...parts.map((r) => (c === 'projects' ? projectsOf(r, hueOf) : entriesOf(c, r)))], was = last.get(c);
    if (was?.from.length === from.length && was.from.every((x, i) => x === from[i])) { out[c] = was.list; continue; }
    const all = from.flat(), merged = SORT[c] ? all.sort(SORT[c]) : all;
    last.set(c, { from, list: merged });
    out[c] = merged;
  }
  return out as unknown as State;
}
interface Mixed extends Remote { off: boolean; ids: string }

function table(from: readonly object[], sig: string, make: () => object[]): object[] {
  const hit = tables.get(from);
  if (hit?.sig === sig) return hit.list;
  const made = make();
  tables.set(from, { sig, list: made });
  return made;
}
function entriesOf(c: Coll, r: Mixed): object[] {
  const from: readonly object[] = r.state[c], view = r.peer.granted?.level === 'lesen', sig = `${c} ${r.key} ${r.off} ${view}`;
  return table(from, `${sig} ${r.ids}`, () => {
    if (r.off && (c === 'apps' || c === 'scripts')) return []; // was lief, ist von hier aus nicht mehr zu sehen
    const known = new Set(r.state.projects.map((p) => p.id));
    return from.filter((x) => known.has((x as { projectId: string }).projectId)).map((x) => once(x, sig, () => {
      const y = tag(ENTRY[c], r.key, x) as Record<string, unknown>;
      if (r.off && c === 'sessions') { delete y.live; delete y.ptyId; delete y.attention; }
      if (view && c === 'sessions') delete y.attention; // wo ich nur zusehe, braucht mich niemand. Bei Aufnahmen sind es die wichtigen Stellen, die bleiben
      return y;
    }));
  });
}
function projectsOf(r: Mixed, hueOf: (id: string) => number): object[] {
  const looks = r.state.projects.map((p) => { const id = withPeer(r.key, p.id), o = r.overrides[id]; return { id, hue: hueOf(id), pinned: !!o?.pinned, hidden: !!o?.hidden }; }), whose = `${r.key} ${r.peer.id} ${r.off} ${r.peer.granted?.level}`;
  return table(r.state.projects, `${whose} ${JSON.stringify(looks)}`, () => r.state.projects.map((p, i) => once(p, `${whose} ${JSON.stringify(looks[i])}`, () => {
    const { offline: _o, ...rest } = p;
    return { ...rest, ...looks[i], peer: r.peer.id, level: p.level ?? r.peer.granted?.level ?? 'lesen', ...(r.off ? { offline: true } : {}) } satisfies Project;
  })));
}

/** Farben für neue entfernte Projekte: unter den etwa gleichzeitig benutzten, eigenen wie fremden, eine, die noch fehlt. */
function paint(local: State, parts: Mixed[], hues: Record<string, number>): (id: string) => number {
  const own = (r: Mixed, id: string): number | undefined => r.overrides[id]?.hue, all = parts.flatMap((r) => r.state.projects.map((p) => ({ id: withPeer(r.key, p.id), hue: 0, lastActivity: p.lastActivity, own: own(r, withPeer(r.key, p.id)) })));
  if (all.some((p) => p.own === undefined && hues[p.id] === undefined)) {
    const fixed: Record<string, { hue?: number }> = Object.create(null);
    for (const p of [...local.projects.map((p) => ({ id: p.id, own: p.hue as number | undefined })), ...all]) if (p.own !== undefined) fixed[p.id] = { hue: p.own };
    assignHues([...local.projects.map(({ id, hue, lastActivity }) => ({ id, hue, lastActivity })), ...all], fixed, hues);
  }
  const chosen = new Map(all.map((p) => [p.id, p.own ?? hues[p.id]]));
  return (id) => chosen.get(id) ?? 0;
}
