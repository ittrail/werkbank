/** Zeitpläne: was Kern, Verbindungen und Oberfläche gemeinsam brauchen. Siehe docs/ZEITPLAN.md. */
import { msg, type Msg } from './i18n';
import type { Plan, PlanInput } from './types';

export const MAX_PLANS = 100, /** Ein Auftrag, wie beim Starten einer Sitzung */ MAX_PROMPT = 1_000_000, /** … und alle zusammen: Sie reisen im Stand */ MAX_PROMPTS = 2_000_000, /** So viele Läufe merkt sich ein Plan */ MAX_RUNS = 5;
/** So lange nach der Zeit wird ein Lauf noch nachgeholt. Danach gilt er als verpasst */
export const LATE = 3_600_000;
export const TIME = /^([01]\d|2[0-3]):[0-5]\d$/, DATE = /^\d{4}-\d\d-\d\d$/;

type When = Pick<PlanInput, 'time' | 'repeat' | 'days' | 'date'>;
/** 1 = Montag … 7 = Sonntag */
const fits = (p: When, d: Date): boolean => { const day = d.getDay() || 7; return p.repeat === 'taeglich' || (p.repeat === 'werktags' ? day < 6 : !!p.days?.includes(day)); };
const parts = (s: string, by: string): number[] => s.split(by).map(Number);

/**
 * Der nächste Zeitpunkt nach after, in der Ortszeit dieses Rechners; 0 = keiner mehr. Gerechnet wird je Kalendertag, nicht in Stunden: Die Stunde, die im Frühjahr fehlt, rückt eine weiter,
 * und die im Herbst doppelte gilt beim ersten Mal. So läuft jeder Tag genau einmal.
 */
export function nextRun(p: When, after: number): number {
  const [h, m] = parts(p.time, ':');
  if (p.repeat === 'einmal') { const [y, mo, d] = parts(p.date ?? '', '-'), at = new Date(y, mo - 1, d, h, m).getTime(); return at > after ? at : 0; }
  const from = new Date(after);
  for (let i = 0; i < 9; i++) {
    const at = new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, h, m).getTime();
    if (at > after && fits(p, new Date(from.getFullYear(), from.getMonth(), from.getDate() + i, 12))) return at;
  }
  return 0;
}
/** Der letzte Zeitpunkt bis jetzt. first = der, der fällig war: Stand der Rechner tagelang, gab es seither vielleicht weitere */
export function lastDue(p: When, first: number, now: number): number {
  let at = Math.max(first, p.repeat === 'einmal' ? 0 : nextRun(p, now - 9 * 86_400_000));
  for (let n = nextRun(p, at); n && n <= now; n = nextRun(p, n)) at = n;
  return at;
}

/** Was an einem Plan nicht stimmt; undefined = nichts. Die Oberfläche kann es vor dem Speichern fragen, der Kern tut es immer */
export function planProblem(p: PlanInput, now = Date.now()): Msg | undefined {
  if (!p.prompt.trim()) return msg('plan.noPrompt');
  if (p.prompt.length > MAX_PROMPT) return msg('plan.tooLong');
  if (!TIME.test(p.time)) return msg('plan.noTime');
  if (p.repeat === 'woechentlich' && !p.days?.length) return msg('plan.noDays');
  if (p.repeat === 'einmal') {
    const [y, m, d] = parts(p.date ?? '', '-'), day = new Date(y, m - 1, d);
    if (!DATE.test(p.date ?? '') || day.getMonth() !== m - 1 || day.getDate() !== d) return msg('plan.noDate');
    if (p.on && !nextRun(p, now)) return msg('plan.past');
  }
  return undefined;
}
/** Was als Nächstes dran ist, steht vorne; Ausgeschaltetes hinten */
export const byNext = (a: Plan, b: Plan): number => (a.next || Infinity) - (b.next || Infinity) || (a.title < b.title ? -1 : a.title > b.title ? 1 : a.id < b.id ? -1 : 1);
