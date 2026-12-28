/**
 * Subagents im Verlauf. Der nennt nur, dass es sie gibt, und meist ihr Ende; Schritte, Modell und letzte Regung stehen in ihren eigenen Dateien unter <Sitzung>/subagents. Einzelne haben 60 MB, alle
 * zusammen oft über 10 GB. Darum liest history von ihnen nur Anfang und Ende, und die Schritte zählt ein Lauf, der sich merkt, wie weit er war: kurz während des Aufrufs, den Rest danach.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { AgentRun } from '../shared/types';
import { under } from '../shared/projects';
import { system } from './system';

/** Ein Aufruf im Verlauf, aus dem Subagents wurden: Agent (früher Task), ein Skill mit eigenem Verlauf oder ein Workflow (run) mit vielen */
export interface Start { use: string; at: number; title: string; type: string; /** Das Ergebnis nennt keinen: ein gewöhnlicher Skill, oder es ist ein Fehler ohne Kennung */ none?: 'keiner' | 'fehler'; id?: string; run?: string; task?: string; end?: End; model?: string }
/** Ende laut Verlauf. steps = Werkzeugaufrufe laut Meldung: Nach einer Fortsetzung stimmen sie nicht mehr, bis dahin sind sie ein guter erster Wert */
export interface End { at: number; ok: boolean; steps: number }
/** since = seit wann der Prozess der Sitzung läuft. Was davor zuletzt etwas tat, gehörte einem anderen und läuft nicht mehr */
export interface Living { since: number; busy: boolean }

const START = Buffer.from('{"parentUuid"'), USE = Buffer.from('"type":"tool_use"'), FORK = Buffer.from('"<fork-boilerplate>');
const TAIL = 128 * 1024, BLOCK = 4 * 1024 * 1024, LINE_MAX = 64 * 1024 * 1024;
/** So lange zählt ein Aufruf von history höchstens mit, für alle Subagents zusammen */
const COUNT_MS = 60;
/** So viele stehen höchstens an einer Antwort. Workflows teilen sich, was die einzelnen übrig lassen, und zeigen ihre letzten */
export const MOST = 200;

/** Ordner mit den Subagents zu einer Verlaufsdatei */
const homeOf = (session: string): string => path.join(session.replace(/\.jsonl$/, ''), 'subagents');
const starts = (b: Buffer, i: number): boolean => b.length - i > START.length && b.compare(START, 0, START.length, i, i + START.length) === 0;
/** Nicht mehr als n auf einmal: Ein Workflow hat Hunderte */
async function each<T, R>(list: T[], n: number, job: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = []; let i = 0;
  await Promise.all(Array.from({ length: Math.min(n, list.length) }, async () => { while (i < list.length) { const k = i++; out[k] = await job(list[k]); } }));
  return out;
}
/** Merkt sich nur die zuletzt gebrauchten */
function keep<V>(m: Map<string, V>, key: string, v: V, most: number): V { m.delete(key); m.set(key, v); if (m.size > most) m.delete(m.keys().next().value!); return v; }

/* ------------------------------------------------------------ Was der Verlauf über ihr Ende sagt */

/** Verlauf → Subagent oder Workflow → sein letztes Ende. Wer zurückblättert, sieht den Start in einem früheren Abschnitt als das Ende */
const ended = new Map<string, Map<string, End>>();
export function noteEnd(session: string, id: string, e: End): void {
  const m = keep(ended, session, ended.get(session) ?? new Map<string, End>(), 60), was = m.get(id);
  if (!was || was.at <= e.at) m.set(id, e);
}
/** Meldungen über das Ende, in einer Zeile des Verlaufs. Sie stehen als „user“ da oder, wenn Claude gerade arbeitete, als Anhang */
export function endsIn(j: any): [string, End][] {
  const q = j.type === 'attachment' && j.attachment?.type === 'queued_command' ? j.attachment : undefined, text = q ? q.prompt : j.type === 'user' ? j.message?.content : undefined;
  if (typeof text !== 'string' || !text.includes('<task-notification>') || !((q ?? j).origin?.kind === 'task-notification' || /^\s*<task-notification>/.test(text))) return [];
  return [...text.matchAll(/<task-notification>([\s\S]*?)(?=<task-notification>|$)/g)].flatMap(([, x]): [string, End][] => {
    // Was der Subagent selbst schrieb, steht dazwischen: Kennung und Zustand gelten vor ihm, die Zahlen nach ihm
    const id = /<task-id>([\w-]+)<\/task-id>/.exec(x)?.[1], status = /<status>(\w+)<\/status>/.exec(x)?.[1] ?? '';
    return id && /^(completed|failed|killed|stopped)$/.test(status) ? [[id, { at: Date.parse(j.timestamp) || 0, ok: status === 'completed', steps: Number([...x.matchAll(/<tool_uses>(\d+)<\/tool_uses>/g)].at(-1)?.[1] ?? 0) }]] : [];
  });
}

