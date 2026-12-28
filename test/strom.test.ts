import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Rect } from '../src/aufnahme/botschaft';
import { clear, clip, onOne, placed, rectOf, screenAt, spot, toDip, type Display } from '../src/aufnahme/flaeche';
import { Streams, type Need } from '../src/aufnahme/strom';
import { now } from '../src/aufnahme/video';
import { recording } from '../src/shared/env';

// X11: Electron rechnet überall mit demselben Faktor und nennt die Ecke in echten Punkten. macOS: je Bildschirm ein eigener, die Ecken nur in skalierten Punkten
const X11: Display[] = [{ id: 7, label: 'HDMI-1', bounds: { x: 1280, y: 100, width: 1280, height: 720 }, scaleFactor: 1.5, nativeOrigin: { x: 1920, y: 150 } }, { id: 3, label: '', bounds: { x: 0, y: 0, width: 1280, height: 800 }, scaleFactor: 1.5, nativeOrigin: { x: 0, y: 0 } }];
const MAC: Display[] = [{ id: 1, label: 'Eingebaut', bounds: { x: 0, y: 0, width: 1512, height: 982 }, scaleFactor: 2 }, { id: 2, label: 'Extern', bounds: { x: 1512, y: -458, width: 2560, height: 1440 }, scaleFactor: 1 }, { id: 4, label: 'Links', bounds: { x: -1920, y: 0, width: 1920, height: 1080 }, scaleFactor: 2 }];
const cut = (a: Rect, b: Rect) => clip(a, b);

test('Bildschirme ohne Windows: echte Punkte, der Hauptbildschirm zuerst, nichts überschneidet sich', () => {
  assert.deepEqual(placed(X11, 3), [{ id: 3, device: '3', x: 0, y: 0, width: 1920, height: 1200, primary: true, dpi: 144, scale: 1.5 }, { id: 7, device: 'HDMI-1', x: 1920, y: 150, width: 1920, height: 1080, primary: false, dpi: 144, scale: 1.5 }]);
  const mac = placed(MAC, 1); assert.deepEqual(mac.map((s) => [s.id, s.x, s.y, s.width, s.height]), [[1, 0, 0, 3024, 1964], [4, -3840, 0, 3840, 2160], [2, 3024, -916, 2560, 1440]]);
  for (const a of mac) for (const b of mac) if (a !== b) assert.equal(cut(rectOf(a), rectOf(b)), undefined, `${a.device} und ${b.device}`);
});

test('Hin und zurück: Ein Fenster landet dort, wo der Bereich liegt', () => {
  for (const [all, first] of [[X11, 3], [MAC, 1]] as const) for (const s of placed(all, first)) {
    const d = all.find((x) => x.id === s.id)!; assert.deepEqual(toDip(rectOf(s), placed(all, first), all), d.bounds, 'der ganze Bildschirm');
    const r: Rect = [s.x + 60 * s.scale, s.y + 90 * s.scale, 300 * s.scale, 120 * s.scale]; assert.deepEqual(toDip(r, placed(all, first), all), { x: d.bounds.x + 60, y: d.bounds.y + 90, width: 300, height: 120 });
  }
});

test('Ein Bereich aus einem Strom: nur ein Bildschirm, links und oben gerade', () => {
  const s = placed(X11, 3);
  assert.deepEqual(onOne([100, 200, 81, 61], s), [100, 200, 81, 61]); assert.deepEqual(onOne([101, 203, 80, 60], s), [100, 202, 81, 61], 'nach außen: Was gewählt war, ist ganz darin');
  assert.deepEqual(onOne([1800, 300, 400, 200], s), [1920, 300, 280, 200], 'gezählt wird der Bildschirm mit der Mitte'); assert.deepEqual(onOne([1500, 300, 500, 200], s), [1500, 300, 420, 200]); assert.deepEqual(onOne([0, 0, 1920, 1200], s), [0, 0, 1920, 1200]);
  assert.deepEqual(onOne([1921, 151, 1919, 1079], s), [1920, 150, 1920, 1080]);
});

