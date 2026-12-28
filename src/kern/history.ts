/** Liest den letzten Teil eines Verlaufs rückwärts und macht daraus ein lesbares Gespräch. */
import fs from 'node:fs';
import os from 'node:os';
import type { Asset, History, Turn } from '../shared/types';
import { t } from '../shared/i18n';
import { filePath, findNames, findPaths, readings } from '../shared/mining';
import { norm } from '../shared/projects';
import { ahead, endsIn, MOST, noteEnd, openingOf, runsOf, type End, type Living, type Start } from './agenten';
import { agentEntryOf, entryOf, type Entry } from './entry';

const BLOCK = 4 * 1024 * 1024;
/** So viel wird für einen Abschnitt höchstens gelesen, sobald überhaupt Text gefunden ist; der Rest kommt auf „Früheres zeigen“. */
const ENOUGH = 24 * 1024 * 1024;
const START = Buffer.from('{"parentUuid"');

/** Was der Verlauf allein nicht weiß. Ohne das fehlen nur Assets, und nichts läuft mehr */
export interface Around {
  live?: Living;
  /** Kennungen der Assets, die ein Text nennt oder die davor geschrieben wurden. Ohne wrote ist es eine Nachricht des Menschen: Da zählen nur Bilder */
  assets?(text: string, at: number, wrote?: string[]): string[];
  /** Kennung des n-ten Bildes in der Zeile, die bei off beginnt */
  pasted?(off: number, n: number): string | undefined;
  /** file ist der Verlauf eines Subagents dieser Sitzung. Jeder Abschnitt beginnt dann mit seinem Auftrag */
  session?: string;
}
interface Row { off: number; j?: Entry; use?: any; ends: [string, End][] }
const ASSETS = 12;

export const readTurns = (file: string, before: number | undefined, wantPrompts = 6, around: Around = {}): Promise<History> => ahead(() => read(file, before, wantPrompts, around));
async function read(file: string, before: number | undefined, wantPrompts: number, around: Around): Promise<History> {
  const agent = !!around.session, opening = agent ? await openingOf(file) : undefined, floor = opening?.to ?? 0;
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    let end = Math.min(before ?? size, size);
    const last = end === size, rows: Row[] = [];
    let carry = Buffer.alloc(0), prompts = 0, texts = 0, seen = 0;
    while (end > floor && prompts < wantPrompts && seen < 700_000_000 && !(seen >= ENOUGH && texts > 3)) {
      const from = Math.max(floor, end - BLOCK);
      const whole = Buffer.alloc(end - from), b = whole.subarray(0, (await fh.read(whole, 0, whole.length, from)).bytesRead);
      seen += b.length;
      const buf = carry.length ? Buffer.concat([b, carry]) : b;
      const first = from === floor ? 0 : buf.indexOf(10) + 1;
      if (from > floor && first === 0) { carry = buf.length > 60_000_000 ? Buffer.alloc(0) : buf; end = from; continue; }
      let hi = buf.length;
      while (hi > first) {
        let lo = buf.lastIndexOf(10, hi - 2) + 1;
        if (lo < first) lo = first;
        const line = buf.subarray(lo, hi);
        hi = lo;
        if (line.length < START.length || line.compare(START, 0, START.length, 0, START.length) !== 0) continue;
        try {
          const raw = JSON.parse(line.toString('utf8')), j = agent ? agentEntryOf(raw) : entryOf(raw), ends = endsIn(raw);
          if (!j && !ends.length) continue;
          rows.push({ off: from + lo, j, use: raw.toolUseResult, ends });
          if (!j) continue;
          if (j.type === 'user' && promptText(j)) prompts++;
          else if (j.type === 'assistant' && Array.isArray(j.message?.content) && j.message.content.some((c: any) => c.type === 'text')) texts++;
        } catch { /* halbe Zeile am Dateiende */ }
        if (prompts >= wantPrompts) break;
      }
      carry = Buffer.from(buf.subarray(0, first));
      end = from;
      if (prompts >= wantPrompts) break;
    }
    // Hört der Abschnitt der Menge wegen mitten in der Arbeit auf, dann gleich nach einer Antwort: Was zur nächsten gehört, Schritte wie Subagents, bleibt so beisammen
    if (end > floor && prompts < wantPrompts) for (let i = rows.length - 1, n = texts; i > 0 && n > 1; i--) if (says(rows[i].j)) { rows.length = i; break; }
    const oldest = rows.at(-1)?.off ?? 0, next = (prompts >= wantPrompts || end > floor) && oldest > floor ? oldest : 0;
    const session = around.session ?? file, { turns, open } = toTurns(rows.reverse(), around, session), runs = await runsOf(session, [...turns.map((x) => x.starts ?? []), open.starts], around.live);
    const out = turns.map(({ starts, ...x }, i): Turn => (runs[i].length ? { ...x, agents: runs[i] } : x)), rest = runs[turns.length];
    if (opening) out.unshift(await assignment(fh, opening));
    if (last && (open.tools || rest.length || around.live?.busy)) return { turns: out, before: next, now: { at: open.at, tools: open.tools, agents: rest } };
    // Kam mitten in der Arbeit eine Nachricht, steht die Antwort dazu erst im nächsten Abschnitt. Verloren gehen sollen sie nicht
    const near = rest.length ? out.findLast((x) => x.role === 'claude') : undefined;
    if (near) near.agents = [...(near.agents ?? []), ...rest].slice(-MOST);
    return { turns: out, before: next };
  } finally { await fh.close(); }
}

