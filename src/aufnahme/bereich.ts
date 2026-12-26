/** Worker des Recorder-Fensters. Einer macht die Vorschau, dazu einer je Bereich, der aufnimmt: So hält keiner den anderen auf. */
import type { Rect } from './botschaft';
import { fit, Halt, record, VideoFile, type VideoSaid } from './video';
import { Grabber } from './win32';

export type ToArea = { cmd: 'film'; id: string; dir: string; rect: Rect; fps: number; cursor: boolean; software?: boolean; t0: number } | { cmd: 'stop' } | { cmd: 'watch'; areas: { uid: number; rect: Rect }[] };
export type FromArea = { ev: 'ready' } | { ev: 'preview'; uid: number; jpg: string } | VideoSaid;

const say = (m: FromArea): void => postMessage(m), halt = new Halt(), THUMB = [300, 190], PREVIEW_MS = 500;

async function film(m: Extract<ToArea, { cmd: 'film' }>): Promise<void> {
  const [x, y, w, h] = m.rect, whole: Rect = [x, y, Math.max(2, w - w % 2), Math.max(2, h - h % 2)], [outW, outH] = fit(whole[2], whole[3]); // H.264 braucht gerade Maße
  await record({ ...m, w: outW, h: outH }, () => { const g = new Grabber(outW, outH); return { grab: () => g.grab(whole, m.cursor), close: () => g.close() }; }, halt, say);
  close();
}

let areas: { uid: number; rect: Rect }[] = [], watching = false;
/** Zweimal in der Sekunde ein kleines Bild je Bereich, damit man sieht, was aufgenommen wird */
async function watch(): Promise<void> {
  if (watching) return;
  watching = true;
  const eyes = new Map<number, Grabber>();
  while (areas.length) {
    for (const [uid, g] of eyes) if (!areas.some((a) => a.uid === uid)) { g.close(); eyes.delete(uid); }
    for (const { uid, rect } of areas) try {
      const k = Math.min(THUMB[0] / rect[2], THUMB[1] / rect[3]), w = Math.max(16, Math.round(rect[2] * k)), h = Math.max(16, Math.round(rect[3] * k));
      let g = eyes.get(uid); if (!g) eyes.set(uid, g = new Grabber(w, h));
      const f = new VideoFrame(g.grab(rect, true), { format: 'BGRX', codedWidth: w, codedHeight: h, timestamp: 0 }), c = new OffscreenCanvas(w, h);
      c.getContext('2d')!.drawImage(f, 0, 0); f.close();
      say({ ev: 'preview', uid, jpg: Buffer.from(await (await c.convertToBlob({ type: 'image/jpeg', quality: 0.7 })).arrayBuffer()).toString('base64') });
    } catch (e) { console.error('Vorschau:', e); }
    await new Promise((r) => setTimeout(r, PREVIEW_MS));
  }
  for (const g of eyes.values()) g.close();
  watching = false;
}

onmessage = ({ data: m }: MessageEvent<ToArea>) => {
  if (m.cmd === 'stop') halt.stop();
  else if (m.cmd === 'film') void film(m);
  else { areas = m.areas; void watch(); }
};
// Die erste Frage nach der Grafikkarte dauert, darum schon hier und nicht erst, wenn das erste Bild kommt
void VideoFile.ask(1920, 1080, 30).then(() => say({ ev: 'ready' }));
