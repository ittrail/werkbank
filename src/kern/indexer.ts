/**
 * Hintergrund-Thread: liest die Verläufe unter ~/.claude/projects (nur lesend) und liefert
 *  - Kopfdaten je Sitzung (Ordner, Name, letzte Aktivität): schnell, aus Anfang und Ende der Datei
 *  - Funde je Sitzung (Dateien, Links, Sitebin-Seiten, eingefügte Bilder): blockweise, nur der neue Teil
 *  - Dateien, die eine Antwort nur beim Namen nennt: gesucht in den Ordnern des Projekts, siehe nachsehen.ts
 * Einzelne Verläufe sind mehrere GB groß, deshalb wird nie eine ganze Datei geladen.
 */
import { parentPort, workerData } from 'node:worker_threads';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { filePath, findNames, findPaths, findUrls, isAssetFile, isInternalFile, isLocalUrl, isNoiseUrl, isSitebinUrl } from '../shared/mining';
import { isTempDir } from '../shared/projects';
import { entryOf, type Entry } from './entry';
import { stopOf, type Stop } from './limitstopp';
import { Finder } from './nachsehen';

export interface Meta {
  id: string; file: string; size: number; mtime: number; cwd: string; entry: string;
  aiTitle: string; customTitle: string; lastTs: number; firstTs: number;
  /** Am Limit stehen geblieben; null = nicht. Fehlt bei Einträgen von früher */
  stop?: Stop | null;
}
export interface Finds {
  offset: number;
  files: Record<string, { at: number; wrote: boolean }>;
  urls: Record<string, { at: number; title: string; by: 'du' | 'claude' }>;
  sites: Record<string, { at: number; name: string; url: string; domains: string[]; isProtected: boolean; editUrl: string }>;
  images: { off: number; len: number; idx: number; at: number; type: string }[];
}
export type FromIndexer =
  | { type: 'metas'; metas: Meta[] }
  | { type: 'finds'; id: string; finds: Finds }
  | { type: 'secret'; editId: string; password: string; at: number }
  | { type: 'progress'; done: number }
  /** In welchen Ordnern liegen Dateien, die zum Projekt dieser Sitzung zählen? Der Kern antwortet mit ToIndexer */
  | { type: 'where'; id: string };
export type ToIndexer = 'run' | { type: 'dirs'; id: string; dirs: string[] };

const { root, cacheFile, step } = workerData as { root: string; cacheFile: string; /** Nur für Prüfungen: kürzer warten */ step?: number };
const post = (m: FromIndexer) => parentPort!.postMessage(m);
const VERSION = 6;

/** Genannt, aber noch nicht gefunden: voller Pfad oder Textstück aus findNames → wann zuletzt genannt, wann wieder nachzusehen ist */
type Open = Record<string, { at: number; next: number }>;
interface Cache {
  version: number; metas: Record<string, Meta>; skip: Record<string, 1>; finds: Record<string, Finds>; open: Record<string, Open>;
  /** Funde einer älteren Fassung: gelten, bis der Verlauf neu gelesen ist, damit Dateien und Links nach einer Aktualisierung nicht minutenlang fehlen, auch wenn dazwischen jemand neu startet */
  stale: Cache['finds'];
}
let cache: Cache = { version: VERSION, metas: {}, skip: {}, finds: {}, open: {}, stale: {} };
try {
  const c = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
  if (c.version === VERSION) cache = c;
  // Neu in 5: was der Mensch mitten in der Arbeit schickt. Neu in 6: Dateien, die nur beim Namen genannt sind
  else if (c.version === 4 || c.version === 5) cache = { ...c, version: VERSION, finds: {}, open: {}, stale: c.finds };
} catch { /* erster Start */ }

