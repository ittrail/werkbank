/** Worker des Recorder-Fensters. Einer macht die Vorschau, dazu einer je Bereich, der aufnimmt: So hält keiner den anderen auf. */
import type { From, Rect } from './botschaft';
import { Feed, part } from './strom';
import { fit, Halt, MIN_SIDE, record, VideoFile, type VideoSaid } from './video';
import type { Grabber } from './win32';

const win32 = (): typeof import('./win32') => require('./win32');
if (process.platform === 'win32') win32(); // schon jetzt: Beim ersten Bild soll nichts mehr zu laden sein

export type ToArea = { cmd: 'film'; id: string; dir: string; rect: Rect; fps: number; cursor: boolean; screen?: From; software?: boolean; t0: number } | { cmd: 'stop' } | { cmd: 'watch'; areas: Eyed[] }
  /** Ein Bild aus dem Strom: für den Film dieses Workers oder für die Vorschau der Bereiche auf diesem Bildschirm */
  | { cmd: 'frame'; f: VideoFrame; t: number } | { cmd: 'look'; screen: number; f: VideoFrame };
interface Eyed { uid: number; rect: Rect; screen?: From }
export type FromArea = { ev: 'ready' } | { ev: 'preview'; uid: number; jpg: string } | VideoSaid;

const say = (m: FromArea): void => postMessage(m), halt = new Halt(), THUMB = [300, 190], PREVIEW_MS = 500;

let feed: Feed | undefined;
async function film(m: Extract<ToArea, { cmd: 'film' }>): Promise<void> {
  const [x, y, w, h] = m.rect, whole: Rect = [x, y, Math.max(2, w - w % 2), Math.max(2, h - h % 2)], [outW, outH] = fit(whole[2], whole[3]); // H.264 braucht gerade Maße
  if (m.screen) feed = new Feed(m.screen.rect, whole, MIN_SIDE, 1000 / m.fps);
  await record({ ...m, w: outW, h: outH }, () => { if (feed) return feed; const g = new (win32().Grabber)(outW, outH); return { grab: () => g.grab(whole, m.cursor), close: () => g.close() }; }, halt, say);
  close();
}

let areas: Eyed[] = [], watching = false;
const small = ([, , w, h]: Rect): [number, number] => { const k = Math.min(THUMB[0] / w, THUMB[1] / h); return [Math.max(16, Math.round(w * k)), Math.max(16, Math.round(h * k))]; };
async function show(uid: number, f: CanvasImageSource, w: number, h: number): Promise<void> {
  const c = new OffscreenCanvas(w, h);
  c.getContext('2d')!.drawImage(f, 0, 0, w, h); if (f instanceof VideoFrame) f.close();
  say({ ev: 'preview', uid, jpg: Buffer.from(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 })).arrayBuffer()).toString('base64') });
}
/** Zweimal in der Sekunde ein kleines Bild je Bereich, damit man sieht, was aufgenommen wird */
async function watch(): Promise<void> {
  if (watching) return;
  watching = true;
  const eyes = new Map<number, Grabber>();
  while (areas.length) {
    for (const [uid, g] of eyes) if (!areas.some((a) => a.uid === uid)) { g.close(); eyes.delete(uid); }
    for (const { uid, rect } of areas) try {
      const [w, h] = small(rect);
      let g = eyes.get(uid); if (!g) eyes.set(uid, g = new (win32().Grabber)(w, h));
      await show(uid, new VideoFrame(g.grab(rect, true), { format: 'BGRX', codedWidth: w, codedHeight: h, timestamp: 0 }), w, h);
    } catch (e) { console.error('Vorschau:', e); }
    await new Promise((r) => setTimeout(r, PREVIEW_MS));
  }
  for (const g of eyes.values()) g.close();
  watching = false;
}

/** Dasselbe aus einem Bild des ganzen Bildschirms. Der Ausschnitt wird herauskopiert: Zeichnet man das Bild selbst, hebt Chromium jedes ganz auf, bis 512 MB beisammen sind */
async function look(screen: number, f: VideoFrame): Promise<void> {
  try {
    for (const a of areas) if (a.screen?.id === screen) {
      const [x, y, width, height] = part(f, a.screen.rect, a.rect).map((n) => Math.floor(n / 2) * 2), v = f.visibleRect!, px = new ImageData(width, height), c = new OffscreenCanvas(width, height);
      await f.copyTo(px.data, { rect: { x: v.x + x, y: v.y + y, width, height }, format: 'RGBX' }); c.getContext('2d', { alpha: false, willReadFrequently: true })!.putImageData(px, 0, 0); await show(a.uid, c, ...small(a.rect));
    }
  } catch (e) { console.error('Vorschau:', e); } finally { f.close(); }
}

onmessage = ({ data: m }: MessageEvent<ToArea>) => {
  if (m.cmd === 'stop') halt.stop();
  else if (m.cmd === 'film') void film(m);
  else if (m.cmd === 'frame') { if (feed) feed.push(m.f, m.t); else m.f.close(); }
  else if (m.cmd === 'look') void look(m.screen, m.f);
  else { areas = m.areas; if (areas.some((a) => !a.screen)) void watch(); }
};
// Die erste Frage nach der Grafikkarte dauert, darum schon hier und nicht erst, wenn das erste Bild kommt
void VideoFile.ask(1920, 1080, 30).then(() => say({ ev: 'ready' }));
