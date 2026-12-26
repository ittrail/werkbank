/** Tokens zählen: Jede Antwort genau einmal, gleich in wie vielen Zeilen und Dateien sie steht, auch nach Abbruch und Neustart. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { Counter, type FromCounter } from '../src/kern/zaehler';
import type { Tokens } from '../src/shared/types';

const D = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-zähler mit Leerzeichen-')));
after(() => fs.promises.rm(D, { recursive: true, force: true }));
const T = '2026-12-24T10:15:00.000Z', H = String(Date.parse(T) / 3_600_000 | 0);
const answer = (id: string, out: number, o: { at?: string; model?: string; input?: number; read?: number; write?: number; more?: object } = {}): string => JSON.stringify({
  parentUuid: null, cwd: 'C:\\Projects\\größe', type: 'assistant', timestamp: o.at ?? T, ...o.more,
  message: { id, model: o.model ?? 'claude-opus-5-6', content: [{ type: 'text', text: 'x' }], usage: { input_tokens: o.input ?? 1, output_tokens: out, cache_read_input_tokens: o.read ?? 0, cache_creation_input_tokens: o.write ?? 0 } },
}) + '\n';
let n = 0;
/** Ein eigener Ordner mit Verläufen und Ablage. again() ist ein Neustart */
function place(): { put(rel: string, text: string): void; add(rel: string, text: string): void; dir: string; root: string; start(): Counter; said: FromCounter[] } {
  const at = path.join(D, String(++n)), root = path.join(at, 'projects'), dir = path.join(at, 'cache'), said: FromCounter[] = [], file = (rel: string): string => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); return f; };
  return { root, dir, said, put: (rel, text) => fs.writeFileSync(file(rel), text), add: (rel, text) => fs.appendFileSync(file(rel), text), start: () => new Counter(root, dir, (m) => said.push(m)) };
}
const go = async (c: Counter): Promise<Counter> => { await c.run(c.list()); return c; };
function sum(c: Counter, id?: string): Tokens {
  const out: Tokens = [0, 0, 0, 0, 0];
  for (const [k, s] of Object.entries(c.counts)) if (!id || k === id) for (const h of Object.values(s.hours)) for (const t of Object.values(h)) t.forEach((x, i) => { out[i] += x; });
  return out;
}

test('Eine Antwort in mehreren Zeilen zählt einmal, mit ihrer größten Zahl; Agents zählen zur Sitzung und extra', async () => {
  const p = place();
  p.put('p/s1.jsonl', '{"type":"summary"}\n' + answer('a', 3, { read: 100, write: 7 }) + answer('a', 40, { read: 100, write: 7 }) + answer('a', 40, { read: 100, write: 7 }) + answer('b', 5, { model: 'claude-haiku-5-5' }));
  p.put('p/s1/subagents/agent-1.jsonl', answer('c', 10)); p.put('p/s1/subagents/workflows/w1/agent-2.jsonl', answer('d', 20)); p.put('p/s1/tool-results/x.jsonl', answer('nein', 999));
  const c = await go(p.start());
  assert.deepEqual(c.counts, { s1: { cwd: 'C:\\Projects\\größe', hours: { [H]: { 'claude-opus-5-6': [70, 30, 3, 100, 7], 'claude-haiku-5-5': [5, 0, 1, 0, 0] } } } });
  assert.deepEqual(p.said.at(-1), { type: 'progress', done: 1 }); assert.ok(p.said.some((m) => m.type === 'counts' && m.counts.s1));
});

test('Endet ein Lauf mitten in einer Antwort, ersetzt der Rest sie, auch nach einem Neustart', async () => {
  const p = place();
  p.put('p/s.jsonl', answer('a', 3)); let c = await go(p.start()); assert.equal(sum(c)[0], 3);
  p.add('p/s.jsonl', answer('a', 50)); await go(c); assert.equal(sum(c)[0], 50); c.save();
  p.add('p/s.jsonl', answer('a', 80) + answer('b', 1)); c = await go(p.start()); assert.deepEqual(sum(c), [81, 0, 2, 0, 0]);
});

test('Eine halbe Zeile wartet, bis sie ganz ist', async () => {
  const p = place(), line = answer('a', 9);
  p.put('p/s.jsonl', line.slice(0, 60)); const c = await go(p.start()); assert.equal(sum(c)[0], 0);
  p.add('p/s.jsonl', line.slice(60, -1)); await go(c); assert.equal(sum(c)[0], 0);
  p.add('p/s.jsonl', '\n'); await go(c); assert.equal(sum(c)[0], 9);
});

test('Absturz zwischen den beiden Dateien: Der nächste Lauf liest noch einmal und zählt nichts doppelt und nichts zu wenig', async () => {
  const p = place(); p.put('p/s.jsonl', answer('a', 1));
  (await go(p.start())).save(); const old = fs.readFileSync(path.join(p.dir, 'verbrauch.json'));
  p.add('p/s.jsonl', answer('b', 2)); p.put('p/t.jsonl', answer('c', 4)); (await go(p.start())).save();
  fs.writeFileSync(path.join(p.dir, 'verbrauch.json'), old);
  const c = await go(p.start()); assert.equal(sum(c)[0], 7); c.save();
  assert.equal(fs.statSync(path.join(p.dir, 'verbrauch-ids.bin')).size, 3 * 8);
  fs.writeFileSync(path.join(p.dir, 'verbrauch.json'), '{kaputt'); assert.equal(sum(await go(p.start()))[0], 7, 'unlesbar heißt von vorn');
});

