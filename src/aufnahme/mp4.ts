/**
 * Schreibt MP4 aus kurzen Stücken: ein Bildstrom (H.264) oder ein Tonstrom (Opus, AAC). Nach jedem Stück ist die Datei bis dorthin lesbar, auch nach Absturz oder voller Platte.
 * end() macht daraus eine gewöhnliche MP4, ohne etwas umzukopieren: hinten kommt ein Verzeichnis dazu, vorne werden 16 Bytes überschrieben.
 */
import fs from 'node:fs';

export interface VideoTrack { kind: 'video'; w: number; h: number; /** AVCDecoderConfigurationRecord */ avcC: Uint8Array; color?: VideoColorSpaceInit }
/** head: OpusHead oder die AudioSpecificConfig von AAC, wie sie der Encoder liefert */
export interface SoundTrack { kind: 'sound'; codec: 'opus' | 'aac'; channels: number; rate: number; bitrate: number; head: Uint8Array }
/** Hängt an oder überschreibt an der Stelle at. Wirft, wenn es nicht ganz auf die Platte geht */
export type Sink = (bytes: Uint8Array, at?: number) => void;

const enc = new TextEncoder();
const cat = (parts: Uint8Array[]): Uint8Array => { const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const u8 = (...v: number[]) => new Uint8Array(v), u16 = (v: number) => u8(v >> 8, v), u32 = (...list: number[]) => { const out = new Uint8Array(list.length * 4), d = new DataView(out.buffer); list.forEach((v, i) => d.setUint32(i * 4, v)); return out; };
const u64 = (v: number) => u32(Math.floor(v / 2 ** 32), v % 2 ** 32), zero = (n: number) => new Uint8Array(n);
const box = (type: string, ...parts: Uint8Array[]): Uint8Array => { const body = cat(parts); return cat([u32(body.length + 8), enc.encode(type), body]); };
const full = (type: string, version: number, flags: number, ...parts: Uint8Array[]) => box(type, u32(version * 2 ** 24 + flags), ...parts);
const MATRIX = u32(0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000), KEY = 0x02000000, OTHER = 0x01010000;
// Zahlen aus ISO 23091-2 für die Farbangaben, wie WebCodecs sie nennt. Sie müssen stimmen, sonst sind die Farben sichtbar falsch
const PRIMARIES: Record<string, number> = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9 }, TRANSFER: Record<string, number> = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, MATRICES: Record<string, number> = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };

function entry(k: VideoTrack | SoundTrack): Uint8Array {
  if (k.kind === 'video') {
    const c = k.color;
    return box('avc1', zero(6), u16(1), zero(16), u16(k.w), u16(k.h), u32(0x480000, 0x480000, 0), u16(1), zero(32), u16(24), u16(0xffff), box('avcC', k.avcC),
      box('colr', enc.encode('nclx'), u16(PRIMARIES[c?.primaries ?? ''] ?? 1), u16(TRANSFER[c?.transfer ?? ''] ?? 1), u16(MATRICES[c?.matrix ?? ''] ?? 1), u8(c?.fullRange ? 128 : 0)), box('pasp', u32(1, 1)));
  }
  const head = [zero(6), u16(1), zero(8), u16(k.channels), u16(16), zero(4), u32(k.rate * 65536)];
  if (k.codec === 'opus') { const d = new DataView(k.head.buffer, k.head.byteOffset); return box('Opus', ...head, box('dOps', u8(0, k.head[9]), u16(d.getUint16(10, true)), u32(d.getUint32(12, true)), u16(d.getUint16(16, true)), u8(0))); }
  const tag = (n: number, ...p: Uint8Array[]) => { const b = cat(p); return cat([u8(n, 0x80, 0x80, 0x80, b.length), b]); };
  return box('mp4a', ...head, full('esds', 0, 0, tag(3, u16(1), u8(0), tag(4, u8(0x40, 0x15, 0, 0, 0), u32(k.bitrate, k.bitrate), tag(5, k.head)), tag(6, u8(2)))));
}

interface Sample { data: Uint8Array; t: number; key: boolean; d: number }

export class Mp4 {
  private at = 0;
  private free = 0;
  private seq = 0;
  private open?: Omit<Sample, 'd'>;
  private piece: Sample[] = [];
  private all: { o: number; n: number; d: number; key: boolean; t: number }[] = [];
  /** So weit reicht das letzte ganze Stück. Geht danach etwas schief, wird die Datei hierher gekürzt */
  whole = 0;

  /** Zeiten zählen in ganzen Einheiten, scale davon sind eine Sekunde: beim Bild Millisekunden, beim Ton Samples */
  constructor(private track: VideoTrack | SoundTrack, private scale: number, private out: Sink) {}

