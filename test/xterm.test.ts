/** Das echte xterm.js, so eingestellt und verdrahtet wie in der Oberfläche, nur ohne Fenster */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Terminal } from '@xterm/xterm';
import { mend, wire } from '../src/renderer/xterm';
import { WINDOWS_11, windowsBuild } from '../src/shared/env';

const make = (o: object = {}): { term: Terminal; said: string[]; put: ReturnType<typeof wire>; done(): Promise<void>; rows(): string[] } => {
  const term = new Terminal({ allowProposedApi: true, cols: 20, rows: 5, scrollback: 100, ...o }), said: string[] = []; mend(term);
  return {
    term, said, put: wire(term, (d) => { said.push(d); }), rows: () => Array.from({ length: term.rows }, (_, y) => term.buffer.active.getLine(term.buffer.active.baseY + y)!.translateToString(true)),
    // Bleibt xterm stehen, kommt der Rückruf nie
    done: () => new Promise((ok, no) => { const late = setTimeout(() => no(new Error('xterm verarbeitet nichts mehr')), 2000); term.write('', () => { clearTimeout(late); ok(); }); }),
  };
};
const ASKS = '\x1b[c\x1b[>c\x1b[5n\x1b[6n\x1b[?6n\x1b[?2004$p\x1b[4$p\x1bP$qm\x1b\\', CORNER = '\x1b[5;20H';

test('CSI 1 J ganz unten rechts leert den Schirm, und das Terminal lebt weiter', async () => {
  for (const [name, before] of [['frischer Schirm', ''], ['nach dem Löschen des Verlaufs', 'z\r\n'.repeat(30) + '\x1b[3J'], ['mit Verlauf', 'z\r\n'.repeat(30)], ['andere Ansicht', '\x1b[?1049h']] as const) for (const erase of ['\x1b[1J', '\x1b[?1J', '\x1b[1;0J']) {
    const t = make(); t.put(before + '\x1b[H' + 'x'.repeat(100) + CORNER + erase); await t.done();
    assert.deepEqual([t.rows(), t.term.buffer.active.cursorY], [['', '', '', '', ''], 4], `${name}, ${JSON.stringify(erase)}`);
    // Im selben Stück geht es richtig weiter, und danach auch
    t.put(CORNER + erase + '\x1b[2;3Hda'); t.put('nach'); await t.done(); assert.deepEqual(t.rows(), ['', '  danach', '', '', ''], name);
  }
});

test('Jedes andere Löschen bleibt, wie xterm es macht, auch geschützte Zeichen bleiben stehen', async () => {
  const full = async (s: string): Promise<string[]> => { const t = make(); t.put('\x1b[1"qge\x1b[0"q' + 'x'.repeat(98) + s); await t.done(); return t.rows().map((r) => r.replace(/x+/g, 'x')); };
  assert.deepEqual(await full(CORNER + '\x1b[?1J'), ['ge', '', '', '', '']); assert.deepEqual(await full(CORNER + '\x1b[1J'), ['', '', '', '', '']);
  assert.deepEqual(await full('\x1b[3;5H\x1b[1J'), ['', '', '     x', 'x', 'x']); assert.deepEqual(await full('\x1b[3;5H\x1b[J'), ['gex', 'x', 'x', '', '']); assert.deepEqual(await full('\x1b[5;19H\x1b[1J'), ['', '', '', '', '                   x']);
});

test('Was im Verlauf gefragt wurde, bleibt ohne Antwort; was jetzt gefragt wird, bekommt eine', async () => {
  const live = make(); live.put(ASKS); await live.done(); assert.equal(live.said.length, 8, JSON.stringify(live.said));
  const t = make(); t.put(ASKS + 'alt', 7); t.put(ASKS, 0); await t.done(); assert.deepEqual(t.said, []);
  t.put('\x1b[5n'); await t.done(); assert.deepEqual(t.said, ['\x1b[0n']);
  // Läuft schon etwas, wenn der Verlauf kommt, und folgt gleich wieder etwas: Nur das Stück dazwischen schweigt
  t.put('\x1b[c'); t.put('\x1b[6n', 0); t.put('\x1b[>c'); await t.done(); assert.deepEqual(t.said.slice(1), ['\x1b[?1;2c', '\x1b[>0;276;0c']);
});

test('Was ein Mensch tippt, während der Verlauf hereinkommt, geht nicht verloren', async () => {
  const t = make(), keys = ['ls\r', '\x1b[A', '\x1b[1;5C', '\x1bOP', '\x1b[3~', '\x1b[200~c\x1b[6n\x1b[201~', '\x1bP', '\x1b]', '\x1b', '\x03'];
  t.term.parser.registerOscHandler(777, () => { for (const k of keys) t.term.input(k); return true; });
  t.put(ASKS + '\x1b]777;\x07' + ASKS, 0); await t.done(); assert.deepEqual(t.said, keys);
});

test('Der Blick: Nur ein Programm, das am Ende des Verlaufs noch danach fragt, erfährt davon, und einmal', async () => {
  const t = make(); t.put('\x1b[?1004h\x1b[?1004l$ ', 0); await t.done(); assert.deepEqual(t.said, []);
  const on = make(); on.put('\x1b[?1004h', 9); await on.done(); assert.deepEqual(on.said, []); on.put('\x1b[?1004hClaude', 0); await on.done(); assert.deepEqual(on.said, ['\x1b[O']);
  // Endet der Verlauf mit einer Größe, kommt kein letztes Stück: Dann ist es so weit, sobald es läuft
  const cut = make(); cut.put('\x1b[?1004h', 1); await cut.done(); cut.put('weiter'); await cut.done(); cut.put('mehr'); await cut.done(); assert.deepEqual(cut.said, ['\x1b[O']);
});

test('Windows-Version: aus der Angabe des Systems, unbekannt gilt Windows 11, und xterm bricht nur dort selbst um', async () => {
  assert.deepEqual([['win32', '10.0.26200'], ['win32', '10.0.19045.5247'], ['win32', ''], ['win32', 'unbekannt'], ['linux', '6.8.0'], ['darwin', '27.2.0']].map(([p, v]) => windowsBuild(p, v)), [26200, 19045, WINDOWS_11, WINDOWS_11, 0, 0]);
  const wide = async (windowsPty: object): Promise<string> => { const t = make({ windowsPty }); t.put('abcdefghijklmnopqrstuvwxyz\r\n'); await t.done(); t.term.resize(40, 5); return t.rows()[0]; };
  assert.deepEqual([await wide({ backend: 'conpty', buildNumber: 19045 }), await wide({ backend: 'conpty', buildNumber: 26200 }), await wide({})], ['abcdefghijklmnopqrst', 'abcdefghijklmnopqrstuvwxyz', 'abcdefghijklmnopqrstuvwxyz']);
});