test('Eine fortgesetzte Sitzung kopiert den alten Verlauf mit: Nur das Neue zählt dazu, auch nach einem Neustart', async () => {
  const p = place(), old = answer('a', 10) + answer('b', 20);
  p.put('p/alt.jsonl', old); (await go(p.start())).save();
  p.put('p/neu.jsonl', old + answer('c', 5)); const c = await go(p.start());
  assert.equal(sum(c)[0], 35); assert.equal(sum(c, 'neu')[0], 5);
});

test('Dasselbe, wenn die Kopie beim ersten Lesen erst halb da ist, auch mitten in einem großen Verlauf beendet', async () => {
  const p = place(); p.put('p/alt.jsonl', answer('a', 1) + answer('b', 2) + answer('c', 3)); p.put('p/neu.jsonl', answer('a', 1)); let c = await go(p.start()); c.save();
  p.add('p/neu.jsonl', answer('b', 2) + answer('c', 3) + answer('d', 4)); await go(c); assert.equal(sum(c)[0], 10); c = await go(p.start()); assert.equal(sum(c)[0], 10);
  // Größer als ein Lesestück, und nach dem ersten Stück ist Schluss: Dort steht noch eine Antwort offen, und der Verlauf ist Wochen alt
  const q = place(), filler = JSON.stringify({ type: 'user', x: 'y'.repeat(9 * 1024 * 1024) }) + '\n', file = path.join(q.root, 'p/groß.jsonl');
  q.put('p/alt.jsonl', answer('a', 1) + answer('b', 2)); (await go(q.start())).save();
  q.put('p/groß.jsonl', answer('a', 1) + answer('n', 10) + filler + answer('n', 30) + answer('b', 2) + answer('e', 5)); const old = new Date(Date.now() - 20 * 86_400_000), whole = fs.readFileSync(file); fs.utimesSync(file, old, old);
  c = q.start(); const read = fs.readSync; let n = 0;
  (fs as any).readSync = (...a: any[]) => { if (a[1].length > 1e6 && n++) throw new Error('beendet'); return (read as any)(...a); }; try { await go(c); } finally { (fs as any).readSync = read; }
  assert.equal(n, 2); assert.equal(sum(c)[0], 13); c.save(); assert.ok(whole.length > 9e6); c = await go(q.start()); assert.equal(sum(c)[0], 38);
});

test('Viele Antworten: Was schon zählt, wird auch nach dem Umpacken wiedererkannt', async () => {
  const p = place(), many = (from: number, to: number): string => Array.from({ length: to - from }, (_, i) => answer(`v${from + i}`, 1)).join('');
  p.put('p/s.jsonl', many(0, 25_000)); const c = await go(p.start()); p.put('p/t.jsonl', many(0, 25_010)); await go(c); assert.equal(sum(c)[0], 25_010); c.save(); p.put('p/u.jsonl', many(24_990, 25_020)); assert.equal(sum(await go(p.start()))[0], 25_020);
});

test('Ein kürzer gewordener oder gelöschter Verlauf lässt die Summen stehen', async () => {
  const p = place(); p.put('p/s.jsonl', answer('a', 10) + answer('b', 20)); p.put('p/t.jsonl', answer('t', 7)); const c = await go(p.start());
  p.put('p/s.jsonl', answer('b', 20) + answer('c', 1)); fs.rmSync(path.join(p.root, 'p/t.jsonl')); await go(c); assert.equal(sum(c)[0], 38);
});

test('Was nur so aussieht, zählt nicht: Text über usage, Ergebnisse von Agents, Nullen, kaputte Zeilen, fehlende Zeit', async () => {
  const p = place(), u = { usage: { output_tokens: 500 } };
  p.put('p/s.jsonl', JSON.stringify({ type: 'user', timestamp: T, toolUseResult: u, message: { content: '"type":"assistant"' } }) + '\n' + JSON.stringify({ type: 'user', timestamp: T, toolUseResult: { ...u, x: { type: 'assistant' } } }) + '\n'
    + answer('z', 0, { input: 0, model: '<synthetic>' }) + '{"type":"assistant","message":{"usage":{"output_tokens":5\n' + answer('ohne', 5, { at: 'gestern' }) + answer('minus', -5, { input: 0 }) + answer('gut', 2, { more: { isSidechain: true } }));
  assert.deepEqual(sum(await go(p.start())), [2, 2, 1, 0, 0]);
});

test('Antworten an den Grenzen der Lesestücke und hinter riesigen Zeilen gehen nicht verloren', async () => {
  const p = place(), filler = (mb: number): string => JSON.stringify({ type: 'user', x: 'y'.repeat(mb * 1024 * 1024) }) + '\n';
  let text = '';
  for (let i = 0; i < 24; i++) text += JSON.stringify({ type: 'user', x: 'y'.repeat(1024 * 1024 - 300 + i * 7) }) + '\n' + answer('k' + i, 1);
  p.put('p/s.jsonl', text + filler(45) + answer('ende', 100));
  assert.equal(sum(await go(p.start()))[0], 124);
});