  get pending(): number { return this.piece.length; }
  get count(): number { return this.all.length + this.piece.length; }

  /** Wie lange ein Bild steht, ist erst mit dem nächsten klar, darum wartet immer eines */
  add(data: Uint8Array, t: number, key = true): void { this.settle(t); this.open = { data, t, key }; }
  private settle(until: number): void { if (this.open) this.piece.push({ ...this.open, d: Math.max(1, until - this.open.t) }); this.open = undefined; }
  private put(b: Uint8Array): void { this.out(b); this.at += b.length; }

  /** Schreibt, was fertig ist, als ein Stück */
  flush(): void {
    const s = this.piece;
    if (!s.length) return;
    if (!this.at) {
      const start = box('ftyp', enc.encode('isom'), u32(512), enc.encode('isomiso6avc1mp41'));
      this.free = start.length;
      this.put(cat([start, box('free', zero(8)), this.moov([full('stts', 0, 0, u32(0)), full('stsc', 0, 0, u32(0)), full('stsz', 0, 0, u32(0, 0)), full('stco', 0, 0, u32(0))], 0)]));
      this.whole = this.at;
    }
    const moof = (data: number) => box('moof', full('mfhd', 0, 0, u32(this.seq + 1)), box('traf', full('tfhd', 0, 0x20000, u32(1)), full('tfdt', 1, 0, u64(s[0].t)), full('trun', 0, 0x701, u32(s.length, data), u32(...s.flatMap((b) => [b.d, b.data.length, b.key ? KEY : OTHER])))));
    const n = moof(0).length; let o = this.at + n + 8;
    this.put(cat([moof(n + 8), box('mdat', ...s.map((b) => b.data))]));
    this.whole = this.at; this.seq++; this.piece = [];
    for (const b of s) { this.all.push({ o, n: b.data.length, d: b.d, key: b.key, t: b.t }); o += b.data.length; }
  }

  end(until: number): void {
    this.settle(until); this.flush();
    const a = this.all;
    if (!a.length) return;
    const times: number[][] = [], chunks: { o: number; n: number; end: number }[] = [], runs: number[][] = [];
    for (const b of a) { const l = times.at(-1); if (l?.[1] === b.d) l[0]++; else times.push([1, b.d]); }
    for (const b of a) { const c = chunks.at(-1); if (c?.end === b.o) { c.n++; c.end += b.n; } else chunks.push({ o: b.o, n: 1, end: b.o + b.n }); }
    chunks.forEach((c, i) => { if (runs.at(-1)?.[1] !== c.n) runs.push([i + 1, c.n, 1]); });
    const keys = a.flatMap((b, i) => (b.key ? [i + 1] : [])), stop = this.at, last = a.at(-1)!;
    this.put(this.moov([
      full('stts', 0, 0, u32(times.length), u32s(times.flat())), ...(this.track.kind === 'video' ? [full('stss', 0, 0, u32(keys.length), u32s(keys))] : []), full('stsc', 0, 0, u32(runs.length), u32s(runs.flat())),
      full('stsz', 0, 0, u32(0, a.length), u32s(a.map((b) => b.n))), full('co64', 0, 0, u32(chunks.length), cat(chunks.map((c) => u64(c.o)))),
    ], last.t + last.d - a[0].t));
    this.out(closing(this.free, stop), this.free);
    this.whole = this.at;
  }

  private moov(tables: Uint8Array[], length: number): Uint8Array {
    const k = this.track, [w, h] = k.kind === 'video' ? [k.w, k.h] : [0, 0], sound = k.kind === 'sound';
    return box('moov',
      full('mvhd', 1, 0, u64(0), u64(0), u32(this.scale), u64(length), u32(0x10000), u16(0x100), zero(10), MATRIX, zero(24), u32(2)),
      box('trak', full('tkhd', 1, 3, u64(0), u64(0), u32(1, 0), u64(length), zero(12), u16(sound ? 0x100 : 0), u16(0), MATRIX, u32(w * 65536, h * 65536)),
        box('mdia', full('mdhd', 1, 0, u64(0), u64(0), u32(this.scale), u64(length), u16(0x55c4), u16(0)), full('hdlr', 0, 0, u32(0), enc.encode(sound ? 'soun' : 'vide'), zero(12), enc.encode('Werkbank\0')),
          box('minf', sound ? full('smhd', 0, 0, zero(4)) : full('vmhd', 0, 1, zero(8)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))), box('stbl', full('stsd', 0, 0, u32(1), entry(k)), ...tables)))),
      ...(length ? [] : [box('mvex', full('trex', 0, 0, u32(1, 1, 0, 0, 0)))]));
  }
}
/** Dasselbe wie u32, aber für lange Listen: Ein Aufruf mit hunderttausend Argumenten sprengt den Stapel */
const u32s = (list: number[]): Uint8Array => { const out = new Uint8Array(list.length * 4), d = new DataView(out.buffer); for (let i = 0; i < list.length; i++) d.setUint32(i * 4, list[i]); return out; };
/** Aus dem freien Platz vorne wird der Kopf eines einzigen großen Blocks, der alle Stücke umfasst */
const closing = (from: number, to: number): Uint8Array => cat([u32(1), enc.encode('mdat'), u64(to - from)]);

