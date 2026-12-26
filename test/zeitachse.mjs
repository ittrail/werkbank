// Prüft die Zeitachse einer Aufnahme mit einer erfundenen, feindlichen Seite im eingebauten Browser: Was ein Mensch tippt, Feldwerte, Passwortfelder und alles nach ? und # dürfen nirgends stehen, auch in keinem Bild.
// Aufruf nach npm run build: node test/zeitachse.mjs <Zielordner>. Das Fenster liegt neben allen Bildschirmen, Maus und Tasten gibt es nur in der Seite
import { spawnSync } from 'node:child_process';
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';

if (!process.argv[2]) { console.error('Aufruf: node test/zeitachse.mjs <Zielordner>'); process.exit(2); }
const root = path.resolve(import.meta.dirname, '..'), dir = path.resolve(process.argv[2]), out = path.join(root, 'dist-test-zeitachse');
fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(dir, { recursive: true });
await build({ entryPoints: [path.join(import.meta.dirname, 'zeitachse-haupt.ts')], bundle: true, platform: 'node', format: 'cjs', target: 'node22', outfile: path.join(out, 'zeitachse.js'), external: ['electron', 'koffi'], logLevel: 'warning' });
fs.cpSync(path.join(root, 'dist/aufnahme'), path.join(out, 'aufnahme'), { recursive: true });
const p = spawnSync(path.join(root, 'node_modules/electron/dist/electron.exe'), [path.join(out, 'zeitachse.js'), dir], { encoding: 'utf8', windowsHide: true, timeout: 60_000, env: { ...process.env, WERKBANK_TEST: '1' } });
process.stdout.write(p.stdout); if (p.status !== 0) console.error(p.stderr || p.error);
fs.rmSync(out, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
process.exit(p.status ?? 1);
