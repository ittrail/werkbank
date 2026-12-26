/** Der Schreiber für MP4: Eine Datei ist nach jedem Stück lesbar, und mend() rettet jede, die mittendrin aufhört. Ob Chromium sie abspielt, prüft test/film.mjs. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { mock, test } from 'node:test';
import { mend, Mp4File, type SoundTrack, type VideoTrack } from '../src/aufnahme/mp4';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-mp4-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const VIDEO: VideoTrack = { kind: 'video', w: 640, h: 360, avcC: new Uint8Array([1, 0x64, 0, 0x28, 0xff, 0xe0, 0]) };
const OPUS: SoundTrack = { kind: 'sound', codec: 'opus', channels: 1, rate: 48000, bitrate: 32000, head: new Uint8Array([...Buffer.from('OpusHead'), 1, 1, 0x38, 1, 0x80, 0xbb, 0, 0, 0, 0, 0]) };
type Box = { type: string; at: number; n: number };
const boxes = (b: Buffer): Box[] => { const out: Box[] = []; for (let at = 0; at < b.length;) { const n = b.readUInt32BE(at) === 1 ? Number(b.readBigUInt64BE(at + 8)) : b.readUInt32BE(at); assert.ok(n >= 8 && at + n <= b.length, `Kasten bei ${at} ragt hinaus`); out.push({ type: b.toString('latin1', at + 4, at + 8), at, n }); at += n; } return out; };
const kinds = (b: Buffer): string => boxes(b).map((x) => x.type).join(' ');
/** 5 Stücke zu 4 Bildern, je 100 ms */
function write(name: string, track: VideoTrack | SoundTrack, end = true): string {
  const file = path.join(dir, name), step = track.kind === 'video' ? 100 : 960, f = new Mp4File(file, track, track.kind === 'video' ? 1000 : 48000);
  for (let i = 0; i < 20; i++) { f.add(new Uint8Array(50 + i).fill(i), i * step, i % 10 === 0); if (f.pending === 4) f.flush(); }
  if (end) f.close(20 * step); else { f.flush(); fs.closeSync((f as unknown as { fd: number }).fd); }
  return file;
}

test('Fertig ist es eine gewöhnliche MP4: ein Block mit allen Daten und dahinter das Verzeichnis, das auf jedes Bild zeigt', () => {
  for (const [track, step, scale] of [[VIDEO, 100, 1000], [OPUS, 960, 48000]] as const) {
    const file = write(track.kind, track), b = fs.readFileSync(file);
    assert.equal(kinds(b), 'ftyp mdat moov');
    const moov = b.subarray(boxes(b)[2].at), co = moov.indexOf('co64'), sc = moov.indexOf('stsc'), sz = moov.indexOf('stsz'), sizes = Array.from({ length: moov.readUInt32BE(sz + 12) }, (_, i) => moov.readUInt32BE(sz + 16 + i * 4));
    assert.deepEqual(sizes, Array.from({ length: 20 }, (_, i) => 50 + i));
    const runs = Array.from({ length: moov.readUInt32BE(sc + 8) }, (_, i) => [moov.readUInt32BE(sc + 12 + i * 12), moov.readUInt32BE(sc + 16 + i * 12)]); let n = 0;
    for (let c = 1; c <= moov.readUInt32BE(co + 8); c++) { let o = Number(moov.readBigUInt64BE(co + 12 + (c - 1) * 8)); for (let i = 0; i < runs.findLast(([from]) => from <= c)![1]; i++, n++) { assert.ok(b.subarray(o, o + sizes[n]).every((x) => x === n), `Bild ${n}`); o += sizes[n]; } }
    assert.equal(n, 20); assert.deepEqual(mend(file), { count: 20, endS: 20 * step / scale, changed: false }); assert.deepEqual(fs.readFileSync(file), b);
  }
});

test('An jeder Stelle abgeschnitten bleiben die ganzen Stücke, nie ein halbes', () => {
  for (const track of [VIDEO, OPUS]) {
    const whole = fs.readFileSync(write('offen', track, false)), pieces = boxes(whole).filter((x) => x.type === 'mdat').map((x) => x.at + x.n), file = path.join(dir, 'schnitt');
    assert.equal(kinds(whole), 'ftyp free moov' + ' moof mdat'.repeat(5));
    for (let cut = 0; cut <= whole.length; cut++) {
      fs.writeFileSync(file, whole.subarray(0, cut)); const r = mend(file), n = pieces.filter((p) => p <= cut).length, left = fs.readFileSync(file);
      assert.equal(left.length, n ? pieces[n - 1] : 0, `Schnitt bei ${cut}`); assert.equal(r.count, n < 5 ? n * 4 : 19); assert.equal(r.changed, left.length !== cut);
      if (n) assert.ok(Math.abs(r.endS - r.count * (track === VIDEO ? 0.1 : 0.02)) < 1e-9);
    }
  }
});

test('Bricht der Abschluss ab, wird er nachgeholt oder verworfen', () => {
  const done = fs.readFileSync(write('ganz', VIDEO)), file = path.join(dir, 'abschluss'), open = Buffer.from(done), free = boxes(done)[1].at, moov = boxes(done)[2].at;
  Buffer.concat([Buffer.from([0, 0, 0, 16]), Buffer.from('free'), Buffer.alloc(8)]).copy(open, free); // Verzeichnis schon da, vorne noch nichts überschrieben
  fs.writeFileSync(file, open); assert.deepEqual(mend(file), { count: 20, endS: 2, changed: true }); assert.deepEqual(fs.readFileSync(file), done);
  for (const cut of [moov + 1, moov + 9, done.length - 1]) { fs.writeFileSync(file, open.subarray(0, cut)); assert.equal(mend(file).count, 20); assert.equal(fs.statSync(file).size, moov); }
  fs.writeFileSync(file, Buffer.concat([open.subarray(0, moov), Buffer.alloc(4096)])); assert.equal(mend(file).count, 20, 'Nullen am Ende, wie nach einem Stromausfall'); assert.equal(fs.statSync(file).size, moov);
});

test('Volle Platte: Der Fehler kommt an, und die Datei endet mit dem letzten ganzen Stück', () => {
  const real = fs.writeSync, file = path.join(dir, 'voll'); let room = 1800;
  const m = mock.method(fs, 'writeSync', (fd: number, b: Uint8Array, o: number, n: number, at: number) => { if (room <= 0) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' }); const k = Math.min(n, room); room -= k; return real(fd, b, o, k, at); });
  try {
    const f = new Mp4File(file, VIDEO, 1000); let failed = 0;
    for (let i = 0; i < 40; i++) { f.add(new Uint8Array(100), i * 100); if (f.pending >= 2) try { f.flush(); } catch { failed++; } }
    assert.ok(failed); assert.throws(() => f.close(4000), /ENOSPC/);
  } finally { m.mock.restore(); }
  assert.match(kinds(fs.readFileSync(file)), /^ftyp free moov( moof mdat)+$/); assert.equal(mend(file).changed, false);
});

test('Zwei Stunden mit 30 Bildern je Sekunde lassen sich abschließen', () => {
  const file = path.join(dir, 'lang'), f = new Mp4File(file, VIDEO, 1000), one = new Uint8Array(1);
  for (let i = 0; i < 216_000; i++) { f.add(one, Math.round(i * 1000 / 30), i % 60 === 0); if (f.pending >= 300) f.flush(); }
  f.close(7_200_000); assert.deepEqual(mend(file), { count: 216_000, endS: 7200, changed: false });
});