/* ------------------------------------------------------------ Was in ihren eigenen Dateien steht */

interface Known {
  size: number; mtime: number; at: number; until: number; model: string;
  /** Die letzte Zeile ist eine abgeschlossene Antwort. Ältere Fassungen von Claude vermerken das Ende nirgends sonst */
  done: boolean;
  steps: number;
  /** Bis hierher ist gezählt, immer ein Zeilenanfang; whole = bis zum Ende */
  counted: number; whole: boolean;
  /** Nur gemerkt, wenn sie das Ende schon nennt oder die Sitzung nicht läuft: Dann ändert sie sich erst wieder, wenn auch der Verlauf wächst */
  meta?: Meta;
}
const known = new Map<string, Known>();
interface Meta { agentType?: string; description?: string; model?: string; toolUseId?: string; finished?: boolean; stoppedByUser?: boolean; isFork?: boolean }
const metaOf = async (file: string): Promise<Meta> => { try { return JSON.parse(await fs.promises.readFile(file.replace(/\.jsonl$/, '.meta.json'), 'utf8')) ?? {}; } catch { return {}; } };

/** Zählt Werkzeugaufrufe in ganzen Zeilen und sagt, bis wohin sie reichen. Ein Fork beginnt mit einer Kopie des Gesprächs, aus dem er kam: Vor seinem Auftrag zählt nichts */
function countIn(b: Buffer, k: { steps: number }): number {
  const end = b.lastIndexOf(10) + 1, mark = b.lastIndexOf(FORK, end);
  let i = 0;
  if (mark >= 0 && mark < end && starts(b, b.lastIndexOf(10, mark) + 1)) { k.steps = 0; i = mark; }
  for (let u = b.indexOf(USE, i); u >= 0 && u < end; u = b.indexOf(USE, u + USE.length)) if (starts(b, b.lastIndexOf(10, u) + 1)) k.steps++;
  return end;
}
async function readAt(fh: fs.promises.FileHandle, from: number, to: number): Promise<Buffer> { const b = Buffer.allocUnsafe(Math.max(0, to - from)); return b.subarray(0, (await fh.read(b, 0, b.length, from)).bytesRead); }

