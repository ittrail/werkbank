// Prüft das fertige Paket: Liegen Protokolle darin, stimmen die nativen Dateien, und laden sie? Sonst bricht der Paketbau ab, statt dass die App beim Start hängt.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** Protokolle und Absturzberichte in einem Paketordner, auch in Archiven. Sie verraten Pfade und Abläufe des PCs, auf dem gebaut wurde. */
const logsIn = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).flatMap((f) => (f.endsWith('.asar') && fs.statSync(path.join(dir, f)).isFile() ? [f, ...require('@electron/asar').listPackage(path.join(dir, f), {}).map((x) => f + x)] : [f])).filter((f) => /\.(log|dmp|jsonl)(\.(old|\d+))?$/i.test(f));
exports.logsIn = logsIn;

/** Für welchen Prozessor eine Programmdatei ist, aus ihrem Kopf (Mach-O oder ELF); null, wenn es keine ist */
function cpuOf(file) {
  const b = Buffer.alloc(20), fd = fs.openSync(file, 'r');
  try { fs.readSync(fd, b, 0, 20, 0); } finally { fs.closeSync(fd); }
  if (b.readUInt32LE(0) === 0xfeedfacf) return { 0x0100000c: 'arm64', 0x01000007: 'x64' }[b.readUInt32LE(4)] ?? null;
  if (b.toString('latin1', 0, 4) === '\x7fELF') return { 183: 'arm64', 62: 'x64' }[b.readUInt16LE(18)] ?? null;
  return null;
}
exports.cpuOf = cpuOf;

// Auf macOS und Linux zählt, ob wirklich ein Terminal läuft: Das prüft auch spawn-helper und die Rechte daran
const UNIX = (root) => `const pty=require(${JSON.stringify(root + '/node_modules/node-pty')});let out='';const p=pty.spawn('/bin/sh',['-c','echo ok'],{});p.onData(d=>out+=d);p.onExit(()=>{console.log(out.trim());process.exit(0)});setTimeout(()=>process.exit(1),20000)`;
const WINDOWS = (root) => `const r=${JSON.stringify(root)}+'/node_modules/';require(r+'node-pty');require(r+'koffi').load('kernel32.dll');console.log('ok')`;