let saveTimer: NodeJS.Timeout | undefined;
function save(): void {
  // Nicht bei jedem Aufruf von vorn warten: Beim ersten Lauf kommen sie minutenlang dichter als alle drei Sekunden, und wer dann beendet, finge wieder von vorn an
  saveTimer ??= setTimeout(() => {
    saveTimer = undefined;
    // Ohne Zwischenspeicher dauert nur der nächste Start länger. Ein Fehler hier darf nicht den ganzen Thread beenden, etwa bei voller Platte
    try {
      fs.mkdirSync(path.dirname(cacheFile), { recursive: true });
      fs.writeFileSync(cacheFile + '.tmp', JSON.stringify(cache));
      fs.renameSync(cacheFile + '.tmp', cacheFile);
    } catch (e) { console.error('Index-Cache:', e); try { fs.rmSync(cacheFile + '.tmp', { force: true }); } catch { /* egal */ } }
  }, 3000);
}

const pause = (ms = 0) => new Promise<void>((r) => setTimeout(r, ms));

function read(fd: number, pos: number, len: number): Buffer {
  const b = Buffer.allocUnsafe(len);
  return b.subarray(0, fs.readSync(fd, b, 0, len, pos));
}
const unq = (s: string | undefined): string => { try { return s ? JSON.parse(`"${s}"`) : ''; } catch { return ''; } };
const lastMatch = (s: string, re: RegExp): string => { let v = ''; for (const m of s.matchAll(re)) v = m[1]; return unq(v); };

function readMeta(id: string, file: string, st: fs.Stats): Meta | null {
  const old = cache.metas[id];
  const fd = fs.openSync(file, 'r');
  try {
    let cwd = old?.cwd ?? '', entry = old?.entry ?? '', firstTs = old?.firstTs ?? 0;
    if (!cwd) {
      const head = read(fd, 0, Math.min(st.size, 262144)).toString('utf8');
      cwd = unq(/"cwd":"((?:[^"\\]|\\.)*)"/.exec(head)?.[1]);
      entry = /"entrypoint":"([^"]*)"/.exec(head)?.[1] ?? '';
      firstTs = Date.parse(/"timestamp":"([^"]+)"/.exec(head)?.[1] ?? '') || st.birthtimeMs;
    }
    if (!cwd || /^sdk/.test(entry) || isTempDir(cwd)) return null;
    let aiTitle = '', customTitle = '', lastTs = 0, stop: Meta['stop'];
    for (const len of [524288, 8388608]) {
      const tail = read(fd, Math.max(0, st.size - len), Math.min(st.size, len)).toString('utf8');
      aiTitle = lastMatch(tail, /"type":"ai-title","aiTitle":"((?:[^"\\]|\\.)*)"/g);
      customTitle = lastMatch(tail, /"type":"custom-title","customTitle":"((?:[^"\\]|\\.)*)"/g);
      for (const m of tail.matchAll(/\n\{"parentUuid"[^\n]*?"timestamp":"(\d{4}-[^"]+Z)"/g)) lastTs = Math.max(lastTs, Date.parse(m[1]) || 0);
      stop ??= stopOf(tail, len >= st.size);
      if ((aiTitle || customTitle) && lastTs || len >= st.size) break;
    }
    return {
      id, file, size: st.size, mtime: st.mtimeMs, cwd, entry, firstTs,
      aiTitle: aiTitle || old?.aiTitle || '', customTitle: customTitle || old?.customTitle || '', lastTs: lastTs || old?.lastTs || st.mtimeMs, stop: stop ?? null,
    };
  } finally { fs.closeSync(fd); }
}

async function scanMetas(): Promise<void> {
  let batch: Meta[] = [], n = 0;
  const flush = () => { if (batch.length) { post({ type: 'metas', metas: batch }); batch = []; } };
  const files: { id: string; file: string; st: fs.Stats }[] = [];
  for (const d of fs.readdirSync(root, { withFileTypes: true })) {
    if (!d.isDirectory() || /AppData-Local-Temp/i.test(d.name)) continue;
    let names: string[] = [];
    try { names = fs.readdirSync(path.join(root, d.name)); } catch { continue; }
    for (const f of names) {
      if (!f.endsWith('.jsonl')) continue;
      const id = f.slice(0, -6);
      if (cache.skip[id]) continue;
      const file = path.join(root, d.name, f);
      try { files.push({ id, file, st: fs.statSync(file) }); } catch { /* gerade gelöscht */ }
    }
    await pause();
  }
  files.sort((a, b) => b.st.mtimeMs - a.st.mtimeMs);
  for (const { id, file, st } of files) {
    const old = cache.metas[id];
    if (old && old.size === st.size && old.mtime === st.mtimeMs && (old.stop !== undefined || st.mtimeMs < Date.now() - 14 * 864e5)) { batch.push(old); continue; }
    try {
      const m = readMeta(id, file, st);
      if (m) { cache.metas[id] = m; batch.push(m); }
      else if (st.size > 4096) cache.skip[id] = 1;
    } catch { /* Datei gerade in Arbeit */ }
    if (++n % 25 === 0) { flush(); await pause(); }
  }
  flush();
  const seen = new Set(files.map((f) => f.id));
  for (const id of Object.keys(cache.metas)) if (!seen.has(id)) for (const x of [cache.metas, cache.finds, cache.open, cache.stale]) delete x[id];
  save();
}

