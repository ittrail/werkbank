/** Ein Video: Bilder mit H.264 kodieren und schreiben, jedes behält genau die Zeit, zu der es aufgenommen wurde. Woher die Bilder kommen, ist hier gleich. */
import fs from 'node:fs';
import path from 'node:path';
import { Mp4File } from './mp4';

/** Grenzen: kleinste Seite, größtes Bild in Blöcken zu 16 x 16 (4096 x 2304), längste Seite */
export const MIN_SIDE = 48;
const MAX_BLOCKS = 36_864, MAX_SIDE = 8192;
/** Güte auf der Grafikkarte: feste Güte statt fester Bitrate, sonst wird Text auf großen Schirmen unleserlich */
const QUANTIZER = 24;
/** So viele Bilder darf der Encoder hinterherhinken, danach wartet die Aufnahme: höchstens 200 MB. Eine Sekunde braucht es, denn so lange steht er, während auf der Karte ein weiterer anläuft */
export const maxBehind = (w: number, h: number): number => Math.max(4, Math.min(30, Math.floor(2e8 / (w * h * 4))));
const KEY_MS = 2000, PIECE_MS = 1000;

/** Größe, in der ein Bereich aufgenommen wird: dieselbe, solange der Encoder sie schafft, sonst im Verhältnis kleiner. Immer gerade */
export function fit(w: number, h: number): [w: number, h: number] {
  for (let k = Math.min(1, Math.sqrt(MAX_BLOCKS * 256 / (w * h)), MAX_SIDE / w, MAX_SIDE / h); ; k *= 0.999) {
    const a = Math.max(2, Math.floor(w * k / 2) * 2), b = Math.max(2, Math.floor(h * k / 2) * 2);
    if (Math.ceil(a / 16) * Math.ceil(b / 16) <= MAX_BLOCKS) return [a, b];
  }
}

/** why sagt, was zu tun ist: „encoder“ = mit Software weitermachen, „missing“ = dieses System kann es gar nicht */
export class VideoError extends Error { constructor(message: string, readonly why: 'encoder' | 'missing') { super(message); } }
type Config = VideoEncoderConfig & { contentHint?: string };

export class VideoFile {
  private mp4?: Mp4File;
  private error?: Error;
  private sent = 0;
  private lastKey = -KEY_MS;
  private lastPiece = 0;
  private lastOut = -1;
  private pad?: Uint8Array;
  private constructor(readonly file: string, private w: number, private h: number, private fps: number, private size: [number, number], private hard: boolean, private encoder: VideoEncoder) {}

  /** Womit dieses System Bilder dieser Größe kodiert, das Beste zuerst; undefined = gar nicht */
  static async ask(w: number, h: number, fps: number, software = false): Promise<Config | undefined> {
    const size: [number, number] = [Math.max(w, MIN_SIDE), Math.max(h, MIN_SIDE)], blocks = Math.ceil(size[0] / 16) * Math.ceil(size[1] / 16); // schmale Bereiche bekommen rechts und unten schwarzen Rand
    const base: Config = { codec: `avc1.6400${blocks <= 8192 ? '28' : blocks <= 22_080 ? '32' : '34'}`, width: size[0], height: size[1], framerate: fps, latencyMode: 'realtime', avc: { format: 'avc' } };
    const choice: Config[] = [
      ...(software ? [] : [{ ...base, hardwareAcceleration: 'prefer-hardware', bitrateMode: 'quantizer' } as Config]), // Karten lehnen sehr kleine Bilder ab
      { ...base, hardwareAcceleration: 'prefer-software', bitrateMode: 'variable', bitrate: Math.round(Math.max(1e6, 8e6 * size[0] * size[1] / 2_073_600)), contentHint: 'text' }, // ohne den Hinweis verschwimmt Text beim Rollen
    ];
    for (const c of choice) if ((await VideoEncoder.isConfigSupported(c).catch(() => null))?.supported) return c;
    return undefined;
  }

  static async open(file: string, w: number, h: number, fps: number, software = false): Promise<VideoFile> {
    const c = await VideoFile.ask(w, h, fps, software); let v!: VideoFile;
    if (!c) throw new VideoError('H.264', 'missing');
    const e = new VideoEncoder({ error: (x) => { v.error ??= new VideoError(x.message, 'encoder'); }, output: (chunk, meta) => v.take(chunk, meta) });
    v = new VideoFile(file, w, h, fps, [c.width, c.height], c.hardwareAcceleration === 'prefer-hardware', e);
    e.configure(c);
    return v;
  }

