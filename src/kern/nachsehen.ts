/**
 * Sucht Dateien, die eine Antwort nur beim Namen nennt, in den Ordnern des Projekts. Läuft im Thread des Indexers, denn ein Netzlaufwerk kann Sekunden brauchen.
 * Ein Name allein sagt wenig: Es zählt nur, was in der angegebenen Zeit entstanden ist oder sich geändert hat. So holt „plan.md“ in einer Erklärung nichts Altes hervor.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { isAssetFile, isInternalFile, isObjText, readings } from '../shared/mining';
import { basename, inside, resolved } from '../shared/projects';

export interface Span { from: number; to: number }
interface Listing { at: number; /** Bis dahin wird nicht neu gelesen */ until: number; /** Es gab mehr, als hineinpasst */ cut: boolean; /** gefalteter Name → Dateien, die so heißen */ names: Map<string, string[]> }

const SKIP = /^(\..*|node_modules|dist|build|out|bin|obj|__pycache__|worktrees|venv|target|vendor|coverage|appdata)$/i, MOST = 100_000, DEPTH = 16;
/** macOS schreibt Umlaute auf der Platte oft in zwei Zeichen, und außer unter Linux ist Groß und Klein derselbe Name */
const fold = (s: string): string => (process.platform === 'linux' ? s.normalize('NFC') : s.normalize('NFC').toLowerCase());
const stem = (s: string): string => fold(s).replace(/\.[^.]*$/, '');
const turn = () => new Promise<void>((r) => { setImmediate(r); });

/** Bei „.obj“ sagt erst der Anfang der Datei, ob sie ein Ergebnis ist. Alle anderen erkennt man am Namen */
export function isResult(file: string): boolean {
  if (!/\.obj$/i.test(file)) return true;
  try {
    const fd = fs.openSync(file, 'r'), b = Buffer.alloc(512);
    try { return isObjText(b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0))); } finally { fs.closeSync(fd); }
  } catch { return false; }
}

export class Finder {
  private lists = new Map<string, Listing>();
  /** Wann entstanden, wann geändert; null = keine Datei. Gilt wie stems für einen Durchgang */
  private times = new Map<string, [born: number, changed: number] | null>();
  private stems = new Map<string, Map<string, string[]>>();

  constructor(private home = os.homedir(), private hold = 15_000) {}

  /** name ist ein voller Pfad oder ein Textstück aus findNames. Liefert die Datei und was daneben gleich heißt und auch neu ist, sonst [] */
  async find(name: string, span: Span, cwd: string, dirs: string[]): Promise<string[]> {
    const own = (p: string): boolean => dirs.some((d) => inside(p, d)) && !isInternalFile(p);
    if (path.isAbsolute(name)) return own(name) && this.fresh(name, span) ? this.family(name, span) : [];
    for (const r of readings(name)) {
      const parts = r.split('/'), last = parts.at(-1)!;
      // Ein relativer Pfad gilt vom Ordner der Sitzung aus. Liegt dort etwas Altes, ist genau das gemeint und nichts, was anderswo so heißt
      if (parts.length > 1) { const p = resolved(path.join(cwd, ...parts)); if (own(p) && this.when(p)) return this.fresh(p, span) ? this.family(p, span) : []; }
      let best = '', newest = 0;
      for (const list of await this.look(dirs, cwd, span)) for (const p of list.names.get(fold(last)) ?? []) {
        // Claude nennt den Pfad auch von einem Unterordner aus, in dem es gerade arbeitet
        const at = parts.length < 2 || fold(p).endsWith(fold(path.sep + path.join(...parts))) ? this.fresh(p, span) : 0;
        if (at > newest && own(p)) { best = p; newest = at; }
      }
      if (best) return this.family(best, span);
    }
    return [];
  }

  /** Nach jedem Durchgang: Was sich seither auf der Platte tut, soll der nächste sehen */
  tidy(): void {
    this.times.clear(); this.stems.clear();
    for (const [d, l] of this.lists) if (l.until < Date.now()) this.lists.delete(d);
  }

  private when(file: string): [born: number, changed: number] | null {
    let t = this.times.get(file);
    if (t === undefined) {
      try { const s = fs.statSync(file); t = s.isFile() ? [s.birthtimeMs, s.mtimeMs] : null; } catch { t = null; }
      this.times.set(file, t);
    }
    return t;
  }
  /** 0 = zählt nicht, sonst wann sich zuletzt etwas tat */
  private fresh(file: string, { from, to }: Span): number {
    const t = this.when(file);
    return t?.some((x) => x >= from && x <= to) && isResult(file) ? Math.max(...t) : 0;
  }

  /** Die Datei so, wie sie auf der Platte heißt, und ihre Geschwister: teil.3mf, teil.stl, teil.step */
  private family(file: string, span: Span): string[] {
    const dir = path.dirname(file);
    let all = this.stems.get(dir);
    if (!all) {
      this.stems.set(dir, all = new Map());
      try { for (const n of fs.readdirSync(dir)) if (isAssetFile(n)) { const k = stem(n), l = all.get(k); if (l) l.push(n); else all.set(k, [n]); } } catch { /* eben noch da */ }
    }
    const out = (all.get(stem(basename(file))) ?? []).map((n) => path.join(dir, n)).filter((p) => !isInternalFile(p) && this.fresh(p, span));
    return out.length ? out : [file];
  }

  private async look(dirs: string[], cwd: string, span: Span): Promise<Listing[]> {
    const out: Listing[] = [];
    for (const d of dirs) if (!dirs.some((x) => x !== d && inside(d, x) && !inside(x, d))) out.push(await this.list(d, span));
    // In einem sehr großen Projekt zählt wenigstens der Ordner, in dem die Sitzung läuft
    if (out.some((l) => l.cut) && !dirs.includes(cwd) && dirs.some((d) => inside(cwd, d))) out.push(await this.list(cwd, span));
    return out;
  }

  private async list(root: string, span: Span): Promise<Listing> {
    const old = this.lists.get(root), t0 = Date.now();
    // Später Gelesenes brächte nichts, wenn die gesuchte Zeit damals schon vorbei war
    if (old && (t0 < old.until || old.at > span.to)) return old;
    const names: Listing['names'] = new Map(), deep = this.whole(root) ? DEPTH : 0;
    let level = [root], count = 0, dirs = 0;
    for (let depth = 0; level.length && depth <= deep && count < MOST; depth++) {
      const next: string[] = [];
      for (const dir of level) {
        if (count >= MOST) break;
        if (++dirs % 100 === 0) await turn();
        let entries: fs.Dirent[] = [];
        try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { /* weg oder verschlossen */ }
        count += entries.length;
        for (const e of entries) {
          // Verknüpfungen führen hinaus oder im Kreis
          if (e.isDirectory()) { if (!SKIP.test(e.name)) next.push(path.join(dir, e.name)); }
          else if (isAssetFile(e.name)) { const k = fold(e.name), p = path.join(dir, e.name), l = names.get(k); if (l) l.push(p); else names.set(k, [p]); }
        }
      }
      level = next;
    }
    const now = Date.now(), fresh: Listing = { at: t0, until: now + Math.max(this.hold, 100 * (now - t0)), cut: count >= MOST, names };
    this.lists.set(root, fresh);
    return fresh;
  }

  /** Der Benutzerordner und alles darüber ist kein Projekt, das jemand durchsuchen will. Unter macOS fragte das System dabei auch nach dem Zugriff auf Dokumente, Bilder und Downloads */
  private whole(dir: string): boolean { return !inside(this.home, dir) && path.parse(dir).root !== dir; }
}
