/** Was der Abschnitt „Dateien“ rechnet, ohne Oberfläche: Reihenfolge, Zeilen des Baums, Tasten, und was sich wie zeigen lässt. */
import { locale } from '../shared/i18n';
import { kindOf } from '../shared/mining';
import { canShow } from '../shared/modell';
import { basename, inside } from '../shared/projects';
import type { AssetKind, FileEntry, FileList, Project } from '../shared/types';

/* ---------------------------------------------------------------- Pfade */

export const joined = (dir: string, name: string): string => (dir.startsWith('/') ? (dir.endsWith('/') ? dir : dir + '/') : /[\\/]$/.test(dir) ? dir : dir + '\\') + name;
export function parentOf(path: string): string {
  const posix = path.startsWith('/'), up = path.slice(0, Math.max(0, path.lastIndexOf(posix ? '/' : '\\')));
  return posix ? up || '/' : /^[a-z]:$/i.test(up) ? up + '\\' : up;
}
/** Ordner des Projekts, der Hauptordner zuerst. Was in einem anderen davon liegt, steht dort schon */
export const rootsOf = (p: Pick<Project, 'root' | 'dirs'>): string[] => [p.root, ...p.dirs].filter((d, i, all) => d && !all.some((x, k) => x && k !== i && inside(d, x) && (k < i || !inside(x, d))));
/** Name für wb://. Pfad und Projekt sind je ein Stück, at holt eine geänderte Datei neu */
export const wbPath = (projectId: string, path: string, at = 0): string => `file/${encodeURIComponent(projectId)}/${encodeURIComponent(path)}${at ? `?v=${Math.round(at)}` : ''}`;
/** Ein Zeilenumbruch in einem Namen schickte beim Einfügen in ein Terminal den Rest als Befehl ab. Windows kennt solche Namen nicht */
export const plainPath = (path: string): boolean => !/[\x00-\x1f\x7f-\x9f]/.test(path);

/* ---------------------------------------------------------------- Ordner */

/** Ordner, die Werkzeuge füllen: Der Baum zeigt sie blass und macht sie nie von selbst auf */
const QUIET = /^(node_modules|bower_components|\.(git|svn|hg|vs|idea|venv|next|nuxt|cache|gradle|turbo|expo|pytest_cache|mypy_cache)|venv|__pycache__|dist|build|out|bin|obj|target|coverage|worktrees)$/i;
export const quiet = (name: string): boolean => QUIET.test(name);
/** Gilt für einen Pfad, wenn er selbst oder ein Ordner darüber so einer ist */
export const inQuiet = (path: string): boolean => path.split(path.startsWith('/') ? '/' : /[\\/]/).some(quiet);

let order: { locale: string; by: Intl.Collator } | undefined;
/** Wie im Explorer: Ordner zuerst, „Bild 2“ vor „Bild 10“, Groß und Klein gleich */
export function sorted(l: readonly FileEntry[]): FileEntry[] {
  if (order?.locale !== locale()) order = { locale: locale(), by: new Intl.Collator(locale(), { numeric: true }) };
  const { by } = order;
  return [...l].sort((a, b) => Number(b.folder) - Number(a.folder) || by.compare(a.name, b.name) || (a.name < b.name ? -1 : 1));
}
export const sameList = (a: FileList, b: FileList): boolean => a.rest === b.rest && a.entries.length === b.entries.length
  && a.entries.every((x, i) => { const y = b.entries[i]; return x.name === y.name && x.folder === y.folder && x.size === y.size && x.at === y.at && !x.link === !y.link; });

/* ---------------------------------------------------------------- Zeilen des Baums */

/** list fehlt = noch nie gelesen. bad = Beim letzten Mal ging es nicht */
export interface Folder { list?: FileList; bad?: boolean }
export type Note = 'empty' | 'reading' | 'unread' | 'stale' | 'rest';
export interface Row {
  /** Bei einer Notiz: der Ordner und ihre Art, getrennt durch einen Zeilenumbruch */
  path: string; name: string; level: number; folder: boolean; open: boolean;
  /** Steht nur da, weil darin etwas zum Filter passt */
  deep?: boolean;
  link?: true; quiet?: boolean; note?: Note; n?: number;
  /** Zeile des Ordners darüber, -1 = keiner */
  up: number;
  /** Der wievielte von wie vielen in seinem Ordner */
  pos: number; of: number;
}
export interface Tree {
  roots: string[]; list: (dir: string) => Folder | undefined; open: ReadonlySet<string>;
  /** Filter über das, was geladen ist, auch in zugeklappten Ordnern. shut = beim Filtern zugeklappt */
  q?: string; shut?: ReadonlySet<string>;
}