  /** Bilder, die schon in der Datei stehen oder im nächsten Stück kommen */
  get count(): number { return this.mp4?.count ?? 0; }
  get behind(): number { return this.encoder.encodeQueueSize; }

  private take(chunk: EncodedVideoChunk, meta?: EncodedVideoChunkMetadata): void {
    if (this.error) return;
    try {
      const t = Math.round(chunk.timestamp / 1000), data = new Uint8Array(chunk.byteLength);
      if (t <= this.lastOut) throw new VideoError(`${t} ms ≤ ${this.lastOut} ms`, 'encoder'); // Der Schreiber braucht die Bilder in ihrer Reihenfolge
      this.lastOut = t;
      chunk.copyTo(data);
      const c = meta?.decoderConfig;
      this.mp4 ??= new Mp4File(this.file, { kind: 'video', w: this.size[0], h: this.size[1], avcC: new Uint8Array(c!.description as ArrayBuffer), color: c!.colorSpace }, 1000);
      this.mp4.add(data, t, chunk.type === 'key');
      if (t - this.lastPiece >= PIECE_MS) { this.lastPiece = t; this.mp4.flush(); }
    } catch (e) { this.error = e as Error; }
  }

  /** picture: w * h * 4 Bytes (BGRA), oberste Zeile zuerst, oder ein Bild aus einem Strom, das hier geschlossen wird. ms zählt ab dem ersten Bild und wächst */
  async write(picture: Uint8Array | VideoFrame, ms: number): Promise<void> {
    while (this.behind >= maxBehind(...this.size) && !this.error) await new Promise((r) => setTimeout(r, 2));
    if (this.error) { if (picture instanceof VideoFrame) picture.close(); throw this.error; }
    const [W, H] = this.size;
    if (picture instanceof VideoFrame) { const f = new VideoFrame(picture, { timestamp: ms * 1000 }); picture.close(); this.encode(f, ms); return; } // ist es größer als das Video, verkleinert der Encoder
    let bgra = picture;
    if (W !== this.w || H !== this.h) { const p = this.pad ??= new Uint8Array(W * H * 4); for (let y = 0; y < this.h; y++) p.set(bgra.subarray(y * this.w * 4, (y + 1) * this.w * 4), y * W * 4); bgra = p; }
    this.encode(new VideoFrame(bgra, { format: 'BGRX', codedWidth: W, codedHeight: H, timestamp: ms * 1000, colorSpace: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'rgb', fullRange: true } }), ms);
  }
  private encode(f: VideoFrame, ms: number): void {
    const keyFrame = ms - this.lastKey >= KEY_MS;
    if (keyFrame) this.lastKey = ms;
    try { this.encoder.encode(f, { keyFrame, ...(this.hard ? { avc: { quantizer: QUANTIZER } } : {}) }); } catch (e) { throw this.error ??= new VideoError((e as Error).message, 'encoder'); } finally { f.close(); }
    this.sent++; this.until = ms + Math.round(1000 / this.fps);
  }
  private until = 0;

  /** Wartet auf den Rest und schließt die Datei ab. Wirft, wenn nicht jedes Bild angekommen ist; was da ist, bleibt lesbar */
  async close(): Promise<void> {
    if (this.encoder.state === 'configured') await this.encoder.flush().catch((e) => { this.error ??= new VideoError(e.message, 'encoder'); });
    if (this.encoder.state !== 'closed') this.encoder.close();
    // Nach einem Fehler steht das letzte Bild nur so lange wie sonst eines
    try { this.mp4?.close(this.error ? this.lastOut + Math.round(1000 / this.fps) : this.until); } catch (e) { this.error ??= e as Error; }
    if (!this.error && this.count !== this.sent) this.error = new VideoError(`${this.count} / ${this.sent}`, 'encoder');
    if (this.error) throw this.error;
  }
}