/** Lädt die nativen Module mit der Laufzeit des Pakets, ohne die App zu starten */
function load(exe, root, code) {
  const p = spawnSync(exe, ['-e', code(root.replace(/\\/g, '/'))], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', windowsHide: true, timeout: 60_000 });
  if (!/^ok/m.test(p.stdout ?? '')) throw new Error('Native Module fehlen im Paket: ' + (p.stderr || p.error || p.stdout));
}

/** Von einem macOS- oder Linux-Paket: richtige Bauart, nichts von anderen Systemen, spawn-helper ausführbar */
function files(resources, system, cpu, exe) {
  const fail = (text) => { throw new Error(text); };
  const listed = require('@electron/asar').listPackage(path.join(resources, 'app.asar'), {}).map((f) => f.replace(/\\/g, '/'));
  const foreign = listed.filter((f) => /\/node_modules\/(koffi|@koromix)(\/|$)/.test(f) || /\/node-pty\/(build|prebuilds\/(?!(\w+)-(\w+)$)[^/]+)\//.test(f) && !f.includes(`/prebuilds/${system}-${cpu}/`) || /\/recorder\/aufnahme\b/.test(f));
  foreign.push(...listed.filter((f) => !/^\/(dist|assets|node_modules)(\/|$)|^\/package\.json$/.test(f)));
  if (foreign.length) fail('Gehört nicht in dieses Paket: ' + foreign.slice(0, 5).join(', '));
  const dir = path.join(resources, 'app.asar.unpacked', 'node_modules', 'node-pty', 'prebuilds', `${system}-${cpu}`);
  for (const name of ['pty.node', ...(system === 'darwin' ? ['spawn-helper'] : [])]) {
    const file = path.join(dir, name);
    if (!fs.existsSync(file) || !listed.includes(`/node_modules/node-pty/prebuilds/${system}-${cpu}/${name}`)) fail(`${name} fehlt im Paket`);
    if (cpuOf(file) !== cpu) fail(`${name} ist nicht für ${cpu}`);
    if (name === 'spawn-helper' && !(fs.statSync(file).mode & 0o100)) fail('spawn-helper ist nicht ausführbar');
  }
  if (cpuOf(exe) !== cpu) fail(`${path.basename(exe)} ist nicht für ${cpu}`);
  if (system === 'linux' && !fs.existsSync(path.join(path.dirname(exe), 'chrome-sandbox'))) fail('chrome-sandbox fehlt, der Sandkasten braucht es');
}

/** Ob sich ein Programm dieser Bauart hier starten lässt. Ein Mac mit Apple-Chip führt Intel-Programme mit Rosetta aus. */
const runs = (system, cpu) => system === process.platform && (cpu === process.arch || (system === 'darwin' && process.arch === 'arm64' && !spawnSync('arch', ['-x86_64', '/usr/bin/true']).status));

exports.default = (ctx) => {
  const system = ctx.electronPlatformName, cpu = { 1: 'x64', 3: 'arm64' }[ctx.arch];
  const mac = system === 'darwin', contents = mac ? path.join(ctx.appOutDir, 'Werkbank.app', 'Contents') : ctx.appOutDir, resources = path.join(contents, mac ? 'Resources' : 'resources');
  // Beispiel-App von Electron und das Protokoll, das Electron beim Entwickeln neben sein Programm schreibt
  for (const f of [path.join(resources, 'default_app.asar'), path.join(ctx.appOutDir, 'debug.log')]) fs.rmSync(f, { force: true });
  const exe = mac ? path.join(contents, 'MacOS', 'Werkbank') : path.join(ctx.appOutDir, system === 'win32' ? 'Werkbank.exe' : ctx.packager.executableName);
  const root = path.join(resources, 'app.asar');
  // electron-builder gibt jede unverschlüsselte Verbindung frei, erst nach allem, was man ihm mitgeben kann. Für Server auf diesem Rechner
  // genügt das Lokale, und Webseiten lädt Chromium, das sich an diese Regel nicht bindet
  if (mac) { const p = spawnSync('plutil', ['-replace', 'NSAppTransportSecurity.NSAllowsArbitraryLoads', '-bool', 'false', path.join(contents, 'Info.plist')], { encoding: 'utf8' }); if (p.status !== 0) throw new Error('Info.plist: ' + (p.stderr || p.error)); }
  if (system === 'win32') load(exe, root, WINDOWS);
  else {
    files(resources, system, cpu, exe);
    if (runs(system, cpu)) load(exe, root, UNIX); else console.log(`  • ${system}-${cpu} läuft hier nicht: nur Dateien und Bauart geprüft`);
  }
  // Das AppRun von electron-builder hängt --no-sandbox an, wenn „unshare“ scheitert. Dieses hier liegt im Programmordner
  // und überschreibt jenes beim Packen des AppImage. In .deb und .rpm benutzt es niemand.
  if (system === 'linux') fs.writeFileSync(path.join(ctx.appOutDir, 'AppRun'), '#!/bin/sh\n# Ohne Sandkasten startet Werkbank nicht: Sie zeigt fremde Webseiten.\nexec "$(dirname "$(readlink -f "$0")")/werkbank-app" "$@"\n', { mode: 0o755 });
  const logs = logsIn(ctx.appOutDir); // erst jetzt: Der Aufruf eben hätte selbst eines schreiben können
  if (logs.length) throw new Error('Protokolle gehören nicht ins Paket: ' + logs.join(', '));
  console.log(`  • Paket geprüft (${system}-${cpu}): native Module und Dateien in Ordnung, keine Protokolle`);
};
