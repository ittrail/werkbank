// Fertige Datei gegen die gemalte Uhr: node zeit.mjs <mp4> <Beginn als Uhrzeit in ms> <Zeiten der Bilder in ms, als JSON-Datei>
import fs from 'node:fs'; import { player } from '../../test/abspieler.mjs';
const [file, start, list] = process.argv.slice(2), t = JSON.parse(fs.readFileSync(list, 'utf8')), c = await player();
const v = await c.read(file, t.map((x) => (x + 1) / 1000)).finally(() => c.close());
const d = v.frames.map((f, i) => { let x = ((Number(start) + t[i]) / 10 - f.n) % 1024; if (x > 512) x -= 1024; if (x < -512) x += 1024; return x * 10; }).sort((a, b) => a - b), p = (q) => d[Math.min(d.length - 1, Math.floor(q * d.length))].toFixed(0);
console.log(`${v.w} x ${v.h}, ${t.length} Bilder, ${v.duration.toFixed(2)} s: Videozeit minus gemalte Uhr ${p(0)} / ${p(0.5)} / ${p(0.95)} / ${p(1)} ms (min/Mitte/95 %/max)`);
