/**
 * Setzt die Freigabe durch, auf der Seite, der die Daten gehören: filtert den Stand und prüft jeden Aufruf gegen die Regel, die gerade gilt.
 * Alles ist verboten, was routes.ts nicht erlaubt. Eine Ablehnung verrät nie, ob es das Verlangte gibt.
 */
import { win32 } from 'node:path';
import type { TermInfo } from '../shared/api';
import type { Msg } from '../shared/i18n';
import type { Asset, FileList, Meeting, Project, Session, ShareLevel, ShareRule, State, Usage } from '../shared/types';
import { beyond, inside, norm, place, resolved, styleOf, under, type Style } from '../shared/projects';
import { peerOf } from '../shared/peer';
import { fit, isRel, Refused, route, safeName, TERM, type Kind } from './routes';
import { showsLimits } from '../shared/verbrauch';
import { ACCOUNT, blank, ENTRY, LIMIT, type Coll } from './sync';
import type { FileKind } from './types';

/** Was der Stand nicht enthält */
export interface Extra {
  terms: readonly Pick<TermInfo, 'id' | 'projectId' | 'sessionId'>[];
  /** Was genau diese Gegenstelle entfernt hat: Kennung → Projekt, siehe removal() */
  removed?: ReadonlyMap<string, string>;
  /** Wohin ein Pfad auf der Platte wirklich führt, durch alle Junctions und Verknüpfungen (System.real). Wirft, wenn es ihn nicht gibt. */
  real?(path: string): string;
}

/* ---------------------------------------------------------------- Stand filtern */

interface View {
  /** Gefilterter Stand, so geht er hinaus */
  state: State;
  /** So schreibt dieser PC seine Pfade */
  here: Style;
  rule: ShareRule;
  projects: Map<string, Project>;
  /** Projekt einer Sitzung im ganzen Stand: Eine verschobene Sitzung zählt dort, wo sie jetzt ist, ihr Terminal weiß davon nichts */
  sessions: Map<string, string>;
  /** Gehört der tiefste bekannte Projektordner über diesem Pfad einem freigegebenen Projekt? */
  owned(path: string): boolean;
  /** … oder ausdrücklich einem anderen? Was in gar keinem Projekt liegt, ist keines von beiden. */
  foreign(path: string): boolean;
  /** Ordner aller nicht freigegebenen Projekte */
  closed: string[];
  /** … ohne die Sammelordner, in denen auch Ablage und Downloads liegen */
  shut: string[];
}
// Der Stand ist unveränderlich, die Regel nicht: Sie steckt mit ihrem Inhalt im Schlüssel, damit jede Änderung sofort gilt
const views = new WeakMap<State, Map<string, View>>(), lists = new WeakMap<readonly object[], Map<string, object[]>>(), indexes = new WeakMap<readonly object[], Map<string, any>>();

function memo<K extends object, V>(map: WeakMap<K, Map<string, V>>, at: K, sig: string, make: () => V): V {
  let m = map.get(at);
  if (!m) map.set(at, m = new Map());
  let v = m.get(sig);
  if (v === undefined) { if (m.size > 20) m.clear(); m.set(sig, v = make()); }
  return v;
}
/** Tragen zwei Einträge dieselbe Kennung, zählt der erste: So sucht auch der Kern */
const index = <T extends { id: string }>(l: readonly T[]): Map<string, T> => memo(indexes, l, '', () => new Map(l.toReversed().map((x) => [x.id, x])));

/** Der freigegebene Teil des Standes. Unveränderte Sammlungen liefern dasselbe Objekt, damit der Vergleich danach nichts zu tun hat. */
export const scope = (state: State, rule: ShareRule): State => view(state, rule).state;

