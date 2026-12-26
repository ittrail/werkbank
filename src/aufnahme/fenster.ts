/** Die Seite im versteckten Recorder-Fenster: verteilt die Arbeit auf Worker und meldet dem Hauptprozess, was geschieht. Sie hat Node-Zugriff und lädt darum nie etwas anderes als sich selbst. */
import fs from 'node:fs';
import { ipcRenderer } from 'electron';
import type { FromArea, ToArea } from './bereich';
import type { FromRec, Rect, ToRec } from './botschaft';
import { clip } from './flaeche';
import { devices, listen } from './tonquelle';
import { sec, now } from './video';
import { Grabber } from './win32';

const say = (m: FromRec): void => ipcRenderer.send('aufnahme', m);
const tell = (w: Worker, m: ToArea): void => w.postMessage(m);
type Start = Extract<ToRec, { cmd: 'start' }>;
/** Ein Bereich, der aufnimmt. ended erfüllt sich, wenn seine Datei fertig ist */
interface Area { uid: number; id: string; worker: Worker; ended: Promise<void> }

/** Ein geladener Worker auf Vorrat: Auf einem ausgelasteten PC dauert schon sein Start, und so lange fehlte sonst das Bild */
let spare: Promise<Worker>, session: Start | undefined, areas: Area[] = [], quiet = async (): Promise<void> => {};
function prepare(): void {
  say({ ev: 'video', ready: false });
  const mine: Promise<Worker> = spare = new Promise((ok) => {
    const w = new Worker('bereich.js');
    w.onmessage = () => { ok(w); if (spare === mine) say({ ev: 'video', ready: true }); };
    w.onerror = (e) => { e.preventDefault(); say({ ev: 'error', text: e.message }); };
  });
}
const eye = new Worker('bereich.js');
eye.onmessage = ({ data: m }: MessageEvent<FromArea>) => { if (m.ev === 'preview') say(m); };
eye.onerror = (e) => { e.preventDefault(); say({ ev: 'error', text: e.message }); };

async function film({ uid, id, rect, software }: Extract<ToRec, { cmd: 'film' }>): Promise<void> {
  const s = session!; let ended!: () => void;
  const area: Area = { uid, id, worker: undefined!, ended: new Promise((r) => { ended = r; }) }, ready = spare;
  areas.push(area); // schon vorher: Ein Stopp in dieser Zeit muss auch auf diesen Bereich warten
  prepare(); // sofort: Der nächste Bereich darf nicht denselben bekommen
  const w = area.worker = await ready;
  const end = (m: Omit<Extract<FromRec, { ev: 'ended' }>, 'ev' | 'uid' | 'id'>): void => { areas = areas.filter((a) => a !== area); say({ ev: 'ended', uid, id, ...m }); ended(); };
  w.onmessage = ({ data: m }: MessageEvent<FromArea>) => { if (m.ev === 'started') say({ ...m, uid, id }); else if (m.ev === 'ended') end(m); };
  w.onerror = (e) => { e.preventDefault(); w.terminate(); end({ stopS: 0, frames: 0, error: e.message, why: 'other' }); };
  tell(w, { cmd: 'film', id, dir: s.dir, rect, fps: s.fps, cursor: s.cursor, software, t0: s.t0 });
  if (cut.has(uid)) tell(w, { cmd: 'stop' });
}
/** Bereiche, die enden sollen, bevor ihr Worker da war */
const cut = new Set<number>();
function end(a: Area): void { if (a.worker) tell(a.worker, { cmd: 'stop' }); else cut.add(a.uid); }

/** Festgehaltene Bildschirme oder ein einzelner Bereich */
interface Frozen { at: number; screens: { rect: Rect; data: Uint8Array }[] }
let frozen: Frozen | undefined;
function hold(rects: Rect[]): Frozen {
  const screens = rects.map((rect) => { const g = new Grabber(rect[2], rect[3]); try { return { rect, data: g.grab(rect) }; } finally { g.close(); } });
  return { at: now(), screens }; // danach: Der Griff wartet auf den Bildschirm und zeigt, was am Ende dieser Zeit zu sehen war
}
ipcRenderer.on('freeze', (e, rects: Rect[]) => { frozen = hold(rects); ipcRenderer.send('frozen'); e.ports.forEach((p, i) => p.postMessage(frozen!.screens[i].data)); });

