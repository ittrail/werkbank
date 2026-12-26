/** Hauptprozess zu systemton.mjs. Ein Mikrofon wird nie verlangt. */
import { app } from 'electron';
import { now } from '../src/aufnahme/video';
import { RecorderWindow } from '../src/main/recorder-fenster';

const dir = process.argv.at(-1)!;
app.setPath('userData', `${dir}/daten`); app.on('window-all-closed', () => {});
void app.whenReady().then(() => {
  const t0 = { at: 0 }, win: RecorderWindow = new RecorderWindow((m: any) => {
    if (m.ev === 'ready') { t0.at = now(); win.send({ cmd: 'start', dir, stamp: 'x', t0: t0.at, fps: 1, cursor: false, system: true, mic: '', aec: false, noise: false }); setTimeout(() => win.send({ cmd: 'stop' }), 7500); }
    if (m.ev === 'pegel') { process.send!({ t0: t0.at, ...m }); setTimeout(() => app.exit(0), 200); }
  }, (why) => { process.send!({ gone: why }); app.exit(1); }, dir);
});