function view(state: State, rule: ShareRule): View {
  return memo(views, state, JSON.stringify([rule.projects, rule.level, rule.ids, showsLimits(rule)]), () => {
    const works = rule.level === 'arbeiten', level: ShareLevel = works ? 'arbeiten' : 'lesen', ids = new Set(rule.ids);
    const open = (p: Project): boolean => !p.hidden && !p.peer && !peerOf(p.id) && (rule.projects === 'alle' || (rule.projects === 'auswahl' && ids.has(p.id)));
    const here = styleOf(state.settings.dataDir) || styleOf(state.projects.find((p) => p.root && !p.peer)?.root ?? ''), posix = here === 'posix';
    const projects = new Map(state.projects.filter(open).map((p) => [p.id, p])), sessions = memo(indexes, state.sessions, 'projekt', () => new Map(state.sessions.map((s) => [s.id, s.projectId])));
    const folders = new Map<string, boolean>();
    for (const own of [false, true]) for (const p of state.projects) if (projects.has(p.id) === own) for (const d of [p.root, ...p.dirs, ...(own ? [] : p.ways ?? [])]) if (d) folders.set(place(d), own);
    // macOS öffnet GEHEIM auch als „geheim“, Linux nicht. Welches von beiden hier gilt, sagt der Pfad nicht, darum zählt eine andere Schreibung nur dort, wo sie verbietet
    const shadow = new Map(posix ? [...folders].flatMap(([d, own]) => (own ? [] : [[folded(d), d] as const])) : []), met = new Map<string, string | undefined>();
    const climb = (p: string): string | undefined => {
      if (!p) return undefined;
      if (met.has(p)) return met.get(p);
      const i = p.lastIndexOf(posix ? '/' : '\\'), hit = folders.has(p) ? p : shadow.get(folded(p)) ?? climb(posix && !i && p !== '/' ? '/' : p.slice(0, Math.max(0, i)));
      if (met.size > 20_000) met.clear();
      met.set(p, hit);
      return hit;
    };
    const deepest = (path: string): string | undefined => climb(place(path));
    const owned = (path: string): boolean => !!folders.get(deepest(path) ?? '');
    // Benutzerordner und Sammelordner sind auch dann kein fremdes Projekt, wenn dort einmal eine Sitzung lief: Ablage und Downloads liegen darin
    const wide = [state.settings.dataDir, ...state.settings.roots].filter(Boolean), closed = [...folders].filter(([, own]) => !own).map(([d]) => d), broad = new Set(closed.filter((d) => wide.some((w) => inside(w, d))));
    const foreign = (path: string): boolean => { const d = deepest(path); return d !== undefined && !folders.get(d) && !broad.has(d); };
    // Pfade aus Verläufen sind geschrieben, wie es gerade kam. „..“ und Punkte am Ende verschwinden erst beim Öffnen, Kurznamen (GEHEIM~1) und Gerätepfade sagen nicht, wohin sie führen
    const shut = closed.filter((d) => !broad.has(d)), stray = (path: string): boolean => !!path && (posix ? styleOf(path) !== 'posix' || ODD.test(resolved(path)) || foreign(path)
      : shut.length > 0 && (DEVICE.test(path) || path.split(/[\\/]/).slice(0, -1).some((x) => SHORT.test(x)) || foreign(win32.normalize(path).replace(/[. ]+(?=\\|$)/g, ''))));
    const who = JSON.stringify([rule.projects, level, here, [...folders], [...broad], [...projects.keys()]]);
    /** Einträge freigegebener Projekte, nach ihrer Form neu gebaut: Ein Feld, das dort nicht steht, verlässt den PC nicht */
    const pick = <C extends Coll>(c: C, sig: string, known: (of: Kind, id: string) => boolean, change?: (x: State[C][number]) => State[C][number] | undefined): State[C] => memo(lists, state[c], `${c} ${who} ${sig}`, () => {
      const out: object[] = [];
      for (const x of state[c]) {
        if (!projects.has(c === 'projects' ? (x as Project).id : (x as { projectId: string }).projectId)) continue;
        const y = fit(ENTRY[c], x, { strict: false, id: (of, id) => (known(of, id) ? id : null) }) as State[C][number] | undefined, z = y && change ? change(y) : y;
        if (z && out.push(z) >= LIMIT[c]) break;
      }
      return out;
    }) as State[C];
    const any = (): boolean => true;
    const mine = pick('sessions', '', any, (s) => {
      if (s.live) { s.live.pid = 0; if (!works || !s.live.memMB) delete s.live.memMB; else s.live.memMB = Math.round(s.live.memMB / 10) * 10; } // grob, sonst reist jede Sitzung alle zehn Sekunden
      // Eine hierher verschobene Sitzung verriete sonst den Ordner ihres früheren Projekts
      if (rule.projects === 'alle' ? foreign(s.cwd) : !owned(s.cwd)) s.cwd = projects.get(s.projectId)!.root;
      return s;
    });
    // Eine App oder Datei kann aus der Sitzung eines anderen Projekts stammen: Der Verweis fällt weg, der Eintrag bleibt
    const shown = index<Session>(mine), refs = (of: Kind, id: string): boolean => of !== 'session' || shown.has(id), listed = memo(indexes, mine, 'liste', () => [...shown.keys()].sort().join(' ')) as string;
    // Der Kern nimmt unter einer Kennung den ersten Treffer. Trägt sie auch ein Eintrag eines anderen Projekts, zeigte oder entfernte er womöglich dessen Datei
    const twins = (l: readonly { id: string; projectId: string }[]): ((x: { id: string }) => boolean) => { let others: Set<string> | undefined; return (x) => (others ??= new Set(l.filter((y) => !projects.has(y.projectId)).map((y) => y.id))).has(x.id); };
    const twin = twins(state.assets), double = twins(state.meetings);
    const scoped: State = {
      ...blank(),
      projects: pick('projects', '', any, (p) => ({ ...p, pinned: false, hidden: false, level })),
      sessions: mine,
      assets: pick('assets', listed, refs, (a) => ((a.by !== 'du' && stray(a.path)) || twin(a) ? undefined : a)),
      links: pick('links', listed, refs),
      // Mit der Edit-Adresse lässt sich eine Seite verwalten
      sitebin: pick('sitebin', '', any, (s) => (works ? s : { ...s, hasPassword: false, editUrl: '' })),
      contacts: pick('contacts', '', any),
      apps: pick('apps', listed, refs, (a) => ({ ...a, pid: 0 })),
      scripts: pick('scripts', '', any, (x) => (foreign(x.dir) ? undefined : x)),
      meetings: pick('meetings', '', any, (m) => (double(m) ? undefined : m)),
      // Ein Grund kann einen Ordner nennen
      plans: pick('plans', listed, refs, (p) => ({ ...p, runs: p.runs.map((r) => (r.why ? { ...r, why: veil(r.why, rule.projects, closed, owned, foreign) } : r)) })),
      indexing: Math.floor(state.indexing * 100) / 100,
      // Nur die Konten dieses PCs: Was eine andere Gegenstelle mir zeigt, ist nicht meines
      accounts: showsLimits(rule) ? state.accounts.filter((a) => a.on.includes('')).map((a) => fit(ACCOUNT, a, { strict: false, id: (_of, id) => id }) as State['accounts'][number]) : [],
    };
    return { state: scoped, here, rule: { projects: rule.projects, level, ids: [...ids], limits: showsLimits(rule) }, projects, sessions, owned, foreign, closed, shut };
  });
}

