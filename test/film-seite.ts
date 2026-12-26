/** Dasselbe wie film.py für den neuen Schreiber (src/aufnahme): erfundene Bilder und Töne als Dateien, dazu die Fehlerfälle. Läuft in einem unsichtbaren Fenster, gestartet von film.mjs --neu. */
import fs from 'node:fs';
import path from 'node:path';
import { SoundFile } from '../src/aufnahme/ton';
import { fit, Halt, maxBehind, now, record, VideoFile, type VideoSaid } from '../src/aufnahme/video';

const COLORS = [[255, 0, 0], [0, 160, 0], [0, 0, 255], [128, 128, 128], [31, 111, 235]];
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** Oben die Nummer in zehn Feldern (schwarz und weiß), unten fünf Farbflächen */
function picture(w: number, h: number, n: number): Uint8Array {
  const a = new Uint8Array(w * h * 4), top = new Uint8Array(w * 4), low = new Uint8Array(w * 4);
  for (let x = 0; x < w; x++) { top.fill(n >> 9 - Math.floor(x * 10 / w) & 1 ? 255 : 0, x * 4, x * 4 + 4); const [r, g, b] = COLORS[Math.floor(x * 5 / w)]; low.set([b, g, r, 0], x * 4); }
  for (let y = 0; y < h; y++) a.set(y < h >> 1 ? top : low, y * w * 4);
  return a;
}
async function clip(dir: string, name: string, w: number, h: number, fps: number, times: number[], software: boolean) {
  const file = path.join(dir, name + '.mp4'), v = await VideoFile.open(file, w, h, fps, software); let behind = 0;
  for (const [n, ms] of times.entries()) { await v.write(picture(w, h, n), ms); behind = Math.max(behind, v.behind); }
  await v.close();
  return { name, file, w, h, fps, times, behind, most: maxBehind(w, h) };
}
/** Ein Bereich mit erfundenem Bildschirm. rows: was in der CSV steht */
async function area(dir: string, open: () => Uint8Array, { w = 100, h = 60, stop = true } = {}) {
  fs.mkdirSync(path.join(dir, 'videos'), { recursive: true });
  const halt = new Halt(), said: VideoSaid[] = [];
  if (stop) halt.stop();
  await record({ id: 'video_01', dir, w, h, fps: 30, t0: now() }, () => ({ grab: open, close: () => {} }), halt, (m) => said.push(m));
  const events = said.flatMap((m) => (m.ev === 'started' ? ['video_started'] : [...(m.error ? [m.why === 'missing' ? 'video_missing' : 'video_error'] : []), 'video_stopped']));
  return { events, said, files: fs.readdirSync(path.join(dir, 'videos')).sort() };
}
/** Ab jetzt geht nichts mehr auf die Platte, der erste Versuch noch zur Hälfte */
function fillDisk(): () => void {
  const real = fs.writeSync; let once = true;
  (fs as any).writeSync = (fd: number, b: any, o: number, n: number, at: number) => { if (once && typeof b !== 'string') { once = false; return real(fd, b, o, n >> 1, at); } throw Object.assign(new Error('Kein Platz'), { code: 'ENOSPC' }); };
  return () => { (fs as any).writeSync = real; };
}
/** Jede Sekunde 100 ms Ton mit 1 kHz, sonst Stille */
const sound = (from: number, n: number, channels: number) => { const a = new Float32Array(n * channels); for (let c = 0; c < channels; c++) for (let i = 0; i < n; i++) if ((from + i) % 48000 < 4800) a[c * n + i] = 0.2 * Math.sin(2 * Math.PI * 1000 * (from + i) / 48000); return a; };
async function track(dir: string, name: string, format: 'opus' | 'aac', channels: 1 | 2, seconds: number, end = true) {
  const file = path.join(dir, name + '.m4a'), s = new SoundFile(file, 48000, channels, format);
  for (let i = 0; i < seconds * 100; i++) s.write(sound(i * 480, 480, channels));
  if (end) await s.close(); else { await (s as any).encoder.flush(); (s as any).mp4.flush(); }
  return { name, file, seconds, kB: Math.round(fs.statSync(file).size / 1024) };
}

