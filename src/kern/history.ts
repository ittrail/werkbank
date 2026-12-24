/** Liest den letzten Teil eines Verlaufs rückwärts und macht daraus ein lesbares Gespräch. */
import fs from 'node:fs';
import type { History, Turn } from '../shared/types';
import { t } from '../shared/i18n';
import { entryOf } from './entry';

const BLOCK = 4 * 1024 * 1024;
/** So viel wird für einen Abschnitt höchstens gelesen, sobald überhaupt Text gefunden ist; der Rest kommt auf „Früheres zeigen“. */
const ENOUGH = 24 * 1024 * 1024;
const START = Buffer.from('{"parentUuid"');

export async function readTurns(file: string, before: number | undefined, wantPrompts = 6): Promise<History> {
  const fh = await fs.promises.open(file, 'r');
  try {
    const { size } = await fh.stat();
    let end = Math.min(before ?? size, size);
    const rows: { off: number; j: any }[] = [];
    let carry = Buffer.alloc(0), prompts = 0, texts = 0, read = 0;
    while (end > 0 && prompts < wantPrompts && read < 700_000_000 && !(read >= ENOUGH && texts > 3)) {
      const from = Math.max(0, end - BLOCK);
      const whole = Buffer.alloc(end - from), b = whole.subarray(0, (await fh.read(whole, 0, whole.length, from)).bytesRead);
      read += b.length;
      const buf = carry.length ? Buffer.concat([b, carry]) : b;
      const first = from === 0 ? 0 : buf.indexOf(10) + 1;
      if (from > 0 && first === 0) { carry = buf.length > 60_000_000 ? Buffer.alloc(0) : buf; end = from; continue; }
      let hi = buf.length;
      while (hi > first) {
        let lo = buf.lastIndexOf(10, hi - 2) + 1;
        if (lo < first) lo = first;
        const line = buf.subarray(lo, hi);
        hi = lo;
        if (line.length < START.length || line.compare(START, 0, START.length, 0, START.length) !== 0) continue;
        try {
          const j = entryOf(JSON.parse(line.toString('utf8')));
          if (!j) continue;
          rows.push({ off: from + lo, j });
          if (j.type === 'user' && promptText(j)) prompts++;
          else if (j.type === 'assistant' && Array.isArray(j.message?.content) && j.message.content.some((c: any) => c.type === 'text')) texts++;
        } catch { /* halbe Zeile am Dateiende */ }
        if (prompts >= wantPrompts) break;
      }
      carry = Buffer.from(buf.subarray(0, first));
      end = from;
      if (prompts >= wantPrompts) break;
    }
    const next = (prompts >= wantPrompts || end > 0) && rows.length ? rows[rows.length - 1].off : 0;
    return { turns: toTurns(rows.reverse().map((r) => r.j)), before: next };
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

export function toTurns(rows: any[]): Turn[] {
  const out: Turn[] = [];
  let tools = 0;
  for (const j of rows) {
    const at = Date.parse(j.timestamp) || 0, c = j.message?.content;
    if (j.type === 'user') {
      const text = promptText(j);
      if (!text) continue;
      const images = Array.isArray(c) ? c.filter((b: any) => b.type === 'image').length : 0;
      out.push({ role: 'du', text, at, images: images || undefined });
      tools = 0;
    } else if (Array.isArray(c)) {
      for (const b of c) {
        if (b.type === 'tool_use') tools++;
        else if (b.type === 'text' && b.text.trim()) { out.push({ role: 'claude', text: b.text.trim(), at, tools: tools || undefined }); tools = 0; }
      }
    }
  }
  return out;
}