async function look(file: string): Promise<Known | undefined> {
  const s = await fs.promises.stat(file).catch(() => undefined);
  if (!s?.isFile()) return undefined;
  const was = known.get(file);
  if (was && was.size === s.size && was.mtime === s.mtimeMs) return keep(known, file, was, 6000);
  let fh: fs.promises.FileHandle | undefined;
  try {
    fh = await fs.promises.open(file, 'r');
    const from = Math.max(0, s.size - TAIL), b = await readAt(fh, from, s.size), head = was?.at ? undefined : from ? await readAt(fh, 0, TAIL) : b;
    const k: Known = was && was.counted <= s.size ? was : { size: 0, mtime: 0, at: 0, until: 0, model: '', done: false, steps: 0, counted: 0, whole: false };
    Object.assign(k, { size: s.size, mtime: s.mtimeMs, until: 0, done: false, whole: false, meta: undefined });
    for (let hi = b.length; hi > 0;) {
      const lo = b.lastIndexOf(10, hi - 2) + 1;
      // Eine Zeile, die vor diesem Stück beginnt, ist nicht ganz da: Dann gilt die Zeit der Datei
      if (starts(b, lo) && (lo || !from)) try {
        const j = JSON.parse(b.toString('utf8', lo, hi));
        k.until ||= Date.parse(j.timestamp) || 0;
        if (j.type === 'user' || j.type === 'assistant') { k.done = j.message?.stop_reason === 'end_turn'; break; }
      } catch { /* halbe Zeile am Dateiende */ }
      hi = lo;
    }
    k.until ||= s.mtimeMs;
    k.model = [...b.toString('latin1').matchAll(/"message":\{"model":"([^"<]+)"/g)].at(-1)?.[1] ?? k.model;
    if (head) k.at = Date.parse(/"timestamp":"([^"]+)"/.exec(head.toString('latin1'))?.[1] ?? '') || s.birthtimeMs;
    if (!from) { k.steps = 0; k.counted = countIn(b, k); k.whole = true; }
    return keep(known, file, k, 6000);
  } catch { return undefined; } finally { await fh?.close(); }
}
/** Zählt weiter, bis zum Ende der Datei oder solange go es erlaubt */
async function advance(file: string, k: Known, go: () => boolean): Promise<void> {
  if (k.whole || !go()) return;
  const base = k.counted, to = k.size, n = { steps: k.steps }, fh = await fs.promises.open(file, 'r');
  let at = base, len = BLOCK, whole = false;
  try {
    while (!whole && go()) {
      const b = await readAt(fh, at, Math.min(to, at + len)), last = !b.length || at + b.length >= to;
      // Länger als der Block ist nur eine Zeile mit Bildern: noch einmal, mit doppelt so viel
      const end = countIn(b, n) || (!last && len >= LINE_MAX ? b.length : 0);
      at += end; len = end ? BLOCK : len * 2; whole = last;
    }
  } finally { await fh.close(); }
  if (k.counted === base) Object.assign(k, { steps: n.steps, counted: at, whole: whole && k.size === to });
}
/** Was während eines Aufrufs nicht fertig wurde, eines nach dem anderen und nur, solange niemand einen Verlauf liest */
const behind = new Map<string, Known>();
let counting = false, reading = 0;
/** Umschließt das Lesen eines Verlaufs */
export async function ahead<T>(job: () => Promise<T>): Promise<T> { reading++; try { return await job(); } finally { reading--; } }
async function catchUp(): Promise<void> {
  if (counting) return;
  counting = true;
  for (const [file, k] of behind) {
    behind.delete(file);
    try { for (const size = k.size; !k.whole && k.size === size;) { if (reading) await new Promise((r) => { setTimeout(r, 100).unref(); }); await advance(file, k, () => !reading); } } catch { /* inzwischen weg */ }
  }
  counting = false;
}

/* ------------------------------------------------------------ Wo sie liegen */

/** Gewöhnliche liegen nebeneinander, auch die von Subagents gestarteten; die eines Workflows eine Ebene tiefer in seinem Ordner. Die Kennung ist schon geprüft */
async function fileOf(session: string, id: string): Promise<string | undefined> {
  const name = `agent-${id}.jsonl`, seek = async (dir: string, deep: number): Promise<string | undefined> => {
    if (await fs.promises.stat(path.join(dir, name)).then((s) => s.isFile(), () => false)) return path.join(dir, name);
    if (deep) for (const e of await fs.promises.readdir(dir, { withFileTypes: true }).catch(() => [])) { const f = e.isDirectory() ? await seek(path.join(dir, e.name), deep - 1) : undefined; if (f) return f; }
    return undefined;
  };
  return seek(homeOf(session), 3);
}
/** Datei eines Subagents dieser Sitzung, für agentHistory. Sie muss auch wirklich im Ordner der Sitzung liegen: Eine Verknüpfung hinaus zählt nicht */
export async function agentFile(session: string, id: string): Promise<string | undefined> {
  if (!/^[\w-]{1,64}$/.test(id)) return undefined;
  const file = await fileOf(session, id);
  try { return file && under(system().real(file), path.join(system().real(path.dirname(session)), path.basename(session, '.jsonl'), 'subagents')) ? file : undefined; } catch { return undefined; }
}
/** Ordner → Aufruf → Subagent, aus den meta.json. Gebraucht wird es nur, solange im Verlauf noch kein Ergebnis steht, das die Kennung nennt */
const uses = new Map<string, { seen: Set<string>; ids: Map<string, string> }>();
async function byUse(session: string, use: string): Promise<string | undefined> {
  const dir = homeOf(session), m = keep(uses, dir, uses.get(dir) ?? { seen: new Set<string>(), ids: new Map<string, string>() }, 60);
  if (!m.ids.has(use)) await each((await fs.promises.readdir(dir).catch((): string[] => [])).filter((f) => /^agent-[\w-]+\.meta\.json$/.test(f) && !m.seen.has(f)), 16, async (f) => {
    const meta = await metaOf(path.join(dir, f.replace(/\.meta\.json$/, '.jsonl')));
    if (Object.keys(meta).length) m.seen.add(f); // sonst wird sie eben erst geschrieben
    if (meta.toolUseId) m.ids.set(meta.toolUseId, f.slice(6, -10));
  });
  return m.ids.get(use);
}

