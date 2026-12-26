import assert from 'node:assert/strict';
import { test } from 'node:test';
import { RATE, SoundLine } from '../src/aufnahme/tonzeit';

/** Ein Gerät mit eigener Uhr (ppm) und schwankenden Zeitstempeln. Es piepst zu jeder vollen Sekunde der echten Zeit. Liefert, wie weit jeder Piepser in der fertigen Spur daneben liegt, in ms */
function play({ s = 10, rate = RATE, ppm = 0, jitter = 0, start = 1000, channels = 1 as 1 | 2, skip = (_t: number): boolean => false, idle = (_l: SoundLine, _t: number): void => {} }): { off: number[]; line: SoundLine; all: Float32Array } {
  const parts: Float32Array[] = [], line = new SoundLine(start, channels, (a) => parts.push(a)), n = rate / 100, real = rate * (1 + ppm / 1e6);
  for (let i = 0; i * n / real < s; i++) {
    const t = i * n / real; idle(line, start + t * 1000);
    if (skip(t)) continue;
    const x = Float32Array.from({ length: n }, (_, k) => { const at = t + k / real; return at % 1 < 0.05 ? 0.5 * Math.sin(2 * Math.PI * 1000 * at) : 0; });
    line.add(start + t * 1000 + (jitter ? Math.sin(i * 1.7) * jitter : 0), rate, channels === 2 ? [x, x.map((v) => -v)] : [x]);
  }
  const all = new Float32Array(line.samples); let o = 0; for (const p of parts) { all.set(p.subarray(0, p.length / channels), o); o += p.length / channels; }
  const off: number[] = []; let quiet = RATE; for (let i = 0; i < all.length; i++) { if (Math.abs(all[i]) > 0.05) { if (quiet > RATE / 10) { const ms = i / 48 % 1000; off.push(ms > 500 ? ms - 1000 : ms); } quiet = 0; } else quiet++; }
  return { off, line, all };
}
const within = (off: number[], ms: number, n: number): void => { assert.equal(off.length, n, `${off.length} Piepser`); assert.ok(off.every((x) => Math.abs(x) <= ms), off.map((x) => x.toFixed(2)).join(' ')); };

test('Ein ruhiges Gerät geht unverändert durch', () => { const { off, line } = play({}); within(off, 0.1, 10); assert.equal(line.samples, 10 * RATE); });
test('Zwei Kanäle bleiben getrennt', () => { const parts: Float32Array[] = [], l = new SoundLine(0, 2, (a) => parts.push(a)); l.add(0, RATE, [new Float32Array(480).fill(0.1), new Float32Array(480).fill(-0.2)]); l.add(100, RATE, [new Float32Array(480).fill(0.3)]);
  assert.deepEqual([parts[0][0], parts[0][480]].map((v) => v.toFixed(1)), ['0.1', '-0.2']); assert.equal(parts[1].length, 90 * 48 * 2); assert.deepEqual([parts[2][0], parts[2][480]].map((v) => v.toFixed(1)), ['0.3', '0.3']); });
test('Schwankende Zeitstempel ändern nichts am Ton', () => { const { off, line } = play({ jitter: 8 }); within(off, 2.5, 10); assert.ok(Math.abs(line.samples - 10 * RATE) < 150); });
test('Eine Uhr, die falsch geht, wird ausgeglichen statt aufgesammelt', () => { for (const ppm of [300, -300]) { const { off, line } = play({ s: 119.5, ppm }); within(off, 4, 120); assert.ok(Math.abs(line.samples - 119.5 * RATE) < 600, String(line.samples)); } });
test('Andere Abtastraten werden umgerechnet, ohne zu wandern', () => { for (const rate of [44_100, 16_000]) { const { off, all } = play({ s: 20, rate }); within(off, 0.5, 20); assert.ok(Math.abs(Math.max(...all.subarray(0, 4000)) - 0.5) < 0.05); } });
test('Fehlende Blöcke werden Stille, danach stimmt die Zeit wieder', () => { const { off, line } = play({ skip: (t) => t > 2.2 && t < 4.7 }); within(off, 0.1, 8); assert.equal(line.samples, 10 * RATE); });
test('Kommt der Ton nach, nachdem schon Stille geschrieben ist, bleibt die Spur gleich lang', () => { const { off, line } = play({ skip: (t) => t > 2.2 && t < 4.7, idle: (l, at) => l.silence(at - 300) }); within(off, 0.1, 8); assert.equal(line.samples, 10 * RATE);
  const late = new SoundLine(0, 1, () => {}); late.silence(1000); late.add(900, RATE, [new Float32Array(480)]); assert.equal(late.samples, RATE); late.add(995, RATE, [new Float32Array(4800)]); assert.ok(Math.abs(late.samples - RATE * 1.1) < 300); });
test('Nach Stunden Ruhezustand holt die Spur in Stücken auf', () => { let most = 0; const l = new SoundLine(0, 1, (a) => { most = Math.max(most, a.length); }), hour = 3_600_000; let n = 0; while (l.samples < RATE * 3599 && n++ < 1000) l.add(hour + n * 10, RATE, [new Float32Array(480)]); assert.ok(n > 300 && n < 400, String(n)); assert.ok(most <= RATE); l.add(hour + n * 10 + 10, RATE, [new Float32Array(480)]); assert.ok(Math.abs(l.samples - (3600 * RATE + (n + 2) * 480)) < 500, String(l.samples - 3600 * RATE)); });
