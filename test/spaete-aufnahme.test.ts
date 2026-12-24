/** Eine Aufnahme ist beendet, und ihre Seite soll aufgehen, auch wenn sie erst spät in der Liste steht. Die Uhr ist künstlich. */
import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { showRecorded } from '../src/renderer/recorded';

function scene(t: TestContext) {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] });
  const s = { listed: false, recording: false, here: true, seen: [] as string[], pass: (ms: number): void => { for (let i = 0; i < ms; i += 100) t.mock.timers.tick(100); } };
  showRecorded({ listed: () => s.listed, recording: () => s.recording, open: () => { s.seen.push('Aufnahme'); }, page: () => { s.seen.push('Projekt'); return () => s.here; } });
  return s;
}

test('Steht sie gleich oder nach kurzem Warten in der Liste, geht nur sie auf', (t) => {
  const s = scene(t); s.recording = true; s.pass(500); s.listed = true; s.pass(500); assert.deepEqual(s.seen, []);
  s.recording = false; s.pass(100); assert.deepEqual(s.seen, ['Aufnahme']); s.pass(90_000); assert.deepEqual(s.seen, ['Aufnahme']);
});

test('Kommt sie erst nach der Projektseite, geht sie noch auf, solange der Mensch dort ist', (t) => {
  const s = scene(t); s.pass(7900); assert.deepEqual(s.seen, []); s.pass(200); assert.deepEqual(s.seen, ['Projekt']);
  s.pass(40_000); s.listed = true; s.pass(100); assert.deepEqual(s.seen, ['Projekt', 'Aufnahme']); s.pass(60_000); assert.equal(s.seen.length, 2);
});

test('Wer weitergegangen ist, wird nicht zurückgeholt, auch nicht, wenn er wiederkommt', (t) => {
  const s = scene(t); s.pass(9000); s.here = false; s.pass(200); s.here = true; s.listed = true; s.pass(60_000); assert.deepEqual(s.seen, ['Projekt']);
});

test('Läuft schon die nächste Aufnahme, bleibt deren Fenster vorn', (t) => {
  const early = scene(t); early.recording = true; early.listed = true; early.pass(8100); early.recording = false; early.pass(60_000); assert.deepEqual(early.seen, []);
  t.mock.timers.reset();
  const late = scene(t); late.pass(9000); late.recording = true; late.pass(100); late.listed = true; late.recording = false; late.pass(60_000); assert.deepEqual(late.seen, ['Projekt']);
});

test('Nach gut einer Minute ist Schluss', (t) => { const s = scene(t); s.pass(70_000); s.listed = true; s.pass(60_000); assert.deepEqual(s.seen, ['Projekt']); });
