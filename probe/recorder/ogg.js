// Kleiner Schreiber für Opus in Ogg. Jede Seite (rund eine Sekunde) steht für sich: Bis zum Abbruch bleibt alles lesbar, und am Ende ist nichts nachzutragen.
const CRC = new Uint32Array(256).map((_, i) => { let r = i << 24; for (let k = 0; k < 8; k++) r = r & 0x80000000 ? r << 1 ^ 0x04c11db7 : r << 1; return r >>> 0; });
class Ogg {
  /** kopf = OpusHead aus dem Kodierer, raus(bytes) hängt an */
  constructor(kopf, raus) { this.raus = raus; this.nr = 0; this.pakete = []; this.vor = kopf[10] | kopf[11] << 8; this.samples = 0; const t = new TextEncoder().encode('Werkbank'), tags = new Uint8Array(16 + t.length); tags.set(new TextEncoder().encode('OpusTags')); tags[8] = t.length; tags.set(t, 12); this.#seite([kopf], 0, 2); this.#seite([tags], 0, 0); }
  #seite(pakete, stand, art) {
    const seg = pakete.flatMap((p) => [...Array(Math.floor(p.length / 255)).fill(255), p.length % 255]), b = new Uint8Array(27 + seg.length + pakete.reduce((a, p) => a + p.length, 0)), d = new DataView(b.buffer);
    b.set([0x4f, 0x67, 0x67, 0x53, 0, art]); d.setBigUint64(6, BigInt(stand), true); d.setUint32(14, 1, true); d.setUint32(18, this.nr++, true); b[26] = seg.length; b.set(seg, 27); let o = 27 + seg.length; for (const p of pakete) { b.set(p, o); o += p.length; }
    let c = 0; for (const x of b) c = (c << 8 ^ CRC[c >>> 24 ^ x]) >>> 0; d.setUint32(22, c, true); this.raus(b);
  }
  paket(p, samples) { this.pakete.push(p); this.samples += samples; if (this.pakete.length >= 50) this.spuelen(); }
  spuelen(ende) { if (this.pakete.length || ende) this.#seite(this.pakete, this.samples, ende ? 4 : 0); this.pakete = []; }
}
module.exports = { Ogg };
