/** Woran zu erkennen ist, dass eine Sitzung am Limit stehen geblieben ist, und ob in ihrem Terminal gerade eine Auswahl offen ist. Siehe docs/ZEITPLAN.md. */
import fs from 'node:fs';
import type { Limit } from '../shared/types';
import { entryOf } from './entry';
import { promptText } from './history';

/** resets = wann das Limit laut Claude neu beginnt, at = wann die Sitzung stehen blieb */
export interface Stop { at: number; resets: number; kind: Limit['kind'] }

/**
 * Sagt diese Zeile, ob die Sitzung steht? undefined = Sie sagt dazu nichts, weiter davor. Claude Code schreibt am Limit eine Antwort unter Claudes Namen mit isApiErrorMessage, error „rate_limit“ und
 * quotaLimits.resetsAt. Danach kommt oft noch Buchhaltung, eine Meldung aus dem Hintergrund oder ein Befehl wie /login; weitergelaufen ist sie erst mit einer Antwort oder einer Nachricht.
 */
function verdict(j: any): Stop | null | undefined {
  if (j?.isSidechain) return undefined;
  if (j?.type === 'assistant') {
    const q = j.isApiErrorMessage && j.error === 'rate_limit' ? j.quotaLimits : undefined, resets = Number(q?.resetsAt) * 1000, at = Date.parse(j.timestamp);
    return q?.status === 'rejected' && resets > 0 && at > 0 ? { at, resets, kind: q.rateLimitType === 'five_hour' ? 'five_hour' : 'seven_day' } : null;
  }
  if (j?.type === 'user' && !j.isMeta && Array.isArray(j.message?.content) && j.message.content.some((b: any) => b?.type === 'tool_result')) return null;
  if (j?.origin?.kind === 'auto-continuation') return null; // Claude Code macht selbst weiter, wenn man es im Terminal so gewählt hat
  const e = j && entryOf(j), text = e?.type === 'user' ? promptText(e) : '';
  return text && !text.startsWith('/') ? null : undefined;
}
/** Vom Ende her. undefined = In diesem Stück steht es nicht. whole = Es ist der ganze Verlauf, die erste Zeile also keine halbe */
export function stopOf(tail: string, whole = false): Stop | null | undefined {
  for (let end = tail.length; end > 0;) {
    const start = tail.lastIndexOf('\n', end - 1) + 1, line = tail.slice(start, end);
    end = start - 1;
    if ((!start && !whole) || !line.startsWith('{"parentUuid"')) continue;
    let v: Stop | null | undefined;
    try { v = verdict(JSON.parse(line)); } catch { continue; } // halbe Zeile
    if (v !== undefined) return v;
  }
  return whole ? null : undefined;
}
/** Frisch aus dem Verlauf. null = steht nicht am Limit, oder er lässt sich nicht lesen */
export function readStop(file: string): Stop | null {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const { size } = fs.fstatSync(fd);
      for (const len of [262_144, 8_388_608]) {
        const b = Buffer.allocUnsafe(Math.min(size, len)), v = stopOf(b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, size - b.length)), b.length === size);
        if (v !== undefined) return v;
        if (b.length === size) break;
      }
    } finally { fs.closeSync(fd); }
  } catch { /* gerade weg */ }
  return null;
}

/** Ohne Farben und Sprünge. Ein Sprung nach rechts steht oft für ein Leerzeichen */
const plain = (raw: string): string => raw.replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '').replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ' ').replace(/\x1b[@-Z\\-_78=>]/g, '');
/**
 * Steht im Terminal eine nummerierte Auswahl offen? Claude zeichnet davor denselben Pfeil wie vor dem Eingabefeld, und der zuletzt gezeichnete gilt. Nur eine zweite Sicherung neben Claudes eigener Angabe:
 * Sie kann eine Nachricht verhindern, nie eine auslösen.
 */
export function choosing(raw: string): boolean {
  const s = plain(raw.slice(-200_000));
  // Je Zeichen für sich: Ein „›“ in einem Hinweis unter der Auswahl verdeckte sonst ihren Pfeil
  return ['❯', '›'].some((c) => { const i = s.lastIndexOf(c); return i >= 0 && /^.\s*\d{1,2}\s*[.)]\s/.test(s.slice(i, i + 30)); });
}
/** Claude Code fragt beim ersten Start in einem Ordner, ob man ihm traut. Antworten darf nur der Mensch */
export const asksTrust = (raw: string): boolean => /trust\s+(this|the)\s+(folder|files|repository|workspace)|one\s+you\s+trust/i.test(plain(raw.slice(-200_000)));