test('Hinweis und Rahmen meiden, was aufgenommen wird', () => {
  const s = placed(X11, 3), hit = (r: Rect | undefined, taken: Rect[]) => !!r && taken.some((t) => clip(r, t)), W = 200, H = 40;
  assert.deepEqual(spot(s, W, H, []), [810, 12, 300, 60], 'frei: oben in der Mitte');
  for (const taken of [[[700, 0, 400, 300]], [[0, 0, 1920, 300]], [[0, 0, 1920, 600], [0, 1100, 1000, 100]]] as Rect[][]) { const r = spot(s, W, H, taken); assert.ok(r && !hit(r, taken) && screenAt(s, [r[0], r[1]]).id === 3, JSON.stringify([taken, r])); }
  const other = spot(s, W, H, [[0, 0, 1920, 1200]]); assert.equal(other && screenAt(s, [other[0], other[1]]).id, 7, 'ganz belegt: auf dem anderen'); assert.equal(spot(s, W, H, s.map(rectOf)), undefined, 'alles belegt: gar nicht');
  assert.deepEqual(clear([100, 100, 50, 50], [[0, 0, 50, 3], [0, 47, 50, 3], [0, 0, 3, 50], [47, 0, 3, 50]], [[90, 90, 20, 200]]), [[47, 0, 3, 50]], 'jeder Balken, der hineinragte, fällt weg');
});

test('Wo Werkbank aufnimmt', () => {
  assert.deepEqual(([['win32', {}], ['win32', { WAYLAND_DISPLAY: 'x' }], ['linux', { XDG_SESSION_TYPE: 'x11' }], ['linux', {}], ['linux', { XDG_SESSION_TYPE: 'x11', WAYLAND_DISPLAY: 'wayland-0' }], ['linux', { XDG_SESSION_TYPE: 'wayland' }], ['linux', { WAYLAND_DISPLAY: 'wayland-0' }], ['linux', { XDG_SESSION_TYPE: 'tty', WAYLAND_DISPLAY: 'wayland-0' }], ['darwin', {}], ['darwin', { WERKBANK_RECORD: '1' }], ['freebsd', { WERKBANK_RECORD: '1' }]] as [string, Record<string, string>][]).map(([p, e]) => recording(p, e)),
    ['yes', 'yes', 'yes', 'yes', 'yes', 'wayland', 'wayland', 'wayland', 'no', 'yes', 'no']);
});

/* ---- Ströme, mit erfundenen Bildern. Jedes muss am Ende geschlossen sein: Chromium hat nur wenige und liefert sonst keine mehr */
let open = 0;
class Frame { closed = false; constructor(readonly timestamp: number) { open++; } clone(): Frame { assert.ok(!this.closed, 'geschlossenes Bild kopiert'); return new Frame(this.timestamp); } close(): void { if (!this.closed) { this.closed = true; open--; } } }
class Track { stopped = false; /** Bleibt stehen, ohne zu enden */ still = false; constructor(readonly fps: number) {} stop(): void { this.stopped = true; } }
(globalThis as any).MediaStreamTrackProcessor = class {
  readable: ReadableStream<Frame>;
  constructor({ track }: { track: Track }) { let id: NodeJS.Timeout; this.readable = new ReadableStream<Frame>({ start: (c) => { id = setInterval(() => { if (track.stopped) { clearInterval(id); try { c.close(); } catch { /* schon zu */ } } else if (c.desiredSize! > 0 && !track.still) c.enqueue(new Frame(now() * 1000)); }, 1000 / track.fps); }, cancel: () => clearInterval(id) }); }
};
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function world(fail = 0, quiet?: number) {
  const opened: [number, number][] = [], tracks: Track[] = [], bad: string[] = [];
  const s = new Streams(async (screen, fps) => { opened.push([screen, fps]); if (fail-- > 0) throw new Error('nein'); const t = new Track(fps); tracks.push(t); return t as unknown as MediaStreamTrack; }, (screen, e) => bad.push(`${screen} ${e.message}`), quiet);
  const got: Record<string, number[]> = {}, none = (key: string): boolean => !got[key], need = (key: string, fps: number): Need => ({ fps, give: (f, t) => { (got[key] ??= []).push(t); f.close(); } });
  return { s, opened, tracks, bad, got, none, need };
}

