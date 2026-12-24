/** Terminalprozesse unter Node, für Programme ohne Electron. Die Desktop-App nimmt stattdessen utilityProcess. */
import { spawn } from 'node:child_process';
import type { FromHost } from './terminal-host';
import type { HostProcess } from './umgebung';

/** file = die gebündelte Fassung von src/kern/terminal-host.ts */
export function nodeHost(file: string): HostProcess {
  const p = spawn(process.execPath, [file], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], windowsHide: true });
  p.on('message', (m: FromHost) => {
    // Der Prozess räumt nach dem Ende noch ein paar Sekunden auf. Darauf muss niemand warten, der selbst fertig ist
    if (m.ev === 'exit' || m.ev === 'failed') { p.unref(); p.channel?.unref(); }
  });
  return {
    postMessage: (m) => { p.send(m, () => {}); }, // ist er schon weg, meldet es exit
    on: (_e, f) => p.on('message', f),
    once: (_e, f) => { let told = false; const over = () => { if (!told) { told = true; f(); } }; p.once('exit', over); p.once('error', over); }, // startet er gar nicht erst, gibt es kein exit
    kill: () => p.kill('SIGKILL'),
  };
}
