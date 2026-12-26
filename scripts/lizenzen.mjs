// Schreibt build/LIZENZEN.txt: die Lizenztexte von allem Fremden, was das Paket mitbringt. Fehlt einer, bricht der Paketbau ab.
// Aufruf: node scripts/lizenzen.mjs [win32|darwin|linux]. Die Aufnahme in Python, winpty, conpty und koffi gibt es nur unter Windows.
// Was in dist/ steckt, sagt esbuild (build/gebuendelt.json, von build.mjs). Die Python-Pakete der Aufnahme bringen ihre Texte in der Umgebung unter recorder/.venv mit;
// was in deren Programmbibliotheken eingebaut ist, steht unter lizenzen/. Electron und Chromium legen ihre eigenen Dateien neben Werkbank.exe.
// Eine Übersicht mit Quellen steht in THIRD-PARTY-NOTICES.md. Ändert sich dort oder in recorder/requirements.txt eine Fassung, gehört beides angepasst.
import fs from 'node:fs';
import path from 'node:path';

const system = process.argv[2] ?? 'win32', windows = system === 'win32';
const parts = [], read = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n').trim(), stop = (why) => { console.error(`Lizenzen: ${why}`); process.exit(1); };
const add = (title, ...texts) => { if (!texts.length) stop(`${title} hat keinen Lizenztext`); parts.push(`${title}\n\n${texts.join('\n\n')}\n`); };
const inside = (dir) => fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))).filter((f) => /^(licen[cs]e|copying|notice)/i.test(path.basename(f)) && fs.statSync(f).isFile()).sort();

add(`Werkbank ${JSON.parse(read('package.json')).version}`, read('LICENSE'));

for (const name of [...JSON.parse(read('build/gebuendelt.json')), 'node-pty', ...(windows ? ['koffi'] : [])]) {
  const dir = path.join('node_modules', name), own = fs.readdirSync(dir).filter((f) => /^(licen[cs]e|copying|notice)/i.test(f)).map((f) => read(path.join(dir, f)));
  add(`${name} ${JSON.parse(read(path.join(dir, 'package.json'))).version}`, ...own);
}
for (const [title, file] of [['Schrift D-DIN', 'D-DIN-OFL.txt'], ['Schrift Cascadia Mono', 'CascadiaMono-OFL.txt']]) add(title, read(`src/renderer/schriften/${file}`));
if (windows) {
  add('winpty (in node-pty)', read('node_modules/node-pty/deps/winpty/LICENSE'));
  add('Windows Terminal: conpty.dll, OpenConsole.exe (in node-pty)', read('lizenzen/windows-terminal.txt'));

  // Die Aufnahme: ein eigenes Programm im Ordner resources/recorder, mit Python und allem, was es dafür braucht
  const venv = 'recorder/.venv'; if (!fs.existsSync(`${venv}/pyvenv.cfg`)) stop('Die Aufnahme fehlt. Zuerst npm run recorder');
  const site = `${venv}/Lib/site-packages`, home = /^home = (.+)$/m.exec(read(`${venv}/pyvenv.cfg`))?.[1].trim();
  add('Python, mit den darin enthaltenen Bibliotheken (OpenSSL, Tcl/Tk, libffi, zlib, bzip2, …)', read(path.join(home, 'LICENSE.txt')));
  const found = fs.readdirSync(site).filter((d) => d.endsWith('.dist-info')), apache = () => read(inside(path.join(site, found.find((d) => d.startsWith('aiofiles-')))).find((f) => /LICENSE$/.test(f)));
  for (const name of ['aiofiles', 'lameenc', 'livekit', 'numpy', 'pillow', 'protobuf', 'pyaudiowpatch', 'pyinstaller']) {
    const info = found.find((d) => d.toLowerCase().startsWith(`${name}-`)) ?? stop(`${name} fehlt in ${venv}. Zuerst npm run setup:recorder`), texts = inside(path.join(site, info)).map(read);
    if (name === 'livekit') texts.push(apache(), read(`${site}/livekit/rtc/resources/LICENSE.md`)); // das Paket nennt nur „Apache-2.0“, der Text dazu fehlt darin
    if (name === 'pyaudiowpatch') texts.push(read('lizenzen/recorder/portaudio.txt'));
    add(`${info.replace('.dist-info', '').replace('-', ' ')} (Aufnahme)`, ...texts);
  }
  // npm run paket nimmt die Aufnahme, die gerade in build/ liegt. Eine alte mit PyAV brächte GPL-Teile mit, zu denen die Texte hier nicht passen
  const packed = 'build/recorder/aufnahme'; if (!fs.existsSync(`${packed}/aufnahme.exe`)) stop('Die gepackte Aufnahme fehlt. Zuerst npm run recorder');
  const gpl = fs.readdirSync(packed, { recursive: true }).map((f) => path.basename(String(f))).filter((f) => /x26[45]|^(avcodec|avformat|avfilter)-/i.test(f));
  if (gpl.length) stop(`In ${packed} liegt eine alte Aufnahme mit GPL-Teilen (${gpl.join(', ')}). Zuerst npm run recorder`);

  const wheel = 'lizenzen/recorder';
  for (const [title, ...files] of [
    ['FFmpeg (in livekit_ffi.dll) und LAME (in lameenc), beide unter der LGPL', 'ffmpeg', 'LGPL-2.1'],
    ['GPL 3: Die LGPL 3 von lameenc baut darauf auf, und die Laufzeit von GCC (in numpy) steht darunter, mit Ausnahme', 'GPL-3.0', 'GCC-exception-3.1'],
  ]) add(title, ...files.map((f) => read(`${wheel}/${f}.txt`)));
}

fs.mkdirSync('build', { recursive: true });
fs.writeFileSync('build/LIZENZEN.txt', parts.join(`\n${'='.repeat(100)}\n\n`).replace(/\n/g, '\r\n'));
console.log(`build/LIZENZEN.txt für ${system}: ${parts.length} Einträge, ${Math.round(fs.statSync('build/LIZENZEN.txt').size / 1024)} KB`);
