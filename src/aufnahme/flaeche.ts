/**
 * Rechnen mit Bereichen über mehrere Bildschirme, auch wenn jeder anders skaliert ist. Alles in echten Bildpunkten; nur toScreen() kennt die Punkte einer Seite.
 * Ohne Electron und ohne Systemaufrufe, damit test/flaeche.test.ts auch Anordnungen prüft, die es am Schreibtisch nicht gibt.
 */
import type { Rect } from './botschaft';

export interface Area { x: number; y: number; width: number; height: number }
export interface Screen extends Area { scale: number }
export type Point = [x: number, y: number];

export const rectOf = (a: Area): Rect => [a.x, a.y, a.width, a.height];
/** Was von a in b liegt */
export function clip([ax, ay, aw, ah]: Rect, [bx, by, bw, bh]: Rect): Rect | undefined {
  const x = Math.max(ax, bx), y = Math.max(ay, by), w = Math.min(ax + aw, bx + bw) - x, h = Math.min(ay + ah, by + bh) - y;
  return w > 0 && h > 0 ? [x, y, w, h] : undefined;
}
/** Von einem Punkt in einem Fenster, das genau diesen Bildschirm füllt; k = devicePixelRatio der Seite. Gilt auch, wenn die Maus beim Ziehen längst auf einem anderen steht: Windows zählt dann in den Punkten des ersten weiter */
export const toScreen = (s: Area, k: number, [x, y]: Point): Point => [Math.round(s.x + x * k), Math.round(s.y + y * k)];
export const between = ([ax, ay]: Point, [bx, by]: Point): Rect => [Math.min(ax, bx), Math.min(ay, by), Math.abs(ax - bx), Math.abs(ay - by)];

/** Der Bildschirm an dieser Stelle, sonst der nächste */
export function screenAt<S extends Area>(screens: S[], [x, y]: Point): S {
  const far = (s: S): number => Math.max(s.x - x, 0, x - (s.x + s.width - 1)) + Math.max(s.y - y, 0, y - (s.y + s.height - 1));
  return screens.reduce((a, b) => (far(b) < far(a) ? b : a));
}
const CLICK = 5, SMALLEST = 16;
/** Was mit der Maus gewählt wurde: Ein Klick meint den ganzen Bildschirm, ein zu kleines Rechteck war ein Versehen (undefined), und über den Rand der Bildschirme hinaus gibt es nichts zu sehen */
export function chosen<S extends Area>(screens: S[], from: Point, to: Point): Rect | undefined {
  const box = between(from, to);
  if (box[2] < CLICK && box[3] < CLICK) return rectOf(screenAt(screens, to));
  const x = Math.min(...screens.map((s) => s.x)), y = Math.min(...screens.map((s) => s.y)), all: Rect = [x, y, Math.max(...screens.map((s) => s.x + s.width)) - x, Math.max(...screens.map((s) => s.y + s.height)) - y], r = clip(box, all);
  return r && r[2] >= SMALLEST && r[3] >= SMALLEST ? r : undefined;
}

/** Abstand und Stärke des Rahmens bei Skalierung 1 */
const GAP = 1, THICK = 3, DASH = 12;
/**
 * Der Rahmen um einen Bereich, je Bildschirm ein Fenster mit seinen Balken (Lage im Fenster). Er liegt außen herum und nie auf einem anderen Bildschirm.
 * Reicht der Bereich bis an den Rand, ist außen kein Platz: Dann liegt der Balken innen, aber nur mit inside, also wenn ihn die Aufnahme nicht sieht.
 */
export function frames<S extends Screen>(rect: Rect, screens: S[], inside: boolean, dashed = false): { screen: S; window: Rect; bars: Rect[] }[] {
  return screens.flatMap((screen) => {
    const area = rectOf(screen);
    if (!clip(rect, area)) return [];
    const [x, y, w, h] = rect, k = Math.max(1, screen.scale), gap = Math.ceil(GAP * k), thick = Math.round(THICK * k), out = gap + thick, [sx, sy, sw, sh] = area;
    const around = clip([x - out, y - out, w + 2 * out, h + 2 * out], area)!;
    // Eine Seite je Kante, die auf diesem Bildschirm liegt: davor, oder am Rand des Bildschirms nach innen gerückt
    const edge = (at: number, first: boolean, from: number, size: number): [number, number] | undefined => {
      if (first ? at < from : at > from + size) return undefined; // Die Kante liegt auf einem anderen Bildschirm
      const free = first ? at - from : from + size - at;
      if (free >= out) return [first ? at - out : at + gap, thick];
      return inside ? [first ? from : from + size - thick, thick] : undefined;
    };
    const side = (e: [number, number] | undefined, make: (e: [number, number]) => Rect): Rect[] => (e ? [make(e)] : []);
    const bars = [
      ...side(edge(y, true, sy, sh), ([at, n]) => [around[0], at, around[2], n]), ...side(edge(y + h, false, sy, sh), ([at, n]) => [around[0], at, around[2], n]),
      ...side(edge(x, true, sx, sw), ([at, n]) => [at, around[1], n, around[3]]), ...side(edge(x + w, false, sx, sw), ([at, n]) => [at, around[1], n, around[3]]),
    ];
    if (!bars.length) return [];
    const parts = dashed ? bars.flatMap((b) => dashes(b, Math.round(DASH * k))) : bars;
    return [{ screen, window: around, bars: parts.map(([bx, by, bw, bh]) => [bx - around[0], by - around[1], bw, bh] as Rect) }];
  });
}
/** Zerlegt einen Balken in Striche mit gleich langen Lücken */
function dashes([x, y, w, h]: Rect, n: number): Rect[] {
  const out: Rect[] = [], long = Math.max(w, h);
  for (let at = 0; at < long; at += 2 * n) { const len = Math.min(n, long - at); out.push(w > h ? [x + at, y, len, h] : [x, y + at, w, len]); }
  return out;
}
