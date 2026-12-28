/** Das Gespräch einer Sitzung ohne Oberfläche: was unterwegs ist, wann es angekommen ist, und wie frisch Gelesenes zu dem kommt, was schon dasteht. */
import type { History, Turn } from '../shared/types';

/** Bis hierher ist der Verlauf bekannt: Zeit deiner letzten Nachricht nach der Uhr des PCs, auf dem sie steht, und wie viele dieselbe Zeit tragen */
export interface Mark { at: number; n: number }
/**
 * sendet: noch keine Antwort vom Terminal. wartet: abgeschickt, im Verlauf steht sie noch nicht. eingefuegt: steht im Eingabefeld, das Enter blieb aus.
 * unklar: Die Leitung riss dabei ab, vielleicht ist sie angekommen. fehlt: abgeschickt, aber auch nach einer Weile nicht im Verlauf
 */
export interface Mail { id: number; text: string; at: number; after: Mark; state: 'sendet' | 'wartet' | 'eingefuegt' | 'unklar' | 'fehlt'; /** Damit wurde eine geparkte Sitzung geweckt */ woke?: true }

const mine = (l: Turn[]): Turn[] => l.filter((x) => x.role === 'du');
export function markOf(turns: Turn[]): Mark { const at = Math.max(0, ...mine(turns).slice(-20).map((x) => x.at)); return { at, n: mine(turns).filter((x) => x.at === at).length }; }

/** Text ohne Leerraum und Steuerzeichen, denn daran ändern Terminal und Claude etwas. brk: davor begann eine neue Zeile */
interface Flat { c: string; brk: Set<number> }
const SPACE = /[\s\x00-\x1f\x7f-\x9f\u200b-\u200d\u2060\ufeff]/;
function flat(text: string): Flat {
  const out: string[] = [], brk = new Set([0]); let size = 0, line = false;
  for (const ch of text.normalize('NFC')) {
    if (SPACE.test(ch)) { line ||= ch === '\n' || ch === '\r'; continue; }
    if (line) { brk.add(size); line = false; }
    out.push(ch); size += ch.length;
  }
  return { c: out.join(''), brk: brk.add(size) };
}
/** Aus dem Pfad eines Bildes macht Claude das Bild selbst, im Text steht er dann nicht mehr */
const PICTURE = /"[^"\n]+\.(?:png|jpe?g|gif|webp)"|\S+\.(?:png|jpe?g|gif|webp)(?=\s|$)/gi;
/** So lang muss ein Text sein, damit er auch ohne Zeilenumbruch daneben als gefunden gilt. „ja“ steckt in jedem zweiten Satz */
const SURE = 12;