/* ---------------------------------------------------------------- Funde */

const START = Buffer.from('{"parentUuid"');
const HTTP = Buffer.from('http'), IMG = Buffer.from('"type":"image"'), SITEBIN = Buffer.from('itebin');
/** Woran eine Zeile zu erkennen ist, die eine Datei nennen kann: Antworten und Dateiwerkzeuge */
const MENTIONS = [Buffer.from('"type":"text"'), Buffer.from('"file_path"')], HOME = os.homedir();
const pending = new Map<string, { name: string; input: any }>();

function mineLine(line: Buffer, off: number, f: Finds, open: Open): void {
  if (line.length > 40_000_000 || line.compare(START, 0, START.length, 0, START.length) !== 0) return;
  const hasImage = line.includes(IMG);
  if (!hasImage && !line.includes(HTTP) && !line.includes(SITEBIN) && !MENTIONS.some((x) => line.includes(x))) return;
  let j: Entry | undefined;
  try { j = entryOf(JSON.parse(line.toString('utf8'))); } catch { return; }
  if (!j) return;
  const at = Date.parse(j.timestamp ?? '') || 0;
  const content = j.message?.content;
  const text = (t: string, by: 'du' | 'claude') => {
    for (const u of findUrls(t)) {
      if (isLocalUrl(u.url) || isNoiseUrl(u.url)) continue;
      if (isSitebinUrl(u.url)) { addSite(f, new URL(u.url).hostname, { url: new URL(u.url).origin, at }); continue; }
      const old = f.urls[u.url];
      f.urls[u.url] = { at: Math.max(at, old?.at ?? 0), title: u.title || old?.title || '', by: old?.by ?? by };
    }
    if (by === 'du') return;
    const named = (name: string): void => { open[name] = { at: Math.max(at, open[name]?.at ?? 0), next: 0 }; };
    for (const p of findPaths(t, HOME)) if (!isInternalFile(p)) { f.files[p] = { at, wrote: f.files[p]?.wrote ?? false }; named(p); }
    for (const n of findNames(t, HOME)) named(n);
  };
  if (j.type === 'assistant' && Array.isArray(content)) {
    for (const b of content) {
      if (b.type === 'text') text(b.text, 'claude');
      else if (b.type === 'tool_use') {
        const named = b.input?.file_path, p = typeof named === 'string' ? filePath(named, HOME) : '';
        if (/^(Write|Edit)$/.test(b.name) && isAssetFile(p) && !isInternalFile(p)) f.files[p] = { at, wrote: true };
        if (/itebin__(create_site|update_site|get_site|add_domain)$/.test(b.name)) {
          pending.set(b.id, { name: b.name, input: b.input });
          const pw = viewPassword(b.input);
          if (b.input?.edit_id && pw !== undefined) post({ type: 'secret', editId: b.input.edit_id, password: pw, at });
        }
      }
    }
  } else if (j.type === 'user') {
    if (typeof content === 'string') { if (!content.startsWith('<')) text(content, 'du'); return; }
    if (!Array.isArray(content)) return;
    let idx = 0;
    for (const b of content) {
      if (b.type === 'text' && !b.text.startsWith('<')) text(b.text, 'du');
      else if (b.type === 'image') { if (b.source?.type === 'base64') f.images.push({ off, len: line.length, idx, at, type: b.source.media_type }); idx++; }
      else if (b.type === 'tool_result' && pending.has(b.tool_use_id)) siteResult(b, pending.get(b.tool_use_id)!, f, at);
    }
  }
}

