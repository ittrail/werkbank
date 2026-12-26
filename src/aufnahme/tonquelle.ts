/**
 * Woher der Ton kommt: das Mikrofon und alles, was der PC abspielt. Der Ton der Werkbank selbst fehlt darin, denn nur ohne ihn mischt Windows für jedes Ausgabegerät auf zwei Kanäle (docs/RECORDER.md).
 * Eine Spur beginnt mit dem ersten Ton und reißt danach nicht mehr ab: Fällt das Gerät aus, wird Stille geschrieben und so lange neu geöffnet, bis wieder eines da ist.
 */
import path from 'node:path';
import type { FromRec, ToRec } from './botschaft';
import { SOUND_EXT, SoundFile } from './ton';
import { RATE, SoundLine } from './tonzeit';
import { now } from './video';

const EVERY_MS = 100, RETRY_MS = 2000;
/** So lange kein Block, dann wird Stille geschrieben, bis kurz vor jetzt: Ein Block kommt immer etwas später, als er klang */
const LATE_MS = 500, BEFORE_MS = 300;
type Kind = 'mic' | 'system';
/** Kennen die Typen von TypeScript noch nicht */
declare class MediaStreamTrackProcessor { constructor(o: { track: MediaStreamTrack; maxBufferSize: number }); readable: ReadableStream<AudioData> }
type Start = Extract<ToRec, { cmd: 'start' }>;
/** Wohin die Samples gehen. In der Prüfung mit echtem Systemton nicht in eine Datei */
export interface Sink { write(data: Float32Array): void; close(): Promise<void> }
export type MakeSink = (file: string, channels: 1 | 2) => Sink;

/* ---- Geräte */
/** Chromium hängt an USB-Geräte deren Nummer. Ohne sie heißen sie wie in Windows und wie beim bisherigen Recorder, eine frühere Wahl gilt also weiter */
const plain = (label: string): string => label.replace(/ \([\da-f]{4}:[\da-f]{4}\)$/i, '');
const inputs = async (): Promise<MediaDeviceInfo[]> => (await navigator.mediaDevices.enumerateDevices()).filter((d) => d.kind === 'audioinput' && d.label);
/** „default“ und „communications“ sind Verweise auf eines der anderen */
const real = (d: MediaDeviceInfo): boolean => !['default', 'communications'].includes(d.deviceId);
/** Die Mikrofone. Dafür wird keines geöffnet */
export async function devices(): Promise<{ mics: string[]; defaultMic: string }> {
  const all = await inputs(), usual = all.find((d) => d.deviceId === 'default')?.label ?? '', own = all.filter(real), mics = [...new Set(own.map((d) => plain(d.label)))];
  return { mics, defaultMic: plain(own.find((d) => usual.endsWith(d.label))?.label ?? own[0]?.label ?? '') };
}
/** all: Als Vergleich fürs Echo dient alles, was der PC abspielt, nicht nur der Ton dieser App. Die Typen von TypeScript kennen das noch nicht */
async function openMic({ mic, aec, noise }: Start): Promise<MediaStreamTrack> {
  const id = (await inputs()).find((d) => real(d) && plain(d.label) === mic)?.deviceId;
  const want = { ...(id && { deviceId: { exact: id } }), channelCount: 1, echoCancellation: aec && 'all', noiseSuppression: noise, autoGainControl: false } as unknown as MediaTrackConstraints;
  return (await navigator.mediaDevices.getUserMedia({ audio: want })).getAudioTracks()[0];
}
async function openSystem(): Promise<MediaStreamTrack> {
  const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false } as MediaTrackConstraints }), [a] = s.getAudioTracks();
  for (const v of s.getVideoTracks()) v.stop(); // verlangt der Aufruf, gebraucht wird es nicht
  if (!a) throw new Error('kein Ton');
  return a;
}

/* ---- Eine Spur */
class Track {
  /** Lautester Ausschlag seit der letzten Meldung */
  peak = 0;
  private line?: SoundLine; private sink?: Sink; private info?: Omit<Extract<FromRec, { ev: 'sound' }>, 'ev' | 'samples'>;
  private failed = false; private device = ''; private away = false; private heard = 0;
  private halt!: () => void; private halted = new Promise<void>((r) => { this.halt = r; }); private over = false; private cancel?: () => void; private done: Promise<void>;
  constructor(private s: Start, private kind: Kind, private say: (m: FromRec) => void, private make: MakeSink) { this.done = this.run(); }