/** Text einer echten Eingabe; leer bei Werkzeugergebnissen und Systemeinschüben. */
export function promptText(j: any): string {
  const c = j.message?.content;
  const parts: string[] = typeof c === 'string' ? [c] : Array.isArray(c) ? c.filter((b) => b.type === 'text').map((b) => b.text) : [];
  const text = parts.map(cleanPrompt).filter(Boolean).join('\n\n');
  const images = Array.isArray(c) ? c.filter((b) => b.type === 'image').length : 0;
  return text || (images ? t('main.imagesPasted', { n: images }) : '');
}

function cleanPrompt(s: string): string {
  const cmd = /<command-name>([^<]*)<\/command-name>/.exec(s);
  if (cmd) return `${cmd[1].trim()} ${(/<command-args>([\s\S]*?)<\/command-args>/.exec(s)?.[1] ?? '').trim()}`.trim();
  if (/^\s*<(local-command|bash-|task-notification|system-reminder|teammate|user-prompt|ide_)/.test(s) || /^(\[Request interrupted|Caveat:|This session is being continued)/.test(s)) return '';
  return s.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/<\/?pasted_content[^>]*>/g, '').trim();
}

const says = (j?: Entry): boolean => j?.type === 'assistant' && Array.isArray(j.message?.content) && j.message.content.some((c: any) => c.type === 'text' && c.text.trim());
/** Der Auftrag eines Subagents. Einem Fork geht eine Anleitung voraus, die für alle gleich ist */
async function assignment(fh: fs.promises.FileHandle, { from, to }: { from: number; to: number }): Promise<Turn> {
  const b = Buffer.alloc(to - from); await fh.read(b, 0, b.length, from);
  const j = JSON.parse(b.toString('utf8')), c = j.message?.content, strip = (s: string): string => s.replace(/^\s*<fork-boilerplate>[\s\S]*?<\/fork-boilerplate>\s*(Your directive:\s*)?/, '');
  return { role: 'du', text: promptText({ message: { content: typeof c === 'string' ? strip(c) : Array.isArray(c) ? c.map((x: any) => (x.type === 'text' ? { ...x, text: strip(x.text) } : x)) : c } }), at: Date.parse(j.timestamp) || 0 };
}

