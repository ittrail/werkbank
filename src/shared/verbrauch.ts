/** Verbrauch: was Kern, Verbindungen und Oberfläche gemeinsam brauchen. Siehe docs/VERBRAUCH.md. */
import type { Account, Limit, ShareRule } from './types';

export const HOUR = 3_600_000, /** Mehr Abschnitte beantwortet niemand */ MAX_EDGES = 400;
const KINDS = ['five_hour', 'seven_day'] as const;

/** Sieht eine Gegenstelle mit dieser Regel die Limits? Sie verraten, wie viel jemand insgesamt arbeitet, darum von selbst nur bei „alle“ */
export const showsLimits = (r: ShareRule): boolean => r.projects !== 'keine' && (r.limits ?? r.projects === 'alle');

/** Weiter in der Zukunft beginnt kein Limit neu. Sonst bliebe ein falscher Wert für immer stehen */
export const LATEST = 40 * 24 * HOUR;
export const current = (l: readonly Limit[], now = Date.now()): Limit[] => l.filter((x) => x.resets > now && x.resets < now + LATEST);
/** Fügt Konten verschiedener Rechner zusammen: gleiche Kennung = eine Zeile, je Limit der jüngste Wert. Wie das eigene heißt, sagt nur der eigene PC */
export function join(all: readonly Account[], now = Date.now()): Account[] {
  const out = new Map<string, Account>(), age = (l: Limit): number => (l.at > now + 5 * 60_000 ? 0 : l.at); // Wessen Uhr weit vorgeht, der hat nicht automatisch recht
  for (const a of all) {
    const was = out.get(a.id), own = was?.on.includes(''), limits = current([...(was?.limits ?? []), ...a.limits], now);
    out.set(a.id, { id: a.id, name: was?.name || (own ? '' : a.name), plan: was?.plan || (own ? '' : a.plan), on: [...new Set([...(was?.on ?? []), ...a.on])],
      limits: KINDS.flatMap((k) => limits.filter((l) => l.kind === k).sort((x, y) => age(y) - age(x)).slice(0, 1)) });
  }
  return [...out.values()].filter((a) => a.limits.length);
}

/* ---------------------------------------------------------------- Zeiträume, in der Zeitzone dessen, der hinsieht */

export type Period = 'stunde' | 'heute' | 'gestern' | 'woche' | 'tage7' | 'monat' | 'tage30' | 'gesamt' | 'frei';
export type Step = 'stunde' | 'tag' | 'woche' | 'monat';
export const PERIODS: readonly Period[] = ['stunde', 'heute', 'gestern', 'woche', 'tage7', 'monat', 'tage30', 'gesamt', 'frei'], STEPS: readonly Step[] = ['stunde', 'tag', 'woche', 'monat'];

const day = (t: number, plus = 0): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate() + plus).getTime(); };
/** Montag = 0 */
const weekday = (t: number): number => (new Date(t).getDay() + 6) % 7;
const month = (t: number, plus = 0): number => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth() + plus, 1).getTime(); };
const hour = (t: number): number => { const d = new Date(t); return t - (d.getMinutes() * 60 + d.getSeconds()) * 1000 - d.getMilliseconds(); };

/** Claude Code gibt es seit 2025. Was älter sein will, kommt von einer falschen Uhr oder einem falschen PC */
const EARLIEST = Date.UTC(2024, 0, 1);
export const oldest = (all: readonly number[], now: number): number => { const l = all.filter((x) => x > 0 && x <= now); return l.length ? Math.max(EARLIEST, Math.min(...l)) : 0; };

/** Anfang und Ende. since = älteste gezählte Antwort; free = zwei Tage, beide zählen ganz */
export function range(p: Period, now: number, since: number, free?: readonly [number, number]): [from: number, to: number] {
  switch (p) {
    case 'stunde': return [hour(now), hour(now) + HOUR];
    case 'heute': return [day(now), day(now, 1)];
    case 'gestern': return [day(now, -1), day(now)];
    case 'woche': return [day(now, -weekday(now)), day(now, 7 - weekday(now))];
    case 'tage7': return [day(now, -6), day(now, 1)];
    case 'monat': return [month(now), month(now, 1)];
    case 'tage30': return [day(now, -29), day(now, 1)];
    case 'gesamt': return [day(since || now), day(now, 1)];
    case 'frei': { const [a, b] = free ?? [now, now]; return [day(Math.min(a, b)), day(Math.max(a, b), 1)]; }
  }
}

const next = (t: number, s: Step): number => (s === 'stunde' ? hour(t) + HOUR : s === 'tag' ? day(t, 1) : s === 'woche' ? day(t, 7 - weekday(t)) : month(t, 1));
/** Grenzen der Abschnitte. Der erste und der letzte können kürzer sein. undefined = zu viele */
export function edges(from: number, to: number, s: Step): number[] | undefined {
  const out = [from];
  for (let t = next(from, s); t < to; t = next(t, s)) { out.push(t); if (out.length >= MAX_EDGES) return undefined; }
  return [...out, to];
}
/** Feinste Einteilung, die noch höchstens so viele Balken ergibt */
export const fitting = (from: number, to: number, bars = 45): Step => STEPS.find((s) => (edges(from, to, s)?.length ?? Infinity) <= bars + 1) ?? 'monat';
