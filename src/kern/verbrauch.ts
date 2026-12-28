/** Beantwortet Fragen nach dem Verbrauch aus den Summen des Zählers. Wer etwas nicht sehen darf, bekommt es auch in keiner Summe. */
import { Worker } from 'node:worker_threads';
import type { Tokens, Usage } from '../shared/types';
import { HOUR, MAX_EDGES } from '../shared/verbrauch';
import type { Count, FromCounter } from './zaehler';

export interface View {
  /** Projekt einer Sitzung; '' = keines; undefined = darf nicht hinaus */
  project(sessionId: string, cwd: string): string | undefined;
  name(projectId: string): string;
  /** Nur Sitzungen, die es in der Liste noch gibt */
  title(sessionId: string): string | undefined;
}
const zero = (): Tokens => [0, 0, 0, 0, 0];
const plus = (a: Tokens, b: Tokens): void => { for (let i = 0; i < 5; i++) a[i] += b[i]; };
const into = (m: Map<string, Tokens>, k: string, t: Tokens): void => { let x = m.get(k); if (!x) m.set(k, x = zero()); plus(x, t); };
const top = (m: Map<string, Tokens>): [string, Tokens][] => [...m].sort((a, b) => b[1][0] - a[1][0] || b[1][3] - a[1][3]);

/** edges aufsteigend; eine Stunde zählt zu dem Abschnitt, in dem sie beginnt */
export function summarize(counts: Readonly<Record<string, Count>>, edges: readonly number[], ready: number, v: View): Usage {
  const at = [...edges].slice(0, MAX_EDGES), bars = at.slice(1).map(zero), projects = new Map<string, Tokens>(), sessions = new Map<string, Tokens>(), models = new Map<string, Tokens>(), home = new Map<string, string>();
  let since = Infinity;
  for (const id in counts) {
    const c = counts[id], p = v.project(id, c.cwd);
    if (p === undefined) continue;
    for (const h in c.hours) {
      const t = Number(h) * HOUR;
      since = Math.min(since, t);
      if (!(t >= at[0] && t < at.at(-1)!)) continue;
      let lo = 0, hi = bars.length - 1;
      while (lo < hi) { const m = (lo + hi + 1) >> 1; if (at[m] <= t) lo = m; else hi = m - 1; }
      for (const model in c.hours[h]) { const x = c.hours[h][model]; plus(bars[lo], x); into(projects, p, x); into(sessions, id, x); into(models, model, x); home.set(id, p); }
    }
  }
  return {
    since: Number.isFinite(since) ? since : 0, ready, bars,
    projects: top(projects).map(([id, sum]) => ({ id, name: id && v.name(id), sum })),
    sessions: top(sessions).flatMap(([id, sum]) => { const title = v.title(id); return title === undefined ? [] : [{ id, projectId: home.get(id)!, title, sum }]; }).slice(0, 100),
    models: top(models).map(([model, sum]) => ({ model, sum })).slice(0, 100),
  };
}

/** Der Thread, der zählt, und was er bisher gemeldet hat */
export class Counting {
  readonly counts: Record<string, Count> = {};
  ready = 0;
  /** Dateien, die Subagents geschrieben haben, für die Funde: Sitzung → Datei → wann zuletzt */
  onWritten?: (files: Record<string, Record<string, number>>) => void;
  private thread?: Worker;

  start(file: string, root: string, dir: string): void {
    this.thread = new Worker(file, { workerData: { counterRoot: root, dir } });
    this.thread.on('message', (m: FromCounter) => { if (m.type === 'counts') Object.assign(this.counts, m.counts); else if (m.type === 'written') this.onWritten?.(m.files); else if (m.type === 'progress') this.ready = m.done; });
    this.thread.on('error', (e) => { console.error('Verbrauch-Thread:', e); this.thread = undefined; });
  }
  /** Lässt ihn seinen Stand schreiben. Dauert das zu lange, liest er beim nächsten Mal eben ein Stück noch einmal */
  async stop(): Promise<void> {
    const w = this.thread;
    if (!w) return;
    this.thread = undefined;
    await new Promise<void>((ok) => {
      const late = setTimeout(ok, 3000), done = (): void => { clearTimeout(late); ok(); };
      w.on('message', (m) => { if (m.type === 'saved') done(); }); w.once('error', done); w.once('exit', done);
      w.postMessage('end');
    });
    await w.terminate();
  }
}
