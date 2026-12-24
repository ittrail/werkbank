/** Was der Kern in fremde Ordner schreibt: Annehmen, Protokoll, freie Namen. Eine Verknüpfung, die dort schon liegt, führt es nicht hinaus. Dazu die Kennung einer Aufnahme. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { Readable } from 'node:stream';
import { copyInto, openFile, receiveInto, receiveMeeting, type FileSource } from '../src/kern/files';
import { listMeetings, readMeeting, writeProtocol } from '../src/kern/meetings';
import { located, Outbox } from '../src/remote/files';
import { meetingId } from '../src/shared/projects';

const D = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ablage-'))), links = process.platform !== 'win32' ? {} : { skip: 'Verknüpfungen auf Dateien darf unter Windows nur der Administrator anlegen' };
after(() => fs.promises.rm(D, { recursive: true, force: true }));
const body = (text: string): Readable => Readable.from([Buffer.from(text)]), read = (...p: string[]): string => fs.readFileSync(path.join(D, ...p), 'utf8');
const folder = (...p: string[]): string => { const d = path.join(D, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
folder('draussen'); fs.writeFileSync(path.join(D, 'draussen', 'wichtig'), 'unberührt');

test('Annehmen: vollständig oder gar nicht, und nie über eine vorhandene Datei', async () => {
  const dir = folder('ablage');
  assert.equal(await receiveInto(dir, 'a.txt', body('eins')), path.join(dir, 'a.txt')); assert.equal(await receiveInto(dir, 'a.txt', body('zwei')), path.join(dir, 'a (2).txt'));
  assert.deepEqual([read('ablage', 'a.txt'), read('ablage', 'a (2).txt')], ['eins', 'zwei']);
  const torn = new Readable({ read() { this.push('halb'); this.destroy(new Error('abgerissen')); } });
  await assert.rejects(receiveInto(dir, 'b.txt', torn)); assert.deepEqual(fs.readdirSync(dir).sort(), ['a (2).txt', 'a.txt']);
});

test('Annehmen und Kopieren: Eine Verknüpfung ins Leere ist ein vergebener Name', links, async () => {
  const dir = folder('leer'), source = path.join(D, 'draussen', 'wichtig'), nowhere = path.join(D, 'draussen', 'neu');
  for (const n of ['a.txt', 'wichtig']) fs.symlinkSync(nowhere, path.join(dir, n));
  assert.equal(await receiveInto(dir, 'a.txt', body('x')), path.join(dir, 'a (2).txt')); assert.equal(copyInto(dir, source), path.join(dir, 'wichtig (2)'));
  assert.ok(!fs.existsSync(nowhere)); assert.ok(fs.lstatSync(path.join(dir, 'a.txt')).isSymbolicLink());
});

test('Aufnahme annehmen: Datei für Datei, doppelt und gleichzeitig, ohne Reste', async () => {
  const parent = folder('aufnahmen');
  const dir = path.dirname(await receiveMeeting(parent, 'Runde', 'runde_mic.mp3', body('ton')));
  await receiveMeeting(parent, 'Runde', 'bilder/1.png', body('bild'));
  await Promise.all([body('x'.repeat(100)), body('x'.repeat(100))].map((b) => receiveMeeting(parent, 'Runde', 'bilder/2.png', b)));
  assert.deepEqual((fs.readdirSync(dir, { recursive: true }) as string[]).map((f) => f.replace(/\\/g, '/')).sort(), ['.empfangen', 'bilder', 'bilder/1.png', 'bilder/2.png', 'runde_mic.mp3']);
  assert.equal(read('aufnahmen', 'Runde', 'bilder', '2.png'), 'x'.repeat(100));
  folder('aufnahmen', 'Eigene'); assert.equal(await receiveMeeting(parent, 'Eigene', 'a_mic.mp3', body('x')), path.join(parent, 'Eigene (2)', 'a_mic.mp3'));
});

test('Aufnahme annehmen: Verknüpfungen im Ordner führen nicht hinaus', links, async () => {
  const parent = folder('fallen'), out = path.join(D, 'draussen'), dir = path.dirname(await receiveMeeting(parent, 'Runde', 'a.txt', body('x')));
  fs.symlinkSync(out, path.join(dir, 'bilder')); fs.symlinkSync(path.join(out, 'wichtig'), path.join(dir, 'b.txt.teil')); fs.symlinkSync(path.join(out, 'wichtig'), path.join(dir, 'c.txt'));
  fs.rmSync(path.join(dir, '.empfangen')); fs.symlinkSync(path.join(out, 'wichtig'), path.join(dir, '.empfangen'));
  for (const n of ['bilder/1.png', 'bilder/tief/1.png']) await assert.rejects(receiveMeeting(parent, 'Runde', n, body('x')), n);
  assert.equal(await receiveMeeting(parent, 'Runde', 'b.txt', body('neu')), path.join(dir, 'b.txt')); await receiveMeeting(parent, 'Runde', 'c.txt', body('neu'));
  assert.deepEqual([read('fallen', 'Runde', 'b.txt'), read('fallen', 'Runde', 'c.txt'), fs.readdirSync(out), read('draussen', 'wichtig')], ['neu', 'neu', ['wichtig'], 'unberührt']);
});

test('Protokoll: überschreibt das eigene, aber nichts hinter einer Verknüpfung', links, () => {
  const dir = folder('protokoll', 'Runde'), out = path.join(D, 'draussen', 'wichtig'); fs.writeFileSync(path.join(dir, 'runde_mic.mp3'), 'ton');
  const m = readMeeting(dir, 'p', true)!, file = writeProtocol(m); fs.writeFileSync(file, 'alt'); assert.equal(writeProtocol(m), file); assert.match(fs.readFileSync(file, 'utf8'), /runde_mic\.mp3/);
  for (const to of [out, path.join(D, 'draussen', 'neu')]) {
    fs.rmSync(file); fs.symlinkSync(to, file);
    assert.equal(writeProtocol(m), file); assert.ok(fs.lstatSync(file).isFile()); assert.match(fs.readFileSync(file, 'utf8'), /runde_mic\.mp3/);
  }
  assert.equal(read('draussen', 'wichtig'), 'unberührt'); assert.deepEqual(fs.readdirSync(path.join(D, 'draussen')), ['wichtig']);
});

test('Kennung einer Aufnahme: Unter Linux zählen Groß und Klein, unter Windows bleibt sie, wie sie war', (t) => {
  assert.notEqual(meetingId('/srv/Runde'), meetingId('/srv/runde')); assert.equal(meetingId('/srv/Runde'), '/srv/Runde');
  for (const d of ['C:\\Users\\Büro\\Werkbank\\Projekte\\Leitstand\\Meetings\\Runde 1', 'D:\\', '\\\\Server\\Freigabe\\Runde', 'c:\\Ä\\ẞ', 'C:/Gemischt\\Runde']) assert.equal(meetingId(d), d.toLowerCase(), d);
  const dir = folder('kennung'); for (const n of ['Runde', 'runde']) { fs.mkdirSync(path.join(dir, n), { recursive: true }); fs.writeFileSync(path.join(dir, n, 'a_mic.mp3'), n); }
  const all = listMeetings(dir, 'p');
  if (all.length < 2) return t.diagnostic('Diese Platte unterscheidet Groß und Klein nicht');
  assert.equal(new Set(all.map((m) => m.id)).size, 2);
});

test('Vorschau für Gegenstellen: aus einer Kopie, die danach weg ist, höchstens vier zugleich, und nie aus einer riesigen Datei', async () => {
  const dir = folder('vorschau'), home = folder('bilder'), file = path.join(home, 'Plan.PDF'), rest = path.join(dir, 'kopie-rest.pdf'), asked: string[] = []; let now = 0, most = 0;
  fs.writeFileSync(file, 'inhalt'); fs.writeFileSync(rest, 'von einem Absturz'); fs.utimesSync(rest, 1, 1);
  const src: FileSource = { assetPath: (id) => (id === 'plan' ? file : path.join(home, id)), pasted: () => undefined, meetingDir: () => undefined, thumbDir: dir, thumb: async (f) => { asked.push(String(f)); most = Math.max(most, ++now); await new Promise((r) => setTimeout(r, 5)); now--; return Buffer.from('Bild von ' + fs.readFileSync(f, 'utf8')); } };
  const show = async (id: string, far = true): Promise<string> => { const f = await openFile(src, 'thumb', id, '', far ? () => {} : undefined); let t = ''; if (f) for await (const d of f.stream()) t += d; return t; }, copies = (): string[] => fs.readdirSync(dir).filter((n) => n.startsWith('kopie-'));
  assert.equal(await show('plan'), 'Bild von inhalt'); assert.deepEqual([path.dirname(asked[0]), path.extname(asked[0])], [dir, '.PDF']); assert.deepEqual(copies(), []);
  await show('plan'); assert.equal(asked.length, 1, 'gemerkt');
  assert.equal(await show('plan', false), 'Bild von inhalt'); assert.deepEqual(asked.slice(1), [file], 'die eigene Oberfläche fragt wie bisher mit dem Pfad selbst');
  const many = Array.from({ length: 20 }, (_, i) => `${i}.png`); for (const n of many) fs.writeFileSync(path.join(home, n), n);
  assert.deepEqual(await Promise.all(many.map((n) => show(n))), many.map((n) => 'Bild von ' + n)); assert.equal(most, 4); assert.deepEqual(copies(), []);
  fs.truncateSync(file, 500e6 + 1); fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)); const n = asked.length;
  assert.equal(await show('plan'), ''); assert.equal(asked.length, n);
});

test('Eine übertragene Aufnahme wird auch ohne Papierkorb gelöscht, und was hinter einer Verknüpfung darin liegt, bleibt', async (t) => {
  // Ein Ordner mit einer Verknüpfung auf seinen Nachbarn. Unter Windows geht das bei Ordnern ohne Administrator
  const place = (name: string): { dir: string; out: string } => { const out = folder(name, 'nachbar', 'tief'), dir = folder(name, 'unterwegs', 'pc', 'Runde'); fs.writeFileSync(path.join(out, 'wichtig'), 'da'); fs.symlinkSync(path.dirname(out), path.join(dir, 'hinaus'), 'junction'); return { dir, out: path.join(out, 'wichtig') }; };
  const { dir, out } = place('aufnahme'), told: string[] = []; fs.writeFileSync(path.join(dir, 'a_mic.mp3'), 'ton');
  const box = new Outbox(path.join(D, 'aufnahme', 'unterwegs'), { send: async (_p, _q, f, _s, name) => `/drueben/${name}/${f}`, ready: () => true, busy: () => false, done: (_p, _q, name) => told.push(name), log: (...a) => told.push(a.join(' ')), discard: () => Promise.reject(new Error('kein Papierkorb')) });
  box.add(dir, 'pc', 'projekt'); for (let i = 0; i < 200 && !told.length; i++) await new Promise((r) => setTimeout(r, 20)); box.close();
  assert.deepEqual([told, fs.existsSync(dir), fs.existsSync(out) && fs.readFileSync(out, 'utf8')], [['Runde'], false, 'da']);
  // Gegenprobe: Nur wo rmSync der Verknüpfung folgt, hätte der Fehler hier etwas gelöscht. Das ist die Laufzeit der App unter Windows (npm run test:app)
  const probe = place('gegenprobe'); fs.rmSync(probe.dir, { recursive: true });
  if (fs.existsSync(probe.out)) t.skip('sagt hier nichts aus: rmSync folgt in dieser Laufzeit keiner Verknüpfung');
});

test('Rekursiv gelöscht wird in src nie mit rmSync: In der Laufzeit der App leert es unter Windows, was hinter einer Verknüpfung liegt', () => {
  const files = fs.readdirSync('src', { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f)); assert.ok(files.length > 50);
  assert.deepEqual(files.filter((f) => /\b(rmSync|rmdirSync)\([^;]*recursive/.test(fs.readFileSync(path.join('src', f), 'utf8'))), [], 'stattdessen fs.promises.rm');
});

test('Laufwerke, die nicht sagen, wo ein Pfad endet, gibt es nur unter Windows', () => {
  assert.equal(located('Q:\\gibt\\es nicht.txt'), 'Q:\\gibt\\es nicht.txt'); assert.throws(() => located('/gibt/es nicht.txt')); assert.equal(located(D), D);
});