/** Ein Mp4 in einer Datei. Scheitert das Schreiben, bleibt sie bis zum letzten ganzen Stück lesbar */
export class Mp4File {
  private fd: number;
  private mp4: Mp4;
  constructor(readonly file: string, track: VideoTrack | SoundTrack, scale: number) {
    const fd = this.fd = fs.openSync(file, 'w'); let end = 0;
    this.mp4 = new Mp4(track, scale, (b, at) => {
      for (let done = 0; done < b.length;) done += fs.writeSync(fd, b, done, b.length - done, (at ?? end) + done);
      if (at === undefined) end += b.length;
    });
  }
  get pending(): number { return this.mp4.pending; }
  get count(): number { return this.mp4.count; }
  add(data: Uint8Array, t: number, key?: boolean): void { this.mp4.add(data, t, key); }
  flush(): void { this.guard(() => this.mp4.flush()); }
  close(until: number): void { try { this.guard(() => this.mp4.end(until)); } finally { fs.closeSync(this.fd); } }
  private guard(f: () => void): void { try { f(); } catch (e) { try { fs.ftruncateSync(this.fd, this.mp4.whole); } catch { /* der nächste Start kürzt sie, siehe mend() */ } throw e; } }
}

/**
 * Bringt eine Datei in Ordnung, deren Schreiber mittendrin aufgehört hat: Ein halbes Stück am Ende fällt weg, denn an einem halben Verzeichnis scheitert Chromium ganz.
 * Liefert, was darin steht: Zahl der Bilder oder Tonblöcke und das Ende in Sekunden. Eine fertige Datei bleibt, wie sie ist.
 */
export function mend(file: string): { count: number; endS: number; changed: boolean } {
  const fd = fs.openSync(file, 'r+');
  try {
    const size = fs.fstatSync(fd).size, read = (at: number, n: number): Buffer => { const b = Buffer.alloc(n); return b.subarray(0, fs.readSync(fd, b, 0, n, at)); };
    let at = 0, whole = 0, free = 0, scale = 0, count = 0, end = 0, last = '', moofAt = 0, closed = false;
    while (at < size) {
      const h = read(at, 16), type = h.toString('latin1', 4, 8), n = h.length < 8 ? 0 : h.readUInt32BE(0) === 1 && h.length === 16 ? Number(h.readBigUInt64BE(8)) : h.readUInt32BE(0);
      if (n < 8 || at + n > size || !/^(ftyp|free|moov|moof|mdat)$/.test(type)) break; // nach einem Stromausfall können dort auch Nullen stehen
      if (type === 'free') free = at;
      if (type === 'mdat' && h.readUInt32BE(0) === 1) closed = true;
      if (type === 'moov') { const b = read(at, n), m = b.indexOf('mdhd'); scale = b.readUInt32BE(m + 24); if (last === 'mdat' || closed) { // das Verzeichnis am Ende
        const z = b.indexOf('stsz'); count = b.readUInt32BE(z + 12); end = Number(b.readBigUInt64BE(m + 28));
        if (closed) return { count, endS: end / scale, changed: false };
        const c = closing(free, at); fs.writeSync(fd, c, 0, c.length, free); return { count, endS: end / scale, changed: true }; } }
      if (type === 'moof') { moofAt = at; const b = read(at, n), t = b.indexOf('tfdt'), r = b.indexOf('trun'), k = b.readUInt32BE(r + 8); count += k; end = Number(b.readBigUInt64BE(t + 8)); for (let i = 0; i < k; i++) end += b.readUInt32BE(r + 16 + i * 12); }
      at += n; last = type;
      if (type === 'mdat') whole = at;
    }
    if (last === 'moof' && moofAt >= whole) { const b = read(moofAt, at - moofAt), r = b.indexOf('trun'), k = b.readUInt32BE(r + 8); count -= k; end = Number(b.readBigUInt64BE(b.indexOf('tfdt') + 8)); }
    if (whole < size) fs.ftruncateSync(fd, whole);
    return { count, endS: scale ? end / scale : 0, changed: whole < size };
  } finally { fs.closeSync(fd); }
}