  private async run(): Promise<void> {
    while (!this.over) {
      const opening = this.kind === 'mic' ? openMic(this.s) : openSystem();
      let track: MediaStreamTrack | void;
      try { track = await Promise.race([opening, this.halted]); } catch (e) {
        const { name, message } = e as Error, blocked = this.kind === 'mic' && name === 'NotAllowedError';
        if (!this.away) { this.away = true; this.say({ ev: 'silent', kind: this.kind, device: this.device, blocked, error: `${name}: ${message}` }); }
        if (blocked) return; // Daran ändert ein neuer Versuch nichts
        await this.wait(RETRY_MS); continue;
      }
      if (!track) { void opening.then((t) => t.stop(), () => {}); return; }
      const device = this.kind === 'mic' ? plain(track.label) || this.s.mic : 'System', other = !!this.device && this.device !== device;
      if (this.away || other) this.say({ ev: 'back', kind: this.kind, device });
      else if (!this.device && this.kind === 'mic' && this.s.aec && (track.getSettings().echoCancellation as unknown) !== 'all') this.say({ ev: 'echo' });
      this.away = false; this.device = device;
      try { await this.read(track); } catch (e) { console.error('Ton:', e); } finally { track.stop(); }
      if (!this.over) await this.wait(200); // Windows räumt ein abgezogenes Gerät gerade erst weg
    }
  }
  private wait(ms: number): Promise<void> { let id: number; return Promise.race([new Promise<void>((r) => { id = window.setTimeout(r, ms); }), this.halted]).finally(() => clearTimeout(id)); }

  /** Liest, bis das Gerät weg ist oder die Aufnahme endet */
  private async read(track: MediaStreamTrack): Promise<void> {
    const reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 200 }).readable.getReader(); let shift: number | undefined;
    this.cancel = () => void reader.cancel().catch(() => {});
    if (this.over) this.cancel();
    for (;;) {
      const { value: a, done } = await reader.read();
      if (done) return;
      try {
        const n = a.numberOfFrames, x = Array.from({ length: Math.min(2, a.numberOfChannels) }, (_, planeIndex) => { const p = new Float32Array(n); a.copyTo(p, { planeIndex, format: 'f32-planar' }); return p; }), ts = a.timestamp / 1000;
        // Zeitstempel und now() sind unter Windows dieselbe Uhr. Wäre sie es nicht, zählt die Ankunft des ersten Blocks
        shift ??= Math.abs(now() - ts) < 2000 ? 0 : now() - ts - n / a.sampleRate * 1000;
        this.take(ts + shift, a.sampleRate, x);
      } finally { a.close(); }
    }
  }
  private take(at: number, rate: number, x: Float32Array[]): void {
    this.heard = now();
    if (this.failed) return;
    const { s, kind } = this;
    if (at < s.t0) return;
    if (!this.line) {
      const file = `${s.stamp}_${kind}.${SOUND_EXT}`, channels = kind === 'mic' ? 1 : 2, startS = Math.round(at - s.t0) / 1000;
      try { this.sink = this.make(path.join(s.dir, file), channels); } catch (e) { this.fail(e as Error); return; }
      this.line = new SoundLine(s.t0 + startS * 1000, channels, (a) => this.sink!.write(a)); this.info = { kind, file, device: this.device, startS, rate: RATE, channels };
      this.say({ ev: 'sound', ...this.info, samples: 0 });
    }
    for (const c of x) for (const v of c) if (v > this.peak || -v > this.peak) this.peak = Math.abs(v);
    try { this.line.add(at, rate, x); } catch (e) { this.fail(e as Error); }
  }
  /** Aus der Leitung kommt nichts: Die Spur läuft still weiter */
  tick(): void { if (this.line && !this.failed && now() - this.heard > LATE_MS) try { this.line.silence(now() - BEFORE_MS); } catch (e) { this.fail(e as Error); } }
  private fail(e: Error): void { if (this.failed) return; this.failed = true; this.peak = 0; if (this.info) this.say({ ev: 'sound', ...this.info, samples: this.line!.samples, error: e.message }); else this.say({ ev: 'silent', kind: this.kind, device: this.device, blocked: false, error: e.message }); }
  async end(): Promise<void> {
    this.over = true; this.halt(); this.cancel?.();
    await this.done;
    try { if (this.away && !this.failed) this.line?.silence(now()); await this.sink?.close(); if (this.info && !this.failed) this.say({ ev: 'sound', ...this.info, samples: this.line!.samples }); } catch (e) { this.fail(e as Error); }
  }
}

/** Nimmt auf, was gewählt ist. Das Ergebnis beendet alle Spuren und wartet, bis sie auf der Platte sind */
export function listen(s: Start, say: (m: FromRec) => void, make: MakeSink = (file, channels) => new SoundFile(file, RATE, channels)): () => Promise<void> {
  const system = s.system ? new Track(s, 'system', say, make) : undefined, mic = s.mic ? new Track(s, 'mic', say, make) : undefined, all = [system, mic].filter((x) => !!x);
  if (!all.length) return async () => {};
  const level = (x?: Track): number => { const p = x?.peak ?? 0; if (x) x.peak = 0; return Math.round(p * 1000) / 1000; };
  const beat = setInterval(() => { for (const x of all) x.tick(); say({ ev: 'level', system: level(system), mic: level(mic) }); }, EVERY_MS);
  return async () => { clearInterval(beat); await Promise.all(all.map((x) => x.end())); };
}
