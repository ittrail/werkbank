/** Eine Tonspur kodieren und schreiben. In welchem Format, steht nur hier. */
import { Mp4File } from './mp4';

/** Opus oder AAC, beide in .m4a. AAC gibt es in Chromium nur zweikanalig */
export const SOUND: 'opus' | 'aac' = 'opus';
export const SOUND_EXT = 'm4a';
const PIECE_S = 1;

export class SoundFile {
  private mp4?: Mp4File;
  private error?: Error;
  private encoder: AudioEncoder;
  private at = 0;
  private lastPiece = 0;
  private channels: number;
  /** Geschriebene Samples je Kanal. Sample i liegt bei Beginn + i / rate */
  samples = 0;

  constructor(readonly file: string, readonly rate: number, private input: 1 | 2, readonly format: 'opus' | 'aac' = SOUND) {
    const channels = this.channels = format === 'aac' ? 2 : input, bitrate = format === 'aac' ? 128_000 : channels === 2 ? 96_000 : 32_000;
    this.encoder = new AudioEncoder({
      error: (e) => { this.error ??= e; },
      output: (chunk, meta) => {
        if (this.error) return;
        try {
          const data = new Uint8Array(chunk.byteLength); chunk.copyTo(data);
          this.mp4 ??= new Mp4File(file, { kind: 'sound', codec: format, channels, rate, bitrate, head: new Uint8Array(meta!.decoderConfig!.description as ArrayBuffer) }, rate);
          this.mp4.add(data, this.at);
          this.at += Math.round((chunk.duration ?? 20_000) * rate / 1e6);
          if (this.at - this.lastPiece >= PIECE_S * rate) { this.lastPiece = this.at; this.mp4.flush(); }
        } catch (e) { this.error = e as Error; }
      },
    });
    this.encoder.configure({ codec: format === 'aac' ? 'mp4a.40.2' : 'opus', sampleRate: rate, numberOfChannels: channels, bitrate });
  }

  /** data: Samples Kanal für Kanal hintereinander, je -1 bis 1. Wirft, sobald etwas nicht gespeichert wurde */
  write(data: Float32Array): void {
    if (this.error) throw this.error;
    const frames = data.length / this.input;
    if (this.channels > this.input) { const both = new Float32Array(frames * 2); both.set(data); both.set(data, frames); data = both; }
    const a = new AudioData({ format: 'f32-planar', sampleRate: this.rate, numberOfFrames: frames, numberOfChannels: this.channels, timestamp: Math.round(this.samples * 1e6 / this.rate), data: data as Float32Array<ArrayBuffer> });
    try { this.encoder.encode(a); } finally { a.close(); }
    this.samples += frames;
  }

  async close(): Promise<void> {
    if (this.encoder.state === 'configured') await this.encoder.flush().catch((e) => { this.error ??= e; });
    if (this.encoder.state !== 'closed') this.encoder.close();
    try { this.mp4?.close(this.at); } catch (e) { this.error ??= e as Error; }
    if (this.error) throw this.error;
  }
}
