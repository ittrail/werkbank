import type { Project } from './types';

/* ---------------------------------------------------------------- Pfade auf drei Systemen */

/**
 * Woher ein Pfad stammt, sagt seine Schreibweise, nicht das System, auf dem dieser Code läuft: Ein Windows-PC zeigt Projekte eines Linux-Rechners und umgekehrt.
 * „C:\…“ und „\\server\…“ sind Windows, „/…“ ist Linux oder macOS, '' ist kein vollständiger Pfad und zählt wie Windows.
 */
export type Style = 'win' | 'posix' | '';
export const styleOf = (p: string): Style => (p.startsWith('/') ? 'posix' : /^([a-z]:|\\\\)/i.test(p) ? 'win' : '');

/** Löst doppelte Trenner, „.“ und „..“ auf, ohne die Platte zu fragen. Über Wurzel, Laufwerk oder Serverfreigabe hinaus geht es nicht. Schreibung und Umlautform bleiben. */
export function resolved(p: string): string {
  const posix = p.startsWith('/'), s = posix ? p : p.replace(/\//g, '\\');
  if (!(posix ? /\/\.{0,2}(\/|$)/ : /.\\\.{0,2}(\\|$)/).test(s)) return s;
  // Backslash ist in Linux-Namen ein gewöhnliches Zeichen und trennt dort nichts
  const root = posix ? '/' : /^(\\\\[^\\]+\\[^\\]+|[a-z]:|\\{1,2})/i.exec(s)?.[0] ?? '', out: string[] = [];
  for (const x of s.slice(root.length).split(posix ? '/' : '\\')) if (x === '..' && (root || (out.length && out.at(-1) !== '..'))) out.pop(); else if (x && x !== '.') out.push(x);
  return root + (root && !/[\\/]$/.test(root) && out.length ? '\\' : '') + out.join(posix ? '/' : '\\');
}
/** Kennung eines Ordners. Windows wie seit jeher: klein, mit Backslash. Ein „/“-Pfad behält Groß und Klein, denn unter Linux sind das zwei Ordner. */
export const norm = (p: string): string => (p.startsWith('/') ? resolved(p) : p.replace(/\//g, '\\').replace(/\\+$/, '').toLowerCase());
/**
 * Kennung einer Aufnahme: ihr Ordner. Unter Windows klein und sonst unverändert, denn so steht sie schon in gespeicherten Fenstern; ein „/“-Pfad behält wie bei norm Groß und Klein.
 * linkedTo = Projekt, in dem sie nur verknüpft ist: Dieselbe Aufnahme kann in ihrem eigenen Projekt liegen und in mehreren anderen verknüpft sein. Entfernt wird immer nur der eine Eintrag,
 * nie das Original statt der Verknüpfung. „//“ kommt in keinem der beiden Pfade vor.
 */
export const meetingId = (dir: string, linkedTo = ''): string => (linkedTo ? `link:${linkedTo}//` : '') + (dir.startsWith('/') ? norm(dir) : dir.toLowerCase());

/** \\wsl$ und \\wsl.localhost sind derselbe Rechner */
const oneHost = (p: string): string => p.replace(/^\\\\wsl\$(?=\\|$)/i, '\\\\wsl.localhost');
/** Wie norm, aber ohne zweiten Namen für WSL: zum Nachschlagen eines Ordners, wo es um Rechte geht. Als Kennung taugt es nicht, denn dort stehen beide Namen schon. */
export const place = (p: string): string => oneHost(norm(p));

const keys = new Map<string, string>();
/** Nur zum Vergleichen: „\\?\C:\x“ ist C:\x, \\wsl$ heißt auch \\wsl.localhost, und macOS schreibt „ü“ auf der Platte oft in zwei Zeichen, ein Text in einem. */
function key(p: string): string {
  let k = keys.get(p);
  if (k !== undefined) return k;
  if (p.startsWith('/')) k = resolved(p).normalize('NFC');
  else k = resolved(oneHost(p.replace(/\//g, '\\').replace(/^\\\\\?\\(UNC\\)?/i, (_m, unc) => (unc ? '\\\\' : '')))).toLowerCase();
  // Tausende Dateien werden alle paar Sekunden mit denselben Ordnern verglichen. Sehr lange Pfade merkt es sich nicht, denn auch eine Gegenstelle kann welche schicken
  if (keys.size > 50_000) keys.clear();
  if (p.length < 400) keys.set(p, k);
  return k;
}
const below = (c: string, p: string): boolean => !!p && (c === p || c.startsWith(p === '/' ? p : p + (p[0] === '/' ? '/' : '\\')));
export const inside = (child: string, parent: string): boolean => below(key(child), key(parent));
/** Wie inside, unter Linux und macOS aber Zeichen für Zeichen: Wo es um Rechte geht, sind „ü“ und „u + Punkte“ zwei Ordner, denn unter Linux sind sie es. */
export const under = (child: string, parent: string): boolean => (parent.startsWith('/') ? below(norm(child), norm(parent)) : inside(child, parent));
/** Die Namen unterhalb eines Ordners, in dem child laut inside oder under liegt; [] = es ist der Ordner selbst. Gezählt wird in Namen, denn derselbe Ordner kann verschieden lang geschrieben sein. */
export function beyond(child: string, parent: string): string[] {
  const names = (p: string): string[] => p.split(p.startsWith('/') ? '/' : '\\').filter(Boolean), all = names(resolved(child));
  return all.slice(all.length - names(key(child)).length + names(key(parent)).length);
}
export const basename = (p: string): string => (p.startsWith('/') ? resolved(p).split('/').pop() || '/' : p.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? p);

/** Der Projektordner zu einem Arbeitsverzeichnis: der erste Ordner unterhalb der längsten passenden Projektwurzel. */
export function projectRootFor(cwd: string, roots: string[]): string {
  const clean = resolved(cwd), sep = clean[0] === '/' ? '/' : '\\', me = key(clean);
  const hit = roots.filter((r) => inside(clean, r) && key(r) !== me).sort((a, b) => b.length - a.length)[0];
  if (!hit) return clean;
  const at = resolved(hit), base = at === '/' ? '' : at, depth = me.split(sep).length - (base ? key(hit).split(sep).length : 1);
  return base + sep + clean.split(sep).at(-depth);
}

/** Ordnet ein Verzeichnis zu: eigene Projektordner gewinnen (längster zuerst), sonst zählt die Projektwurzel. */
export function findProject(cwd: string, projects: Pick<Project, 'id' | 'root' | 'dirs'>[]): string | undefined {
  let best = '', len = -1;
  for (const p of projects) {
    for (const d of [p.root, ...p.dirs]) {
      if (!d || !inside(cwd, d)) continue;
      // Unterscheiden sich zwei Ordner nur in der Umlautform, gewinnt der genau gleich geschriebene
      const n = key(d).length + (under(cwd, d) ? 0.5 : 0);
      if (n > len) { best = p.id; len = n; }
    }
  }
  return best || undefined;
}

export function prettyName(root: string): string {
  const raw = basename(root).replace(/^[_\s.]+/, '');
  return raw || basename(root);
}

/** Zwei Zeichen für die Projektmarke: Anfangsbuchstaben der Wörter, sonst die ersten zwei Buchstaben. */
export function markFor(name: string): string {
  const words = name.replace(/([a-zäöü])([A-ZÄÖÜ])/g, '$1 $2').split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  const m = words.length > 1 ? words[0][0] + words[1][0] : (words[0] ?? '?').slice(0, 2);
  return m.toUpperCase();
}

export function hash(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

/** Ordner für Vorübergehendes. Unter macOS führt /tmp nach /private/tmp, und jedes Konto hat sein eigenes unter /var/folders. */
export function isTempDir(cwd: string): boolean {
  return cwd.startsWith('/') ? /^(\/private)?\/(tmp|var\/tmp|var\/folders\/[^/]+\/[^/]+\/[TC]|dev\/shm)(\/|$)/.test(resolved(cwd)) : /\\appdata\\local\\temp(\\|$)/.test(norm(cwd));
}

export const HUES = 12;
/**
 * Gibt jedem Projekt eine der zwölf Emaille-Farben, und zwar für immer: Die Farbe ist sein Erkennungszeichen.
 * Ein neues Projekt bekommt eine, die unter den etwa gleichzeitig benutzten noch fehlt. Liefert true, wenn etwas zu sichern ist.
 */
export function assignHues(list: Pick<Project, 'id' | 'hue' | 'lastActivity'>[], own: Record<string, { hue?: number }>, saved: Record<string, number>): boolean {
  const fixed = (id: string): number | undefined => own[id]?.hue ?? saved[id];
  const order = [...list].sort((a, b) => b.lastActivity - a.lastActivity || (a.id < b.id ? -1 : 1));
  let fresh = false;
  for (const p of order) p.hue = fixed(p.id) ?? p.hue;
  order.forEach((p, i) => {
    if (fixed(p.id) !== undefined) return;
    const cost = new Array<number>(HUES).fill(0);
    for (let k = Math.max(0, i - HUES + 1); k < Math.min(order.length, i + HUES); k++) if (k !== i && fixed(order[k].id) !== undefined) cost[order[k].hue] += HUES - Math.abs(k - i);
    let h = hash(p.id) % HUES;
    for (let n = 0; n < HUES && cost[h] > Math.min(...cost); n++) h = (h + 5) % HUES;
    p.hue = saved[p.id] = h; fresh = true;
  });
  return fresh;
}