function addSite(f: Finds, host: string, v: Partial<Finds['sites'][string]> & { url: string; at: number }): void {
  const old = f.sites[host];
  f.sites[host] = {
    name: v.name || old?.name || '', url: v.url, at: Math.max(v.at, old?.at ?? 0), domains: v.domains ?? old?.domains ?? [],
    isProtected: v.isProtected ?? old?.isProtected ?? false, editUrl: v.editUrl || old?.editUrl || '',
  };
}

/** Gesetztes View-Passwort eines Sitebin-Aufrufs; leer = wurde entfernt, undefined = nicht angegeben. */
function viewPassword(input: any): string | undefined {
  const v = input?.settings?.view_password ?? input?.view_password;
  return typeof v === 'string' ? v : undefined;
}

function siteResult(b: any, call: { input: any }, f: Finds, at: number): void {
  pending.delete(b.tool_use_id);
  const raw = Array.isArray(b.content) ? b.content.map((x: any) => x.text ?? '').join('') : String(b.content ?? '');
  let r: any;
  try { r = JSON.parse(raw); } catch { return; }
  if (!r?.view_url) return;
  let host = '';
  try { host = new URL(r.view_url).hostname; } catch { return; }
  const domains = (r.custom_domains ?? []).map((d: any) => (typeof d === 'string' ? d : d?.domain ?? d?.host ?? '')).filter(Boolean);
  addSite(f, host, { name: r.name, url: r.view_url, at, domains, isProtected: !!r.view_password_protected, editUrl: r.edit_url });
  const pw = viewPassword(call.input);
  if (pw !== undefined && r.edit_id) post({ type: 'secret', editId: r.edit_id, password: pw, at });
}

async function mine(m: Meta): Promise<void> {
  const f: Finds = cache.finds[m.id] ?? { offset: 0, files: {}, urls: {}, sites: {}, images: [] };
  if (f.offset > m.size) { f.offset = 0; f.images = []; }
  if (f.offset === m.size) return;
  const open = cache.open[m.id] ??= {};
  const fd = fs.openSync(m.file, 'r');
  const CHUNK = 8 * 1024 * 1024;
  let pos = f.offset, rest: Buffer | null = null, skipping = false;
  try {
    while (pos < m.size) {
      const chunk = read(fd, pos, Math.min(CHUNK, m.size - pos));
      if (!chunk.length) break;
      let buf: Buffer = chunk, base = pos;
      if (rest) { buf = Buffer.concat([rest, chunk]); base = pos - rest.length; rest = null; }
      let i = 0;
      if (skipping) {
        const e = buf.indexOf(10);
        if (e < 0) { pos += chunk.length; continue; }
        i = e + 1; skipping = false;
      }
      for (;;) {
        const e = buf.indexOf(10, i);
        if (e < 0) break;
        if (e - i > START.length) mineLine(buf.subarray(i, e), base + i, f, open);
        i = e + 1;
      }
      pos += chunk.length;
      f.offset = base + i;
      const left = buf.subarray(i);
      // Riesige Zeilen, die uns nicht interessieren (Anfrage-Protokolle), gar nicht erst sammeln
      if (left.length > START.length && left.compare(START, 0, START.length, 0, START.length) !== 0) { if (pos < m.size) skipping = true; }
      else if (left.length) rest = Buffer.from(left);
      await pause(1);
    }
  } finally { fs.closeSync(fd); }
  cache.finds[m.id] = f; delete cache.stale[m.id];
  if (!Object.keys(open).length) delete cache.open[m.id];
  post({ type: 'finds', id: m.id, finds: f });
}

/* ---------------------------------------------------------------- Nur beim Namen genannt */

/** So lange nach der Antwort darf eine Datei noch fertig werden. Wer länger braucht, wird wieder genannt */
const GRACE = 6 * 3_600_000, STEP = step ?? 20_000;
const finder = new Finder(HOME, step), asked = new Map<string, (dirs: string[]) => void>();
/** Welche Ordner zum Projekt gehören, weiß nur der Kern: Der Mensch kann welche dazunehmen und Sitzungen verschieben. [] = keine Antwort */
const dirsOf = (id: string): Promise<string[]> => new Promise((ok) => {
  const late = setTimeout(() => asked.get(id)?.([]), 30_000);
  asked.set(id, (dirs) => { clearTimeout(late); asked.delete(id); ok(dirs); });
  post({ type: 'where', id });
});

