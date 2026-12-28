/**
 * Hintergrund-Thread: zählt Tokens. Liest „usage“ aus allen Verläufen unter ~/.claude/projects (nur lesend), auch aus denen der Agents, und hält Summen je Stunde, Sitzung und Modell.
 * Getrennt vom Index, damit keiner den anderen neu aufbaut. Die Summen bleiben, auch wenn Claude Code einen Verlauf löscht. Siehe docs/VERBRAUCH.md.
 * Nebenbei merkt er sich, welche Ergebnisdateien Agents geschrieben haben: Ihre Verläufe sind zusammen oft über 10 GB groß, und sonst liest sie niemand.
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { filePath, isAssetFile, isInternalFile } from '../shared/mining';
import type { Tokens } from '../shared/types';
import { replaceFile } from './schreiben';
import './antworten'; // ein zweiter Thread aus derselben Datei: Welcher es wird, sagt workerData

/** Eine Sitzung samt ihren Agents: Stunde seit 1970 (UTC) → Modell → Summe */
export interface Count { cwd: string; hours: Record<string, Record<string, Tokens>> }
export type FromCounter = { type: 'counts'; counts: Record<string, Count> } | { type: 'written'; files: Written } | { type: 'progress'; done: number } | { type: 'saved' };

/** Sitzung → Datei, die einer ihrer Agents geschrieben hat → wann zuletzt */
export type Written = Record<string, Record<string, number>>;

/** Eine Antwort, die noch wachsen kann: Claude schreibt sie in mehreren Zeilen, jede mit der bisherigen Zahl */
type Open = [id: string, hour: number, model: string, out: number, agents: number, input: number, read: number, write: number];
interface Disk {
  version: number;
  /** So viele Einträge der Kennungsdatei gelten. Was nach einem Absturz dahinter steht, gehört zu Antworten, die noch einmal gelesen werden */
  ids: number;
  files: Record<string, { at: number; open?: Open[] }>;
  sessions: Record<string, Count>;
  /** Fehlt bis 1.3: Was davor gelesen wurde, liest dafür niemand noch einmal */
  written?: Written;
}

const VERSION = 1, HOUR = 3_600_000, CHUNK = 8 * 1024 * 1024, LONGEST = 40_000_000, /** Nach so viel kurz Luft holen: Eine Pause je Datei kostet unter Windows 15 ms, bei zehntausend Dateien also Minuten */ BREATH = 64 * 1024 * 1024;
const USAGE = Buffer.from('"usage":{'), ANSWER = Buffer.from('"type":"assistant"');
const pause = (ms = 0) => new Promise<void>((r) => { setTimeout(r, ms); });
const whole = (n: unknown): number => (typeof n === 'number' && n > 0 && Number.isFinite(n) ? Math.round(n) : 0);

/** 53 Bit aus der Kennung einer Antwort (cyrb53). Bei einer Million Antworten verwechselt das in einem von zehntausend Fällen zwei davon */
function hash(s: string): number {
  let a = 0xdeadbeef, b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = Math.imul(a ^ c, 2654435761); b = Math.imul(b ^ c, 1597334677); }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return 4294967296 * (2097151 & b) + (a >>> 0);
}

export class Counter {
  private disk: Disk = { version: VERSION, ids: 0, files: {}, sessions: {} };
  /** Kennungen aller gezählten Antworten: die von der Platte sortiert, denn eine Million sind so 8 MB statt 50, und was seither dazukam */
  private old?: Float64Array<ArrayBuffer>;
  private more = new Set<number>();
  /** Gezählt, aber noch nicht auf der Platte */
  private fresh: number[] = [];
  private changed = new Set<string>();
  private wrote = new Set<string>();
  private since = 0;
  private dirty = false;

  constructor(private root: string, private dir: string, private post: (m: FromCounter) => void, private home = os.homedir()) {
    try {
      const d = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Disk;
      if (d.version === VERSION) this.disk = d;
    } catch { /* erster Start, oder die Datei ist nicht zu lesen: von vorn */ }
    try {
      const have = Math.floor(fs.statSync(this.idFile).size / 8);
      if (have > this.disk.ids) fs.truncateSync(this.idFile, this.disk.ids * 8);
      else this.disk.ids = have;
    } catch { this.disk.ids = 0; }
    for (const id in this.disk.sessions) this.changed.add(id);
    for (const id in this.disk.written) this.wrote.add(id);
  }

