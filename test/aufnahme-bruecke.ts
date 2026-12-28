/** Der Recorder ohne Python ohne Werkbank darum, gesteuert von recorder.mjs --neu. Spricht dieselben Nachrichten wie recorder/bridge.py, über die IPC-Leitung von Node. Der Bildschirm ist eine eigene Testkarte. */
import { app, BrowserWindow, nativeImage, screen, webContents } from 'electron';
import { spawn } from 'node:child_process';
import path from 'node:path';
import type { Rect } from '../src/aufnahme/botschaft';
import type { Monitor } from '../src/aufnahme/win32';
import { Aufnahme, mendOpen } from '../src/main/aufnahme';
import { canHide, monitors, screens, stills, WINDOWS } from '../src/main/schirm';
import { Badge, Frames, Selection } from '../src/main/ueber';
import { setLang, type Msg } from '../src/shared/i18n';
import { cards, type Cards } from './karte';

const win32 = (): typeof import('../src/aufnahme/win32') => require('../src/aufnahme/win32'), user32 = () => (require('koffi') as typeof import('koffi')).load('user32.dll');
const dir = process.argv.at(-1)!, say = (event: string, m: object = {}): void => { process.send!({ event, ...m }); }, openFile = path.join(dir, 'offen.json');
if (process.env.FAKTOR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.FAKTOR); // als wären alle Bildschirme so skaliert
app.setPath('userData', path.join(dir, 'daten')); app.on('window-all-closed', () => {}); setLang('en', ['en-GB']);
const told = (text: Msg): object => (typeof text === 'string' ? { message: text } : { key: text.k.split('.')[1], params: text.p });
let was = { running: false, recording: false }, c: Cards;
/** Als Bildschirme gelten hier die linke und die rechte Hälfte der zweiten Testkarte, rechts mit anderer Skalierung. So friert die Auswahl nie den echten Bildschirm ein */
const halves = (): Monitor[] => { const [x, y, w, height] = c.rects[1], width = w >> 1; return [1, 1.5].map((scale, i) => ({ device: `TEST${i + 1}`, x: x + i * width, y, width, height, primary: !i, dpi: 96 * scale, scale })); };
/** Wo ein Fenster liegt, in echten Bildpunkten */
function whereIs(w: Electron.BaseWindow): Rect { if (WINDOWS) return win32().whereIs(w.getNativeWindowHandle()); const { x, y, width, height } = w.getBounds(), k = screens()[0].scale; return [x, y, width, height].map((v) => Math.round(v * k)) as Rect; }
const overlays = (): BrowserWindow[] => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith('/aufnahme/ueber.html')).sort((a, b) => whereIs(a)[0] - whereIs(b)[0]);
const editors = (): BrowserWindow[] => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith('/ui/bild.html'));
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms)), near = (d: Uint8Array, o: number, [r, g, b]: number[]): boolean => Math.abs(d[o] - b) < 12 && Math.abs(d[o + 1] - g) < 12 && Math.abs(d[o + 2] - r) < 12;
const rec = new Aufnahme(openFile, {
  state: (s) => {
    if (s.running && !was.running) say('ready', { loopbacks: s.loopbacks, mics: s.mics, default_mic: s.defaultMic, hotkeys_busy: s.hotkeysBusy });
    if (s.recording && !was.recording) say('started', { dir: s.dir });
    was = { running: s.running, recording: s.recording }; say('state', { ...s, video_ready: s.videoReady });
  },
  preview: (uid, jpg) => say('preview', { uid, size: jpg.length }), stopped: (d, project) => say('stopped', { dir: d, project }), renamed: (old, d) => say('renamed', { old, dir: d }), changed: (d) => say('changed', { dir: d }),
  message: (kind, text) => say(kind, told(text)),
}, { monitors: halves, show: false });
/** Nur das versteckte Fenster der Aufnahme, das seine eine Datei geladen hat */
const ear = (): Electron.WebContents => webContents.getAllWebContents().find((w) => w.getURL().endsWith('/aufnahme/fenster.html'))!;
/** Künstlicher Ton statt der Geräte: ein Piepser zu Beginn jeder vollen Sekunde, auf die Uhr des PCs genau. ziehen() zieht das Mikrofon ab, erst beim zweiten Versuch ist ein anderes da */
const SOUND = `(() => {
  const clock = () => Number(process.hrtime.bigint()) / 1e6, wall = Date.now() - clock(), m = navigator.mediaDevices; let now, gone = 0, name = 'Künstliches Mikrofon';
  const make = (label, channels) => {
    const g = new MediaStreamTrackGenerator({ kind: 'audio' }), w = g.writable.getWriter(); let at = clock();
    const id = setInterval(() => { for (; at <= clock(); at += 10) { const data = new Float32Array(480 * channels); for (let i = 0; i < data.length; i++) { const t = wall + at + (i % 480) / 48; if (t % 1000 < 100) data[i] = 0.2 * Math.sin(2 * Math.PI * t); } w.write(new AudioData({ format: 'f32-planar', sampleRate: 48000, numberOfFrames: 480, numberOfChannels: channels, timestamp: at * 1000, data })).catch(() => {}); } }, 10);
    Object.defineProperty(g, 'label', { value: label }); g.getSettings = () => ({ echoCancellation: 'all' }); return { stream: new MediaStream([g]), end: () => { clearInterval(id); w.close(); } };
  };
  const screen = m.getDisplayMedia.bind(m); m.getDisplayMedia = async (o) => (o.audio ? make('System Audio', 2).stream : screen(o)); // ohne Ton ist der Bildschirm gemeint
  m.getUserMedia = async () => { if (gone && gone-- > 1) throw new DOMException('Requested device not found', 'NotFoundError'); now = make(name, 1); return now.stream; };
  window.ziehen = () => { gone = 2; name = 'Ersatzmikrofon'; now.end(); };
})()`;
process.on('disconnect', () => app.exit(1));
void app.whenReady().then(async () => {
  mendOpen(openFile, (d, project) => say('mended', { dir: d, project }));
  c = await cards([[0, 0, 160, 120], [160, 0, 320, 240]], 100, true); // Zehntelsekunden seit 1970
  // Ein anderes Programm hat eine der Tasten: Strg+Alt+Umschalt+F15, unter X11 Strg+Alt+V
  if (WINDOWS) user32().func('int __stdcall RegisterHotKey(intptr, int, uint32, uint32)')(0, 7, 7, 0x7e);
  else if (process.platform === 'linux') await taken();
  process.on('message', (m: any) => {
    if (m.cmd === 'start') void (m.sound === true ? ear().executeJavaScript(SOUND) : Promise.resolve()).then(() => rec.start('test', m.project, m.parent_dir, { loopback: m.sound ? '' : '-', mic: m.sound ? '' : '-', format: 'mp3', aec: !!m.sound, noise: false, inputLog: false, cursor: false, fps: m.fps }));
    else if (m.cmd === 'pull') void ear().executeJavaScript('ziehen()');
    else if (m.cmd === 'quit') void rec.shutdown().then(() => { c.win.destroy(); app.exit(0); });
    else if (m.cmd === 'crash') ear().forcefullyCrashRenderer();
    else if (m.cmd === 'open') rec.open();
    // Als hätte die Grafikkarte mitten im Film aufgegeben
    else if (m.cmd === 'card') rec.state.regions.forEach(({ uid }, i) => (rec as any).on({ ev: 'ended', uid, id: `video_0${i + 1}`, stopS: 1, frames: 5, error: 'EncodingError', why: 'encoder' }));
    else if (m.cmd === 'overlays') void Promise.all(overlays().map(async (w) => ({ at: whereIs(w), shown: w.isVisible(), help: await w.webContents.executeJavaScript("document.querySelector('#hilfe').textContent"), size: await w.webContents.executeJavaScript("document.querySelector('#groesse').hidden ? '' : document.querySelector('#groesse').textContent") }))).then((list) => say('overlays', { list }));
    // Maus und Tasten gibt es nur als Ereignis in der nie gezeigten Seite
    else if (m.cmd === 'pointer') void overlays()[m.window]?.webContents.executeJavaScript(`dispatchEvent(new PointerEvent('pointer${m.type}', { clientX: ${m.x}, clientY: ${m.y}, button: 0, pointerId: 1 }))`);
    else if (m.cmd === 'key') void overlays()[m.window]?.webContents.executeJavaScript(`dispatchEvent(new KeyboardEvent('keydown', { key: '${m.key}' }))`);
    // Fenster „Screenshot bearbeiten“: nie gezeigt, bedient über Ereignisse in der Seite
    else if (m.cmd === 'editors') say('editors', { list: editors().map((w) => ({ shown: w.isVisible(), title: w.getTitle() })) });
    else if (m.cmd === 'editor') void editors()[0].webContents.executeJavaScript(m.js).then((value) => say('editor', { value }), (e) => say('editor', { error: e.message }));
    else if (m.cmd === 'close_editor') editors()[0].close();
    else if (m.cmd === 'png') { const i = nativeImage.createFromPath(m.file), d = i.toBitmap(), { width, height } = i.getSize(); say('png', { width, height, points: m.points.map(([x, y]: number[]) => { const o = (y * width + x) * 4; return [d[o + 2], d[o + 1], d[o]]; }) }); }
    else if (m.cmd === 'over') void over().then((x) => say('over', x), (e) => say('over', { error: e.message }));
    else rec.send(m);
  });
  if (!c.alone()) { say('error', { message: 'Das Testfenster ist verdeckt' }); app.exit(1); }
  say('screen', { rect: c.rects[0], halves: halves(), scale: screen.getPrimaryDisplay().scaleFactor }); rec.open();
});

