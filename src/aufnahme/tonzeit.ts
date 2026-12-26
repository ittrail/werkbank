/** Macht aus Blöcken mit Zeitstempeln eine Spur ohne Löcher: Sample i liegt immer bei Beginn + i / RATE, auch wenn das Gerät aussetzt, wechselt oder eine Uhr hat, die anders geht als die des PCs. */
export const RATE = 48_000;
/** Ab hier (40 ms) ist es eine Lücke oder doppelter Ton, darunter schwankt nur der Zeitstempel oder die Uhr des Geräts geht falsch */
const GAP = RATE * 0.04;
/** So viel Stille auf einmal, höchstens. Nach einem Ruhezustand fehlen Stunden, und das Fenster soll dabei bedienbar bleiben */
const MOST = RATE * 10;
/** Weicht das Gerät im Mittel um 2 ms ab, kommt je Block ein Sample dazu oder weg: unhörbar, und es holt 2 ms je Sekunde auf */
const SLACK = RATE * 0.002, SMOOTH = 50;

export class SoundLine {
  /** Geschriebene Samples je Kanal */
  samples = 0;
  private drift = 0;
  /** Was beim Umrechnen auf RATE von einem Block übrig blieb, und sein letztes Sample je Kanal */
  private rest = 0;
  private last: number[] = [0, 0];
  /** start: Zeit des ersten Samples in ms. write bekommt die Kanäle hintereinander */
  constructor(readonly start: number, readonly channels: 1 | 2, private write: (data: Float32Array) => void) {}

  /** at: Zeit des ersten Samples in ms, data: je Kanal gleich viele */
  add(at: number, rate: number, data: Float32Array[]): void {
    let off = this.behind(at);
    if (off > GAP) { this.fill(Math.min(off, MOST)); if (off > MOST) return; this.drift = off = 0; }
    const n = data[0]?.length ?? 0, exact = n * RATE / rate + this.rest;
    let m = Math.floor(exact);
    if (off >= -GAP) { this.drift += (off - this.drift) / SMOOTH; const by = Math.abs(this.drift) > SLACK ? Math.sign(this.drift) : 0; m += by; this.drift -= by; this.rest = exact - Math.floor(exact); }
    if (n < 1 || m < 1) return;
    const out = new Float32Array(m * this.channels);
    for (let c = 0; c < this.channels; c++) {
      const x = data[Math.min(c, data.length - 1)], prev = this.last[c];
      if (m === n) out.set(x, c * m);
      else for (let j = 0; j < m; j++) { const p = (j + 1) * n / m - 1, i = Math.floor(p), a = i < 0 ? prev : x[i]; out[c * m + j] = a + ((x[i + 1] ?? a) - a) * (p - i); }
      this.last[c] = x[n - 1];
    }
    const twice = off < -GAP ? Math.min(m, Math.round(-off)) : 0; // schon geschrieben, etwa als Stille
    if (!twice) this.put(out); else if (twice < m) { const k = m - twice, less = new Float32Array(k * this.channels); for (let c = 0; c < this.channels; c++) less.set(out.subarray(c * m + twice, (c + 1) * m), c * k); this.put(less); }
  }
  /** Stille bis zu dieser Zeit, höchstens zehn Sekunden je Aufruf */
  silence(until: number): void { const off = this.behind(until); if (off >= 1) this.fill(Math.min(off, MOST)); }

  private behind(at: number): number { return (at - this.start) * RATE / 1000 - this.samples; }
  private fill(n: number): void { for (let left = Math.round(n); left > 0; left -= RATE) this.put(new Float32Array(Math.min(left, RATE) * this.channels)); this.last = [0, 0]; }
  private put(a: Float32Array): void { this.write(a); this.samples += a.length / this.channels; }
}
