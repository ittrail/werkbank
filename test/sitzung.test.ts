import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { Mp4File } from '../src/aufnahme/mp4';
import { folderName, mendSession, Session, wallIso } from '../src/aufnahme/sitzung';
import { readMeeting } from '../src/kern/meetings';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-sitzung-')); test.after(() => fs.rmSync(root, { recursive: true, force: true }));
const monitor = { device: '\\\\.\\DISPLAY1', x: 0, y: 0, width: 1920, height: 1080, primary: true, dpi: 96, scale: 1 };
const begin = () => new Session(root, { project: 'Prüfung', fps: 10, cursor: true, aec: false, noise: false, monitors: [monitor], virtualScreen: [0, 0, 1920, 1080], dpi: 2 });
const read = (...p: string[]) => JSON.parse(fs.readFileSync(path.join(...p), 'utf8'));
/** Ein Film mit n Bildern je 100 ms, der mittendrin aufhört, und seine Liste */
function film(s: Session, id: string, n: number, rows = n, start = 0.5): void {
  const f = new Mp4File(s.path('videos', id + '.mp4'), { kind: 'video', w: 64, h: 64, avcC: new Uint8Array([1, 100, 0, 30, 255, 225, 0, 0, 1, 0, 0]) }, 1000);
  for (let i = 0; i <= n; i++) f.add(new Uint8Array(200), i * 100, i % 20 === 0);
  f.flush(); // das letzte wartet noch auf seine Dauer
  fs.writeFileSync(s.path('videos', id + '.frames.csv'), ['frame,video_s,session_s', ...Array.from({ length: rows }, (_, i) => `${i},${(i / 10).toFixed(3)},${(start + i / 10).toFixed(3)}`), '99,9.'].join('\n'));
}

test('Zeit mit Zeitzone, Ordner mit Nummer', () => {
  assert.equal(Date.parse(wallIso(1782468192.345)), 1782468192345); assert.match(wallIso(0.0005), /^19(69|70)-\d\d-\d\dT\d\d:\d\d:\d\d\.001[+-]\d\d:\d\d$/);
  const a = begin(), b = begin(), c = begin();
  assert.equal(new Set([a.dir, b.dir, c.dir]).size, 3); assert.match(path.basename(a.dir), /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d$/); if (a.stamp === c.stamp) assert.equal(path.basename(c.dir), c.stamp + '_3');
});

test('Umbenennen: was als Ordnername geht und was nicht', () => {
  for (const [name, want] of [['  Montag ', 'Montag'], ['Ä & ü (2)', 'Ä & ü (2)'], ['', 'nameEmpty'], ['   ', 'nameEmpty'], ['a/b', 'nameChars'], ['a:b', 'nameChars'], ['a\u0001b', 'nameChars'], ['..', 'nameEnd'], ['Ende.', 'nameEnd']]) { const r = folderName(name); assert.equal('name' in r ? r.name : r.wrong, want); }
  const s = begin(), other = begin(); s.save();
  assert.throws(() => s.rename(path.basename(other.dir)), { code: 'EEXIST' });
  s.rename('Montag'); assert.equal(read(root, 'Montag', 'session.json').name, 'Montag'); s.rename('montag'); assert.ok(fs.readdirSync(root).includes('montag'), 'nur die Schreibweise ändern geht auch');
});

test('session.json trägt dieselben Felder wie beim Recorder in Python', () => {
  const s = begin(), id = s.addVideo([10, 20, 101, 61], 'Bereich 1', monitor), big = s.addVideo([0, 0, 7680, 2160], 'Bereich 2', monitor); s.videoStarted(id, 0.2); s.videoEnded(id, 3, 28); s.mark(true, 1); s.mark(true, 1.5); s.mark(false, 2.25); s.addShot(s.nextShot(), [1, 2, 3, 4], 1.5, 1.6); s.finish(3.1);
  const j = read(s.dir, 'session.json'), py = fs.readFileSync('recorder/session.py', 'utf8').split('self.data = {')[1].split('\n        }')[0];
  for (const [, k] of py.matchAll(/^ {12}"(\w+)":/gm)) assert.ok(k in j, k);
  assert.deepEqual([j.app, j.format_version, j.project, j.duration_s, j.videos[0].region, j.screenshots[0].file], ['Werkbank', 1, 'Prüfung', 3.1, { x: 10, y: 20, width: 100, height: 60 }, 'screenshots/shot_001.png']);
  assert.deepEqual(read(s.dir, 'attention.json').intervals.map((a: any) => [a.nr, a.start, a.end, a.duration_s]), [[1, 1, 2.25, 1.25]]);
  const meta = (s as any).metas.get(big); assert.ok(meta.scale < 1 && meta.coords.includes(String(meta.scale)), 'der Faktor steht mit Punkt da, nicht in der Schreibweise der Sprache');
});

