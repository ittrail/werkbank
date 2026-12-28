/** Der Abschnitt „Dateien“: Reihenfolge, Zeilen des Baums, Tasten, Ansicht je Datei. Die Oberfläche dazu prüft test/ui-pruefung.mjs, Ansicht „dateien“. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { blocksOf, wbPath, inQuiet, isCut, joined, looksBinary, parentOf, plainPath, press, rootsOf, rowsOf, sameList, seek, sorted, tableOf, twinOf, viewOf, type Folder, type Row } from '../src/renderer/files';
import type { FileEntry } from '../src/shared/types';

const file = (name: string, size = 10, at = 1): FileEntry => ({ name, folder: false, size, at }), dir = (name: string): FileEntry => ({ name, folder: true, size: 0, at: 1 });
const names = (l: { name: string }[]): string => l.map((x) => x.name).join(' | ');
const ROOT = 'C:\\Projekte\\bahn';
const disk: Record<string, Folder> = {
  [ROOT]: { list: { dir: ROOT, rest: 0, entries: [dir('node_modules'), dir('server'), dir('web'), file('README.md')] } },
  [ROOT + '\\server']: { list: { dir: ROOT + '\\server', rest: 7, entries: [dir('alt'), file('store.ts'), file('stütze.csv')] } },
  [ROOT + '\\server\\alt']: { list: { dir: ROOT + '\\server\\alt', rest: 0, entries: [] } },
};
const rows = (open: string[], o: { q?: string; shut?: string[]; roots?: string[] } = {}): Row[] => rowsOf({ roots: o.roots ?? [ROOT], list: (d) => disk[d], open: new Set(open), q: o.q, shut: new Set(o.shut) });
const drawn = (l: Row[]): string => l.map((r) => '·'.repeat(r.level - 1) + (r.note ? `(${r.note}${r.n ?? ''})` : r.name + (r.folder ? (r.open ? '▾' : '▸') : ''))).join(' ');

test('Reihenfolge wie im Explorer: Ordner zuerst, Zahlen nach ihrem Wert, Groß und Klein gleich', () => {
  assert.equal(names(sorted([file('Bild 10.png'), file('Zeta.md'), dir('web'), file('Bild 2.png'), file('älter.txt'), dir('Docs'), file('alpha.md')])), 'Docs | web | alpha.md | älter.txt | Bild 2.png | Bild 10.png | Zeta.md');
});

test('Pfade auf drei Systemen', () => {
  assert.equal(joined('C:\\', 'a'), 'C:\\a'); assert.equal(joined('/', 'a'), '/a'); assert.equal(joined('/srv/x', 'a b'), '/srv/x/a b');
  assert.equal(parentOf('C:\\a'), 'C:\\'); assert.equal(parentOf('/a'), '/'); assert.equal(parentOf('/srv/x\\y'), '/srv'); assert.equal(parentOf(ROOT + '\\a'), ROOT);
  assert.deepEqual(rootsOf({ root: ROOT, dirs: ['D:\\Bilder', ROOT + '\\web', 'c:\\projekte\\BAHN', ''] }), [ROOT, 'D:\\Bilder'], 'was im Hauptordner liegt, steht nicht noch einmal da');
  assert.deepEqual(rootsOf({ root: ROOT + '\\web', dirs: [ROOT] }), [ROOT]);
  // Genau zwei Stücke, sonst fände das Protokoll wb:// die Datei nicht
  const url = new URL('wb://' + wbPath('c:\\projekte\\bahn', '/srv/Größe 50%/#1?.md', 12.4));
  assert.deepEqual(url.pathname.slice(1).split('/').map(decodeURIComponent), ['c:\\projekte\\bahn', '/srv/Größe 50%/#1?.md']); assert.equal(url.search, '?v=12');
  assert.ok(plainPath(ROOT)); assert.ok(!plainPath('/srv/a\nrm -rf x'));
});

test('Baum: ein Ordner beginnt mit seinem Inhalt, mehrere stehen alle oben', () => {
  assert.equal(drawn(rows([])), 'node_modules▸ server▸ web▸ README.md');
  assert.equal(drawn(rows([ROOT + '\\server', ROOT + '\\server\\alt', ROOT + '\\web'])), 'node_modules▸ server▾ ·alt▾ ··(empty) ·store.ts ·stütze.csv ·(rest7) web▾ ·(reading) README.md');
  assert.equal(drawn(rows([ROOT], { roots: [ROOT, 'D:\\Bilder'] })), 'bahn▾ ·node_modules▸ ·server▸ ·web▸ ·README.md Bilder▸');
  assert.equal(names(rows([], { roots: ['C:\\a\\web', 'D:\\web'] })), 'C:\\a\\web | D:\\web', 'gleiche Namen brauchen den Pfad');
  const r = rows([ROOT + '\\server']); assert.deepEqual(r.map((x) => [x.pos, x.of]), [[1, 4], [2, 4], [1, 4], [2, 4], [3, 4], [4, 4], [3, 4], [4, 4]]);
  assert.ok(r[0].quiet && !r[1].quiet); assert.ok(inQuiet(ROOT + '\\node_modules\\x\\y') && inQuiet('/srv/.git') && !inQuiet(ROOT + '\\server'));
});

test('Baum: Ein Ordner, der sich gerade nicht lesen lässt, behält seinen letzten Stand', () => {
  const of = (f: Folder): string => drawn(rowsOf({ roots: [ROOT], list: () => f, open: new Set() }));
  assert.equal(of({ bad: true }), '(unread)'); assert.equal(of({ bad: true, list: { dir: ROOT, rest: 0, entries: [file('a')] } }), '(stale) a');
});

test('Filter: findet auch in zugeklappten Ordnern, die geladen sind, und zeigt den Weg dorthin', () => {
  assert.equal(drawn(rows([], { q: 'ST' })), 'server▾ ·store.ts ·stütze.csv');
  assert.equal(drawn(rows([], { q: 'st', shut: [ROOT + '\\server'] })), 'server▸');
  assert.equal(drawn(rows([], { q: 'xyz' })), '');
  // Passt der Ordner selbst und nichts darin, zeigt er beim Aufmachen alles
  assert.equal(drawn(rows([], { q: 'alt' })), 'server▾ ·alt▸'); assert.equal(drawn(rows([ROOT + '\\server\\alt'], { q: 'alt' })), 'server▾ ·alt▾ ··(empty)');
});

test('Tasten nach dem Muster „tree“', () => {
  const r = rows([ROOT + '\\server']), at = (name: string): number => r.findIndex((x) => x.name === name), go = (from: string, key: string): unknown => press(r, at(from), key);
  assert.deepEqual(go('server', 'ArrowRight'), { to: at('alt') }); assert.deepEqual(go('web', 'ArrowRight'), { toggle: at('web') }); assert.equal(go('README.md', 'ArrowRight'), undefined);
  assert.deepEqual(go('store.ts', 'ArrowLeft'), { to: at('server') }); assert.deepEqual(go('server', 'ArrowLeft'), { toggle: at('server') }); assert.equal(go('web', 'ArrowLeft'), undefined);
  assert.deepEqual(go('README.md', 'ArrowDown'), { to: r.length - 1 }); assert.deepEqual(go('node_modules', 'ArrowUp'), { to: 0 }); assert.deepEqual(go('web', 'Home'), { to: 0 }); assert.deepEqual(go('web', 'End'), { to: r.length - 1 });
  assert.deepEqual(go('store.ts', 'Enter'), { run: at('store.ts') }); assert.deepEqual(go('web', ' '), { toggle: at('web') });
  assert.equal(press(r, r.findIndex((x) => x.note), 'Enter'), undefined, 'eine Notiz öffnet nichts');
  assert.equal(seek(r, 0, 's'), at('server')); assert.equal(seek(r, at('server'), 's'), at('store.ts')); assert.equal(seek(r, at('server'), 'ss'), at('store.ts')); assert.equal(seek(r, at('stütze.csv'), 's'), at('server'));
  assert.equal(seek(r, at('server'), 'stü'), at('stütze.csv')); assert.equal(seek(r, 0, 'q'), -1);
});

test('Ein unveränderter Ordner gilt als gleich, jede Änderung fällt auf', () => {
  const l = (...entries: FileEntry[]) => ({ dir: ROOT, rest: 0, entries });
  assert.ok(sameList(l(file('a')), l(file('a')))); assert.ok(!sameList(l(file('a')), l(file('b')))); assert.ok(!sameList(l(file('a')), l(file('a', 11)))); assert.ok(!sameList(l(file('a')), l(file('a', 10, 2)))); assert.ok(!sameList(l(file('a')), { ...l(file('a')), rest: 1 }));
});

test('Was sich wie zeigen lässt', () => {
  const want: Record<string, string> = { 'a.PNG': 'image', 'a.svg': 'image', 'a.pdf': 'pdf', 'a.htm': 'html', 'a.mp3': 'audio', 'a.mp4': 'video', 'README.md': 'markdown', 'a.csv': 'table', 'a.tsv': 'table', 'a.stl': 'model', 'a.obj': 'model', 'a.step': 'datei', 'a.docx': 'datei', 'a.zip': 'datei', 'a.exe': 'datei', 'a.ts': 'text', '.env': 'text', Dockerfile: 'text', 'a.unbekannt': 'text' };
  for (const [name, view] of Object.entries(want)) assert.equal(viewOf(name), view, name);
  assert.equal(viewOf('Bild aus dem Chat', 'image'), 'image');
  assert.equal(twinOf('Halter.step', ['halter.png', 'halter.stl', 'x.stl']), 'halter.stl'); assert.equal(twinOf('Halter.step', ['x.stl']), undefined); assert.equal(twinOf('halter.zip', ['halter.stl']), undefined);
  assert.ok(looksBinary('PK\x03\x04\0\0')); assert.ok(looksBinary('\ufffd\ufffd\x01abc')); assert.ok(!looksBinary('Größe\t5\r\n\x1b[31mrot\x1b[0m')); assert.ok(!looksBinary('')); assert.ok(!looksBinary('Stra\ufffde, Gr\ufffd\ufffde in einem alten Zeichensatz'));
  assert.ok(isCut('ä'.repeat(600_000), 5_000_000)); assert.ok(!isCut('ä'.repeat(600_000), 1_200_000)); assert.ok(!isCut('a', 900_000));
});

test('Text in Stücken: keine Zeile geht verloren, das Zeilenende am Schluss ist keine eigene', () => {
  const text = Array.from({ length: 450 }, (_, i) => `Zeile ${i}`).join('\r\n') + '\r\n', b = blocksOf(text);
  assert.equal(b.length, 3); assert.equal(b.join('\n').split('\n').length, 450); assert.deepEqual(blocksOf('\ufeffa\n\nb'), ['a\n\nb']); assert.deepEqual(blocksOf(''), ['']);
});

test('CSV: Anführungszeichen, Umbrüche im Feld, Trennzeichen, Obergrenze', () => {
  assert.deepEqual(tableOf('a;b\n"x;1";"er sagte ""ja"""\n5" Rohr;\r\n\n"zwei\nZeilen";2').rows, [['a', 'b'], ['x;1', 'er sagte "ja"'], ['5" Rohr', ''], ['zwei\nZeilen', '2']]);
  assert.deepEqual(tableOf('\ufeffa,b\r\n1,2\r\n').rows, [['a', 'b'], ['1', '2']]); assert.deepEqual(tableOf('a\tb,c\n1\t2').rows[0], ['a', 'b,c']); assert.deepEqual(tableOf('a,').rows, [['a', '']]);
  assert.deepEqual([tableOf('a\nb\nc', 2).more, tableOf('a\nb\n', 2).more, tableOf('', 2).rows.length], [true, false, 0]);
});