/** Tagebuch eines Workflows: wen er gestartet hat, in dieser Reihenfolge, und wer ein Ergebnis lieferte */
interface Journal { read: number; agents: Map<string, { title: string; ok?: boolean }> }
const journals = new Map<string, Journal>();
/** Wann ein Workflow gestartet wurde. Setzt Claude ihn fort, stehen alle Subagents im selben Tagebuch */
const launches = new Map<string, Set<number>>();
async function journalOf(dir: string): Promise<Journal> {
  const file = path.join(dir, 'journal.jsonl'), was = journals.get(file);
  let fh: fs.promises.FileHandle | undefined;
  try {
    fh = await fs.promises.open(file, 'r');
    const { size } = await fh.stat(), g = was && was.read <= size ? was : { read: 0, agents: new Map() };
    const b = await readAt(fh, g.read, size), end = b.lastIndexOf(10) + 1;
    if (end) {
      for (const l of b.toString('utf8', 0, end).split('\n')) try {
        const x = JSON.parse(l), a = g.agents.get(x.agentId);
        if (typeof x.agentId !== 'string' || !/^[\w-]{1,64}$/.test(x.agentId)) continue;
        if (x.type === 'started') { g.agents.delete(x.agentId); g.agents.set(x.agentId, { title: String(x.label || x.phase || '') }); } else if (a && (x.type === 'result' || x.type === 'failed')) a.ok = x.type === 'result';
      } catch { /* keine Zeile */ }
      g.read += end;
    }
    return keep(journals, file, g, 60);
  } catch { return was ?? { read: 0, agents: new Map() }; } finally { await fh?.close(); }
}

/* ------------------------------------------------------------ Beides zusammen */

interface Found { file: string; id: string; start: Start; k: Known; meta: Meta; end?: End; run: AgentRun }

/** Zu den Aufrufen jeder Antwort ihre Subagents. Ohne eigene Datei steht keiner da: Es gäbe nichts zu zeigen */
export async function runsOf(session: string, answers: Start[][], live?: Living): Promise<AgentRun[][]> {
  const out = new Map<Start, AgentRun[]>(), all: Found[] = [], list = answers.flat(), share = new Map<Start, number>();
  for (const l of answers) { const flows = l.filter((s) => s.run), n = Math.max(1, Math.floor((MOST - (l.length - flows.length)) / flows.length)); for (const s of flows) share.set(s, n); }
  for (const s of list) if (s.run) launches.set(s.run, (launches.get(s.run) ?? new Set()).add(s.at));
  await each(list, 8, async (s) => {
    const found = (s.run ? await ofWorkflow(session, s, share.get(s)!, live) : [await one(session, s, live)]).filter((x) => !!x);
    for (const x of found) { x.run.state = stateOf(x, live); all.push(x); }
    if (found.length) out.set(s, found.map((x) => x.run));
  });
  // Sofort nur, wozu der Verlauf keine Zahl nennt, das Kleinste zuerst: So stimmt am schnellsten am meisten
  const until = performance.now() + COUNT_MS;
  for (const x of all.filter((v) => !v.k.whole).sort((a, b) => a.k.size - a.k.counted - (b.k.size - b.k.counted))) { if (!x.end?.steps) await advance(x.file, x.k, () => performance.now() < until).catch(() => {}); if (!x.k.whole) behind.set(x.file, x.k); }
  for (const x of all) x.run.steps = x.k.whole ? x.k.steps : Math.max(x.k.steps, x.end?.steps ?? 0);
  if (behind.size) void catchUp();
  return answers.map((l) => l.flatMap((s) => out.get(s) ?? []).slice(-MOST));
}

