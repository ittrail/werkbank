/** Die zwei Dateien, an denen alles hängt, was ein Mensch angelegt hat: werkbank.json und remote.json. Ein Zwischenspeicher braucht das hier nicht. */
import fs from 'node:fs';
import path from 'node:path';
import { msg, type Msg } from '../shared/i18n';
import type { Trouble } from '../shared/types';
import { PeerError } from '../remote/wire';

/** Eine Änderung gilt, steht aber noch nicht auf der Platte. value = was der Aufruf sonst geliefert hätte */
export class Unsaved extends PeerError { constructor(why: Msg, readonly value?: unknown) { super(why); } }

/** Eine Datei ist da und lässt sich beim Start nicht lesen. passing = Ein späterer Versuch kann helfen: Wer das Programm beaufsichtigt, soll es dann wieder starten. */
export class Unreadable extends PeerError {
  readonly passing: boolean;
  constructor(readonly file: string, readonly code: string, why: string) { super(msg('main.unreadable', { file, why })); this.passing = PASSING.has(code); }
}
/** Festgehalten, zu viel offen, oder das Netzlaufwerk ist gerade nicht da. Unter Windows sieht eine Sperre durch den Virenschutz aus wie fehlende Rechte; woanders fehlen sie dann wirklich */
const PASSING = new Set(['EBUSY', 'EMFILE', 'ENFILE', 'EAGAIN', 'EIO', 'ESTALE', 'ETIMEDOUT', 'ENOMEM', ...(process.platform === 'win32' ? ['EPERM', 'EACCES', 'UNKNOWN'] : [])]);
/** Ein Virenscanner oder eine Sicherung hält die Datei fest, meist nur kurz */
const HELD = new Set(['EBUSY', 'EPERM', 'EACCES', 'EMFILE', 'ENFILE']), FULL = new Set(['ENOSPC', 'EDQUOT']);
/** So oft darf das Speichern im Hintergrund hintereinander scheitern, bevor der Mensch es erfährt */
const PATIENCE = 5;
const codeOf = (e: unknown): string => String((e as NodeJS.ErrnoException)?.code ?? '');
const pause = (ms: number): void => { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); };
const isMap = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x);

export class JsonFile<T extends object> {
  readonly data: T;
  readonly isNew: boolean;
  /** Beim Start war die Datei beschädigt: von diesen Feldern fehlt etwas */
  readonly lost = new Set<keyof T>();
  /** Name, unter dem das Original dann daneben liegt */
  readonly copy: string = '';
  /** Änderungen stehen nur im Speicher */
  trouble?: Trouble;
  /** trouble hat sich geändert. told = wer die Änderung gemacht hat, weiß es schon */
  onTrouble?: (told: boolean) => void;
  private aside = '';
  private dirty = false;
  private timer?: NodeJS.Timeout;
  private due = 0;
  /** Fehlgeschlagene Versuche seit dem letzten geglückten */
  private failed = 0;
  private closed = false;
  private telling?: NodeJS.Immediate;
  private told = false;
  /** Was onTrouble zuletzt erfahren hat */
  private known = false;

  /** tidy räumt den gelesenen Inhalt auf und nennt die Felder, von denen dabei etwas verloren ging */
  constructor(readonly file: string, empty: T, tidy: (data: T) => (keyof T)[] = () => []) {
    this.data = structuredClone(empty);
    const text = read(file);
    this.isNew = text === undefined;
    if (text === undefined) return;
    let found: unknown, whole = true;
    try { found = JSON.parse(text); } catch { /* unten */ }
    if (!isMap(found)) { whole = false; const r = rescue(text); found = r.found; for (const k of [...r.torn, ...Object.keys(empty).filter((k) => !(k in r.found))]) this.lost.add(k as keyof T); }
    for (const [k, v] of Object.entries(found as object)) {
      const want = (empty as Record<string, unknown>)[k];
      if (want === undefined || want === null || (typeof v === typeof want && v !== null && Array.isArray(v) === Array.isArray(want))) (this.data as Record<string, unknown>)[k] = v;
      else if (v !== null) { whole = false; this.lost.add(k as keyof T); }
    }
    for (const k of tidy(this.data)) { whole = false; this.lost.add(k); }
    if (whole) return;
    this.copy = path.basename(this.aside = `${file}.defekt-${Date.now()}`);
    this.save(0);
  }

  /** Wirft nie und gibt nicht auf: Was jetzt nicht geht, geht vielleicht in einer halben Minute. ms = so lange darf es warten; was niemand noch einmal eingeben könnte, geht mit 0 sofort auf die Platte. */
  save(ms = 400): void {
    this.dirty = true;
    const at = Date.now() + ms;
    if (this.timer && this.due <= at) return;
    clearTimeout(this.timer);
    this.due = at;
    if (ms) this.timer = setTimeout(() => this.write(0), ms); else this.write(0);
  }
  /** Für Änderungen eines Menschen: schreibt, was noch aussteht, und wirft Unsaved, wenn das nicht geht. Nachgeholt wird es trotzdem. */
  keep<V>(value?: V): V {
    // Drei kurze Pausen, statt jemanden wegen eines Virenscanners zu erschrecken
    const e = this.dirty ? this.write(3, true) : undefined;
    if (e !== undefined) throw new Unsaved(this.trouble!.text, value);
    return value as V;
  }
  /** Beim Beenden: danach gibt es kein Später mehr. undefined = alles steht auf der Platte */
  close(): unknown { this.closed = true; return this.dirty ? this.write(10, true) : undefined; }