  private get file(): string { return path.join(this.dir, 'verbrauch.json'); }
  private get idFile(): string { return path.join(this.dir, 'verbrauch-ids.bin'); }
  get counts(): Record<string, Count> { return this.disk.sessions; }

  /** Alle Verläufe, relativ zur Wurzel: <Ordner>/<Sitzung>.jsonl und <Ordner>/<Sitzung>/subagents/**.jsonl */
  list(): string[] {
    const out: string[] = [], look = (rel: string): fs.Dirent[] => { try { return fs.readdirSync(path.join(this.root, rel), { withFileTypes: true }); } catch { return []; } };
    const walk = (rel: string): void => { for (const e of look(rel)) if (e.isDirectory()) walk(`${rel}/${e.name}`); else if (e.name.endsWith('.jsonl')) out.push(`${rel}/${e.name}`); };
    for (const d of look('')) if (d.isDirectory()) for (const e of look(d.name)) if (e.isDirectory()) walk(`${d.name}/${e.name}/subagents`); else if (e.name.endsWith('.jsonl')) out.push(`${d.name}/${e.name}`);
    return out;
  }

  /** Liest, was in diesen Verläufen neu ist, die jüngsten zuerst: Heute steht nach Sekunden da, das ganze Jahr nach Minuten. */
  async run(files: string[]): Promise<void> {
    const todo: { rel: string; size: number; at: number }[] = [];
    for (const rel of files) {
      try { const st = fs.statSync(path.join(this.root, rel)); if (st.size !== (this.disk.files[rel]?.at ?? 0)) todo.push({ rel, size: st.size, at: st.mtimeMs }); } catch { /* gerade gelöscht */ }
    }
    todo.sort((a, b) => b.at - a.at);
    const total = todo.reduce((n, x) => n + Math.max(0, x.size - (this.disk.files[x.rel]?.at ?? 0)), 0) || 1, big = total > 50_000_000;
    let done = 0, told = Date.now();
    this.flush();
    if (big) this.post({ type: 'progress', done: 0 });
    for (const x of todo) {
      const from = this.disk.files[x.rel]?.at ?? 0;
      try { await this.read(x.rel, x.size, x.at); } catch { /* gesperrt oder weg: nächster Lauf */ }
      done += Math.max(0, x.size - from);
      if (Date.now() - told > 2000) { told = Date.now(); this.flush(); if (big) this.post({ type: 'progress', done: Math.min(0.999, done / total) }); }
    }
    if (this.more.size > 20_000) this.pack();
    this.flush();
    this.post({ type: 'progress', done: 1 });
  }

  /** files = alle Verläufe, die es gibt. Anders als die Summen gelten Dateien nur, solange auch die Sitzung noch da ist */
  forget(files: string[]): void {
    const there = new Set(files.map((f) => f.split('/')[1].replace(/\.jsonl$/, '')));
    for (const id in this.disk.written) if (!there.has(id)) { delete this.disk.written[id]; this.wrote.delete(id); this.dirty = true; }
  }

  private flush(): void {
    if (this.wrote.size) { this.post({ type: 'written', files: Object.fromEntries([...this.wrote].map((id) => [id, this.disk.written![id]])) }); this.wrote.clear(); }
    if (!this.changed.size) return;
    this.post({ type: 'counts', counts: Object.fromEntries([...this.changed].map((id) => [id, this.disk.sessions[id]])) });
    this.changed.clear();
  }