test('Screenshot bearbeiten: Markierungen, Beschreibung und das Bild dazu, dann löschen', () => {
  const s = begin(), id = s.nextShot(), mark = { type: 'rect' as const, box: [1, 2, 30, 40] as [number, number, number, number], color: '#e53935', width: 2 }, files = () => fs.readdirSync(s.path('screenshots')).sort();
  fs.writeFileSync(s.path('screenshots', id + '.png'), 'original'); s.addShot(id, [0, 0, 64, 48], 1, 1.1);
  s.describe(id, [mark], 'Einheit fehlt', Buffer.from('markiert'));
  const shown = () => readMeeting(s.dir, 'p', false)!.shots[0]; assert.deepEqual([shown().annotated, shown().description], [`screenshots/${id}_annotated.png`, 'Einheit fehlt']);
  const meta = read(s.dir, 'screenshots', id + '.json'); assert.deepEqual([meta.annotations, meta.annotated_file], [[mark], `screenshots/${id}_annotated.png`]); assert.ok(Date.parse(meta.edited_wall)); assert.equal(fs.readFileSync(s.path('screenshots', id + '.png'), 'utf8'), 'original');
  s.describe(id, [], 'Nur Text'); assert.deepEqual([shown().annotated, shown().description, files()], ['', 'Nur Text', [id + '.json', id + '.png']], 'ohne Markierungen gibt es kein zweites Bild');
  s.describe(id, [mark], '', Buffer.from('markiert')); s.dropShot(id); s.dropShot(id); assert.deepEqual([files(), read(s.dir, 'session.json').screenshots], [[], []]); assert.notEqual(s.nextShot(), id, 'die Nummer wird nicht noch einmal vergeben');
});

test('Wer nach einem Absturz noch bearbeitet, behält das Gerettete', () => {
  const s = begin(), id = s.addVideo([0, 0, 64, 64], 'a', monitor), shot = s.nextShot(); s.videoStarted(id, 0.5); film(s, id, 30); fs.writeFileSync(s.path('screenshots', shot + '.png'), 'x'); s.addShot(shot, [0, 0, 1, 1], 1, 1); mendSession(s.dir); s.adopt();
  s.describe(shot, [], 'danach'); const j = read(s.dir, 'session.json'); assert.deepEqual([j.duration_s, j.videos[0].stop_offset_s, readMeeting(s.dir, 'p', false)!.shots[0].description], [3.5, 3.5, 'danach']);
});

test('Nach einem Absturz: Enden nachgetragen, halbe Zeilen weg, zweimal dasselbe Ergebnis', () => {
  const s = begin(), a = s.addVideo([0, 0, 64, 64], 'a', monitor), b = s.addVideo([0, 0, 64, 64], 'b', monitor), empty = s.addVideo([0, 0, 64, 64], 'c', monitor), done = s.addVideo([0, 0, 64, 64], 'd', monitor);
  s.videoStarted(a, 0.5); film(s, a, 30, 40); film(s, b, 12, 12, 0.7); fs.writeFileSync(s.path('videos', empty + '.mp4'), ''); s.videoStarted(done, 0); s.videoEnded(done, 1, 10); s.mark(true, 2);
  s.sound({ kind: 'mic', file: 'fehlt_mic.m4a', device: 'x', startS: 0, rate: 48000, channels: 1, samples: 0 }); s.save(); mendSession(s.dir);
  const j = read(s.dir, 'session.json'), v = (id: string) => j.videos.find((x: any) => x.id === id);
  assert.deepEqual([v(a).start_offset_s, v(a).stop_offset_s, v(a).frame_count], [0.5, 3.5, 30]); assert.deepEqual([v(b).start_offset_s, v(b).stop_offset_s], [0.7, 1.9], 'der Beginn steht notfalls in der Liste der Bilder');
  assert.deepEqual([v(done).stop_offset_s, v(empty).stop_offset_s, fs.existsSync(s.path('videos', empty + '.mp4'))], [1, null, false]);
  assert.equal(fs.readFileSync(s.path('videos', a + '.frames.csv'), 'utf8').split('\n').length, 32); assert.equal(read(s.dir, 'videos', a + '.json').status, 'recovered'); assert.deepEqual(j.audio, []);
  assert.deepEqual([j.duration_s, Date.parse(j.ended_wall)], [3.5, Math.round((s.epoch + 3.5) * 1000)]); assert.equal(read(s.dir, 'attention.json').intervals[0].end, 3.5);
  const m = readMeeting(s.dir, 'p', false)!; assert.deepEqual([m.durationS, m.videos.length, m.attention[0]], [3.5, 2, { start: 2, end: 3.5 }]);
  mendSession(s.dir); assert.deepEqual(read(s.dir, 'session.json'), j);
});

test('Ist beim Retten eine Datei gesperrt, wird der Rest trotzdem gespeichert und es wirft', (c) => {
  const s = begin(), a = s.addVideo([0, 0, 64, 64], 'a', monitor), b = s.addVideo([0, 0, 64, 64], 'b', monitor); s.videoStarted(a, 0); s.videoStarted(b, 0); film(s, a, 10); film(s, b, 20); s.save();
  const real = fs.openSync, m = c.mock.method(fs, 'openSync', (f: string, ...rest: any[]) => { if (String(f).endsWith(a + '.mp4')) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); return (real as any)(f, ...rest); });
  assert.throws(() => mendSession(s.dir), /EBUSY/); m.mock.restore();
  assert.deepEqual(read(s.dir, 'session.json').videos.map((v: any) => v.stop_offset_s), [null, 2]); mendSession(s.dir); assert.deepEqual(read(s.dir, 'session.json').videos.map((v: any) => v.stop_offset_s), [1, 2]);
  mendSession(path.join(root, 'gibt es nicht'));
});