async function about(file: string, k: Known, live?: Living): Promise<Meta> { if (k.meta) return k.meta; const m = await metaOf(file); if (m.finished || !live) k.meta = m; return m; }
async function one(session: string, s: Start, live?: Living): Promise<Found | undefined> {
  const id = s.id ?? (s.none === 'keiner' ? undefined : await byUse(session, s.use));
  if (!id || !/^[\w-]{1,64}$/.test(id)) return undefined;
  const flat = path.join(homeOf(session), `agent-${id}.jsonl`), direct = await look(flat), file = direct ? flat : await fileOf(session, id), k = direct ?? (file ? await look(file) : undefined);
  if (!file || !k) return undefined;
  const meta = await about(file, k, live), later = ended.get(session)?.get(id), end = later && later.at >= (s.end?.at ?? 0) ? { ...later, steps: later.steps || (s.end?.steps ?? 0) } : s.end;
  return { file, id, start: s, k, meta, end, run: { id, title: s.title || meta.description || '', type: s.type || meta.agentType || '', model: k.model || (k.size > TAIL ? plain(s.model ?? meta.model) : ''), at: s.at, until: Math.max(s.at, k.until), state: 'fertig', steps: 0 } };
}
const plain = (model = ''): string => (model.startsWith('claude-') ? model.replace(/\[.*$/, '') : '');

async function ofWorkflow(session: string, s: Start, most: number, live?: Living): Promise<Found[]> {
  if (!/^[\w-]{1,64}$/.test(s.run!)) return [];
  const dir = path.join(homeOf(session), 'workflows', s.run!), { agents } = await journalOf(dir), next = Math.min(...[...launches.get(s.run!)!].filter((at) => at > s.at)), over = s.task ? ended.get(session)?.get(s.task) : undefined;
  const out: Found[] = [], ids = [...agents.keys()].reverse();
  // Von hinten, bis zu den Subagents eines früheren Laufs
  for (let i = 0, on = true; on && i < ids.length && out.length < most; i += 16) for (const x of await each(ids.slice(i, i + 16), 16, async (id) => { const file = path.join(dir, `agent-${id}.jsonl`), k = await look(file); return k && { id, file, k, meta: await about(file, k, live) }; })) {
    if (!x || x.k.at >= next) continue;
    if (x.k.at < s.at) { on = false; break; }
    const a = agents.get(x.id)!, end = a.ok === undefined ? over && { ...over, ok: x.k.done, steps: 0 } : { at: x.k.until, ok: a.ok, steps: 0 };
    out.push({ ...x, start: s, end, run: { id: x.id, title: a.title || x.meta.description || '', type: x.meta.agentType ?? '', model: x.k.model, at: x.k.at, until: Math.max(x.k.at, x.k.until), state: 'fertig', steps: 0 } });
  }
  return out.slice(0, most).reverse();
}

function stateOf({ start, k, meta, end }: Found, live?: Living): AgentRun['state'] {
  // Hat er nach der letzten Meldung noch etwas getan, bekam er einen neuen Auftrag
  if (end && k.until <= end.at + 1500) return end.ok ? 'fertig' : 'abgebrochen';
  if (meta.finished) return 'fertig';
  if (live && !meta.stoppedByUser && Math.max(start.at, k.until) >= live.since) return 'laeuft';
  return end?.ok || k.done ? 'fertig' : 'abgebrochen';
}

/* ------------------------------------------------------------ Sein Auftrag */

/** Wo der Auftrag eines Subagents im eigenen Verlauf steht: from = Beginn der Zeile, to = Beginn der nächsten. Das ändert sich nie */
const openings = new Map<string, { from: number; to: number }>();
/** Die erste Nachricht; bei einem Fork die mit seinem Auftrag, denn davor steht bei älteren Fassungen das ganze Gespräch, aus dem er kam */
export async function openingOf(file: string): Promise<{ from: number; to: number } | undefined> {
  const was = openings.get(file);
  if (was) return was;
  const fork = !!(await metaOf(file)).isFork, fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    for (let at = 0, len = 256 * 1024, first: { from: number; to: number } | undefined; at < size;) {
      const b = await readAt(fh, at, Math.min(size, at + len)), end = b.lastIndexOf(10) + 1, line = (lo: number): { from: number; to: number } => ({ from: at + lo, to: at + b.indexOf(10, lo) + 1 });
      for (let lo = 0; lo < end && !first; lo = b.indexOf(10, lo) + 1) if (starts(b, lo)) try { if (JSON.parse(b.toString('utf8', lo, b.indexOf(10, lo))).type === 'user') first = line(lo); } catch { /* keine Zeile */ }
      if (first && !fork) return keep(openings, file, first, 2000);
      const mark = fork ? b.indexOf(FORK) : -1, lo = b.lastIndexOf(10, mark) + 1;
      if (mark >= 0 && mark < end && starts(b, lo)) return keep(openings, file, line(lo), 2000);
      if (!b.length || at + b.length >= size) return first;
      at += end; len = end ? BLOCK : len * 2;
    }
    return undefined;
  } finally { await fh.close(); }
}
