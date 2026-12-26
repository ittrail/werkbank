/**
 * Hintergrund-Thread: sucht in Claudes Antworten. Der gefaltete Text aller Antworten steht in einer Datei, eine Zeile je Antwort, und jede Frage liest sie durch, das Neueste zuerst.
 * Welche Verläufe es gibt, sagt der Kern. Gelesen wird nur, was dazukam. Den Ausschnitt eines Treffers holt er aus dem Verlauf selbst: Ist der weg, gibt es auch den Treffer nicht. Siehe docs/SUCHE.md.
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import path from 'node:path';
import type { AnswerHit } from '../shared/types';
import { excerpt, EXACT, fold, MOST, PER_SESSION, rank, wordsOf } from '../shared/suche';
import { entryOf } from './entry';
import { promptText } from './history';
import { replaceFile } from './schreiben';

export interface Transcript { id: string; file: string; size: number }
export type ToAnswers = { type: 'files'; files: Transcript[] } | { type: 'ask'; n: number; who: string; q: string; allow: string[] } | { type: 'end' };
export type FromAnswers = { type: 'hits'; n: number; hits: AnswerHit[] } | { type: 'progress'; done: number } | { type: 'saved' };

/** Ein Verlauf im Index. prompts = wo im Verlauf die Nachrichten des Menschen beginnen, bytes = so viel gehört ihm in der Textdatei */
interface Source { n: number; file: string; pos: number; prompts: number[]; bytes: number }
/** Ein Stück der Textdatei: Anfang, Länge und der Zeitpunkt der jüngsten Antwort darin */
type Segment = [from: number, size: number, newest: number];
interface Disk { version: number; next: number; /** So viel der Textdatei gilt */ bytes: number; /** … und so viel davon gehört zu Verläufen, die es nicht mehr gibt */ dead: number; files: Record<string, Source>; segments: Segment[] }
interface Found { id: string; at: number; pos: number; len: number; exact: boolean }

const VERSION = 1, CHUNK = 8 * 1024 * 1024, LONGEST = 40_000_000, BREATH = 64 * 1024 * 1024, SEGMENT = 256 * 1024;
/** Weiter als so viel hinter der Antwort beginnt der Abschnitt nie, den die Oberfläche dazu liest: history() liest ein Stück mehr als das rückwärts und findet sie damit sicher */
const REACH = 20 * 1024 * 1024;
const START = Buffer.from('{"parentUuid"'), USER = Buffer.from('"type":"user"'), RESULT = Buffer.from('"tool_use_id"'), ANSWER = Buffer.from('"type":"assistant"'), TEXT = Buffer.from('"type":"text"'), QUEUED = Buffer.from('"queued_command"');
const pause = (ms = 0) => new Promise<void>((r) => { setTimeout(r, ms); }), turn = () => new Promise<void>((r) => { setImmediate(r); });

/** Was in einer Zeile des Verlaufs von Claude an den Menschen geht. Meldungen wie „Limit erreicht“ schreibt Claude Code selbst unter Claudes Namen */
function answerText(j: any): string {
  if (j.isApiErrorMessage || !Array.isArray(j.message?.content)) return '';
  return j.message.content.flatMap((b: any) => (b?.type === 'text' && typeof b.text === 'string' ? [b.text] : [])).join('\n').trim();
}

export class Answers {
  private disk: Disk = blank();
  /** Nummer in der Textdatei → Sitzung */
  private names = new Map<number, string>();
  private fd = -1;
  private since = 0;
  private dirty = false;
  private buf = Buffer.alloc(0);
  /** Je vollem Stück, was darin vorkommen kann. Steht nur im Speicher, 32 KB je Stück, und ist nach dem Start gleich wieder ausgerechnet */
  private marks = new WeakMap<Segment, Uint8Array>();

