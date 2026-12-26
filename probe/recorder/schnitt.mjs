// Absturz und volle Platte: Datei an beliebigen Stellen abschneiden und nachsehen, was noch lesbar ist. node schnitt.mjs <Ordner>
import fs from 'node:fs'; import path from 'node:path'; import { spawnSync } from 'node:child_process'; import { player } from '../../test/abspieler.mjs';
const dir = path.resolve(process.argv[2]), src = fs.readFileSync(path.join(dir, 'stuecke-offen.mp4')), c = await player();
const moofs = []; for (let o = 0; o + 8 <= src.length;) { const n = src.readUInt32BE(o), t = src.toString('latin1', o + 4, o + 8); if (t === 'moof') moofs.push(o); o += n; }
console.log('Stücke', moofs.length, 'Datei', src.length);
for (const cut of [moofs[1] - 1, moofs[1] + 20, moofs[3] + 200, moofs[4] - 5, moofs[4], src.length - 1, src.length]) { const f = path.join(dir, 'schnitt.mp4'); fs.writeFileSync(f, src.subarray(0, cut)); const ganz = moofs.filter((o, i) => (moofs[i + 1] ?? src.length) <= cut).length;
  try { const r = await c.read(f, [0.01]); console.log(`bei ${cut}: ${ganz} ganze Stücke, ${r.duration.toFixed(2)} s lesbar, erstes Bild ${r.frames[0].n}`); } catch (e) { console.log(`bei ${cut}: ${ganz} ganze Stücke, FEHLER ${e.message.split('\n')[0]}`); } }
const p = spawnSync(path.resolve(import.meta.dirname, '../../node_modules/electron/dist/electron.exe'), ['film-haupt.js', dir, '{abbruch:1}'], { cwd: import.meta.dirname, timeout: 60000 });
const f = path.join(dir, 'abbruch.mp4'), r = await c.read(f, [0.05, 3.05, 5.05]); console.log(`Prozess bei 6,0 s abgeschossen: ${r.duration.toFixed(1)} s lesbar, Bilder ${r.frames.map((x) => x.n)}`);
await c.close();
