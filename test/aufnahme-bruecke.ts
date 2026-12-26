/** Der Recorder ohne Python ohne Werkbank darum, gesteuert von recorder.mjs --neu. Spricht dieselben Nachrichten wie recorder/bridge.py, über die IPC-Leitung von Node. Der Bildschirm ist eine eigene Testkarte. */
import { app, BrowserWindow, nativeImage, screen, webContents } from 'electron';
import koffi from 'koffi';
import path from 'node:path';
import type { Rect } from '../src/aufnahme/botschaft';
import { Grabber, whereIs, type Monitor } from '../src/aufnahme/win32';
import { Aufnahme, mendOpen } from '../src/main/aufnahme';
import { Badge, Frames, monitors, Selection } from '../src/main/ueber';
import { setLang, type Msg } from '../src/shared/i18n';
import { cards, type Cards } from './karte';

const dir = process.argv.at(-1)!, say = (event: string, m: object = {}): void => { process.send!({ event, ...m }); }, openFile = path.join(dir, 'offen.json');
if (process.env.FAKTOR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.FAKTOR); // als wären alle Bildschirme so skaliert
app.setPath('userData', path.join(dir, 'daten')); app.on('window-all-closed', () => {}); setLang('en', ['en-GB']);
const told = (text: Msg): object => (typeof text === 'string' ? { message: text } : { key: text.k.split('.')[1], params: text.p });
let was = { running: false, recording: false }, c: Cards;
/** Als Bildschirme gelten hier die linke und die rechte Hälfte der zweiten Testkarte, rechts mit anderer Skalierung. So friert die Auswahl nie den echten Bildschirm ein */
const halves = (): Monitor[] => { const [x, y, w, height] = c.rects[1], width = w >> 1; return [1, 1.5].map((scale, i) => ({ device: `TEST${i + 1}`, x: x + i * width, y, width, height, primary: !i, dpi: 96 * scale, scale })); };
const overlays = (): BrowserWindow[] => BrowserWindow.getAllWindows().filter((w) => w.webContents.getURL().endsWith('/aufnahme/ueber.html')).sort((a, b) => whereIs(a.getNativeWindowHandle())[0] - whereIs(b.getNativeWindowHandle())[0]);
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
  m.getDisplayMedia = async () => make('System Audio', 2).stream;
  m.getUserMedia = async () => { if (gone && gone-- > 1) throw new DOMException('Requested device not found', 'NotFoundError'); now = make(name, 1); return now.stream; };
  window.ziehen = () => { gone = 2; name = 'Ersatzmikrofon'; now.end(); };
})()`;
process.on('disconnect', () => app.exit(1));
void app.whenReady().then(async () => {
  mendOpen(openFile, (d, project) => say('mended', { dir: d, project }));
  c = await cards([[0, 0, 160, 120], [160, 0, 320, 240]], 100, true); // Zehntelsekunden seit 1970
  // Ein anderes Programm hat eine der Tasten: Strg+Alt+Umschalt+F15
  koffi.load('user32.dll').func('int __stdcall RegisterHotKey(intptr, int, uint32, uint32)')(0, 7, 7, 0x7e);
  process.on('message', (m: any) => {
    if (m.cmd === 'start') void (m.sound === true ? ear().executeJavaScript(SOUND) : Promise.resolve()).then(() => rec.start('test', m.project, m.parent_dir, { loopback: m.sound ? '' : '-', mic: m.sound ? '' : '-', format: 'mp3', aec: !!m.sound, noise: false, inputLog: false, cursor: false, fps: m.fps }));
    else if (m.cmd === 'pull') void ear().executeJavaScript('ziehen()');
    else if (m.cmd === 'quit') void rec.shutdown().then(() => { c.win.destroy(); app.exit(0); });
    else if (m.cmd === 'crash') ear().forcefullyCrashRenderer();
    else if (m.cmd === 'open') rec.open();
    // Als hätte die Grafikkarte mitten im Film aufgegeben
    else if (m.cmd === 'card') rec.state.regions.forEach(({ uid }, i) => (rec as any).on({ ev: 'ended', uid, id: `video_0${i + 1}`, stopS: 1, frames: 5, error: 'EncodingError', why: 'encoder' }));
    else if (m.cmd === 'overlays') void Promise.all(overlays().map(async (w) => ({ at: whereIs(w.getNativeWindowHandle()), shown: w.isVisible(), help: await w.webContents.executeJavaScript("document.querySelector('#hilfe').textContent"), size: await w.webContents.executeJavaScript("document.querySelector('#groesse').hidden ? '' : document.querySelector('#groesse').textContent") }))).then((list) => say('overlays', { list }));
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

/** Rahmen und Hinweis über der Testkarte, eine Sekunde lang: Man sieht sie, die Aufnahme nicht, und das Fenster des Menschen bleibt vorn. Dazu, wie lange die Auswahl braucht */
async function over(): Promise<object> {
  const front = koffi.load('user32.dll').func('intptr __stdcall GetForegroundWindow()'), before = front(), [x, y, w, h] = c.rects[1], g = new Grabber(w, h), ORANGE = [230, 81, 0], stage = { monitors: halves, show: true };
  const count = (): { inside: number; around: number } => { const d = g.grab(c.rects[1]), n = { inside: 0, around: 0 }; for (let py = 0; py < h; py++) for (let px = 0; px < w; px++) if (near(d, (py * w + px) * 4, ORANGE)) n[px >= area[0] && px < area[0] + area[2] && py >= area[1] && py < area[1] + area[3] ? 'inside' : 'around']++; return n; };
  const area: Rect = [60, 60, 200, 120], frames = new Frames(stage), badge = new Badge(stage, () => {}), out: Record<string, unknown> = {};
  frames.show([{ uid: 1, rect: [x + area[0], y + area[1], area[2], area[3]], on: true }]); badge.show('⚑ Wichtig  00:00:01'); await sleep(900);
  if (!c.alone()) throw new Error('Das Testfenster ist verdeckt');
  out.hidden = count(); // geschützt: nichts davon in der Aufnahme
  const mine = [...(frames as any).now.get(1).wins, (badge as any).win]; out.wins = mine.map((m) => whereIs(m.getNativeWindowHandle()).map((v, i) => v - (i < 2 ? [x, y][i] : 0)));
  for (const m of mine) m.setContentProtection(false); await sleep(400); out.seen = count();
  out.front = front() === before || !mine.some((m) => Number(m.getNativeWindowHandle().readBigInt64LE()) === front());
  frames.clear(); badge.hide(); g.close(); await sleep(200);
  // Vier Bildschirme in voller Größe, aber schwarz statt mit dem, was darauf steht
  const real = monitors(), at = performance.now(); let ready = 0;
  const pick = new Selection({ monitors: () => real, show: false }, async (rects, ports) => ports.forEach((p, i) => p.postMessage(new Uint8Array(rects[i][2] * rects[i][3] * 4))));
  const shown = new Promise<void>((r) => { (pick as any).show = () => { ready = performance.now() - at; clearTimeout((pick as any).late); r(); }; });
  void pick.open('x', () => {}); await shown;
  out.pick = { ms: Math.round(ready), right: overlays().filter((o) => real.some((m) => whereIs(o.getNativeWindowHandle()).join() === [m.x, m.y, m.width, m.height].join())).length, of: real.length, scales: screen.getAllDisplays().map((d) => d.scaleFactor) }; pick.cancel();
  return out;
}