  constructor(private dir: string) {
    fs.mkdirSync(dir, { recursive: true });
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Disk;
      if (d.version === VERSION && fs.statSync(this.texts).size >= d.bytes) this.disk = d;
    } catch { /* erster Start, oder etwas fehlt: von vorn */ }
    for (const [id, s] of Object.entries(this.disk.files)) if (!fs.existsSync(s.file)) this.drop(id);
    // Aufräumen heißt neu lesen: Das dauert im Hintergrund eine Minute und kommt alle paar Wochen vor
    if (this.disk.dead > 8 * 1024 * 1024 && this.disk.dead > this.disk.bytes / 3) this.disk = blank();
    if (!this.disk.bytes) fs.rmSync(this.file, { force: true }); // sonst passte er nach einem Absturz vielleicht der Länge nach zu einem neuen Text
    this.fd = fs.openSync(this.texts, this.disk.bytes ? 'r+' : 'w+');
    // Was nach einem Absturz hinter dem letzten Stand steht, wird noch einmal gelesen
    fs.ftruncateSync(this.fd, this.disk.bytes);
    for (const [id, s] of Object.entries(this.disk.files)) this.names.set(s.n, id);
  }
  private get file(): string { return path.join(this.dir, 'antworten.json'); }
  private get texts(): string { return path.join(this.dir, 'antworten.txt'); }
  get size(): number { return this.disk.bytes; }

  private drop(id: string): void {
    const s = this.disk.files[id];
    this.disk.dead += s.bytes; this.names.delete(s.n); delete this.disk.files[id]; this.dirty = true;
  }

  private load([from, size]: Segment): Buffer {
    if (this.buf.length < size) this.buf = Buffer.allocUnsafe(size + SEGMENT);
    return this.buf.subarray(0, fs.readSync(this.fd, this.buf, 0, size, from));
  }
  /** Merkt sich für alle vollen Stücke, was darin steht. Ohne das geht jede Frage auch, nur langsamer */
  async mark(): Promise<void> {
    for (const s of [...this.disk.segments]) if (s[1] >= SEGMENT && !this.marks.has(s)) { this.marks.set(s, marksOf(this.load(s))); await turn(); if (this.fd < 0) return; }
  }

  /** Liest, was in diesen Verläufen neu ist, die jüngsten zuerst. told erfährt bei viel Arbeit, wie weit es ist */
  async run(files: readonly Transcript[], told: (done: number) => void = () => {}): Promise<void> {
    const at = (x: Transcript): number => { const s = this.disk.files[x.id]; return s?.file === x.file && s.pos <= x.size ? s.pos : 0; };
    const todo = files.filter((x) => at(x) !== x.size || !this.disk.files[x.id]).map((x) => ({ ...x, mtime: mtimeOf(x.file) })).sort((a, b) => b.mtime - a.mtime);
    const total = todo.reduce((n, x) => n + x.size - at(x), 0) || 1, big = total > 50_000_000;
    let done = 0, last = 0;
    if (big) told(0);
    for (const x of todo) {
      const before = done + x.size - at(x), from = done - at(x);
      try { await this.read(x, (pos) => { if (big && Date.now() - last > 1000) { last = Date.now(); told(Math.min(0.999, (from + pos) / total)); } }); } catch { /* gesperrt oder weg: nächster Lauf */ }
      done = before;
    }
    await this.mark();
    told(1);
  }

  private async read(x: Transcript, step: (pos: number) => void): Promise<void> {
    const was = this.disk.files[x.id];
    if (was && (was.file !== x.file || was.pos > x.size)) this.drop(x.id); // umgezogen oder neu geschrieben
    const fd = fs.openSync(x.file, 'r');
    let s = this.disk.files[x.id];
    if (!s) { s = this.disk.files[x.id] = { n: this.disk.next++, file: x.file, pos: 0, prompts: [], bytes: 0 }; this.names.set(s.n, x.id); this.dirty = true; }
    let pos = s.pos, rest: Buffer | null = null, skipping = false;
    try {
      while (pos < x.size) {
        const chunk = Buffer.allocUnsafe(Math.min(CHUNK, x.size - pos)), n = fs.readSync(fd, chunk, 0, chunk.length, pos);
        if (!n) break;
        const got = chunk.subarray(0, n), buf: Buffer = rest ? Buffer.concat([rest, got]) : got, base = pos - (rest?.length ?? 0), lines: string[] = [], prompts: number[] = [];
        let i = 0, newest = 0;
        rest = null; pos += n;
        if (skipping) { const e = buf.indexOf(10); if (e < 0) continue; i = e + 1; skipping = false; }
        for (let e = buf.indexOf(10, i); e >= 0; i = e + 1, e = buf.indexOf(10, i)) {
          const line = buf.subarray(i, e), j = look(line);
          if (!j) continue;
          if (j.type === 'user') { if (promptText(j)) prompts.push(base + i); continue; }
          const text = fold(answerText(j)), at = Date.parse(j.timestamp ?? '') || 0;
          if (!text) continue;
          lines.push(`${s.n.toString(36)} ${at.toString(36)} ${(base + i).toString(36)} ${line.length.toString(36)}\t${text}\n`); newest = Math.max(newest, at);
        }
        if (lines.length) this.add(s, lines.join(''), newest);
        s.prompts.push(...prompts); s.pos = base + i; this.dirty = true;
        const left = buf.subarray(i);
        // Riesige Zeilen, die niemanden angehen, gar nicht erst sammeln
        if (left.length > LONGEST || (left.length > START.length && !left.subarray(0, START.length).equals(START))) skipping = pos < x.size; else if (left.length) rest = Buffer.from(left);
        step(pos);
        if ((this.since += n) >= BREATH) { this.since = 0; await pause(1); } else await turn(); // dazwischen kommen Fragen dran
      }
    } finally { fs.closeSync(fd); }
  }
  private add(s: Source, text: string, newest: number): void {
    const b = Buffer.from(text), last = this.disk.segments.at(-1);
    fs.writeSync(this.fd, b, 0, b.length, this.disk.bytes);
    if (last && last[1] < SEGMENT) { last[1] += b.length; last[2] = Math.max(last[2], newest); } else this.disk.segments.push([this.disk.bytes, b.length, newest]);
    this.disk.bytes += b.length; s.bytes += b.length;
  }

  /** stale sagt, dass niemand mehr auf die Antwort wartet. allow = nur diese Sitzungen: Gekürzt wird erst danach, sonst fehlten Treffer, und Lücken verrieten fremde */
  async search(q: string, allow: ReadonlySet<string>, stale: () => boolean = () => false): Promise<AnswerHit[]> {
    const words = wordsOf(q), needles = words.map((w) => Buffer.from(w)), phrase = Buffer.from(fold(q)), bonus = words.length > 1 ? EXACT : 0;
    if (!words.length) return [];
    let best: Found[] = [], t0 = performance.now();
    for (const s of [...this.disk.segments].sort((a, b) => b[2] - a[2])) {
      // Ab hier ist alles älter als der letzte Platz. Dann kommt höchstens noch herein, was wörtlich dasteht, und irgendwann auch das nicht mehr
      const full = best.length >= MOST ? rank(best[MOST - 1]) : -Infinity, want = full > s[2] ? [phrase] : needles, marks = this.marks.get(s);
      if (full > s[2] + bonus) break;
      if (marks && !want.every((w) => may(marks, w))) continue;
      if (performance.now() - t0 > 8) { await turn(); if (stale() || this.fd < 0) return []; t0 = performance.now(); }
      const found = scan(this.load(s), want, phrase, (n) => { const id = this.names.get(n); return id !== undefined && allow.has(id) ? id : undefined; });
      if (found.length) best = top([...best, ...found]);
    }
    return best.slice(0, MOST).flatMap((f) => this.hit(f, q) ?? []);
  }

  private hit(f: Found, q: string): AnswerHit | undefined {
    const s = this.disk.files[f.id], b = Buffer.allocUnsafe(f.len);
    if (!s) return undefined;
    try {
      const fd = fs.openSync(s.file, 'r');
      try { fs.readSync(fd, b, 0, f.len, f.pos); } finally { fs.closeSync(fd); }
      const text = excerpt(answerText(JSON.parse(b.toString('utf8'))), q);
      return text === undefined ? undefined : { sessionId: f.id, text, at: f.at, before: this.before(s, f), ...(f.exact ? { exact: true as const } : {}) };
    } catch { return undefined; } // Verlauf gelöscht oder neu geschrieben
  }
  /** Bis wohin zu lesen ist, damit diese Antwort im Abschnitt steht: am liebsten bis zur nächsten Nachricht des Menschen, dann ist der Austausch ganz */
  private before(s: Source, f: Found): number {
    let lo = 0, hi = s.prompts.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (s.prompts[m] > f.pos) hi = m; else lo = m + 1; }
    const end = f.pos + f.len + 1, next = s.prompts[lo] ?? s.pos;
    return next - end > REACH ? end : Math.max(end, next);
  }

  /** Erst der Text, dann der Stand: Bricht es dazwischen ab, gilt der alte, und der nächste Lauf liest das Stück noch einmal */
  save(): void {
    if (!this.dirty) return;
    try { fs.fsyncSync(this.fd); replaceFile(this.file, JSON.stringify(this.disk)); this.dirty = false; } catch (e) { console.error('Suche:', e); }
  }
  close(): void { this.save(); if (this.fd >= 0) fs.closeSync(this.fd); this.fd = -1; }
}

