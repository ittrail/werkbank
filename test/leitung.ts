/** Für die Tests der Verbindungen: eine Leitung im Speicher, an der jemand mitlesen, verändern und abreißen kann. */
import { Duplex } from 'node:stream';

export type Side = 'a' | 'b';
/** Bekommt jedes Stück, das die Seite absendet, und gibt zurück, was ankommt; null = die Leitung reißt genau hier. n zählt beide Richtungen ab 1. */
export type Tap = (chunk: Buffer, from: Side, n: number) => Buffer | null;
export interface Pair { a: Duplex; b: Duplex; /** Stücke bisher */ count(): number; /** abgesandt, aber drüben noch nicht abgenommen */ waiting(): number }

export function line(tap: Tap = (c) => c): Pair {
  let n = 0, waiting = 0;
  const ends = {} as Record<Side, Duplex>, more: Partial<Record<Side, () => void>> = {};
  const make = (me: Side, other: Side): Duplex => new Duplex({
    highWaterMark: 32 * 1024,
    read() { const m = more[me]; more[me] = undefined; m?.(); },
    write(chunk: Buffer, _e, cb) {
      setImmediate(() => {
        const to = ends[other], c = tap(chunk, me, ++n);
        if (c === null) { ends.a.destroy(); ends.b.destroy(); return cb(); }
        if (to.destroyed) return cb();
        waiting += c.length;
        const taken = (): void => { waiting -= c.length; cb(); };
        if (to.push(c)) taken(); else more[other] = taken; // erst weiter, wenn drüben jemand liest
      });
    },
    final(cb) { setImmediate(() => { if (!ends[other].destroyed) ends[other].push(null); cb(); }); },
    destroy(e, cb) { setImmediate(() => ends[other].destroy()); cb(e); },
  });
  ends.a = make('a', 'b'); ends.b = make('b', 'a');
  return { ...ends, count: () => n, waiting: () => waiting };
}

/** Ergebnis oder Fehlercode, damit man beide Seiten nebeneinander vergleichen kann */
export const outcome = <X>(p: Promise<X>): Promise<{ ok: X; code?: undefined } | { ok?: undefined; code: string }> =>
  p.then((ok) => ({ ok }), (e: Error & { code?: string }) => { if (!e.code) throw e; return { code: e.code }; });
export const closed = (...s: { destroyed: boolean; once(e: 'close', fn: () => void): unknown }[]): Promise<unknown> => Promise.all(s.map((x) => x.destroyed || new Promise<void>((r) => { x.once('close', r); })));