async function seek(m: Meta): Promise<void> {
  const open = cache.open[m.id], f = cache.finds[m.id], due = Object.entries(open ?? {}).filter(([, x]) => x.next <= Date.now());
  if (!f) delete cache.open[m.id]; // nicht zu Ende gelesen: Beim nächsten Mal stehen die Namen wieder da
  if (!due.length || !f) return;
  const dirs = await dirsOf(m.id);
  let news = false;
  for (const [name, x] of due) {
    const files = await finder.find(name, { from: m.firstTs, to: Math.max(m.lastTs, x.at) + GRACE }, m.cwd, dirs), age = Date.now() - x.at;
    for (const p of files) {
      const key = [p, p.normalize('NFC'), p.normalize('NFD')].find((k) => f.files[k]) ?? p, old = f.files[key];
      if (!old || old.at < x.at) { f.files[key] = { at: x.at, wrote: old?.wrote ?? false }; news = true; }
    }
    if (files.length || dirs.length && age > GRACE) delete open[name];
    // Immer seltener und am Ende noch einmal; auf ganze Schritte gerundet, damit viele Namen einen Durchgang teilen
    else x.next = Math.ceil((Date.now() + Math.max(STEP, Math.min(age, GRACE - age))) / STEP) * STEP;
  }
  if (!Object.keys(open).length) delete cache.open[m.id];
  if (news) post({ type: 'finds', id: m.id, finds: f });
  save();
}

let soon: NodeJS.Timeout | undefined;
async function seekAll(): Promise<void> {
  for (const id of Object.keys(cache.open)) { const m = cache.metas[id]; if (m) await seek(m); else delete cache.open[id]; }
  finder.tidy();
  let next = Infinity;
  for (const o of Object.values(cache.open)) for (const x of Object.values(o)) next = Math.min(next, x.next);
  clearTimeout(soon);
  if (next < Infinity) soon = setTimeout(() => void run(false), Math.max(1000, next - Date.now()));
}

/** Alles nachziehen: erst Kopfdaten (Baum ist sofort da), dann Funde, neueste Sitzungen zuerst. */
let running = false, again = false;
/** read = false: nur nach Namen sehen, die noch offen sind. Das tut ein laufender Durchgang am Ende ohnehin */
async function run(read = true): Promise<void> {
  if (running) { again ||= read; return; }
  running = true;
  try {
    let done = 0, big = false;
    while (read || again) {
      read = again = false;
      await scanMetas();
      const list = Object.values(cache.metas).filter((m) => (cache.finds[m.id]?.offset ?? 0) !== m.size).sort((a, b) => b.lastTs - a.lastTs);
      const total = done + list.reduce((n, m) => n + m.size - (cache.finds[m.id]?.offset ?? 0), 0) || 1, since = Date.now(); let left = list.length;
      if (!big && total - done > 50_000_000) { big = true; post({ type: 'progress', done: 0 }); }
      for (const m of list) {
        const todo = m.size - (cache.finds[m.id]?.offset ?? 0);
        try { await mine(m); await seek(m); } catch { /* Datei gesperrt oder weg: nächster Lauf */ }
        done += todo; left--;
        if (big) post({ type: 'progress', done: done / total });
        save();
        // Der erste Durchgang dauert Minuten. Was inzwischen geschrieben wurde, geht vor: Dort sieht gerade jemand zu
        if (again && Date.now() - since > 3000) break;
      }
      if (!left) { post({ type: 'progress', done: 1 }); done = 0; big = false; }
    }
    await seekAll();
  } finally { running = false; }
  if (again) void run();
}

for (const [id, finds] of Object.entries({ ...cache.stale, ...cache.finds })) post({ type: 'finds', id, finds });
parentPort!.on('message', (m: ToIndexer) => { if (m === 'run') void run(); else asked.get(m.id)?.(m.dirs); });
void run();
