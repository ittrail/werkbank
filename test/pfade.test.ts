/** Pfade nach ihrer Schreibweise. Läuft auf jedem System gleich, die Platte wird nicht gefragt. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { basename, beyond, findProject, inside, isTempDir, meetingId, norm, place, prettyName, projectRootFor, resolved, styleOf, under } from '../src/shared/projects';
import { filePath, findPaths, isInternalFile } from '../src/shared/mining';

const NFC = '/srv/B\u00fcro', NFD = '/srv/Bu\u0308ro';

test('Schreibweise: woher ein Pfad stammt', () => {
  for (const [p, want] of [['C:\\x', 'win'], ['c:/x', 'win'], ['\\\\server\\x', 'win'], ['\\\\?\\C:\\x', 'win'], ['\\\\wsl.localhost\\Ubuntu\\home', 'win'], ['/home/x', 'posix'], ['/', 'posix'], ['', ''], ['x/y', ''], ['~/x', ''], ['..', '']]) assert.equal(styleOf(p), want, p);
});

test('Kennungen: Windows wie in 1.1.0, damit kein Projekt seine Einstellungen verliert', () => {
  for (const [p, want] of [['C:\\Projects\\Alpha\\', 'c:\\projects\\alpha'], ['c:/Projects//x', 'c:\\projects\\\\x'], ['C:\\', 'c:'], ['\\\\SRV\\Daten\\', '\\\\srv\\daten'], ['C:\\a\\..\\b', 'c:\\a\\..\\b'], ['C:\\ÄÖÜ', 'c:\\äöü'], ['', '']]) assert.equal(norm(p), want, p);
  for (const [p, want] of [['/srv/Alpha/', '/srv/Alpha'], ['//srv///Alpha', '/srv/Alpha'], ['/srv/./x/../Alpha/.', '/srv/Alpha'], ['/../..', '/'], ['/', '/'], ['/srv/a\\b', '/srv/a\\b'], ['/srv/a ', '/srv/a '], ['/srv/x.', '/srv/x.'], [NFD, NFD]]) assert.equal(norm(p), want, p);
});

test('Auflösen: „..“ und doppelte Trenner, nie über die Wurzel hinaus', () => {
  for (const [p, want] of [['C:\\a\\..\\b', 'C:\\b'], ['C:\\..\\..\\b', 'C:\\b'], ['C:\\a\\\\b\\.\\c\\', 'C:\\a\\b\\c'], ['\\\\srv\\daten\\..\\..\\x', '\\\\srv\\daten\\x'], ['/a/../../b', '/b'], ['/a/..', '/'], ['/a/...', '/a/...'], ['/a/..b/c..', '/a/..b/c..'], ['/a\\..\\b', '/a\\..\\b']]) assert.equal(resolved(p), want, p);
});

test('Darin oder nicht: gleiche Regel, je System eigene Trenner', () => {
  for (const [c, p, want] of [
    ['C:\\Projects\\a\\x', 'c:/projects/A/', true], ['C:\\Projects\\ab', 'C:\\Projects\\a', false], ['C:\\Projects\\a', 'C:\\Projects\\a', true], ['C:\\Projects\\a\\..\\b', 'C:\\Projects\\a', false], ['C:\\x', 'C:\\', true], ['D:\\x', 'C:\\', false],
    ['\\\\?\\C:\\Projects\\a\\x', 'C:\\Projects\\a', true], ['C:\\Projects\\a\\x', '\\\\?\\C:\\Projects\\a', true], ['\\\\?\\UNC\\srv\\d\\x', '\\\\SRV\\d', true], ['\\\\wsl$\\Ubuntu\\home\\x', '\\\\wsl.localhost\\Ubuntu\\home', true],
    ['/srv/a/x', '/srv/a', true], ['/srv/a/x', '/srv/a/', true], ['/srv/ab', '/srv/a', false], ['/srv/a', '/srv/a', true], ['/srv/A/x', '/srv/a', false], ['/srv/a/../b', '/srv/a', false], ['/srv//a//x', '/srv/a', true], ['/x', '/', true], ['/', '/', true], ['/srv/a\\x', '/srv/a', false],
    ['/srv/a', '', false], ['', '', false], ['', '/', false], ['C:\\srv\\a', '/srv', false], ['/srv/a', 'C:\\', false], [NFD + '/x', NFC, true], [NFC + '/x', NFD, true], ['/srv/Mein Ordner/x', '/srv/Mein Ordner', true], ['/srv/Mein', '/srv/Mein Ordner', false],
  ] as const) assert.equal(inside(c, p), want, `${c} in ${p}`);
  // Für Rechte zählt jedes Zeichen: Unter Linux sind das zwei Ordner
  assert.ok(!under(NFD + '/x', NFC)); assert.ok(under(NFD + '/x', NFD)); assert.ok(under('C:\\A\\x', 'c:\\a'));
});

test('Was unter einem Ordner liegt, zählt in Namen, und WSL hat zwei gleich gute', () => {
  for (const [c, p, want] of [
    ['C:\\Projects\\a\\x\\y', 'c:/projects/A/', ['x', 'y']], ['C:\\Projects\\a', 'C:\\Projects\\a\\', []], ['C:\\x', 'C:\\', ['x']], ['\\\\wsl$\\Ubuntu\\home\\x', '\\\\wsl.localhost\\ubuntu\\home', ['x']], ['\\\\wsl.localhost\\Ubuntu\\home', '\\\\wsl$\\Ubuntu\\home', []],
    ['\\\\?\\C:\\a\\x', 'C:\\a', ['x']], ['C:\\a\\x', '\\\\?\\C:\\a', ['x']], ['C:\\\u0130\\x', 'C:\\\u0130', ['x']], ['/srv/a/x/y', '/srv/a/', ['x', 'y']], ['/x', '/', ['x']], ['/', '/', []], ['/srv//a/./x', '/srv/a', ['x']],
  ] as const) { assert.ok(inside(c, p), c); assert.deepEqual(beyond(c, p), want, `${c} unter ${p}`); }
  for (const d of ['\\\\wsl$\\Ubuntu\\x', '\\\\WSL.localhost\\ubuntu\\X\\']) assert.equal(place(d), '\\\\wsl.localhost\\ubuntu\\x');
  for (const d of ['C:\\Wsl$\\x', '\\\\wsl$x\\y', '/srv/A', 'C:\\X\\']) assert.equal(place(d), norm(d));
  assert.equal(norm('\\\\wsl$\\Ubuntu\\x'), '\\\\wsl$\\ubuntu\\x', 'die Kennung eines Projekts bleibt, wie sie war');
});

test('Kennung einer verknüpften Aufnahme: eine andere als die des Originals und je Projekt eine eigene', () => {
  for (const [dir, a, b] of [['C:\\W\\Runde', 'c:\\projects\\a', 'c:\\projects\\b'], ['/w/Runde', '/srv/a', '/srv/b']]) {
    assert.equal(new Set([meetingId(dir), meetingId(dir, a), meetingId(dir, b), meetingId(dir + '2', a)]).size, 4); assert.equal(meetingId(dir), norm(dir));
  }
  assert.notEqual(meetingId('/b/c', '/a'), meetingId('/c', '/a/b'));
});

test('Name eines Ordners', () => {
  for (const [p, want] of [['C:\\Projects\\a\\', 'a'], ['c:/x/y', 'y'], ['C:\\', 'C:'], ['\\\\srv\\daten', 'daten'], ['/srv/a/', 'a'], ['/srv/a\\b', 'a\\b'], ['/srv/x/..', 'srv'], ['/', '/'], ['/srv/Mein Ordner', 'Mein Ordner'], ['x', 'x'], ['', '']]) assert.equal(basename(p), want, p);
  assert.equal(prettyName('/home/x/___Webseiten'), 'Webseiten'); assert.equal(prettyName('/'), '/');
});

test('Projektordner zu einem Arbeitsordner', () => {
  const roots = ['/home/x/projects', '/home/x/projects/___web', '/srv', NFC];
  for (const [p, want] of [['/home/x/projects/a/src/tief', '/home/x/projects/a'], ['/home/x/projects/a/', '/home/x/projects/a'], ['/home/x/projects/___web/seite/x', '/home/x/projects/___web/seite'], ['/home/x/projects', '/home/x/projects'], ['/home/x', '/home/x'], ['/home/x/projectsalt/y', '/home/x/projectsalt/y'],
    ['/srv//app/../dienst/x', '/srv/dienst'], ['/srv/a\\b/c', '/srv/a\\b'], ['/home/x/Projects/a/b', '/home/x/Projects/a/b'], [NFD + '/haus/x', NFC + '/haus'], ['/srv/Mein Ordner/x', '/srv/Mein Ordner']]) assert.equal(projectRootFor(p, roots), want, p);
  assert.equal(projectRootFor('/a/b/c', ['/']), '/a'); assert.equal(projectRootFor('/', ['/']), '/');
  // Dateien eines Linux-Rechners, vom Windows-PC aus gesehen
  assert.equal(projectRootFor('\\\\wsl.localhost\\Ubuntu\\home\\x\\a\\src', ['\\\\wsl$\\Ubuntu\\home\\x']), '\\\\wsl$\\Ubuntu\\home\\x\\a');
  assert.equal(projectRootFor('\\\\?\\C:\\Projects\\a\\src', ['C:\\Projects']), 'C:\\Projects\\a');
  assert.equal(projectRootFor('C:\\Projects\\a\\..\\b\\c', ['C:\\Projects']), 'C:\\Projects\\b');
});

test('Projekt zu einem Ordner: der tiefste gewinnt, bei Umlauten der genau gleich geschriebene', () => {
  const list = [{ id: 'a', root: '/srv/a', dirs: ['/data/extra'] }, { id: 'u', root: '/srv/a/unter', dirs: [] }, { id: 'A', root: '/srv/A', dirs: [] }, { id: 'c', root: NFC, dirs: [] }, { id: 'd', root: NFD, dirs: [] }, { id: 'w', root: 'C:\\srv\\a', dirs: [''] }];
  for (const [p, want] of [['/srv/a/x', 'a'], ['/srv/a/unter/x', 'u'], ['/srv/a/unterwegs', 'a'], ['/srv/A/x', 'A'], ['/data/extra/x', 'a'], ['/data', undefined], ['/srv/a/unter/../x', 'a'], [NFC + '/x', 'c'], [NFD + '/x', 'd'], ['c:/SRV/a/x', 'w'], ['', undefined]] as const) assert.equal(findProject(p, list), want, p);
  assert.equal(findProject(NFD + '/x', list.slice(0, 4)), 'c', 'nur eine Form bekannt: auch die andere gehört dazu');
});

test('Vorübergehende Ordner auf allen Systemen', () => {
  for (const p of ['/tmp', '/tmp/x', '/private/tmp/x', '/var/tmp/x', '/var/folders/ab/c123/T/x', '/private/var/folders/ab/c123/T', '/dev/shm/x', '/tmp/../tmp/x', 'C:\\Users\\x\\AppData\\Local\\Temp\\y']) assert.ok(isTempDir(p), p);
  for (const p of ['/tmpx', '/home/x/tmp', '/srv/tmp/x', '/var/folders', '/tmp/../srv', 'C:\\Projects\\temp', '/Projects/appdata/local/temp']) assert.ok(!isTempDir(p), p);
});

test('Funde unter Linux und macOS', () => {
  const at = (t: string): string[] => findPaths(t, '/home/x');
  assert.deepEqual(at('Liegt in `/home/x/Mein Plan.pdf` und /srv/a/b.png.'), ['/home/x/Mein Plan.pdf', '/srv/a/b.png']);
  assert.deepEqual(at('~/Bilder/ü ö.png, "/srv/a/x.md" (/srv/b.csv) [Plan](/srv/plan.md)\n/srv/zeile.txt'), ['/home/x/Bilder/ü ö.png', '/srv/a/x.md', '/srv/b.csv', '/srv/plan.md', '/srv/zeile.txt']);
  assert.deepEqual(at('file:///home/x/Mein%20Plan.pdf file://localhost/srv/a.md#oben file:///srv/%zz.md'), ['/home/x/Mein Plan.pdf', '/srv/a.md', '/srv/%zz.md']);
  assert.deepEqual(at('/srv//a/../b.md und /home/x/archiv.zip'), ['/srv/b.md', '/home/x/archiv.zip']);
  // „/“ heißt auch „oder“, steht in Adressen und in Pfaden, die hier beginnen
  for (const t of ['und/oder.md', 'src/a.md', './a.md', 'https://a.at/b.png', 'https://a.at/x/b.pdf und', 'Ton / Bild.png', '//cdn.at/x.png', '/srv/ohne-endung', '/srv/a.mdx', '~x/a.md', 'C:\\x\\a.png', '1/2.md']) assert.deepEqual(at(t), [], t);
  assert.deepEqual(findPaths('/srv/a.png', 'C:\\Users\\x'), []); assert.deepEqual(findPaths('C:\\a\\b.png', 'C:\\Users\\x'), ['C:\\a\\b.png']);
  assert.equal(filePath('/srv//a\\b.md'), '/srv/a\\b.md'); assert.equal(filePath('C:/a/b.md'), 'C:\\a\\b.md');
  // „//srv/daten“ ist unter Windows eine Serverfreigabe, unter Linux ein Ordner mit einem Schrägstrich zu viel
  for (const [p, home, want] of [['//srv/daten/x.md', 'C:\\Users\\x', '\\\\srv\\daten\\x.md'], ['C:/a/b.md', 'C:\\Users\\x', 'C:\\a\\b.md'], ['//srv/daten/x.md', '/home/x', '/srv/daten/x.md'], ['/srv/a/../b.md', '/home/x', '/srv/b.md']]) assert.equal(filePath(p, home), want);
  for (const p of ['/Users/x/Library/Caches/a.png', '/home/x/.cache/a.png', '/tmp/a.png', '/srv/a/node_modules/b/c.md', '/srv/a/.git/x.txt']) assert.ok(isInternalFile(p), p);
  for (const p of ['/srv/a/docs/plan.md', '/home/x/Library.md', '/srv/a/library/x.md']) assert.ok(!isInternalFile(p), p);
});

test('Funde: eine lange Zeile voller Schrägstriche hält nichts auf', () => {
  const t = performance.now();
  for (const s of ['/a'.repeat(200_000), ' /'.repeat(200_000), '/a b'.repeat(100_000), `/${'a'.repeat(400_000)}`, ' /a.pn'.repeat(80_000), "'/a ".repeat(100_000)]) findPaths(s, '/home/x');
  assert.ok(performance.now() - t < 3000, `${Math.round(performance.now() - t)} ms`);
});
