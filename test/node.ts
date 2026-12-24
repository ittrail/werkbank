import fs from 'node:fs';
import path from 'node:path';

/**
 * Ein Node mit Konsole für alles, was ein Test in einem Terminal laufen lässt. In Electron ist process.execPath die electron.exe: Als Node läuft sie nur mit ELECTRON_RUN_AS_NODE,
 * und das bekommt ein Terminal zu Recht nicht weitergereicht. Sie startete dort als App, zeigte dem Menschen am PC ein Fehlerfenster und hielt das Terminal nur, bis jemand auf OK klickt.
 */
export const NODE = !process.versions.electron ? process.execPath
  : (process.env.PATH ?? '').split(path.delimiter).map((d) => path.join(d, process.platform === 'win32' ? 'node.exe' : 'node')).find((f) => fs.existsSync(f)) ?? 'node fehlt im PATH';