const uneven = [0]; for (let i = 0, x = 1; i < 59; i++) { x = x * 16807 % 2147483647; uneven.push(uneven.at(-1)! + (i === 30 ? 1700 : i === 12 ? 12 : 100 + x % 40 - 9)); } // schwankender Takt, zwei Bilder kurz hintereinander, eine lange Pause
const steady = Array.from({ length: 6 }, (_, i) => i * 100), pause = Array.from({ length: 90 }, (_, i) => i * 100 + (i >= 60 ? 900_000 : 0)); // der PC war eine Viertelstunde im Standby

(globalThis as any).film = async (dir: string) => {
  const clips = [];
  for (const software of [false, true]) for (const [name, w, h, fps, times] of [
    ['schwankend', 640, 360, 10, uneven], ['schnell', 1366, 768, 30, Array.from({ length: 70 }, (_, i) => Math.round(i * 1000 / 30))], ['standby', 640, 360, 10, pause], ['ein-bild', 640, 360, 10, [0]],
    ['schmal', 200, 20, 10, steady], ['hoch', 40, 400, 10, steady], ['uhd', 3840, 2160, 10, steady], ['gross', ...fit(7680, 2160), 10, steady],
  ] as [string, number, number, number, number[]][]) clips.push(await clip(dir, name + (software ? '-software' : ''), w, h, fps, times, software));
  const empty = await area(path.join(dir, 'leer'), () => picture(100, 60, 0)); let n = 0, free = (): void => {};
  const full = await area(path.join(dir, 'voll'), () => { if (n === 60) free = fillDisk(); if (n > 600) throw new Error('Der Schreibfehler kam nie an'); return picture(320, 180, n++); }, { w: 320, h: 180, stop: false }).finally(() => free());
  const s = new SoundFile(path.join(dir, 'voll.m4a'), 48000, 1); let error = ''; free = fillDisk();
  try { for (let i = 0; i < 500; i++) { s.write(sound(i * 480, 480, 1)); if (i % 50 === 0) await sleep(5); } } catch (e) { error = (e as Error).message; }
  await s.close().catch((e) => { error ||= e.message; }); free();
  const real = VideoEncoder.isConfigSupported; VideoEncoder.isConfigSupported = async () => ({ supported: false });
  const missing = { available: false, ...await area(path.join(dir, 'ohne'), () => picture(100, 60, 0)) }; VideoEncoder.isConfigSupported = real;
  const open = await VideoFile.open(path.join(dir, 'offen.mp4'), 640, 360, 10); for (let i = 0; i < 60; i++) await open.write(picture(640, 360, i), i * 100);
  await (open as any).encoder.flush(); (open as any).mp4.flush();
  return {
    colors: COLORS, available: true, clips, empty, missing, full: { ...full, log: 'video_01', file: path.join(dir, 'voll', 'videos', 'video_01.mp4') }, sound: { error, left: (s as any).encoder.encodeQueueSize },
    fit: ([[1920, 1200], [3840, 2160], [5120, 1440], [5120, 2880], [7680, 2160], [12000, 1000], [300, 9000], [2, 2]] as [number, number][]).map((x) => [x, fit(...x)]),
    tracks: [await track(dir, 'opus-mono', 'opus', 1, 20), await track(dir, 'opus-stereo', 'opus', 2, 20), await track(dir, 'aac-mono', 'aac', 1, 20), await track(dir, 'aac-stereo', 'aac', 2, 20)],
    open: [path.join(dir, 'offen.mp4'), (await track(dir, 'offen-opus', 'opus', 1, 6, false)).file, (await track(dir, 'offen-aac', 'aac', 2, 6, false)).file],
  };
};
/** 10 s in Echtzeit schreiben. Mittendrin beendet film.mjs den Prozess */
(globalThis as any).broken = async (file: string) => { const v = await VideoFile.open(file, 640, 360, 10); for (let n = 0; n < 100; n++) await v.write(picture(640, 360, n), n * 100); await sleep(300); process.kill(process.pid, 'SIGKILL'); };
