// Prüft die Zeitachse einer Aufnahme mit einer erfundenen, feindlichen Seite im eingebauten Browser: Was ein Mensch tippt, Feldwerte, Passwortfelder und alles nach ? und # dürfen nirgends stehen, auch in keinem Bild.
// Aufruf nach npm run build: node test/zeitachse.mjs <Zielordner>. Das Fenster liegt neben allen Bildschirmen (anderswo als unter Windows sichtbar, weil es sonst nicht malt), Maus und Tasten gibt es nur in der Seite
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { bundle, clean, electron, NOISE, pages, root } from './pruefstand.mjs';

if (!process.argv[2]) { console.error('Aufruf: node test/zeitachse.mjs <Zielordner>'); process.exit(2); }
const dir = path.resolve(process.argv[2]), out = path.join(root, 'dist-test-zeitachse');
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
await bundle('test/zeitachse-haupt.ts', 'dist-test-zeitachse/zeitachse.js'); pages('dist-test-zeitachse');
const p = spawnSync(electron, [path.join(out, 'zeitachse.js'), dir], { encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...process.env, WERKBANK_TEST: '1' } });
process.stdout.write(p.stdout); if (p.status !== 0) console.error(p.stderr?.split('\n').filter((l) => !NOISE.test(l)).join('\n') || p.error);
clean('dist-test-zeitachse');
process.exit(p.status ?? 1);