/** Woher die Bilder kommen: unter Windows vom Bildschirm (win32.ts), im Test erfunden. grab() liefert w * h Bildpunkte in BGRA, gültig bis zum nächsten Aufruf */
export interface Source { grab(): Uint8Array; close(): void }
/** Oder sie kommen von selbst, jedes mit seiner Zeit (strom.ts). undefined = nach halt kommt keines mehr */
export interface Stream { next(halt: Halt): Promise<[picture: VideoFrame, t: number] | undefined>; close(): void }
export interface VideoJob { /** video_01 */ id: string; /** Ordner der Sitzung */ dir: string; w: number; h: number; fps: number; software?: boolean; /** Beginn der Sitzung auf der Uhr now() */ t0: number }
export type VideoSaid = { ev: 'started'; startS: number } | { ev: 'ended'; stopS: number; frames: number; error?: string; why?: 'encoder' | 'missing' | 'other' };

/** Die eine Uhr der Aufnahme, in Millisekunden seit dem Start des PCs. In allen Prozessen dieselbe */
export const now = (): number => Number(process.hrtime.bigint()) / 1e6;

/** Weckt eine wartende Aufnahme, damit der Stopp auch bei einem Bild je Sekunde sofort gilt */
export class Halt {
  on = false;
  private wake = (): void => {};
  stop(): void { this.on = true; this.wake(); }
  wait(ms: number): Promise<void> { return new Promise((r) => { const t = setTimeout(r, ms); this.wake = () => { clearTimeout(t); r(); }; if (this.on) this.wake(); }); }
}

/** Nimmt auf, bis halt kommt, und schreibt videos/<id>.mp4 und daneben je Bild eine Zeile in <id>.frames.csv. Wirft nie: Ein Fehler steht in „ended“ */
export async function record(job: VideoJob, open: () => Source | Stream, halt: Halt, say: (m: VideoSaid) => void): Promise<void> {
  const file = path.join(job.dir, 'videos', `${job.id}.mp4`), every = 1000 / job.fps;
  let source: Source | Stream | undefined, video: VideoFile | undefined, csv = -1, rows = 'frame,video_s,session_s\n', n = 0, start = 0, last = -1, wrong: Error | undefined;
  const keep = (): void => { fs.writeSync(csv, rows); rows = ''; };
  try {
    video = await VideoFile.open(file, job.w, job.h, job.fps, job.software);
    source = open();
    csv = fs.openSync(path.join(job.dir, 'videos', `${job.id}.frames.csv`), 'w');
    let next = now(), kept = next;
    const take = async (from: Source | Stream): Promise<[Uint8Array | VideoFrame, number] | undefined> => {
      if ('next' in from) return from.next(halt);
      await halt.wait(Math.max(0, next - now())); // auch ohne Rest: Encoder und Stopp melden sich nur dazwischen
      if (halt.on) return undefined;
      const picture = from.grab();
      return [picture, now()]; // danach: Der Griff wartet auf den Bildschirm und zeigt, was am Ende dieser Zeit zu sehen war
    };
    for (let x; (x = await take(source));) {
      const [picture, t] = x;
      const ms = n ? Math.max(Math.round(t - start), last + 1) : 0;
      if (!n) start = t;
      await video.write(picture, ms);
      if (!n) say({ ev: 'started', startS: sec(start - job.t0) });
      rows += `${n},${(ms / 1000).toFixed(3)},${((t - job.t0) / 1000).toFixed(3)}\n`;
      n++; last = ms;
      if (t - kept > PIECE_MS) { kept = t; keep(); }
      next = Math.max(next + every, now() - every); // zu langsam: Bilder auslassen statt aufzuholen
    }
  } catch (e) { wrong = e as Error; }
  const stop = now();
  try { await video?.close(); } catch (e) { wrong ??= e as Error; }
  try { source?.close(); } catch { /* schon weg */ }
  try { if (csv >= 0) { keep(); fs.closeSync(csv); } } catch (e) { wrong ??= e as Error; }
  if (!video?.count) for (const f of [file, file.replace(/mp4$/, 'frames.csv')]) try { fs.rmSync(f, { force: true }); } catch { /* bleibt eben leer liegen */ }
  say({ ev: 'ended', stopS: sec(stop - job.t0), frames: video?.count ?? 0, ...(wrong ? { error: wrong.message, why: wrong instanceof VideoError ? wrong.why : 'other' as const } : {}) });
}
export const sec = (ms: number): number => Math.round(ms) / 1000;
