import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Rect } from '../src/aufnahme/botschaft';
import { between, chosen, clip, frames, screenAt, toScreen, type Screen } from '../src/aufnahme/flaeche';

// Drei Bildschirme, jeder anders skaliert: in der Mitte 4K mit 150 %, links tiefer Full HD mit 100 %, rechts höher ein hochkanter mit 125 %
const MID: Screen = { x: 0, y: 0, width: 3840, height: 2160, scale: 1.5 }, LEFT: Screen = { x: -1920, y: 700, width: 1920, height: 1080, scale: 1 }, RIGHT: Screen = { x: 3840, y: -400, width: 1440, height: 2560, scale: 1.25 }, ALL = [MID, LEFT, RIGHT];
const right = (r: Rect) => [r[0], r[1], r[0] + r[2], r[1] + r[3]], inside = (a: Rect, b: Rect) => clip(a, b)?.join() === a.join();

test('Punkte einer Seite werden echte Bildpunkte, auch wenn die Maus den Bildschirm verlässt', () => {
  assert.deepEqual(toScreen(MID, MID.scale, [100, 200]), [150, 300]); assert.deepEqual(toScreen(LEFT, LEFT.scale, [100, 200]), [-1820, 900]); assert.deepEqual(toScreen(RIGHT, RIGHT.scale, [0, 0]), [3840, -400]);
  assert.deepEqual(toScreen(MID, 1.5, [2560, 1440]), [3840, 2160]); assert.deepEqual(toScreen(MID, MID.scale, [-100, 500]), [-150, 750], 'nach links hinaus zählt es in den Punkten des ersten weiter');
  assert.deepEqual(toScreen({ x: 10, y: 0, width: 1366, height: 768 }, 1.25, [1092.8, 614.4]), [1376, 768], 'krumme Breite: 1366 Punkte sind bei 125 % 1092,8');
});

test('Klick, Versehen, Rechteck', () => {
  assert.deepEqual(chosen(ALL, [-5, 900], [-3, 898]), [-1920, 700, 1920, 1080]); assert.deepEqual(chosen(ALL, [3841, -399], [3841, -399]), [3840, -400, 1440, 2560]);
  assert.equal(chosen(ALL, [10, 10], [20, 100]), undefined); assert.equal(chosen(ALL, [10, 10], [12, 100]), undefined); assert.deepEqual(chosen(ALL, [30, 40], [14, 24]), [14, 24, 16, 16]);
  assert.deepEqual(chosen(ALL, [200, 1000], [-300, 800]), [-300, 800, 500, 200], 'über zwei Bildschirme, von rechts unten nach links oben');
  assert.deepEqual(chosen(ALL, [3800, 100], [9999, 300]), [3800, 100, 1480, 200], 'draußen gibt es nichts aufzunehmen');
  assert.equal(screenAt(ALL, [-1000, 100]), LEFT, 'in der Lücke gilt der nächste'); assert.deepEqual(between([5, 1], [2, 9]), [2, 1, 3, 8]);
});

test('Der Rahmen liegt außen, nie im Bereich und nie auf einem fremden Bildschirm', () => {
  for (const s of ALL) {
    const r: Rect = [s.x + 200, s.y + 300, 401, 203], [f, ...more] = frames(r, ALL, true), bars = f.bars.map(([x, y, w, h]) => [f.window[0] + x, f.window[1] + y, w, h] as Rect);
    assert.equal(more.length, 0); assert.equal(f.screen, s); assert.equal(bars.length, 4);
    for (const b of bars) { assert.equal(clip(b, r), undefined); assert.ok(inside(b, f.window)); }
    const out = Math.ceil(s.scale) + Math.round(3 * s.scale); assert.deepEqual(right(f.window), [r[0] - out, r[1] - out, r[0] + 401 + out, r[1] + 203 + out]);
  }
  const two = frames([-300, 800, 700, 200], ALL, false); assert.deepEqual(two.map((f) => [f.screen, f.bars.length]), [[MID, 3], [LEFT, 3]], 'über zwei Bildschirme: jeder zeichnet seine drei Seiten');
  for (const f of two) assert.ok(inside(f.window, [f.screen.x, f.screen.y, f.screen.width, f.screen.height]));
});

test('Ganzer Bildschirm: Rahmen innen, wo ihn die Aufnahme nicht sieht, sonst keiner', () => {
  const r: Rect = [-1920, 700, 1920, 1080], [f] = frames(r, ALL, true); assert.deepEqual(f.window, r); assert.equal(f.bars.length, 4); assert.deepEqual(f.bars[1], [0, 1077, 1920, 3]);
  assert.deepEqual(frames(r, ALL, false), []);
  const edge: Rect = [0, 100, 500, 500]; assert.equal(frames(edge, ALL, false)[0].bars.length, 3); assert.equal(frames(edge, ALL, true)[0].bars.length, 4);
  for (const f of frames(edge, ALL, false)) for (const [x, y, w, h] of f.bars) assert.equal(clip([f.window[0] + x, f.window[1] + y, w, h], edge), undefined);
});

test('Gestrichelt: Lücken, aber dieselbe Lage', () => {
  const r: Rect = [100, 100, 300, 200], whole = frames(r, [LEFT, { ...LEFT, x: 0, y: 0 }], true)[0], parts = frames(r, [LEFT, { ...LEFT, x: 0, y: 0 }], true, true)[0];
  assert.deepEqual(parts.window, whole.window); assert.ok(parts.bars.length > 20); assert.ok(parts.bars.every((p) => whole.bars.some((b) => inside(p, b)))); assert.ok(parts.bars.every(([, , w, h]) => w > 0 && h > 0 && Math.max(w, h) <= 12));
});