/* ---------------------------------------------------------------- Aufrufe prüfen */

const SHORT = /^[^.]{1,7}~\d{1,6}(\.[^.]{0,3})?$/;
/** Windows: Schreibweisen, die an den Namen der Ordner vorbeiführen: \\?\C:\x, \\localhost\C$\x und /x auf dem aktuellen Laufwerk */
const DEVICE = /^([\\/]{2}[?.][\\/]|\\\?\?\\|[\\/]{2}[^\\/]+[\\/][a-z]\$|[\\/](?![\\/]))/i;
/** Linux und macOS: Unter diesen Namen gibt es alles ein zweites Mal (/proc/self/root/…, /dev/fd/3, /.vol/<Platte>/<Nummer>, /System/Volumes/Data/…), und realpath löst nicht jeden davon auf. ..namedfork ist die Datei selbst unter anderem Namen */
const ODD = /^\/(proc|sys|dev|\.vol|\.file|\.nofollow|\.resolve|System\/Volumes)(\/|$)|\/\.\.namedfork(\/|$)/i;
/** So grob, wie ein Dateisystem höchstens vergleicht: ohne Groß und Klein, ß wie ss, Umlaute in jeder Form */
const folded = (p: string): string => p.normalize('NFD').toUpperCase().toLowerCase().normalize('NFC');
const slash = (dir: string): string => (dir.startsWith('/') ? '/' : '\\');
const join = (dir: string, name: string): string => (dir.endsWith(slash(dir)) ? dir : dir + slash(dir)) + name;
/** Der Ordner darüber. „C:“ allein wäre der gerade offene Ordner des Laufwerks */
const above = (p: string): string => { const d = p.slice(0, Math.max(0, p.lastIndexOf(slash(p)))); return p.startsWith('/') ? d || '/' : /^[a-z]:$/i.test(d) ? d + '\\' : d; };
const nameOf = (p: string): string => p.slice(p.lastIndexOf(slash(p)) + 1);
const dirsOf = (p: Project): string[] => [p.root, ...p.dirs].filter(Boolean);

const IN: { [K in Kind]?: 'sessions' | 'assets' | 'links' | 'sitebin' | 'contacts' | 'meetings' | 'plans' } = { session: 'sessions', asset: 'assets', link: 'links', site: 'sitebin', contact: 'contacts', meeting: 'meetings', plan: 'plans' };

function known(v: View, extra: Extra, of: Kind, id: string): boolean {
  if (of === 'project') return v.projects.has(id);
  if (of === 'pty') return extra.terms.some((t) => t.id === id && v.projects.has(homeOf(v, t)));
  if (of === 'entry') return v.projects.has(extra.removed?.get(id) ?? '');
  const c = IN[of];
  return !!c && index(v.state[c] as readonly { id: string }[]).has(id);
}
const homeOf = (v: View, t: { projectId: string; sessionId: string }): string => (t.sessionId && v.sessions.get(t.sessionId)) || t.projectId;

function need(v: View, right: ShareLevel | undefined): void {
  if (!right || !v.projects.size && v.rule.projects !== 'alle' || (right === 'arbeiten' && v.rule.level !== 'arbeiten')) throw new Refused('recht');
}

