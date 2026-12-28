/**
 * Bilder vom Bildschirm über Chromium, für Linux und den Mac. Je Bildschirm läuft ein Strom, den sich alle Bereiche darauf und die Vorschau teilen; er läuft nur, solange jemand Bilder braucht, und so schnell wie der Schnellste.
 * Es zählt die Zeit, die am Bild steht, nicht die der Ankunft. Der erste Teil läuft in der Seite (Streams), der zweite im Worker eines Bereichs (Feed).
 */
import type { Rect } from './botschaft';
import { now, type Halt, type Stream } from './video';

/** Kennen die Typen von TypeScript noch nicht */
declare class MediaStreamTrackProcessor { constructor(o: { track: MediaStreamTrack; maxBufferSize: number }); readable: ReadableStream<VideoFrame> }
export type OpenScreen = (screen: number, fps: number) => Promise<MediaStreamTrack>;
/** Jemand braucht Bilder. give bekommt sie zu eigen und muss sie schließen */
export interface Need { fps: number; give(f: VideoFrame, t: number): void }

const RETRY_MS = 2000;
/** Ein geöffneter Strom */
interface Run { fps: number; over: boolean; cancel(): void }

class Flow {
  private needs = new Map<string, Need & { last: number }>();
  private run?: Run;
  private held?: { f: VideoFrame; t: number };
  constructor(private screen: number, private o: { open: OpenScreen; quiet: number; since(): number; trouble(screen: number, e: Error): void }) {}

  set(key: string, n?: Need): void {
    if (n) this.needs.set(key, { ...n, last: -Infinity }); else this.needs.delete(key);
    this.tune();
    // Ruht das Bild, schickt mancher Bildschirm lange kein neues. Das letzte gilt dann noch, höchstens einen Takt alt
    if (n && this.held && this.held.t >= this.o.since()) n.give(this.held.f.clone(), Math.max(this.held.t, now() - 1000 / n.fps));
  }
  /** Erst schließen, dann neu öffnen: Zwei Ströme desselben Bildschirms teilen sich in Chromium einen, und der behielte die alte Bildrate. Solange ein Film läuft, bleibt sie gleich, denn alle Filme einer Aufnahme haben dieselbe */
  private tune(): void {
    const fps = Math.max(0, ...[...this.needs.values()].map((n) => n.fps));
    if (fps === (this.run?.fps ?? 0)) return;
    this.run?.cancel(); this.run = undefined; this.held?.f.close(); this.held = undefined;
    if (fps) void this.pump(this.run = { fps, over: false, cancel() { this.over = true; } });
  }
  /** Bis er nicht mehr gebraucht wird. Fällt er aus oder bleibt er stehen, wird er neu geöffnet */
  private async pump(r: Run): Promise<void> {
    while (!r.over) {
      let track: MediaStreamTrack | undefined, late: ReturnType<typeof setTimeout> | undefined, seen = 0, stuck = false;
      try {
        const mine = track = await this.o.open(this.screen, r.fps), reader = new MediaStreamTrackProcessor({ track, maxBufferSize: 2 }).readable.getReader(); let shift: number | undefined;
        if (!r.over) r.cancel = () => { r.over = true; mine.stop(); void reader.cancel().catch(() => {}); };
        while (!r.over) {
          if (this.o.quiet < Infinity) late = setTimeout(() => { stuck = true; mine.stop(); void reader.cancel().catch(() => {}); }, this.o.quiet);
          const { value: f, done } = await reader.read(); clearTimeout(late);
          if (done) break;
          seen++;
          if (r.over) { f.close(); break; }
          // Zeitstempel und now() sind dieselbe Uhr. Wären sie es nicht, zählt die Ankunft des ersten Bildes
          shift ??= Math.abs(now() - f.timestamp / 1000) < 2000 ? 0 : now() - f.timestamp / 1000;
          this.spread(f, f.timestamp / 1000 + shift, r.fps);
        }
        if (!r.over && stuck && seen) { console.error(`Bildschirm ${this.screen}: Nach ${seen} Bildern kam keines mehr, der Strom wird neu geöffnet`); continue; }
        if (!r.over) throw new Error('Der Bildschirm liefert keine Bilder mehr');
      } catch (e) { if (!r.over) this.o.trouble(this.screen, e as Error); } finally { clearTimeout(late); track?.stop(); }
      if (!r.over) await new Promise((ok) => setTimeout(ok, RETRY_MS));
    }
  }
  private spread(f: VideoFrame, t: number, fps: number): void {
    if (t < this.o.since()) { f.close(); return; }
    for (const n of this.needs.values()) {
      if (n.fps < fps && t - n.last < 1000 / n.fps - 500 / fps) continue; // wer weniger braucht, bekommt nur jedes soundsovielte
      n.last = t; n.give(f.clone(), t);
    }
    this.held?.f.close(); this.held = { f, t };
  }
}

