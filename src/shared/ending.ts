import type { LiveStatus, RunningApp } from './types';
import { locale, t as text } from './i18n';

export interface OpenTerm { id: string; kind: 'claude' | 'shell'; name: string; project: string; draft: boolean; status?: LiveStatus }

/** Der Titel eines leeren PowerShell-Fensters ist nur sein Programmpfad, der einer leeren Shell unter Linux und macOS ihr Name oder „ich@rechner: ~“ */
const NAMELESS = /^(PowerShell|zsh|bash|fish|sh|dash|ash|ksh)$|^[^\s@]+@[^\s:]+:|[\\/]|\.exe/i;
const join = (type: 'unit' | 'conjunction', items: string[]): string => new Intl.ListFormat(locale(), { type }).format(items);

/** Was beim Schließen von Werkbank endet, eine Zeile je Terminal. Ruhende Sitzungen fehlen: Bei ihnen geht nichts verloren. */
export function endings(terms: OpenTerm[], apps: Pick<RunningApp, 'title' | 'port' | 'ptyId'>[]): { busy: number; lines: string[] } {
  let busy = 0;
  const rows: { rank: number; line: string }[] = [];
  for (const t of terms) {
    const works = t.kind === 'claude' && (!t.status || ['busy', 'shell', 'starting'].includes(t.status)), own = apps.filter((a) => a.ptyId === t.id), notes: string[] = [];
    if (works) { busy++; notes.push(text('main.endWorking')); }
    if (t.status === 'waiting') notes.push(text('main.endWaiting'));
    if (own.length) notes.push(text('main.endRuns', { apps: join('conjunction', own.map((a) => text('main.endApp', { title: a.title, port: String(a.port) }))) }));
    if (t.draft) notes.push(text('main.endDraft'));
    if (t.kind === 'shell' && !notes.length) notes.push(text('main.endOpen'));
    if (!notes.length) continue;
    const line = t.kind === 'claude' ? 'main.endSession' : NAMELESS.test(t.name) || !t.name ? 'main.endShell' : 'main.endShellNamed';
    rows.push({ rank: works ? 0 : t.kind === 'shell' ? 2 : 1, line: text(line, { name: t.name || text('main.newSession'), project: t.project, what: join('unit', notes) }) });
  }
  return { busy, lines: rows.sort((a, b) => a.rank - b.rank).map((r) => r.line) };
}
