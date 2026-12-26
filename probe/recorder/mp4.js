// Kleiner Schreiber für MP4 aus kurzen Stücken (ein Videostrom, H.264, oder ein Tonstrom, Opus/AAC). Zeiten in ganzen Einheiten von `takt` (Video: ms, Ton: Samples).
// Nach jedem Stück ist die Datei bis dorthin lesbar. schluss() macht daraus eine gewöhnliche MP4: hinten ein Verzeichnis, vorne 16 Bytes überschrieben.
(function (root) {
  const enc = new TextEncoder();
  const cat = (parts) => { const n = parts.reduce((a, p) => a + p.length, 0), out = new Uint8Array(n); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
  const u8 = (...v) => new Uint8Array(v), u16 = (v) => u8(v >> 8 & 255, v & 255), u32 = (v) => u8(v >>> 24, v >>> 16 & 255, v >>> 8 & 255, v & 255), u64 = (v) => cat([u32(Math.floor(v / 2 ** 32)), u32(v % 2 ** 32)]);
  const u32s = (list) => { const out = new Uint8Array(list.length * 4), d = new DataView(out.buffer); list.forEach((v, i) => d.setUint32(i * 4, v)); return out; };
  const box = (type, ...parts) => { const body = cat(parts); return cat([u32(body.length + 8), enc.encode(type), body]); };
  const full = (type, version, flags, ...parts) => box(type, u8(version, flags >> 16 & 255, flags >> 8 & 255, flags & 255), ...parts);
  const matrix = u32s([0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]), zero = (n) => new Uint8Array(n);

  // Zahlen aus ISO 23091-2 für die Farbangaben, wie WebCodecs sie nennt
  const PRIM = { bt709: 1, bt470bg: 5, smpte170m: 6, bt2020: 9 }, TRC = { bt709: 1, smpte170m: 6, 'iec61966-2-1': 13 }, MAT = { rgb: 0, bt709: 1, bt470bg: 5, smpte170m: 6, 'bt2020-ncl': 9 };

  class Mp4 {
    /** o: { video: { w, h, avcC }, takt } oder { ton: { codec: 'opus' | 'mp4a', kanaele, rate, dops | asc }, takt }. raus(bytes, stelle?) hängt an oder überschreibt */
    constructor(o, raus) { this.o = o; this.raus = raus; this.seq = 0; this.at = 0; this.stueck = []; this.alle = []; this.start = null; }
    #put(b) { this.raus(b); this.at += b.length; }
    #entry() {
      const { video: v, ton: a } = this.o;
      if (v) return box('avc1', zero(6), u16(1), zero(16), u16(v.w), u16(v.h), u32(0x480000), u32(0x480000), u32(0), u16(1), zero(32), u16(24), u16(0xffff), box('avcC', v.avcC),
        box('colr', enc.encode('nclx'), u16(PRIM[v.farbe?.primaries] ?? 1), u16(TRC[v.farbe?.transfer] ?? 1), u16(MAT[v.farbe?.matrix] ?? 1), u8(v.farbe?.fullRange ? 128 : 0)), box('pasp', u32(1), u32(1)));
      const head = [zero(6), u16(1), zero(8), u16(a.kanaele), u16(16), zero(4), u32(a.rate * 65536)];
      if (a.codec === 'opus') { const d = new DataView(a.kopf.buffer, a.kopf.byteOffset); return box('Opus', ...head, box('dOps', u8(0, a.kopf[9]), u16(d.getUint16(10, true)), u32(d.getUint32(12, true)), u16(d.getUint16(16, true)), u8(0))); }
      const desc = (tag, ...p) => { const b = cat(p); return cat([u8(tag, 0x80, 0x80, 0x80, b.length), b]); };
      return box('mp4a', ...head, full('esds', 0, 0, desc(3, u16(1), u8(0), desc(4, u8(0x40, 0x15, 0, 0, 0), u32(a.bitrate), u32(a.bitrate), desc(5, a.kopf)), desc(6, u8(2)))));
    }
    #moov(tables, dauer) {
      const { video: v, takt } = this.o;
      return box('moov',
        full('mvhd', 1, 0, u64(0), u64(0), u32(takt), u64(dauer), u32(0x10000), u16(0x100), zero(10), matrix, zero(24), u32(2)),
        box('trak', full('tkhd', 1, 3, u64(0), u64(0), u32(1), u32(0), u64(dauer), zero(8), u16(0), u16(0), u16(v ? 0 : 0x100), u16(0), matrix, u32((v?.w ?? 0) * 65536), u32((v?.h ?? 0) * 65536)),
          box('mdia', full('mdhd', 1, 0, u64(0), u64(0), u32(takt), u64(dauer), u16(0x55c4), u16(0)), full('hdlr', 0, 0, u32(0), enc.encode(v ? 'vide' : 'soun'), zero(12), enc.encode('Werkbank\0')),
            box('minf', v ? full('vmhd', 0, 1, zero(8)) : full('smhd', 0, 0, zero(4)), box('dinf', full('dref', 0, 0, u32(1), full('url ', 0, 1))),
              box('stbl', full('stsd', 0, 0, u32(1), this.#entry()), ...tables)))),
        ...(dauer ? [] : [box('mvex', full('trex', 0, 0, u32(1), u32(1), u32(0), u32(0), u32(0)))]));
    }
    /** t = Zeit des Bildes. Wie lange es steht, ist erst mit dem nächsten klar, darum wartet immer eines */
    bild(data, t, key = true) { this.#fertig(t); this.offen = { data, t, key }; }
    #fertig(bis) { const b = this.offen; if (!b) return; this.offen = null; b.dauer = Math.max(1, bis - b.t); this.stueck.push(b); }
    get wartend() { return this.stueck.length; }
    spuelen() {
      if (!this.at) { this.#put(box('ftyp', enc.encode('isom'), u32(512), enc.encode('isomiso6avc1mp41'))); this.frei = this.at; this.#put(box('free', zero(8))); this.#put(this.#moov([full('stts', 0, 0, u32(0)), full('stsc', 0, 0, u32(0)), full('stsz', 0, 0, u32(0), u32(0)), full('stco', 0, 0, u32(0))], 0)); }
      const s = this.stueck; if (!s.length) return; this.stueck = [];
      const trun = (ab) => full('trun', 0, 0x701, u32(s.length), u32(ab), u32s(s.flatMap((b) => [b.dauer, b.data.length, b.key ? 0x02000000 : 0x01010000])));
      const moof = (ab) => box('moof', full('mfhd', 0, 0, u32(this.seq)), box('traf', full('tfhd', 0, 0x20000, u32(1)), full('tfdt', 1, 0, u64(s[0].t)), trun(ab)));
      this.seq++; const n = moof(0).length; let o = this.at + n + 8;
      for (const b of s) { this.alle.push({ o, n: b.data.length, d: b.dauer, k: b.key, t: b.t }); o += b.data.length; }
      this.#put(cat([moof(n + 8), box('mdat', ...s.map((b) => b.data))]));
    }
    schluss(bis) {
      this.#fertig(bis); this.spuelen();
      const a = this.alle; if (!a.length) return;
      const stts = []; for (const b of a) { const l = stts.at(-1); if (l && l[1] === b.d) l[0]++; else stts.push([1, b.d]); }
      const chunks = []; for (const b of a) { const c = chunks.at(-1); if (c && c.end === b.o) { c.n++; c.end += b.n; } else chunks.push({ o: b.o, n: 1, end: b.o + b.n }); }
      const stsc = []; chunks.forEach((c, i) => { if (stsc.at(-1)?.[1] !== c.n) stsc.push([i + 1, c.n, 1]); });
      const stss = a.flatMap((b, i) => b.k ? [i + 1] : []), end = this.at;
      this.#put(this.#moov([full('stts', 0, 0, u32(stts.length), u32s(stts.flat())), ...(this.o.video ? [full('stss', 0, 0, u32(stss.length), u32s(stss))] : []), full('stsc', 0, 0, u32(stsc.length), u32s(stsc.flat())),
        full('stsz', 0, 0, u32(0), u32(a.length), u32s(a.map((b) => b.n))), full('co64', 0, 0, u32(chunks.length), cat(chunks.map((c) => u64(c.o))))], a.at(-1).t + a.at(-1).d - a[0].t));
      this.raus(cat([u32(1), enc.encode('mdat'), u64(end - this.frei)]), this.frei);
    }
  }
  root.Mp4 = Mp4; if (typeof module !== 'undefined') module.exports = { Mp4 };
})(globalThis);