test('Ein Strom je Bildschirm: Alle teilen ihn, jeder bekommt seine Bildrate, danach ist er zu', async () => {
  const { s, opened, tracks, got, need } = world(); open = 0;
  s.set(1, 'auge', need('auge', 2)); await sleep(60); s.set(1, 'a', need('a', 40)); s.set(1, 'b', need('b', 40)); s.set(2, 'c', need('c', 40)); await sleep(1100);
  assert.deepEqual(opened, [[1, 2], [1, 40], [2, 40]], 'gleiche Bildrate: kein zweiter Strom'); assert.ok(got.a.length > 25 && Math.abs(got.a.length - got.b.length) <= 1 && got.auge.length >= 2 && got.auge.length <= 4, JSON.stringify([got.a.length, got.b.length, got.auge.length]));
  assert.ok(got.a.every((t, i) => !i || t > got.a[i - 1]), 'die Zeiten wachsen');
  s.set(1, 'a'); s.set(1, 'b'); s.only('auge', new Set()); s.set(2, 'c'); await sleep(120); assert.ok(tracks.every((t) => t.stopped)); assert.equal(open, 0, 'offene Bilder');
});

test('Liegt etwas über dem Bildschirm, kommt nichts, und danach nur, was später entstand', async () => {
  const { s, got, none, need } = world(); open = 0; s.set(1, 'a', need('a', 50)); await sleep(200);
  s.blind(true); await sleep(5); const n = got.a.length; await sleep(200); assert.equal(got.a.length, n); s.set(1, 'spät', need('spät', 50)); assert.ok(none('spät'), 'auch kein altes für einen neuen Bereich');
  const back = now(); s.blind(false); await sleep(200); assert.ok(got.a.length > n + 4 && got.a.slice(n).every((t) => t >= back) && got['spät'].every((t) => t >= back)); s.set(1, 'a'); s.set(1, 'spät'); await sleep(80); assert.equal(open, 0);
});

test('Lässt sich ein Bildschirm nicht öffnen oder fällt er aus: einmal gemeldet, weiter versucht', async () => {
  const { s, opened, tracks, bad, got, none, need } = world(1); open = 0; s.set(4, 'a', need('a', 50)); await sleep(100); assert.deepEqual(bad, ['4 nein']); assert.ok(none('a'));
  await sleep(2100); assert.ok(got.a.length > 1); tracks[0].stop(); await sleep(2200); assert.equal(opened.length, 3); assert.deepEqual(bad, ['4 nein'], 'nicht noch einmal'); assert.ok(tracks[1] && !tracks[1].stopped); s.set(4, 'a'); await sleep(80); assert.equal(open, 0);
});

test('Bleibt ein Strom stehen, wird er ohne Meldung neu geöffnet; wo Ruhe üblich ist, nie', async () => {
  const { s, opened, tracks, bad, got, need } = world(0, 150); open = 0; s.set(1, 'a', need('a', 50)); await sleep(400); assert.equal(opened.length, 1, 'solange Bilder kommen, bleibt er offen');
  tracks[0].still = true; const n = got.a.length; await sleep(400); assert.equal(opened.length, 2); assert.ok(tracks[0].stopped && got.a.length > n + 3 && got.a.every((t, i) => !i || t > got.a[i - 1])); assert.deepEqual(bad, []);
  s.set(1, 'a'); await sleep(200); assert.ok(tracks[1].stopped); assert.equal(opened.length, 2, 'danach nicht mehr'); assert.equal(open, 0);
  const mac = world(); mac.s.set(1, 'a', mac.need('a', 50)); await sleep(100); mac.tracks[0].still = true; await sleep(400); assert.equal(mac.opened.length, 1); mac.s.set(1, 'a'); await sleep(80); assert.equal(open, 0);
});