/**
 * Prüft den Aufruf einer Gegenstelle. Liefert die Argumente, mit denen er ausgeführt werden darf, oder wirft Refused.
 * state ist der ganze lokale Stand; vor jedem Aufruf neu fragen, nie ein früheres Ergebnis verwenden.
 */
export function guard(method: string, args: unknown, rule: ShareRule, state: State, extra: Extra): unknown[] {
  const r = route(method), v = view(state, rule);
  need(v, r.right);
  if (!Array.isArray(args)) throw new Refused('form');
  // Blicke dürfen veraltet sein: Ein eben geschlossenes Terminal fällt heraus, statt die ganze Meldung zu kippen
  const lax = method === 'viewing';
  const id = (of: Kind, x: string): string | null => {
    if (of === 'folder') return x;
    if (of !== 'peer' && known(v, extra, of, x)) return x;
    if (of === 'peer' || lax) return null;
    throw new Refused('fremd');
  };
  const a = r.args!.map((s, i) => fit(s, args[i], { strict: true, id }));
  const o = a[0] as Record<string, any>, some = v.rule.projects === 'auswahl';
  switch (method) {
    // Ob es sie zu sehen gibt, sagt der gefilterte Stand. Ihr Pfad kommt aus dem ganzen: Hinaus geht er gekürzt und ohne Steuerzeichen, der Kern öffnet ihn, wie er ist
    case 'assetText': unlinked(v, index(state.assets).get(a[0] as string)!, extra.real); break;
    case 'meetingText': { const m = index(state.meetings).get(a[0] as string)!; if (m.transcript) recorded(v, m, m.transcript, extra.real); break; }
    case 'renameMeeting': renamable(v, index(state.meetings).get(a[0] as string)!, state, extra.real); break;
    case 'newSession': case 'openShell': if (some) o.cwd = within(v, o.projectId, o.cwd, extra); break;
    // Ansehen allein nimmt dem anderen keinen Hinweis weg; mit Sitzung hieße der Aufruf „hat er gesehen“
    case 'viewing': if (v.rule.level !== 'arbeiten') a[1] = ''; break;
    case 'createProject': {
      if (v.rule.projects !== 'alle') throw new Refused('recht');
      o.root = claim(v, o.root, extra); break;
    }
    case 'updateProject': {
      const p = v.projects.get(a[0] as string)!, change = a[1] as { dirs?: string[] };
      // Die Oberfläche schickt die Ordner immer mit; abgelehnt wird nur, wer sie ändert
      if (some && change.dirs) { if (change.dirs.map(norm).join('|') !== p.dirs.map(norm).join('|')) throw new Refused('ordner'); delete change.dirs; }
      else if (change.dirs) change.dirs = change.dirs.map((d) => p.dirs.find((x) => norm(x) === norm(d)) ?? claim(v, d, extra)); // der gespeicherte, denn „/data/link/../extra“ ist auf der Platte ein anderer
      break;
    }
    // Anders als bei folders auch mit „alle Projekte“ nur im Ordner des Projekts: Es geht um dessen Dateien, nicht um die Auswahl eines Ordners
    case 'listFiles': a[1] = a[1] ? within(v, a[0] as string, a[1] as string, extra) : v.projects.get(a[0] as string)!.root; break;
    case 'fileText': a[1] = within(v, a[0] as string, a[1] as string, extra); break;
    case 'folders': {
      const dir = a[1] as string;
      if (!some) { if (dir && !(a[1] = plain(dir, v.here))) throw new Refused('ordner'); break; }
      if (!o.projectId) throw new Refused('ordner');
      a[1] = dir ? within(v, o.projectId, dir, extra) : v.projects.get(o.projectId)!.root;
    }
  }
  return a;
}

/**
 * Ein vollständiger, wörtlich gemeinter Pfad mit einfachen Trennzeichen, sonst ''. here = Schreibweise dieses PCs: „/x“ meinte unter Windows das aktuelle Laufwerk, „C:\x“ unter Linux einen Namen
 * im gerade offenen Ordner. Heraus fallen „..“, Steuerzeichen und alles, was unter zweitem Namen dasselbe ist; unter Windows auch Datenströme, „C:x“ und Namen, die es stillschweigend ändert.
 */
