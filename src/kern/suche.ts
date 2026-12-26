/** Der Thread, der in Claudes Antworten sucht (antworten.ts), von außen: Fragen hinein, Treffer heraus */
import { Worker } from 'node:worker_threads';
import type { AnswerHit } from '../shared/types';
import type { FromAnswers, ToAnswers, Transcript } from './antworten';

export class Searching {
  /** Wie viel der Verläufe schon zu finden ist, 0 bis 1 */
  ready = 1;
  private thread?: Worker;
  private n = 0;
  private open = new Map<number, (hits: AnswerHit[]) => void>();
  private latest = new Map<string, number>();
  constructor(private changed: () => void) {}

  start(file: string, dir: string): void {
    this.thread = new Worker(file, { workerData: { answersDir: dir } });
    this.thread.on('message', (m: FromAnswers) => {
      if (m.type === 'hits') this.settle(m.n, m.hits);
      else if (m.type === 'progress' && m.done !== this.ready) { this.ready = m.done; this.changed(); }
    });
    // Ohne ihn fehlen nur die Treffer in Antworten. Beim nächsten Start versucht er es wieder
    this.thread.on('error', (e) => { console.error('Such-Thread:', e); this.thread = undefined; for (const f of this.open.values()) f([]); this.open.clear(); });
  }
  private settle(n: number, hits: AnswerHit[]): void { this.open.get(n)?.(hits); this.open.delete(n); }
  private post(m: ToAnswers): void { this.thread?.postMessage(m); }
  files(files: Transcript[]): void { if (files.length) this.post({ type: 'files', files }); }
  /** who = wer fragt, '' = die eigene Oberfläche. Seine nächste Frage bricht diese ab, und sie endet leer */
  ask(who: string, q: string, allow: string[]): Promise<AnswerHit[]> {
    if (!this.thread) return Promise.resolve([]);
    const n = ++this.n;
    this.settle(this.latest.get(who) ?? 0, []); this.latest.set(who, n);
    return new Promise((ok) => { this.open.set(n, ok); this.post({ type: 'ask', n, who, q, allow }); });
  }
  async stop(): Promise<void> {
    const w = this.thread;
    if (!w) return;
    this.thread = undefined;
    for (const f of this.open.values()) f([]);
    await new Promise<void>((ok) => {
      const late = setTimeout(ok, 3000), done = (): void => { clearTimeout(late); ok(); };
      w.on('message', (m: FromAnswers) => { if (m.type === 'saved') done(); }); w.once('error', done); w.once('exit', done);
      w.postMessage({ type: 'end' } satisfies ToAnswers);
    });
    await w.terminate();
  }
}