const blank = (): Disk => ({ version: VERSION, next: 0, bytes: 0, dead: 0, files: {}, segments: [] });
const mtimeOf = (file: string): number => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

/** Die Zeile, wenn sie eine Antwort oder eine Nachricht des Menschen sein kann. Zerlegt wird nur, was danach aussieht: Das meiste sind Ergebnisse von Werkzeugen */
function look(line: Buffer): any {
  if (line.length > LONGEST || line.length < START.length || line.compare(START, 0, START.length, 0, START.length) !== 0) return undefined;
  const head = line.subarray(0, 700), user = head.includes(USER);
  if (user ? head.includes(RESULT) : !(line.includes(TEXT) && line.includes(ANSWER)) && !line.includes(QUEUED)) return undefined;
  try { return entryOf(JSON.parse(line.toString('utf8'))); } catch { return undefined; }
}

/** Ein Bit je Folge von vier Bytes, die in den Texten eines Stücks vorkommt. Ein seltenes Wort steht in den wenigsten Stücken, und die übrigen muss dann niemand lesen */
function marksOf(b: Buffer): Uint8Array {
  const m = new Uint8Array(1 << 15);
  let four = 0, n = -Infinity; // erst nach dem Tabulator beginnt der Text
  for (const c of b) {
    if (c === 10) n = -Infinity; else if (c === 9) n = 0;
    else { four = (four << 8) | c; if (++n >= 4) { const x = Math.imul(four, 0x9e3779b1) >>> 14; m[x >> 3] |= 1 << (x & 7); } }
  }
  return m;
}
function may(m: Uint8Array, w: Buffer): boolean {
  for (let i = 0; i + 4 <= w.length; i++) { const x = Math.imul(w.readInt32BE(i), 0x9e3779b1) >>> 14; if (!(m[x >> 3] & (1 << (x & 7)))) return false; }
  return true;
}