/** Der Baum als flache Liste. Bei einem einzigen Ordner beginnt er mit dessen Inhalt, bei mehreren steht jeder oben */
export function rowsOf(t: Tree): Row[] {
  const out: Row[] = [], q = (t.q ?? '').toLowerCase(), fits = (name: string): boolean => name.toLowerCase().includes(q);
  const known = new Map<string, boolean>();
  const within = (dir: string): boolean => {
    let v = known.get(dir);
    if (v === undefined) known.set(dir, v = !!t.list(dir)?.list?.entries.some((e) => fits(e.name) || (e.folder && within(joined(dir, e.name)))));
    return v;
  };
  const number = (mine: number[]): void => mine.forEach((at, i) => { out[at].pos = i + 1; out[at].of = mine.length; });
  /** all = ohne Filter, auch unter einem Ordner, den jemand beim Filtern selbst aufmacht */
  const folder = (path: string, name: string, level: number, up: number, all: boolean, mine: number[], e?: FileEntry): void => {
    const deep = !all && within(path);
    if (!all && !deep && !fits(name)) return;
    const open = deep ? !t.shut?.has(path) : t.open.has(path), me = out.length;
    mine.push(me); out.push({ path, name, level, folder: true, open, up, pos: 0, of: 0, ...(deep ? { deep } : {}), ...(e?.link ? { link: true } : {}), ...(e && quiet(name) ? { quiet: true } : {}) });
    if (open) inner(path, level + 1, me, !deep);
  };
  const inner = (dir: string, level: number, up: number, all: boolean): void => {
    const f = t.list(dir), mine: number[] = [], note = (k: Note, n?: number): void => { mine.push(out.length); out.push({ path: `${dir}\n${k}`, name: '', level, folder: false, open: false, up, pos: 0, of: 0, note: k, ...(n ? { n } : {}) }); };
    if (all && !f?.list) note(f?.bad ? 'unread' : 'reading'); else if (all && f?.bad) note('stale');
    for (const e of f?.list?.entries ?? []) {
      const path = joined(dir, e.name);
      if (e.folder) folder(path, e.name, level, up, all, mine, e);
      else if (all || fits(e.name)) { mine.push(out.length); out.push({ path, name: e.name, level, folder: false, open: false, up, pos: 0, of: 0, ...(e.link ? { link: true } : {}) }); }
    }
    if (all && f?.list?.rest) note('rest', f.list.rest); else if (all && f?.list && !f.list.entries.length) note('empty');
    number(mine);
  };
  if (t.roots.length === 1) inner(t.roots[0], 1, -1, !q);
  else {
    const mine: number[] = [], names = t.roots.map(basename);
    t.roots.forEach((d, i) => folder(d, names.filter((x) => x === names[i]).length > 1 ? d : names[i], 1, -1, !q, mine));
    number(mine);
  }
  return out;
}

/* ---------------------------------------------------------------- Tasten, Muster „tree“ der WAI-ARIA */

export type Move = { to: number } | { toggle: number } | { run: number };
export function press(rows: Row[], at: number, key: string, page = 10): Move | undefined {
  const r = rows[at], last = rows.length - 1;
  if (!r) return undefined;
  switch (key) {
    case 'ArrowDown': return { to: Math.min(last, at + 1) };
    case 'ArrowUp': return { to: Math.max(0, at - 1) };
    case 'PageDown': return { to: Math.min(last, at + page) };
    case 'PageUp': return { to: Math.max(0, at - page) };
    case 'Home': return { to: 0 };
    case 'End': return { to: last };
    case 'ArrowRight': return !r.folder ? undefined : !r.open ? { toggle: at } : rows[at + 1]?.up === at ? { to: at + 1 } : undefined;
    case 'ArrowLeft': return r.folder && r.open ? { toggle: at } : r.up >= 0 ? { to: r.up } : undefined;
    case 'Enter': case ' ': return r.note ? undefined : r.folder ? { toggle: at } : { run: at };
  }
  return undefined;
}
/** Buchstaben springen zum nächsten Namen, der so beginnt. Derselbe Buchstabe mehrmals geht der Reihe nach weiter. -1 = keiner */
export function seek(rows: Row[], at: number, typed: string): number {
  const all = typed.toLowerCase(), one = [...all].every((c) => c === all[0]), q = one ? all[0] : all;
  for (let i = 0; i < rows.length; i++) { const k = (at + i + (one ? 1 : 0)) % rows.length; if (!rows[k].note && rows[k].name.toLowerCase().startsWith(q)) return k; }
  return -1;
}

/* ---------------------------------------------------------------- Ansicht */

