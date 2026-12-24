// Prüft das fertige Paket: Liegen Protokolle darin, und laden die nativen Module? Sonst bricht der Paketbau ab, statt dass die App beim Start hängt.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

/** Protokolle und Absturzberichte in einem Paketordner, auch in Archiven. Sie verraten Pfade und Abläufe des PCs, auf dem gebaut wurde. */
const logsIn = (dir) => fs.readdirSync(dir, { recursive: true }).map(String).flatMap((f) => (f.endsWith('.asar') && fs.statSync(path.join(dir, f)).isFile() ? [f, ...require('@electron/asar').listPackage(path.join(dir, f), {}).map((x) => f + x)] : [f])).filter((f) => /\.(log|dmp|jsonl)(\.(old|\d+))?$/i.test(f));
exports.logsIn = logsIn;

exports.default = (ctx) => {
  // Beispiel-App von Electron und das Protokoll, das Electron beim Entwickeln neben sein Programm schreibt
  for (const f of ['resources/default_app.asar', 'debug.log']) fs.rmSync(path.join(ctx.appOutDir, f), { force: true });
  const exe = path.join(ctx.appOutDir, 'Werkbank.exe'), root = path.join(ctx.appOutDir, 'resources', 'app.asar').replace(/\\/g, '/');
  const code = `const r=${JSON.stringify(root)}+'/node_modules/';require(r+'node-pty');require(r+'koffi').load('kernel32.dll');console.log('ok')`;
  const p = spawnSync(exe, ['-e', code], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', windowsHide: true });
  if (!/^ok/m.test(p.stdout ?? '')) throw new Error('Native Module fehlen im Paket: ' + (p.stderr || p.error || p.stdout));
  const logs = logsIn(ctx.appOutDir); // erst jetzt: Der Aufruf eben hätte selbst eines schreiben können
  if (logs.length) throw new Error('Protokolle gehören nicht ins Paket: ' + logs.join(', '));
  console.log('  • Paket geprüft: native Module laden, keine Protokolle');
};