/** Schneidet den Text heraus, falls er für sich dasteht: als ganze Zeilen, oder am Rand, wenn vorher schon etwas im Eingabefeld stand */
function cut(from: Flat, want: string): Flat | undefined {
  for (let i = from.c.indexOf(want); i >= 0; i = from.c.indexOf(want, i + 1)) {
    const to = i + want.length, edge = i === 0 || to === from.c.length;
    if (!(from.brk.has(i) && from.brk.has(to)) && !(edge && want.length >= SURE)) continue;
    const brk = new Set([i]); for (const b of from.brk) if (b <= i) brk.add(b); else if (b >= to) brk.add(b - want.length);
    return { c: from.c.slice(0, i) + from.c.slice(to), brk };
  }
  return undefined;
}
/** Welche Nachrichten stecken in dieser Stelle des Verlaufs? Jede höchstens einmal: Zwei gleiche brauchen zwei Stellen */
function found(v: Turn, wait: Mail[]): Set<Mail> {
  let rest = flat(v.text); const texts = new Map(wait.map((x) => [x, flat(x.text).c])), all = [...texts].filter(([, c]) => c), hit = new Set<Mail>();
  const whole = all.find(([, c]) => c === rest.c) ?? (v.images ? wait.map((x): [Mail, string] => [x, x.text]).find(([, c]) => { const left = flat(c.replace(PICTURE, ' ')).c; return left !== flat(c).c && (!left || left === rest.c); }) : undefined);
  if (whole) return hit.add(whole[0]);
  // Lagen mehrere bereit, gibt Claude sie manchmal als eine Nachricht weiter, auch ohne Abstand dazwischen
  let left = rest.c; const row = all.filter(([, c]) => { if (!left.startsWith(c)) return false; left = left.slice(c.length); return true; });
  if (!left && row.length) return new Set(row.map(([x]) => x));
  for (const [x, c] of all) { const next = cut(rest, c); if (next) { rest = next; hit.add(x); } }
  return hit;
}
/** Nimmt weg, was im Verlauf angekommen ist. Ändert sich nichts, kommt dieselbe Liste zurück. */
export function settle(list: Mail[], h: Pick<History, 'turns' | 'before'>): Mail[] {
  if (!list.length) return list;
  let left = list, last: Mark | undefined; const count = new Map<number, number>();
  for (const v of h.turns) {
    if (v.role !== 'du') continue;
    const n = (count.get(v.at) ?? 0) + 1; count.set(v.at, n);
    const late = left.filter((x) => v.at > x.after.at || (v.at === x.after.at && n > x.after.n)); if (!late.length) continue;
    const hit = found(v, late); if (!hit.size) continue;
    left = left.filter((x) => !hit.has(x)); last = { at: v.at, n };
  }
  // Beginnt der geladene Teil erst nach der Nachricht, ist sie davor zu finden: Seither hast du mehrmals geschrieben
  const first = h.before ? h.turns[0]?.at ?? 0 : 0;
  left = left.filter((x) => !(x.state === 'wartet' && mine(h.turns).length > 1 && first > x.after.at && x.after.at > 0));
  if (left.length === list.length) return list;
  // Eine Stelle, die eine Nachricht aufgenommen hat, zählt beim nächsten Mal nicht noch einmal
  return last ? left.map((x) => (last!.at > x.after.at || (last!.at === x.after.at && last!.n > x.after.n) ? { ...x, after: last! } : x)) : left;
}
/** Claude ist längst fertig, und die Nachricht steht nicht im Verlauf. Befehle wie /model oder !dir stehen dort nie. */
export const overdue = (list: Mail[]): Mail[] => (list.some((x) => x.state === 'wartet') ? list.flatMap((x) => (x.state !== 'wartet' ? [x] : /^\s*[/!#]/.test(x.text) ? [] : [{ ...x, state: 'fehlt' as const }])) : list);
/** Nach einem Neustart: Was da gerade hinausging, ist vielleicht angekommen */
export const revive = (list: Mail[], now = Date.now()): Mail[] => list.flatMap((x) => (x.state === 'sendet' ? [{ ...x, state: 'unklar' as const }] : x.state === 'wartet' && now - x.at > 86_400_000 ? [] : [x]));

/* ------------------------------------------------------------ Nachziehen */

const same = (a: unknown, b: unknown): boolean => a === b || JSON.stringify(a) === JSON.stringify(b);
const alike = (a: Turn, b: Turn): boolean => a.at === b.at && a.role === b.role && a.text === b.text;
/**
 * Hängt das frisch gelesene Ende an das, was schon dasteht. Unverändertes bleibt dasselbe Objekt, damit es niemand neu zeichnet; kam nichts dazu, ist es auch der ganze Verlauf.
 * Ohne gemeinsame Stelle gilt nur das Neue, sonst fehlte dazwischen etwas.
 */
export function joined(old: History, end: History): History {
  if (!end.turns.length) return old.turns.length || same(old.now, end.now) ? old : end;
  const i = old.turns.findIndex((x) => alike(x, end.turns[0])), from = Math.max(i, 0);
  const turns = [...(i < 0 ? [] : old.turns.slice(0, i)), ...end.turns.map((x, n) => { const was = i < 0 ? undefined : old.turns[from + n]; return was && same(was, x) ? was : x; })];
  const now = same(old.now, end.now) ? old.now : end.now, before = i < 0 || !i ? end.before : old.before;
  if (now === old.now && before === old.before && turns.length === old.turns.length && turns.every((x, n) => x === old.turns[n])) return old;
  return { turns, before, ...(now ? { now } : {}) };
}
/** Wie joined, für einen Subagent: Sein Auftrag steht vor jedem Abschnitt und taugt darum nicht als gemeinsame Stelle */
export function threaded(old: History, end: History): History {
  const a = old.turns[0], b = end.turns[0]; if (a?.role !== 'du' || !b || !alike(a, b)) return joined(old, end);
  const was = { ...old, turns: old.turns.slice(1) }, now = joined(was, { ...end, turns: end.turns.slice(1) });
  return now === was ? old : { ...now, turns: [a, ...now.turns] };
}
/** Früheres davor, für einen Subagent: Sein Auftrag steht dort schon am Anfang und danach nicht noch einmal */
export const earlier = (old: History, more: History): History => ({ ...old, turns: [...more.turns, ...(more.turns[0] && old.turns[0]?.role === 'du' && alike(more.turns[0], old.turns[0]) ? old.turns.slice(1) : old.turns)], before: more.before });
/** Name einer Stelle, der gleich bleibt, wenn davor oder danach etwas dazukommt */
export function keysFor(turns: Turn[]): string[] { const seen = new Map<string, number>(); return turns.map((x) => { const k = `${x.role}${x.at}`, n = seen.get(k) ?? 0; seen.set(k, n + 1); return n ? `${k}.${n}` : k; }); }