/** Was noch auf die Platte muss, bevor die Sitzung zu Ende ist */
const writing = new Set<Promise<void>>();
function shoot(id: string, file: string, rect: Rect, from: Frozen): void {
  const at = sec(from.at - session!.t0), [x, y, w, h] = rect, c = new OffscreenCanvas(w, h), g = c.getContext('2d', { alpha: false })!;
  const p = (async () => {
    for (const { rect: s, data } of from.screens) {
      if (!clip(rect, s)) continue;
      const f = new VideoFrame(data as Uint8Array<ArrayBuffer>, { format: 'BGRX', codedWidth: s[2], codedHeight: s[3], timestamp: 0 }); g.drawImage(f, s[0] - x, s[1] - y); f.close();
    }
    await fs.promises.writeFile(file, new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()));
  })().then(() => say({ ev: 'shot', id, at }), (e: Error) => say({ ev: 'shot', id, at, error: e.message }));
  writing.add(p); void p.then(() => writing.delete(p));
}
/** Breiter muss ein Bild aus dem Browser nicht sein */
const WIDE = 1600;
function picture({ n, file, data, w, h, size, hide, frame }: Extract<ToRec, { cmd: 'picture' }>): void {
  const p = (async () => {
    const k = Math.min(1, WIDE / w), c = new OffscreenCanvas(Math.max(1, Math.round(w * k)), Math.max(1, Math.round(h * k))), g = c.getContext('2d', { alpha: false })!, sx = c.width / size[0], sy = c.height / size[1];
    const f = new VideoFrame(data as Uint8Array<ArrayBuffer>, { format: 'BGRX', codedWidth: w, codedHeight: h, timestamp: 0 }); g.imageSmoothingQuality = 'high'; g.drawImage(f, 0, 0, c.width, c.height); f.close();
    g.fillStyle = '#8b938d'; for (const [x, y, w, h] of hide) g.fillRect(Math.floor(x * sx) - 1, Math.floor(y * sy) - 1, Math.ceil(w * sx) + 3, Math.ceil(h * sy) + 3); // ein Punkt Rand, damit beim Verkleinern nichts durchscheint
    if (frame) { const [x, y, w, h] = frame; for (const [color, width] of [['#ffffff', 6], ['#e53935', 3]] as const) { g.strokeStyle = color; g.lineWidth = width; g.strokeRect(x * sx - 3, y * sy - 3, w * sx + 6, h * sy + 6); } }
    await fs.promises.writeFile(file, new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()));
  })().then(() => say({ ev: 'picture', n }), (e: Error) => say({ ev: 'picture', n, error: e.message }));
  writing.add(p); void p.then(() => writing.delete(p));
}

async function stop(): Promise<void> {
  const all = [...areas];
  all.forEach(end);
  await Promise.all([quiet(), ...all.map((a) => a.ended), ...writing]);
  session = undefined;
  say({ ev: 'stopped' });
}

ipcRenderer.on('aufnahme', (_e, m: ToRec) => {
  switch (m.cmd) {
    case 'start': session = m; cut.clear(); quiet = listen(m, say); break;
    case 'film': if (session) void film(m); break;
    case 'cut': areas.filter((a) => a.uid === m.uid).forEach(end); break;
    case 'shot': if (session) shoot(m.id, m.file, m.rect, m.frozen && frozen ? frozen : hold([m.rect])); frozen = undefined; break;
    case 'picture': if (session) picture(m); else say({ ev: 'picture', n: m.n, error: 'zu spät' }); break;
    case 'thaw': frozen = undefined; break;
    case 'watch': tell(eye, m); break;
    case 'stop': void stop(); break;
  }
});
const look = (): Promise<void> => devices().then((d) => say({ ev: 'devices', ...d }), (e: Error) => say({ ev: 'error', text: e.message }));
navigator.mediaDevices.addEventListener('devicechange', () => void look());
prepare();
void look().then(() => say({ ev: 'ready' })); // erst dann, damit die Seite nie mit „ohne Ton“ beginnt