export function plain(raw: string, here: Style = ''): string {
  if (styleOf(raw) !== (here || styleOf(raw))) return '';
  if (raw.startsWith('/')) {
    // Ein halbes Zeichen ersetzte Node beim Öffnen durch ein anderes
    const parts = raw.split('/').filter(Boolean), p = '/' + parts.join('/');
    return /[\x00-\x1f\x7f]|\p{Cs}/u.test(raw) || parts.some((x) => x === '.' || x === '..') || ODD.test(p) ? '' : p;
  }
  const s = raw.replace(/\//g, '\\'), m = /^([a-z]:|\\\\[^\\?.][^\\]*\\[^\\]+)(\\.*)?$/i.exec(s);
  if (!m || /[\x00-\x1f<>"|?*]/.test(s) || s.indexOf(':', 2) >= 0) return '';
  const parts = [...m[1].split('\\').slice(1), ...(m[2] ?? '').split('\\')].filter(Boolean);
  if (parts.some((x) => /[. ]$/.test(x))) return '';
  const rest = (m[2] ?? '').split('\\').filter(Boolean);
  return rest.length ? [m[1], ...rest].join('\\') : m[1].length === 2 ? m[1] + '\\' : m[1];
}

/** Ein Ordner oder eine Datei in der Schreibweise des Projekts. Wirft, wenn er nicht darin liegt oder in ein anderes, nicht freigegebenes Projekt darunter führt. */
function within(v: View, projectId: string, raw: string, extra: Extra): string {
  const homes = dirsOf(v.projects.get(projectId)!), path = plain(raw, v.here), sep = slash(path);
  const base = path && homes.filter((d) => under(path, d)).sort((a, b) => place(b).length - place(a).length)[0];
  if (!base) throw new Refused('ordner');
  const rest = beyond(path, base);
  if (!rest.length) return base;
  const dir = join(sep === '/' ? resolved(base) : base.replace(/\//g, '\\').replace(/\\+$/, ''), rest.join(sep));
  // Kurznamen (GEHEIM~1) führen an der Prüfung darunterliegender Projekte vorbei
  if ((sep === '\\' && rest.some((x) => SHORT.test(x))) || !v.owned(dir)) throw new Refused('ordner');
  const real = settle(extra.real), end = real(dir);
  if (place(end) !== place(dir)) {
    const home = homes.find((d) => under(end, d) || under(end, real(d)));
    // Ist der Projektordner selbst ein Verweis, liegen auch die Projekte darunter anderswo
    if (!home || (under(end, home) && !v.owned(end)) || v.closed.some((d) => inside(end, real(d)) && (inside(d, home) || inside(real(d), real(home))))) throw new Refused('ordner');
  }
  return dir;
}

/** Fragt die Platte, je Pfad einmal. Was es noch nicht gibt, liegt dort, wohin der letzte vorhandene Ordner darüber führt: Eine Verknüpfung am Anfang des Wegs zählt auch dann. */
export function settle(real: Extra['real']): (path: string) => string {
  const seen = new Map<string, string>(), at = (raw: string): string => {
    const p = raw.startsWith('/') ? raw : raw.replace(/\//g, '\\'), have = seen.get(p);
    if (have !== undefined || !real) return have ?? raw;
    let end = p;
    try { end = real(p); } catch {
      // Über Laufwerk und Serverfreigabe hinaus gibt es nichts zu fragen
      const up = above(p);
      if (up && up !== p && !/^\\\\[^\\]*(\\[^\\]*)?$/.test(p)) end = resolved(join(at(up), nameOf(p)));
    }
    seen.set(p, end);
    return end;
  };
  return at;
}
/**
 * Unter Windows ist die Platte nur zu fragen, wenn auf dem Weg ein Verweis liegt. Ohne einen hat der Stand schon entschieden, und nach jedem Projektordner zu fragen dauert dort: Ein Netzlaufwerk,
 * das gerade fehlt, hielte bei jeder Datei alles an. Wohin die gesperrten Ordner führen, etwa ein Laufwerk Z: in einen freigegebenen, weiß der Stand aus Project.ways.
 */
const straight = (v: View, path: string, end: string): boolean => v.here !== 'posix' && place(end) === place(path);
/** Führt end in ein Projekt, das nicht freigegeben ist? Der eigene Ordner (homes) darf selbst über einen Verweis im Ordner eines anderen liegen. */
function leaks(v: View, homes: string[], path: string, end: string, real: (p: string) => string): boolean {
  const held = homes.filter((d) => under(path, d)).map(real).filter((d) => under(end, d));
  return v.shut.some((d) => { const s = real(d); return inside(end, s) && !held.some((h) => under(h, s)); });
}

/**
 * Ein Verweis (Junction, Verknüpfung) im Projekt kann hinausführen: Ein geklontes Repo bringt seine mit, docs/plan.md → ~/.ssh/id_ed25519. Das zeigt erst die Platte, darum beim Öffnen und nicht schon im Stand.
 * Aus einem Projekt führt der Weg nur in ein freigegebenes. Dateien außerhalb nennt der Verlauf selbst; dort dürfen Ordner auf dem Weg Verweise sein (/tmp ist unter macOS einer), die Datei nicht.
 * Abgelegtes liegt neben den Projekten und bleibt in seinem Ordner der Ablage. Verglichen wird immer mit dem aufgelösten Ordner: Projekt und Datenordner können auf ein anderes Laufwerk verschoben sein.
 */
function unlinked(v: View, a: Asset, ask: Extra['real']): void {
  if (!ask || !a.path) return;
  const path = v.here === 'posix' ? a.path : a.path.replace(/\//g, '\\'), dir = above(path), real = settle(ask), end = real(path);
  if (straight(v, path, end)) return;
  const own = a.by === 'du' ? [dir] : dirsOf(v.projects.get(a.projectId)!), homes = a.by === 'du' ? own : [...own, ...[...v.projects.values()].flatMap(dirsOf)];
  if (leaks(v, own, path, end, real) || (v.here === 'posix' && ODD.test(end))) throw new Refused('fremd');
  if (homes.some((d) => under(end, real(d)))) return;
  // Im Projekt zählt auch die andere Umlautform als „darin“: macOS öffnet beide, und hier verbietet es
  if (homes.some((d) => inside(path, d)) || (v.here !== 'posix' && v.shut.length && DEVICE.test(end)) || folded(end) !== folded(join(real(dir), nameOf(path)))) throw new Refused('fremd');
}
/** Eine Datei einer Aufnahme muss auch auf der Platte in deren Ordner liegen. Den Ordner selbst hat bei linked der Mensch ausgesucht. */
function recorded(v: View, m: Meeting, file: string, ask: Extra['real']): void {
  if (!ask) return;
  const real = settle(ask), dir = real(m.dir);
  if (!under(real(join(m.dir, file)), dir)) throw new Refused('fremd');
  // Ihr Ordner kann seit dem Einlesen eine Verknüpfung geworden sein
  if (!m.linked && !straight(v, m.dir, dir) && (!under(dir, real(above(m.dir))) || leaks(v, [above(m.dir)], m.dir, dir, real))) throw new Refused('fremd');
}
/** Umbenannt wird der Ordner selbst. Bei einer Verknüpfung kann er einem Projekt gehören, das nicht freigegeben ist: Er liegt in dessen Ordner oder ist dessen eigene Aufnahme. */
function renamable(v: View, m: Meeting, state: State, ask: Extra['real']): void {
  if (!m.linked) return;
  const real = settle(ask), dir = real(m.dir);
  if (v.foreign(m.dir) || v.foreign(dir) || state.meetings.some((x) => !x.linked && !v.projects.has(x.projectId) && inside(real(x.dir), dir))) throw new Refused('fremd');
}

/** Ein Ordner, den ein Projekt neu für sich beansprucht. Berührte er ein ausgeblendetes Projekt, wanderten dessen Sitzungen in die Freigabe, auch auf dem Umweg über eine Verknüpfung. */
function claim(v: View, raw: string, extra: Extra): string {
  const dir = plain(raw, v.here), real = settle(extra.real), end = dir && real(dir), taken = (d: string): boolean => v.foreign(d) || v.closed.some((c) => inside(c, d));
  if (!dir || taken(dir) || taken(end) || v.closed.some((c) => { const s = real(c); return inside(s, end) || (v.shut.includes(c) && inside(end, s) && !v.owned(end)); })) throw new Refused('ordner');
  if (v.here !== 'posix') return dir;
  // Claude nennt seinen Ordner unter Linux und macOS immer aufgelöst; so heißt auch das Projekt, sonst fänden seine Sitzungen es nicht
  const out = plain(end, v.here);
  if (!out) throw new Refused('ordner');
  return out;
}

/** Für undo: was der geprüfte Aufruf entfernen wird. Vor dem Ausführen fragen und nach dem Gelingen je Gegenstelle merken. */
export function removal(method: string, args: readonly unknown[], state: State): { id: string; projectId: string } | undefined {
  const r = route(method), s = r.args?.[0], c = r.removes && s?.t === 'id' ? IN[s.of] : undefined, x = c && index(state[c] as readonly { id: string; projectId: string }[]).get(args[0] as string);
  return x && { id: x.id, projectId: x.projectId };
}

/** Ab hier nennt ein Satz einen Pfad. Wo der aufhört, weiß niemand: Auch Anführungszeichen dürfen in Namen stehen, darum geht es bis zum Zeilenende */
const NAMED = /(^|[^\p{L}\p{N}_./\\~]|file:\/\/\/?)(?:[a-z]:[\\/]|\\\\|\/(?=[^\s/]))[^\n]*/giu;
/** Bausteine einer Meldung, die genau ein Pfad sind */
const WHOLE = new Set(['dir', 'file']);
/**
 * Nimmt aus einer Meldung jeden Pfad, den die Gegenstelle nicht auch im Stand sähe: Ein fehlender Ordner kann der eines ausgeblendeten Projekts sein, ein Fehlertext nennt oft gleich zwei.
 * In fertigen Sätzen steht darum nie einer, es sei denn, hier ist gar nichts zu verbergen.
 */
export function discreet(m: Msg, rule: ShareRule, state: State): Msg { const v = view(state, rule); return veil(m, v.rule.projects, v.closed, v.owned, v.foreign); }
function veil(m: Msg, shared: ShareRule['projects'], closed: readonly string[], owned: View['owned'], foreign: View['foreign']): Msg {
  const cut = (s: string): string => s.replace(NAMED, (_all, before: string) => `${before}…`);
  if (shared === 'alle' && !closed.length) return m;
  const known = (p: string): boolean => !!styleOf(p) && !/[\\/]\.\.([\\/]|$)/.test(p) && (shared === 'auswahl' ? owned(p) : shared === 'alle' && !foreign(p));
  return typeof m === 'string' ? cut(m) : { ...m, ...(m.p ? { p: Object.fromEntries(Object.entries(m.p).map(([k, x]) => [k, typeof x !== 'string' || (WHOLE.has(k) && known(x)) ? x : cut(x)])) } : {}) };
}

/** Säubert, was der eigene PC antwortet, bevor es hinausgeht. args sind die geprüften; rule die Regel, die jetzt gilt, nicht die von vor dem Aufruf. */
export function release(method: string, args: readonly unknown[], result: unknown, rule: ShareRule, state: State, extra: Extra): unknown {
  const r = route(method), v = view(state, rule);
  // Ein Fehler hieße, es sei nichts geschrieben. Verraten wird mit diesem Wort nichts, und die Kennung eines Terminals, das nicht mehr freigegeben ist, öffnet auch keines
  if (method === 'submit' || (method === 'openSession' && (result as { pasted?: boolean }).pasted)) return fit(r.result!, result, { strict: false, id: (_of, id) => id });
  // Während des Lesens kann die Freigabe enden: Dann bleibt der Inhalt hier
  if (r.right === 'lesen' || method === 'sitePassword') guard(method, args, rule, state, extra); else need(v, r.right);
  if (!r.result) return undefined;
  if (method === 'terms') return (result as TermInfo[]).map((t) => shareTerm(t, rule, state)).filter(Boolean);
  // Erst filtern, dann kürzen: Sonst verriete eine Lücke, wie viele andere Projekte das Wort enthalten
  const found = method === 'search' || method === 'searchAnswers' ? (result as { sessionId: string }[]).filter((h) => known(v, extra, 'session', h.sessionId)).slice(0, 80) : result;
  // Zu einer Antwort gehören auch Dateien, die sie nicht im Stand sieht, etwa im Ordner eines anderen Projekts darunter
  const turns = method === 'history' || method === 'agentHistory', out = fit(r.result, found, { strict: false, id: (of, id) => (turns && of === 'asset' && !known(v, extra, of, id) ? null : id) });
  // Gerechnet hat der Kern schon mit dieser Regel; hier fällt nur weg, was trotzdem einen Namen verriete
  if (method === 'usage') { const u = out as Usage; return { ...u, projects: u.projects.filter((p) => (p.id ? v.projects.has(p.id) : v.rule.projects === 'alle')), sessions: u.sessions.filter((x) => known(v, extra, 'session', x.id)) }; }
  if (r.result.t === 'result' && (out as { ok?: boolean }).ok === false) return { ok: false, error: discreet((out as { error: Msg }).error, rule, state) };
  const some = v.rule.projects === 'auswahl', once = { ...extra, real: extra.real && settle(extra.real) }, free = (d: string): boolean => { try { return !!within(v, projectOf(args), d, once); } catch { return false; } };
  // Eine hierher verschobene Sitzung nennt hier noch den Ordner ihres früheren Projekts, vielleicht eines ausgeblendeten
  if (method === 'cwds') return (out as string[]).filter((d) => (some ? free(d) : !v.foreign(d)));
  if (method === 'listFiles') {
    const l = out as FileList;
    // Seit der Frage kann aus dem Ordner eine Verknüpfung geworden sein. Ordner anderer Projekte fehlen, und was hinter einer Verknüpfung nach draußen liegt, steht hier nicht
    if (!l.dir || !free(l.dir)) return { dir: '', entries: [], rest: 0 };
    let asked = 0;
    return { ...l, entries: l.entries.filter((e) => v.owned(join(l.dir, e.name))).map((e) => (!e.link || (asked++ < 300 && free(join(l.dir, e.name))) ? e : { name: e.name, folder: false, size: 0, at: 0, link: true as const })).sort((a, b) => Number(b.folder) - Number(a.folder)) };
  }
  if (!some) return out;
  if (method === 'folders') {
    const f = out as { dir: string; parent: string; dirs: string[] };
    // Seit der Frage kann aus dem Ordner eine Verknüpfung geworden sein
    if (!free(f.dir)) return { dir: '', parent: '', dirs: [] };
    return { dir: f.dir, parent: f.parent && free(f.parent) ? f.parent : '', dirs: f.dirs.filter((d) => v.owned(styleOf(d) === styleOf(f.dir) ? d : join(f.dir, d))) };
  }
  return out;
}
const projectOf = (args: readonly unknown[]): string => (typeof args[0] === 'string' ? args[0] : (args[0] as { projectId: string }).projectId);

/* ---------------------------------------------------------------- Terminals, Dateien, Tunnel, Ablage */

/** Das Terminal, wie die Gegenstelle es sehen darf, sonst undefined. Auch für die Ereignisse termInfo und termExit. */
export function shareTerm(t: TermInfo, rule: ShareRule, state: State): TermInfo | undefined {
  const v = view(state, rule), projectId = homeOf(v, t);
  return v.projects.has(projectId) ? (fit(TERM, { ...t, projectId }, { strict: false, id: (_of, id) => id }) as TermInfo | undefined) : undefined;
}
/** Darf sie diesem Terminal zusehen? Nach jeder Änderung an Regel oder Stand für offene Ströme neu fragen. */
export function guardTerm(ptyId: unknown, rule: ShareRule, state: State, extra: Extra): string { return guard('replay', [ptyId], rule, state, extra)[0] as string; }

export function guardFile(kind: unknown, id: unknown, rel: unknown, rule: ShareRule, state: State, real?: Extra['real']): { kind: FileKind; id: string; rel?: string } {
  const v = view(state, rule);
  need(v, kind === 'file' ? 'arbeiten' : 'lesen');
  if (kind === 'file') {
    if (typeof id !== 'string' || typeof rel !== 'string' || rel.length > 1000) throw new Refused('form');
    if (!v.projects.has(id)) throw new Refused('fremd');
    return { kind, id, rel: within(v, id, rel, { terms: [], real }) };
  }
  if (typeof id !== 'string' || (kind !== 'asset' && kind !== 'thumb' && kind !== 'meeting')) throw new Refused('form');
  if (kind !== 'meeting') { if (!index(v.state.assets).has(id)) throw new Refused('fremd'); unlinked(v, index(state.assets).get(id)!, real); return { kind, id }; }
  const m = index(v.state.meetings).get(id);
  if (!m) throw new Refused('fremd');
  if (typeof rel !== 'string' || !isRel(rel)) throw new Refused('form');
  // Nur, was zur Aufnahme gehört: Daneben liegt input.jsonl mit allen Tastendrücken, auch Passwörtern
  const same = (f: string): string => f.replace(/\\/g, '/').toLowerCase(), hit = [...m.audio, ...m.videos, ...m.shots].flatMap((x) => [x.file, 'annotated' in x ? x.annotated : '']).concat(m.transcript).find((f) => f && same(f) === same(rel));
  if (!hit) throw new Refused('fremd');
  recorded(v, index(state.meetings).get(id)!, hit, real);
  return { kind, id, rel: hit };
}

/** Nur Ports, die im freigegebenen Stand als laufende App stehen */
export function guardTunnel(port: unknown, rule: ShareRule, state: State): number {
  const v = view(state, rule), n = typeof port === 'string' && /^[1-9]\d{0,4}$/.test(port) ? Number(port) : port;
  need(v, 'arbeiten');
  if (typeof n !== 'number' || !v.state.apps.some((a) => a.port === n)) throw new Refused('fremd');
  return n;
}

export const UPLOAD_MAX = 20 * 2 ** 30;
export function guardUpload(o: { projectId?: unknown; name?: unknown; size?: unknown; meeting?: unknown }, rule: ShareRule, state: State): { projectId: string; name: string; meeting?: string } {
  const v = view(state, rule);
  need(v, 'arbeiten');
  if (typeof o.projectId !== 'string' || !v.projects.has(o.projectId)) throw new Refused('fremd');
  const named = (x: unknown): x is string => typeof x === 'string' && x.length > 0 && x.length <= 1000;
  if (!named(o.name) || (o.meeting !== undefined && !named(o.meeting)) || (o.size !== undefined && !(Number.isSafeInteger(o.size) && (o.size as number) >= 0 && (o.size as number) <= UPLOAD_MAX))) throw new Refused('form');
  if (o.meeting === undefined) return { projectId: o.projectId, name: safeName(o.name) };
  // Teile einer Aufnahme behalten ihren Platz (videos/v1.mp4), session.json verweist darauf. Umbenennen zerrisse sie, darum ablehnen
  if (!isRel(o.name) || !isRel(o.meeting)) throw new Refused('form');
  return { projectId: o.projectId, name: o.name, meeting: o.meeting };
}