  private pack(): void {
    const old = this.old ?? new Float64Array(), all = new Float64Array(old.length + this.more.size);
    all.set(old); let i = old.length; for (const h of this.more) all[i++] = h;
    this.old = all.sort(); this.more.clear();
  }
  /** Lässt sich die Datei gerade nicht lesen, wirft das, und der Verlauf wartet auf den nächsten Lauf: Ohne sie zählte alles doppelt */
  private load(): void {
    if (this.old) return;
    let b = Buffer.alloc(0);
    try { b = fs.readFileSync(this.idFile); } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e; }
    this.old = Float64Array.from({ length: Math.floor(b.length / 8) }, (_, i) => b.readDoubleLE(i * 8)).sort();
  }
  /** Schon gezählt? Gefragt wird bei jeder Antwort: Eine fortgesetzte Sitzung bringt den alten Verlauf mit, und die Kopie kann beim ersten Lesen erst halb da sein */
  private known(h: number): boolean {
    if (this.more.has(h)) return true;
    const old = this.old!;
    let lo = 0, hi = old.length - 1;
    while (lo <= hi) { const m = (lo + hi) >> 1, x = old[m]; if (x === h) return true; if (x < h) lo = m + 1; else hi = m - 1; }
    return false;
  }

  private async read(rel: string, size: number, mtime: number): Promise<void> {
    this.load();
    const f = this.disk.files[rel] ??= { at: 0 };
    if (size < f.at) { f.at = 0; delete f.open; } // neu geschrieben: Was schon gezählt ist, erkennt known()
    const open = new Map((f.open ?? []).map((o) => [o[0], o]));
    const [, name] = rel.split('/'), id = name.replace(/\.jsonl$/, ''), agent = rel.split('/').length > 2;
    const fd = fs.openSync(path.join(this.root, rel), 'r');
    let pos = f.at, rest: Buffer | null = null, skipping = false;
    try {
      while (pos < size) {
        const chunk = Buffer.allocUnsafe(Math.min(CHUNK, size - pos)), n = fs.readSync(fd, chunk, 0, chunk.length, pos);
        if (!n) break;
        const got = chunk.subarray(0, n), buf: Buffer = rest ? Buffer.concat([rest, got]) : got, base = pos - (rest?.length ?? 0);
        let i = 0;
        rest = null; pos += n;
        if (skipping) { const e = buf.indexOf(10); if (e < 0) continue; i = e + 1; skipping = false; }
        // Von Fund zu Fund statt von Zeile zu Zeile: Das meiste sind Ergebnisse von Werkzeugen
        const end = buf.lastIndexOf(10) + 1;
        while (i < end) {
          const hit = buf.indexOf(USAGE, i);
          if (hit < 0 || hit >= end) break;
          const start = buf.lastIndexOf(10, hit) + 1, stop = buf.indexOf(10, hit);
          this.line(buf.subarray(Math.max(i, start), stop), id, agent, open);
          i = stop + 1;
        }
        i = Math.max(i, end);
        // Auch mittendrin kann gespeichert werden. Am Ende kann nur ein Verlauf in einer Antwort stehen, an dem noch jemand schreibt
        f.at = base + i; this.dirty = true;
        if (open.size && (pos < size || Date.now() - mtime < 48 * HOUR)) f.open = [...open.values()].slice(-5); else delete f.open;
        const left = buf.subarray(i);
        if (left.length > LONGEST) skipping = true; else if (left.length) rest = Buffer.from(left);
        if ((this.since += n) >= BREATH) { this.since = 0; await pause(1); }
      }
    } finally { fs.closeSync(fd); }
  }

  private line(line: Buffer, id: string, agent: boolean, open: Map<string, Open>): void {
    if (line.length > LONGEST || !line.includes(ANSWER)) return;
    let j: any;
    try { j = JSON.parse(line.toString('utf8')); } catch { return; }
    if (j?.type === 'assistant' && (agent || j.isSidechain === true) && Array.isArray(j.message?.content)) this.files(j.message.content, id, Date.parse(j.timestamp) || 0);
    const m = j?.message, u = m?.usage, at = Date.parse(j?.timestamp ?? '');
    if (j?.type !== 'assistant' || !u || typeof u !== 'object' || !(at > 0)) return;
    const out = whole(u.output_tokens), key = typeof m.id === 'string' ? m.id : '', model = typeof m.model === 'string' ? m.model.slice(0, 100) : '';
    const now: Open = [key, Math.floor(at / HOUR), model, out, agent || j.isSidechain === true ? out : 0, whole(u.input_tokens), whole(u.cache_read_input_tokens), whole(u.cache_creation_input_tokens)];
    if (!now.slice(3).some(Boolean)) return;
    const c = this.disk.sessions[id] ??= { cwd: '', hours: {} }, was = open.get(key);
    if (!c.cwd && typeof j.cwd === 'string') c.cwd = j.cwd;
    if (key && was) { if (out <= was[3]) return; add(c, was, -1); open.delete(key); }
    else if (key) { const h = hash(key); if (this.known(h)) return; this.more.add(h); this.fresh.push(h); }
    add(c, now, 1);
    if (key) { open.set(key, now); if (open.size > 200) open.delete(open.keys().next().value!); }
    this.changed.add(id);
  }

  private files(content: any[], id: string, at: number): void {
    for (const b of content) {
      const named = b?.type === 'tool_use' && /^(Write|Edit)$/.test(b.name) ? b.input?.file_path : undefined, p = typeof named === 'string' ? filePath(named, this.home) : '';
      if (!isAssetFile(p) || isInternalFile(p)) continue;
      const all = (this.disk.written ??= {})[id] ??= {};
      if ((all[p] ?? -1) < at) { all[p] = at; this.wrote.add(id); }
    }
  }

  /** Erst die Kennungen, dann die Summen: Bricht es dazwischen ab, zählt beides nicht, und der nächste Lauf liest noch einmal. */
  save(): void {
    if (!this.dirty) return;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      const b = Buffer.allocUnsafe(this.fresh.length * 8);
      this.fresh.forEach((h, i) => b.writeDoubleLE(h, i * 8));
      if (this.disk.ids) fs.truncateSync(this.idFile, this.disk.ids * 8); else fs.rmSync(this.idFile, { force: true });
      const fd = fs.openSync(this.idFile, 'a');
      try { fs.writeFileSync(fd, b); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      const next: Disk = { ...this.disk, ids: this.disk.ids + this.fresh.length };
      replaceFile(this.file, JSON.stringify(next));
      this.disk.ids = next.ids; this.fresh = []; this.dirty = false;
    } catch (e) { console.error('Verbrauch:', e); }
  }
}