export class Streams {
  private flows = new Map<number, Flow>();
  private from = 0;
  private bad = new Set<number>();
  /**
   * trouble: Dieser Bildschirm lässt sich nicht öffnen. Einmal gemeldet, weiter versucht wird es trotzdem.
   * quiet: Kommt so viele Millisekunden kein Bild, steht der Strom. Nur sinnvoll, wo auch ein ruhender Bildschirm welche liefert
   */
  constructor(private open: OpenScreen, private trouble: (screen: number, e: Error) => void, private quiet = Infinity) {}
  /** n = undefined: braucht keine mehr */
  set(screen: number, key: string, n?: Need): void {
    let f = this.flows.get(screen);
    if (!f) { if (!n) return; this.flows.set(screen, f = new Flow(screen, { open: this.open, quiet: this.quiet, since: () => this.from, trouble: (s, e) => { if (!this.bad.has(s)) { this.bad.add(s); this.trouble(s, e); } } })); }
    f.set(key, n);
  }
  /** Von keinem Bildschirm mehr Bilder für diesen Namen, außer von denen in keep */
  only(key: string, keep: Set<number>): void { for (const [id, f] of this.flows) if (!keep.has(id)) f.set(key); }
  /** Solange etwas über dem Bildschirm liegt, das niemand aufnehmen soll, gilt keines der Bilder. Danach erst wieder eines, das später entstand */
  blind(on: boolean): void { this.from = on ? Infinity : now(); }
  /** Eine neue Aufnahme meldet Ausfälle wieder */
  forgive(): void { this.bad.clear(); }
}

/** Ruht der Bildschirm, kommt so lange kein Bild: Dann steht das letzte noch einmal im Film, damit er nach einem Absturz bis hierher reicht und am Ende seine Länge stimmt. Etwas zurückdatiert, denn ein neues kann unterwegs sein */
const STILL_MS = 1000, BEFORE_MS = 200;

/** Wo ein Bereich in einem Bild seines Bildschirms liegt. Kommt es kleiner an, als der Bildschirm ist, schrumpft er mit */
export function part(f: VideoFrame, [sx, sy, sw]: Rect, [x, y, w, h]: Rect): Rect { const q = f.displayWidth / sw; return [(x - sx) * q, (y - sy) * q, w * q, h * q]; }

/** Ein Bereich aus dem Strom seines Bildschirms. least: kleiner darf ein Bild nicht sein, every: Millisekunden von Bild zu Bild */
export class Feed implements Stream {
  private got?: { f: VideoFrame; t: number };
  private held?: VideoFrame;
  private last = 0;
  private ended = false;
  private wake = (): void => {};
  constructor(private screen: Rect, private rect: Rect, private least: number, private every: number) {}
  /** Kommt der Encoder nicht nach, gilt nur das neueste */
  push(f: VideoFrame, t: number): void { this.got?.f.close(); this.got = { f, t }; this.wake(); }

  async next(halt: Halt): Promise<[VideoFrame, number] | undefined> {
    for (;;) {
      const g = this.got;
      if (halt.on) { if (!this.held || this.ended || now() - this.last < this.every * 1.5) return undefined; this.ended = true; const f = await this.cut(this.held); return [f, now()]; }
      if (g) { this.got = undefined; this.held?.close(); this.held = g.f; this.last = Math.max(this.last, g.t); return [await this.cut(g.f), g.t]; }
      const left = this.held ? this.last + STILL_MS + BEFORE_MS - now() : 60_000;
      if (left <= 0) { this.last = now() - BEFORE_MS; return [await this.cut(this.held!), this.last]; }
      await Promise.race([new Promise<void>((r) => { this.wake = r; }), halt.wait(left)]);
    }
  }
  /** Der Ausschnitt, ohne ein Bild zu kopieren */
  private async cut(f: VideoFrame): Promise<VideoFrame> {
    const v = f.visibleRect!, [x, y, w, h] = part(f, this.screen, this.rect).map((n) => Math.floor(n / 2) * 2); // je zwei Punkte teilen sich die Farbe
    if (w >= this.least && h >= this.least) return new VideoFrame(f, { visibleRect: { x: v.x + x, y: v.y + y, width: w, height: h }, displayWidth: w, displayHeight: h, timestamp: f.timestamp });
    const W = Math.max(w, this.least), H = Math.max(h, this.least), px = new Uint8Array(W * H * 4); // schmale Bereiche bekommen rechts und unten schwarzen Rand
    await f.copyTo(px, { rect: { x: v.x + x, y: v.y + y, width: w, height: h }, format: 'RGBX', layout: [{ offset: 0, stride: W * 4 }] });
    return new VideoFrame(px, { format: 'RGBX', codedWidth: W, codedHeight: H, timestamp: f.timestamp, colorSpace: { primaries: 'bt709', transfer: 'iec61966-2-1', matrix: 'rgb', fullRange: true } });
  }
  close(): void { this.got?.f.close(); this.held?.close(); this.got = this.held = undefined; }
}
