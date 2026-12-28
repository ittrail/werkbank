// Legt die Prüfungen der Aufnahme für ein anderes System in einen Ordner, der dort ohne npm läuft. Aufruf nach npm run build: node test/fremd.mjs <Ordner>
// Dort dann, mit irgendeinem Electron derselben Fassung (es muss ein Skript als Argument nehmen):
//   WERKBANK_GEBAUT=1 WERKBANK_ELECTRON=<Programm> node test/recorder.mjs --neu <Zielordner>, ebenso test/bereiche.mjs, test/zeitachse.mjs und unter X11 test/recorder-x11.mjs. Am Mac macht das alles probe/recorder/mac-recorder.sh
import fs from 'node:fs';
import path from 'node:path';
import { bundle, clean, pages, root } from './pruefstand.mjs';

const to = path.resolve(process.argv[2] ?? ''); if (!process.argv[2] || (fs.existsSync(to) && !fs.existsSync(path.join(to, 'fremd.txt')) && fs.readdirSync(to).length)) { console.error('Aufruf: node test/fremd.mjs <neuer oder eigener Ordner>'); process.exit(2); }
await bundle('test/aufnahme-bruecke.ts', 'dist-test-aufnahme/bruecke.js'); await bundle('src/kern/meetings.ts', 'dist-test-aufnahme/meetings.mjs', { format: 'esm' }); await bundle('test/bereiche-haupt.ts', 'dist-test-aufnahme/bereiche.js'); await bundle('test/zeitachse-haupt.ts', 'dist-test-zeitachse/zeitachse.js');
pages('dist-test-aufnahme'); pages('dist-test-zeitachse');
fs.rmSync(to, { recursive: true, force: true }); fs.mkdirSync(to, { recursive: true }); fs.writeFileSync(path.join(to, 'fremd.txt'), 'Aus test/fremd.mjs. Wird beim nächsten Mal ersetzt.\n');
for (const d of ['dist-test-aufnahme', 'dist-test-zeitachse', 'dist', 'assets', 'node_modules/playwright-core']) fs.cpSync(path.join(root, d), path.join(to, d), { recursive: true, dereference: true, filter: (f) => !f.endsWith('.map') });
fs.mkdirSync(path.join(to, 'test')); for (const f of fs.readdirSync(path.join(root, 'test'))) if (f.endsWith('.mjs')) fs.copyFileSync(path.join(root, 'test', f), path.join(to, 'test', f));
fs.mkdirSync(path.join(to, 'probe/recorder'), { recursive: true }); for (const f of ['mac-recorder.sh', 'mac-probe.sh', 'mac-probe.js', 'mac-probe-seite.js', 'mp4.js', 'leer.html']) fs.copyFileSync(path.join(root, 'probe/recorder', f), path.join(to, 'probe/recorder', f));
fs.copyFileSync(path.join(root, 'package.json'), path.join(to, 'package.json'));
clean('dist-test-aufnahme'); clean('dist-test-zeitachse');
console.log(to);
