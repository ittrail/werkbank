/** Marken der Fragen (src/kern/fragen.ts) mit gestellter Uhr: wann eine gilt, für wen und wie lange. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Questions, STARTING, type Asking } from '../src/kern/fragen';
import { NotShown } from '../src/remote/types';

test('Marken der Fragen', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'], now: 1_000_000 });
  const go = (ms: number): void => { for (let i = 0; i < ms; i += 10) t.mock.timers.tick(10); };
  let asks: Asking | undefined, n = 0, told = 0;
  const make = (): Questions => { asks = undefined; told = 0; return new Questions({ asking: () => asks, tell: () => { told++; } }); };
  /** Claude fragt etwas: zuerst steht es in seiner Datei, gleich darauf auf dem Schirm */
  const ask = (q: Questions, painted = true): void => { asks = { stamp: `f${++n}`, at: Date.now() }; q.look('t'); if (painted) q.output('t'); };
  const ok = (q: Questions, viewer: string, mark: string, once = false): boolean => { try { q.check('t', viewer, { q: mark, once }); return true; } catch (e) { assert.ok(e instanceof NotShown); return false; } };

  await t.test('gilt, wenn das Bild ruht; bei einem Zähler nach einer Sekunde', () => {
    let q = make(); ask(q); go(290); assert.equal(q.mark('t', 'a'), ''); go(20); assert.ok(q.mark('t', 'a')); assert.equal(told, 1);
    q = make(); ask(q); for (let i = 0; i < 9; i++) { go(100); q.output('t'); } assert.equal(q.mark('t', 'a'), ''); for (let i = 0; i < 2; i++) { go(100); q.output('t'); } assert.ok(q.mark('t', 'a'));
  });
  await t.test('steht die Frage in der Datei und noch nicht auf dem Schirm, gibt es keine Marke', () => {
    const q = make(); q.output('t'); go(500); ask(q, false); go(1000); assert.equal(q.mark('t', 'a'), ''); q.output('t'); go(310); assert.ok(q.mark('t', 'a'));
  });
  await t.test('eine Taste ohne Wirkung: Nach drei Sekunden gilt das alte Bild wieder', () => {
    const q = make(); ask(q); go(310); q.typed('t', 'b'); go(2900); assert.equal(q.mark('t', 'a'), ''); go(200); assert.ok(ok(q, 'a', q.mark('t', 'a')));
  });
  await t.test('die erste Antwort gewinnt, auch wenn Claude seine Angabe zwischen zwei Fragen nicht erneuert', () => {
    const q = make(); ask(q); go(310); const [a, b] = [q.mark('t', 'a'), q.mark('t', 'b')];
    assert.ok(ok(q, 'a', a, true)); q.typed('t', 'a'); assert.equal(ok(q, 'b', b, true), false); assert.equal(ok(q, 'b', b), false); assert.equal(ok(q, 'a', a, true), false, 'zweimal dieselbe Antwort');
    q.output('t'); go(310); assert.ok(ok(q, 'b', q.mark('t', 'b'), true));
  });
  await t.test('wer selbst tippt, entwertet seine eigene Marke nicht', () => {
    const q = make(); ask(q); go(310); const a = q.mark('t', 'a'); for (let i = 0; i < 3; i++) { assert.ok(ok(q, 'a', a)); q.typed('t', 'a'); } assert.ok(ok(q, 'a', a, true), 'Pfeil hinunter, dann Enter');
  });
  await t.test('ohne offene Frage: Tippen ja, eine Antwort nein, und die Taste für eine eben beantwortete auch nicht', () => {
    const q = make(); assert.ok(ok(q, 'a', '')); assert.equal(ok(q, 'a', '', true), false);
    ask(q); go(310); const a = q.mark('t', 'a'); asks = undefined; assert.ok(ok(q, 'a', a)); q.typed('t', 'b'); assert.equal(ok(q, 'a', a), false); told = 0; q.look('t'); assert.deepEqual([told, q.mark('t', 'a')], [1, '']); assert.ok(ok(q, 'a', ''));
  });
  await t.test('beim Start: Vorausgetipptes darf hinein, eine Antwort nur auf das, was dasteht', () => {
    const q = make(); asks = { stamp: STARTING, at: Date.now() }; q.look('t'); assert.ok(ok(q, 'a', '')); assert.equal(ok(q, 'a', '', true), false); q.output('t'); go(310); assert.ok(ok(q, 'a', q.mark('t', 'a'), true));
  });
  await t.test('Unsinn als Marke', () => { const q = make(); ask(q); go(310); for (const x of ['', '.', '..', 'x'.repeat(200), `${asks!.stamp}`, `${asks!.stamp}.`, `${asks!.stamp}.0`]) assert.equal(ok(q, 'a', x, true), false, x); });
});