  private write(again: number, told = false): unknown {
    clearTimeout(this.timer);
    this.timer = undefined;
    for (;; again--) try {
      this.put();
      this.dirty = false; this.failed = 0;
      if (this.trouble) { this.trouble = undefined; this.tell(false); }
      return undefined;
    } catch (e) {
      const code = codeOf(e), held = HELD.has(code);
      if (held && again > 0) { pause(100); continue; }
      this.failed++;
      if (!this.trouble && (told || !held || this.failed >= PATIENCE)) {
        console.error(`${path.basename(this.file)} lässt sich nicht speichern`, e);
        this.trouble = { file: path.basename(this.file) as Trouble['file'], kind: 'unsaved', text: FULL.has(code) ? msg('main.diskFull') : msg('main.notSaved', { why: code || String(e) }), at: Date.now() };
      }
      if (this.trouble) this.tell(told);
      if (!this.closed) this.save(Math.min(30_000, 200 * 2 ** this.failed));
      return e;
    }
  }
  /** Erst nach dem laufenden Aufruf: Dann steht fest, ob jemand den Fehler schon als Antwort bekommen hat, und ein Schluckauf dazwischen bleibt still */
  private tell(told: boolean): void {
    this.told ||= told;
    if (this.closed) return;
    this.telling ??= setImmediate(() => {
      const knows = this.told;
      this.telling = undefined; this.told = false;
      if (this.closed || this.known === !!this.trouble) return;
      this.known = !this.known; this.onTrouble?.(knows);
    });
  }
  private put(): void {
    const tmp = this.file + '.tmp';
    try {
      const fd = fs.openSync(tmp, 'w');
      // Ohne fsync kann nach einem Stromausfall die neue Datei schon da sein und ihr Inhalt noch nicht
      try { fs.writeFileSync(fd, JSON.stringify(this.data, null, 1)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      // Umbenannt statt kopiert: Das geht auch, wenn kein Platz mehr ist, und überschreibt das beschädigte Original nie
      if (this.aside) { try { fs.renameSync(this.file, this.aside); } catch (e) { if (codeOf(e) !== 'ENOENT') throw e; } this.aside = ''; }
      fs.renameSync(tmp, this.file);
    } catch (e) { try { fs.rmSync(tmp, { force: true }); } catch { /* der nächste Versuch überschreibt sie */ } throw e; }
  }
}

/** undefined = gibt es nicht. Eine Datei, die da ist und sich nicht lesen lässt, hält den Start auf: Sie ist wohl ganz, und mit leerem Bestand weiterzumachen schriebe darüber. */
function read(file: string): string | undefined {
  for (let again = 10; ; again--) try { return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''); } catch (e) {
    const code = codeOf(e);
    if (code === 'ENOENT') return undefined;
    if (!(HELD.has(code) || PASSING.has(code)) || !again) throw new Unreadable(file, code, code || String(e));
    pause(100);
  }
}

/** Was in einer Klammer steht, an ihren Kommas geteilt. Fehlt das Ende, reicht das letzte Stück bis dorthin. */
function parts(text: string): string[] {
  const out: string[] = [];
  let depth = 0, from = 0;
  for (const m of text.matchAll(/"[^"\\]*(?:\\[^][^"\\]*)*"?|[[\]{},]/g)) {
    if (/[[{]/.test(m[0][0])) { if (!depth++) from = m.index + 1; } else if (/[\]}]/.test(m[0][0])) { if (depth && !--depth) { out.push(text.slice(from, m.index)); return out; } } else if (m[0] === ',' && depth === 1) { out.push(text.slice(from, m.index)); from = m.index + 1; }
  }
  if (depth) out.push(text.slice(from));
  return out;
}
/** Liest aus einer beschädigten Datei, was noch ganz ist: jedes Feld und aus einem angerissenen Feld jeden ganzen Eintrag. torn = angerissene Felder */
function rescue(text: string): { found: Record<string, unknown>; torn: string[] } {
  const found: Record<string, unknown> = {}, torn: string[] = [];
  for (const part of parts(text)) try { Object.assign(found, JSON.parse(`{${part}}`)); } catch {
    const m = /^\s*"([^"\\]+)"\s*:\s*([[{])/.exec(part);
    if (!m) continue;
    const list = m[2] === '[', whole = parts(part.slice(m[0].length - 1)).flatMap((x) => { try { return [JSON.parse(list ? x : `{${x}}`)]; } catch { return []; } });
    found[m[1]] = list ? whole : Object.assign({}, ...whole); torn.push(m[1]);
  }
  return { found, torn };
}
