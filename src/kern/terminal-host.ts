/**
 * Ein Terminal je Prozess. Windows legt Prozesse synchron an, auf einem ausgelasteten PC dauert das viele Sekunden.
 * Im Hauptprozess stünde so lange die ganze Oberfläche; hier wartet nur dieses eine Terminal.
 */
import * as pty from 'node-pty';

export type ToHost =
  | { op: 'spawn'; file: string; args: string[]; cwd: string; env: Record<string, string>; cols: number; rows: number }
  | { op: 'write'; data: string } | { op: 'resize'; cols: number; rows: number } | { op: 'kill' };
export type FromHost = { ev: 'started'; pid: number } | { ev: 'data'; data: string } | { ev: 'exit'; code: number } | { ev: 'failed'; message: string };

/** Der Weg zum Kern: Electron gibt Hilfsprozessen einen parentPort, Node den Kanal von child_process */
const electron = (process as unknown as { parentPort?: { on(e: 'message', f: (m: { data: ToHost }) => void): void; postMessage(m: FromHost): void } }).parentPort;
const post = (m: FromHost): void => { if (electron) electron.postMessage(m); else process.send?.(m, undefined, undefined, () => {}); };
let term: pty.IPty | undefined, pending = '', timer: NodeJS.Timeout | undefined, over = false;
const flush = (): void => { clearTimeout(timer); timer = undefined; if (pending) { post({ ev: 'data', data: pending }); pending = ''; } };
const leave = (m: FromHost): void => { if (over) return; over = true; flush(); post(m); setTimeout(() => process.exit(0), 6000); }; // node-pty räumt die Prozesse der Konsole nach dem Ende noch auf

function take(m: ToHost): void {
  if (m.op === 'spawn') {
    try {
      const t = term = pty.spawn(m.file, m.args, { name: 'xterm-256color', cols: Math.max(20, m.cols), rows: Math.max(5, m.rows), cwd: m.cwd, env: m.env });
      if (process.platform === 'win32') onlyOwn(t);
      post({ ev: 'started', pid: t.pid });
      t.onData((d) => { pending += d; timer ??= setTimeout(flush, 8); });
      t.onExit(({ exitCode, signal }) => leave({ ev: 'exit', code: exitCode || (signal ? 128 + signal : 0) }));
    } catch (e) { leave({ ev: 'failed', message: (e as Error).message }); }
  } else if (!term || over) { /* nichts mehr da, was etwas annimmt */ }
  else if (m.op === 'write') term.write(m.data);
  else if (m.op === 'resize') { try { term.resize(m.cols, m.rows); } catch { /* endet gerade */ } }
  else end(term);
}
interface Agent { exitCode?: number; _getConsoleProcessList?(): Promise<number[]> }
/**
 * Beim Schließen beendet node-pty, was noch an der Konsole hängt. Kommt es zum Fragen zu spät, und das ist die Regel, nimmt es fünf Sekunden später blind die Nummer der Shell.
 * Die gehört dann vielleicht schon einem anderen Programm, auch einem eben geöffneten Terminal: Ist die Shell zu Ende, bleibt ihre Nummer in Ruhe.
 */
function onlyOwn(t: pty.IPty): void {
  const agent = (t as unknown as { _agent?: Agent })._agent, ask = agent?._getConsoleProcessList;
  if (ask) agent._getConsoleProcessList = async () => (await ask.call(agent)).filter((pid) => pid !== t.pid || agent.exitCode === undefined);
}
/** Nur solange node-pty kein Ende kennt: Danach kann Windows die Nummer schon einem fremden Prozess gegeben haben. onExit sagt es erst eine Sekunde später */
function hard(t: pty.IPty): void {
  const agent = (t as unknown as { _agent?: Agent })._agent;
  if (agent && agent.exitCode === undefined) process.kill(t.pid, 'SIGKILL');
}
function end(t: pty.IPty): void {
  try { t.kill(); } catch { /* schon weg */ }
  // Überhört das Programm das Auflegen, hilft nur Gewalt. Auch unter Windows: Wer das Schließen seiner Konsole selbst behandelt, bleibt sonst, und auf einem ausgelasteten PC überhört es selten auch eine Shell.
  // node-pty griffe dort erst nach fünf Sekunden durch, da ist der Kern schon fort und dieser Prozess mit ihm. setImmediate: Ein Ende, das schon gemeldet ist, kommt vorher an
  setTimeout(() => setImmediate(() => {
    if (!over) try { if (process.platform === 'win32') hard(t); else t.kill('SIGKILL'); } catch { /* schon weg */ }
    leave({ ev: 'exit', code: 0 });
  }), 4000);
}

if (electron) electron.on('message', ({ data }) => take(data));
else {
  process.on('message', take);
  // Strg+C im Vordergrund und das Ende eines Dienstes treffen alle Prozesse zugleich. Aufhören soll das Terminal erst, wenn der Kern es sagt …
  for (const s of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) process.on(s, () => {});
  // … oder wenn es ihn nicht mehr gibt. Electron räumt seine Hilfsprozesse in diesem Fall selbst ab
  process.on('disconnect', () => { if (!term) process.exit(0); else if (!over) end(term); });
}