/** Die Antworten eines Stücks, in denen alle Wörter vorkommen. Gesprungen wird immer zum entferntesten nächsten Vorkommen: Ein seltenes Wort überspringt so alles dazwischen */
function scan(b: Buffer, words: readonly Buffer[], phrase: Buffer, session: (n: number) => string | undefined): Found[] {
  const out: Found[] = [], next = words.map(() => -1);
  const spaced = phrase.includes(32);
  let whole = -1;
  for (let i = 0; ;) {
    let far = 0;
    for (let k = 0; k < words.length; k++) {
      if (next[k] < i) { next[k] = b.indexOf(words[k], i); if (next[k] < 0) return out; }
      far = Math.max(far, next[k]);
    }
    const start = b.lastIndexOf(10, far) + 1, text = b.indexOf(9, start) + 1;
    if (next.some((x) => x < text)) { i = Math.max(i + 1, text); continue; } // in einer früheren Zeile oder in den Zahlen davor
    const end = b.indexOf(10, far);
    let p = start;
    const number = (): number => { let n = 0; for (let c = b[p++]; c > 32; c = b[p++]) n = n * 36 + (c > 96 ? c - 87 : c - 48); return n; }, id = session(number());
    if (id !== undefined) {
      if (whole < text) { whole = b.indexOf(phrase, text); if (whole < 0) whole = Infinity; }
      out.push({ id, at: number(), pos: number(), len: number(), exact: spaced && whole < end });
    }
    i = end + 1;
  }
}
/** Die besten zuerst, je Sitzung nur einige */
function top(all: Found[]): Found[] {
  const per = new Map<string, number>();
  return all.sort((a, b) => rank(b) - rank(a) || b.pos - a.pos).filter((f) => { const n = per.get(f.id) ?? 0; per.set(f.id, n + 1); return n < PER_SESSION; });
}

/* ---------------------------------------------------------------- Thread */

const w = workerData as { answersDir?: string } | null;
if (parentPort && w?.answersDir) {
  const port = parentPort, a = new Answers(w.answersDir), post = (m: FromAnswers): void => port.postMessage(m), waiting = new Map<string, Transcript>(), latest = new Map<string, number>();
  let busy = false, saved = Date.now(), over = false, soon: NodeJS.Timeout | undefined;
  const go = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      while (waiting.size && !over) {
        const files = [...waiting.values()];
        waiting.clear();
        await a.run(files, (done) => post({ type: 'progress', done }));
        if (Date.now() - saved > 60_000 || files.length > 20) { a.save(); saved = Date.now(); }
      }
    } finally { busy = false; }
  };
  setInterval(() => { if (!busy && !over) a.save(); }, 60_000);
  port.on('message', (m: ToAnswers) => {
    if (m.type === 'files') { for (const f of m.files) waiting.set(f.id, f); soon ??= setTimeout(() => { soon = undefined; void go(); }, 1000); } // der Index meldet in Häppchen
    else if (m.type === 'end') { over = true; a.close(); post({ type: 'saved' }); }
    else { latest.set(m.who, m.n); void a.search(m.q, new Set(m.allow), () => over || latest.get(m.who) !== m.n).then((hits) => post({ type: 'hits', n: m.n, hits }), (e) => { console.error('Suche:', e); post({ type: 'hits', n: m.n, hits: [] }); }); }
  });
}