/** Dasselbe unter X11: Ein kleines Programm hält die Taste, bis diese Prüfung endet */
async function taken(): Promise<void> {
  const p = spawn('python3', ['-c', `
import ctypes as c, sys, time
x = c.CDLL('libX11.so.6'); x.XOpenDisplay.restype = c.c_void_p; x.XDefaultRootWindow.argtypes = [c.c_void_p]; x.XDefaultRootWindow.restype = c.c_ulong; x.XKeysymToKeycode.argtypes = [c.c_void_p, c.c_ulong]; x.XGrabKey.argtypes = [c.c_void_p, c.c_int, c.c_uint, c.c_ulong, c.c_int, c.c_int, c.c_int]; x.XSync.argtypes = [c.c_void_p, c.c_int]
d = x.XOpenDisplay(None); k = x.XKeysymToKeycode(d, 0x76)
for more in (0, 2, 16, 18): x.XGrabKey(d, k, 12 | more, x.XDefaultRootWindow(d), 0, 1, 1)
x.XSync(d, 0); print(k, flush=True); sys.stdin.read()`], { stdio: ['pipe', 'pipe', 'inherit'] });
  p.unref(); await new Promise((r) => { p.stdout.once('data', r); p.once('error', r); });
}

/** Rahmen und Hinweis über der Testkarte, eine Sekunde lang: Man sieht sie, die Aufnahme nicht, und das Fenster des Menschen bleibt vorn. Dazu, wie lange die Auswahl braucht */
async function over(): Promise<object> {
  const front: () => number = WINDOWS ? user32().func('intptr __stdcall GetForegroundWindow()') : () => 0, before = front(), [x, y, w, h] = c.rects[1], g = WINDOWS ? new (win32().Grabber)(w, h) : undefined, ORANGE = [230, 81, 0], stage = { monitors: halves, show: true };
  const count = async (): Promise<{ inside: number; around: number }> => { const d = g?.grab(c.rects[1]) ?? (await stills([c.rects[1]]))[0], n = { inside: 0, around: 0 }; for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) if (near(d, (py * w + px) * 4, ORANGE)) n[px >= area[0] && px < area[0] + area[2] && py >= area[1] && py < area[1] + area[3] ? 'inside' : 'around']++; return n; };
  const area: Rect = [60, 60, 200, 120], frames = new Frames(stage), badge = new Badge(stage, () => {}, () => [c.rects[0]]), out: Record<string, unknown> = {};
  frames.show([{ uid: 1, rect: [x + area[0], y + area[1], area[2], area[3]], on: true }]); badge.show('⚑ Wichtig  00:00:01'); await sleep(900);
  if (!c.alone()) throw new Error('Das Testfenster ist verdeckt');
  out.hidden = await count(); out.canHide = canHide(); // geschützt: nichts davon in der Aufnahme
  const mine = [...(frames as any).now.get(1).wins, (badge as any).win]; out.wins = mine.map((m) => whereIs(m).map((v, i) => v - (i < 2 ? [x, y][i] : 0)));
  for (const m of mine) m.setContentProtection(false); await sleep(400); out.seen = await count();
  out.front = !WINDOWS || front() === before || !mine.some((m) => Number(m.getNativeWindowHandle().readBigInt64LE()) === front());
  frames.clear(); badge.hide(); g?.close(); await sleep(200);
  // Vier Bildschirme in voller Größe, aber schwarz statt mit dem, was darauf steht
  const real = monitors(), at = performance.now(); let ready = 0;
  const pick = new Selection({ monitors: () => real, show: false }, async (rects, ports) => ports.forEach((p, i) => p.postMessage(new Uint8Array(rects[i][2] * rects[i][3] * 4))));
  const shown = new Promise<void>((r) => { (pick as any).show = () => { ready = performance.now() - at; clearTimeout((pick as any).late); r(); }; });
  void pick.open('x', () => {}); await shown;
  out.pick = { ms: Math.round(ready), at: overlays().map(whereIs), right: overlays().filter((o) => real.some((m) => (WINDOWS ? whereIs(o).join() === [m.x, m.y, m.width, m.height].join() : whereIs(o).every((v, i) => (i < 2 ? v === [m.x, m.y][i] : v >= [m.width, m.height][i - 2] && v <= [m.width, m.height][i - 2] + 3))))).length, of: real.length, scales: screen.getAllDisplays().map((d) => d.scaleFactor) }; pick.cancel();
  return out;
}
