import assert from 'node:assert/strict';
import { test } from 'node:test';
import { arrowHead, COLORS, dragged, nextNumber, sizes, type Mark } from '../src/aufnahme/marken';

test('Aus einem Zug wird eine Markierung, aus einem Klick keine', () => {
  const c = COLORS.red;
  assert.deepEqual(dragged('rect', [[40, 50], [10, 20]], c, 3), { type: 'rect', box: [40, 50, 10, 20], color: c, width: 3 });
  assert.deepEqual(dragged('arrow', [[0, 0], [3, 0]], c, 3), { type: 'arrow', line: [0, 0, 3, 0], color: c, width: 3 });
  assert.equal(dragged('rect', [[5, 5], [7, 3]], c, 3), undefined); assert.equal(dragged('arrow', [[5, 5]], c, 3), undefined); assert.equal(dragged('pen', [[5, 5]], c, 3), undefined);
  assert.equal(dragged('pen', [[5, 5], [6, 5]], c, 3)?.type, 'pen');
});
test('Nummern zählen weiter, Strich und Schrift wachsen mit dem Bild', () => {
  const n = (k: number): Mark => ({ type: 'number', x: 0, y: 0, n: k, size: 16, color: COLORS.red, width: 2 });
  assert.deepEqual([nextNumber([]), nextNumber([n(1), dragged('rect', [[0, 0], [9, 9]], COLORS.red, 2)!, n(2)])], [1, 3]);
  // Dieselben Werte wie recorder/annotate.py
  assert.deepEqual([sizes(200, 100), sizes(1920, 1080), sizes(7680, 2160)], [{ stroke: 2, text: 16 }, { stroke: 5, text: 38 }, { stroke: 8, text: 48 }]);
});
test('Die Pfeilspitze liegt genau am Ende und zeigt in Richtung des Zuges', () => {
  const [tip, a, b] = arrowHead([0, 0, 100, 0], 3), r = (p: number[]) => p.map(Math.round);
  assert.deepEqual([r(tip), r(a), r(b)], [[100, 0], [78, -11], [78, 11]]);
});