/** datei = Name, Größe und der Knopf für das Standardprogramm */
export type View = 'image' | 'pdf' | 'html' | 'audio' | 'video' | 'markdown' | 'table' | 'model' | 'text' | 'datei';
const STEP = /\.(step|stp)$/i;
const MORE: [RegExp, View][] = [[/\.(markdown|mdx)$/i, 'markdown'], [/\.(tsv|tab)$/i, 'table'], [/\.(flac|aac|opus|oga|weba)$/i, 'audio'], [/\.m4v$/i, 'video'], [/\.gcode$/i, 'text']];
/** Sicher kein Text: gar nicht erst laden. Alles Übrige wird gelesen, und dann entscheidet looksBinary */
const BINARY = /\.(zip|7z|rar|gz|tgz|bz2|xz|zst|tar|jar|war|apk|aab|ipa|exe|dll|msi|msix|sys|com|scr|so|dylib|a|lib|o|pdb|bin|dat|iso|img|dmg|pkg|deb|rpm|appimage|node|wasm|class|pyc|pyd|whl|nupkg|asar|pak|woff2?|ttf|otf|eot|psd|ai|indd|sketch|fig|xd|blend|fbx|3ds|skp|dwg|sqlite3?|db|mdb|accdb|pst|pfx|p12|tiff?|hei[cf]|cr2|nef|avi|wmv|flv|wma|mid|lnk|epub|mobi)$/i;
const OWN: Partial<Record<AssetKind, View>> = { image: 'image', pdf: 'pdf', html: 'html', audio: 'audio', video: 'video', markdown: 'markdown', table: 'table', office: 'datei', model: 'datei', text: 'text' };
export const viewOf = (name: string, kind = kindOf(name)): View => canShow(name) ? 'model' : MORE.find(([re]) => re.test(name))?.[1] ?? OWN[kind] ?? (BINARY.test(name) ? 'datei' : 'text');
/** Zu STEP, das Werkbank nicht zeichnet: dieselbe Form daneben in einem Format, das geht */
export function twinOf(name: string, others: readonly string[]): string | undefined {
  const stem = (x: string): string => x.replace(/\.[^.]*$/, '').toLowerCase();
  return STEP.test(name) ? others.find((x) => canShow(x) && stem(x) === stem(name)) : undefined;
}

export function looksBinary(text: string): boolean {
  const head = text.slice(0, 8000);
  return head.includes('\0') || (head.match(/[\x01-\x08\x0e-\x1a\x1c-\x1f\ufffd]/g)?.length ?? 0) > head.length / 10;
}
/** Der Kern schickt höchstens den Anfang einer Datei. Kleine zählen nicht, denn in anderen Zeichensätzen stimmt die Rechnung nie genau */
export const isCut = (text: string, size: number): boolean => size > 1_000_000 && new TextEncoder().encode(text).length < size - 3;

export const LINES = 200;
/** Der Text in Stücken zu 200 Zeilen, damit der Browser nur zeichnet, was zu sehen ist, und nur neu setzt, was sich geändert hat */
export function blocksOf(text: string): string[] {
  const lines = text.replace(/^\ufeff/, '').split(/\r\n|\r|\n/), out: string[] = [];
  if (lines.length > 1 && !lines.at(-1)) lines.pop();
  for (let i = 0; i < lines.length; i += LINES) out.push(lines.slice(i, i + LINES).join('\n'));
  return out;
}

/** CSV mit Anführungszeichen: Trennzeichen, Umbrüche und "" darin gehören zum Feld. more = Es gäbe weitere Zeilen */
export function tableOf(text: string, max = 1000): { rows: string[][]; more: boolean } {
  const s = text.replace(/^\ufeff/, ''), head = s.slice(0, /[\r\n]/.exec(s)?.index), sep = head.includes(';') ? ';' : head.includes('\t') ? '\t' : ',';
  const rows: string[][] = [];
  let row: string[] = [], i = 0;
  while (i < s.length) {
    let cell = '';
    if (s[i] === '"') { // nur am Anfang des Feldes: „5" Rohr“ ist ein gewöhnlicher Text
      for (i++; i < s.length; i++) { if (s[i] !== '"') { cell += s[i]; continue; } if (s[i + 1] !== '"') { i++; break; } cell += '"'; i++; }
    }
    const from = i;
    while (i < s.length && s[i] !== sep && s[i] !== '\n' && s[i] !== '\r') i++;
    row.push(cell + s.slice(from, i));
    if (s[i] === sep) { i++; if (i === s.length) row.push(''); else continue; }
    if (s[i] === '\r' && s[i + 1] === '\n') i++;
    i++;
    if (row.length > 1 || row[0]) { if (rows.length === max) return { rows, more: true }; rows.push(row); }
    row = [];
  }
  return { rows, more: false };
}