function add(c: Count, o: Open, sign: 1 | -1): void {
  const h = c.hours[o[1]] ??= {}, t = h[o[2]] ??= [0, 0, 0, 0, 0];
  for (let i = 0; i < 5; i++) t[i] += sign * o[i + 3 as 3 | 4 | 5 | 6 | 7];
  if (!t.some(Boolean)) { delete h[o[2]]; if (!Object.keys(h).length) delete c.hours[o[1]]; }
}

/* ---------------------------------------------------------------- Thread */

const w = workerData as { counterRoot?: string; dir: string } | null;
if (parentPort && w?.counterRoot) {
  const port = parentPort, root = w.counterRoot, c = new Counter(root, w.dir, (m) => port.postMessage(m));
  let busy = false, all = true, timer: NodeJS.Timeout | undefined, saved = 0, watcher: fs.FSWatcher | undefined;
  const some = new Set<string>();
  const go = async (): Promise<void> => {
    if (busy) return;
    busy = true;
    try {
      while (all || some.size) {
        const files = all ? c.list() : [...some];
        if (all) c.forget(files);
        all = false; some.clear();
        await c.run(files);
        // Die Datei hat ein paar MB: bei laufender Arbeit höchstens einmal in der Minute
        if (Date.now() - saved > 60_000) { c.save(); saved = Date.now(); }
      }
    } finally { busy = false; }
  };
  const soon = (): void => { timer ??= setTimeout(() => { timer = undefined; void go(); }, 2000); };
  /** Auf einem frischen Rechner legt erst die erste Sitzung den Ordner an. Ohne Benachrichtigung heißt es eben öfter nachsehen */
  const watch = (): void => {
    if (watcher) return;
    try {
      const w = watcher = fs.watch(root, { recursive: true }, (_e, name) => { if (name?.endsWith('.jsonl')) { some.add(name.replaceAll('\\', '/')); soon(); } });
      w.on('error', () => { w.close(); if (watcher === w) watcher = undefined; });
    } catch { /* gibt es noch nicht */ }
  };
  let last = Date.now();
  watch();
  setInterval(() => {
    const had = !!watcher;
    watch();
    if (Date.now() - last > (had ? 600_000 : 60_000)) { last = Date.now(); all = true; soon(); } else if (!busy && Date.now() - saved > 60_000) { c.save(); saved = Date.now(); }
  }, 30_000);
  port.on('message', (m) => { if (m === 'end') { c.save(); port.postMessage({ type: 'saved' }); } });
  void go();
}