const WRITES = /^(Write|Edit|MultiEdit|NotebookEdit)$/, SPAWNS = /^(Agent|Task|Skill|Workflow)$/;
interface Draft extends Turn { starts?: Start[] }
/** open = was nach der letzten Antwort kam */
function toTurns(rows: Row[], around: Around, session: string): { turns: Draft[]; open: { at: number; tools: number; starts: Start[] } } {
  const turns: Draft[] = [], waiting = new Map<string, Start>();
  let tools = 0, starts: Start[] = [], wrote: string[] = [];
  for (const { off, j, use, ends } of rows) {
    for (const [id, e] of ends) noteEnd(session, id, e);
    if (!j) continue;
    const at = Date.parse(j.timestamp ?? '') || 0, c = j.message?.content;
    if (j.type === 'user') {
      if (Array.isArray(c)) for (const b of c) if (b.type === 'tool_result') result(waiting.get(b.tool_use_id), use, at, !!b.is_error, session);
      const text = promptText(j);
      if (!text) continue;
      const images = Array.isArray(c) ? c.filter((b: any) => b.type === 'image').length : 0;
      const ids = [...Array.from({ length: images }, (_, i) => around.pasted?.(off, i)), ...(around.assets?.(text, at) ?? [])].filter((x) => !!x) as string[];
      turns.push({ role: 'du', text, at, images: images || undefined, ...(ids.length ? { assets: ids.slice(0, ASSETS) } : {}) });
      tools = 0;
    } else if (Array.isArray(c)) {
      for (const b of c) {
        if (b.type === 'tool_use') {
          tools++;
          const i = b.input ?? {}, s = (x: unknown): string => (typeof x === 'string' ? x : '');
          if (WRITES.test(b.name)) wrote.push(s(i.file_path) || s(i.notebook_path));
          else if (SPAWNS.test(b.name)) { const x: Start = { use: s(b.id), at, title: s(i.description).trim(), type: s(i.subagent_type) }; starts.push(x); waiting.set(x.use, x); }
        } else if (b.type === 'text' && b.text.trim()) {
          const text = b.text.trim(), ids = around.assets?.(text, at, wrote) ?? [];
          turns.push({ role: 'claude', text, at, tools: tools || undefined, ...(starts.length ? { starts } : {}), ...(ids.length ? { assets: ids.slice(0, ASSETS) } : {}) });
          tools = 0; starts = []; wrote = [];
        }
      }
    }
  }
  return { turns, open: { at: turns.at(-1)?.at ?? (Date.parse(rows.find((x) => x.j)?.j?.timestamp ?? '') || 0), tools, starts } };
}
/** Das Ergebnis eines Aufrufs nennt die Kennung des Subagents. Läuft er im Hintergrund, kommt sein Ende später als Meldung */
function result(s: Start | undefined, r: any, at: number, failed: boolean, session: string): void {
  const id = typeof r?.agentId === 'string' ? r.agentId : undefined, over = failed || typeof r !== 'object' || r?.status === 'completed' || (r?.status === 'forked' && 'result' in r);
  const end: End | undefined = over ? { at, ok: !failed && !!id, steps: Number(r?.totalToolUseCount) || 0 } : undefined;
  if (id && end) noteEnd(session, id, end);
  if (s) Object.assign(s, { id, end, none: id || r?.runId ? undefined : failed || typeof r !== 'object' ? 'fehler' : 'keiner', run: typeof r?.runId === 'string' ? r.runId : undefined, task: typeof r?.taskId === 'string' ? r.taskId : undefined, model: typeof r?.resolvedModel === 'string' ? r.resolvedModel : undefined });
}

/* ------------------------------------------------------------ Assets zu einer Stelle */

/**
 * Findet zu einem Text die Assets, die er meint: nach vollem Pfad, sonst wie der Indexer nach Name oder Ordner und Name (findNames). list = Assets des Projekts, zu dem die Sitzung gehört.
 * Ein Name allein sagt wenig: Es zählen die Assets dieser Sitzung und die, die später noch jemand nannte, denn ein Asset trägt Sitzung und Zeit der letzten Nennung.
 * Bleiben mehrere, ist keines gemeint. Genanntes steht vor bloß Geschriebenem.
 */
export function assetFinder(list: Asset[], sessionId: string, home = os.homedir()): NonNullable<Around['assets']> {
  // macOS schreibt Umlaute auf der Platte oft in zwei Zeichen
  const places = new Map<string, Asset>(), names = new Map<string, Asset[]>(), flat = (p: string): string => p.replace(/\\/g, '/').normalize('NFC').toLowerCase(), last = (p: string): string => p.slice(p.lastIndexOf('/') + 1);
  for (const a of list) {
    if (!a.path) continue; // Bilder aus dem Chat nennt niemand
    const n = last(flat(a.path)), same = names.get(n);
    places.set(norm(a.path), a); if (same) same.push(a); else names.set(n, [a]);
  }
  const named = (piece: string, at: number): Asset | undefined => {
    for (const r of readings(piece)) {
      const p = flat(r).replace(/^(\.\.?\/)+/, ''), own = (a: Asset): boolean => a.sessionId === sessionId, late = (a: Asset): boolean => a.at >= at;
      let l = (names.get(last(p)) ?? []).filter((a) => (own(a) || late(a)) && `/${flat(a.path)}`.endsWith(`/${p}`));
      for (const keep of [own, late]) if (l.length > 1 && l.some(keep)) l = l.filter(keep);
      if (l.length) return l.length === 1 ? l[0] : undefined;
    }
    return undefined;
  };
  return (text, at, wrote) => {
    const out = new Set<string>(), add = (a?: Asset): void => { if (a && (wrote || a.kind === 'image')) out.add(a.id); };
    if (text.includes('.')) {
      for (const p of findPaths(text, home)) add(places.get(norm(p)));
      if (wrote) for (const n of findNames(text, home)) add(named(n, at));
    }
    for (const p of wrote ?? []) if (p) add(places.get(norm(filePath(p, home))));
    return [...out];
  };
}
