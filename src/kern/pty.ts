import { randomUUID } from 'node:crypto';
import type { FromHost, ToHost } from './terminal-host';
import type { HostProcess } from './umgebung';
import { cleanEnv } from '../shared/env';
import { ITSELF } from '../shared/terminal';
import { system } from './system';
import { TitleScanner, splitTitle } from '../shared/title';
import { t as text } from '../shared/i18n';

export interface Term {
  id: string;
  kind: 'claude' | 'shell';
  /** 0, solange Windows den Prozess noch anlegt */
  pid: number;
  projectId: string;
  sessionId: string;
  cwd: string;
  icon: string;
  name: string;
  startedAt: number;
  lastInput: number;
  lastOutput: number;
  /** Es steht noch nicht abgeschickter Text im Eingabefeld. */
  draft: boolean;
  /** In diesem Fenster zu sehen */
  visible: boolean;
  /** Gegenstellen, die gerade zusehen */
  watchers: string[];
  exited: boolean;
  /** Ab wann es vergessen werden darf, siehe tidy() */
  keepUntil?: number;
  cols: number;
  rows: number;
  /** Wer die Größe bestimmt: '' = dieses Fenster, sonst die Kennung der Gegenstelle */
  owner: string;
}
interface Internal extends Term { host: HostProcess; buffer: string[]; bufferLen: number; scanner: TitleScanner; /** Größe, die jeder Betrachter gern hätte */ sizes: Map<string, [number, number]>; /** Es hat schon jemand hingesehen, der antworten kann */ looked: boolean; /** Wer es gerade sieht */ seenBy: Set<string>; /** Erfüllt sich, wenn der Prozess wirklich weg ist; `exited` gilt schon ab dem Wunsch, ihn zu beenden */ done: Promise<void> }

const MAX_BUFFER = 2_000_000;
/** Länger wartet beim Start kein Programm auf die Antworten seines Terminals */
const STARTING = 10_000;

export interface PtyEvents {
  data(id: string, data: string): void;
  exit(term: Term, code: number): void;
  change(term: Term): void;
  /** Größe oder Bestimmer haben gewechselt */
  size(term: Term): void;
  /** Gleich geht eine Eingabe hinein, die ein Mensch gemacht hat */
  typed(term: Term, viewer: string): void;
}

export class PtyManager {
  private terms = new Map<string, Internal>();
  private spare?: HostProcess;
  /** Alles beendet: Ein neuer Vorrat hielte den Prozess am Leben */
  private over = false;
  /** Prozesse, die gerade beendet werden: für die Oberfläche schon weg, ihre Sitzungsdatei steht aber noch kurz da */
  readonly closing = new Set<number>();
  /** extra: kommt nach dem Aussieben dazu, siehe Umgebung.terminalEnv */
  constructor(private newHost: () => HostProcess, private ev: PtyEvents, private extra: Readonly<Record<string, string>> = {}) {}

  /** Hält einen fertigen Terminalprozess bereit, damit der nächste Start nicht auf Windows wartet. */
  warm(): void {
    if (this.spare || this.over) return;
    const h = this.spare = this.newHost();
    h.once('exit', () => { if (this.spare === h) this.spare = undefined; });
  }

  list(): Term[] { return [...this.terms.values()]; }
  get(id: string): Term | undefined { return this.terms.get(id); }
  bySession(sessionId: string): Term | undefined { return this.list().find((t) => t.kind === 'claude' && t.sessionId === sessionId && !t.exited); }
  byPid(pid: number): Term | undefined { return this.list().find((t) => t.pid && t.pid === pid && !t.exited); }

  spawn(o: { kind: 'claude' | 'shell'; file: string; args: string[]; cwd: string; projectId: string; sessionId: string; cols: number; rows: number; name?: string }): Term {
    if (this.over) throw new Error('Werkbank wird beendet'); // wer noch auf die Umgebung wartete, startet nichts mehr, das niemand beendet
    this.warm();
    const host = this.spare ?? this.newHost(), now = Date.now();
    this.spare = undefined;
    const t: Internal = {
      id: randomUUID(), kind: o.kind, pid: 0, projectId: o.projectId, sessionId: o.sessionId, cwd: o.cwd, icon: '', name: o.name ?? '', startedAt: now,
      lastInput: now, lastOutput: now, draft: false, visible: true, watchers: [], exited: false, cols: Math.max(20, o.cols), rows: Math.max(5, o.rows), owner: '', sizes: new Map([['', [o.cols, o.rows]]]), looked: false, seenBy: new Set(['']), host, buffer: [], bufferLen: 0, scanner: new TitleScanner(), done: Promise.resolve(),
    };
    let finish = () => {};
    t.done = new Promise((r) => { finish = r; });
    this.terms.set(t.id, t);
    const gone = (code: number) => { this.closing.delete(t.pid); finish(); if (!t.exited) this.end(t, code); };
    host.on('message', (m: FromHost) => {
      if (m.ev === 'started') { t.pid = m.pid; t.startedAt = Date.now(); if (t.exited) this.closing.add(t.pid); else this.ev.change(t); setTimeout(() => this.warm(), 1500); }
      else if (m.ev === 'data') { if (!t.exited) this.take(t, m.data); }
      else if (m.ev === 'failed') { this.take(t, `\x1b[31m${text('main.termFailed', { file: o.file, why: m.message })}\x1b[0m\r\n`); gone(1); }
      else gone(m.code);
    });
    host.once('exit', () => gone(1));
    this.tell(t, { op: 'spawn', file: o.file, args: o.args, cwd: o.cwd, env: { ...cleanEnv(process.env, system().env()), ...this.extra }, cols: o.cols, rows: o.rows });
    return t;
  }
  private tell(t: Internal, m: ToHost): void { t.host.postMessage(m); }

  private take(t: Internal, d: string): void {
    t.lastOutput = Date.now();
    t.buffer.push(d); t.bufferLen += d.length;
    while (t.bufferLen > MAX_BUFFER && t.buffer.length > 1) t.bufferLen -= t.buffer.shift()!.length;
    this.ev.data(t.id, d);
    const title = t.scanner.push(d);
    if (title === null) return;
    const { icon, name } = splitTitle(title);
    if (icon !== t.icon || name !== t.name) { t.icon = icon; if (name) t.name = name; this.ev.change(t); }
  }

  /** Leerer Text heißt: Jemand hat hineingeklickt und möchte nur die Größe bestimmen */
  write(id: string, data: string, viewer = ''): void {
    const t = this.terms.get(id);
    if (!t || t.exited) return;
    // Fokus- und Mausmeldungen des Terminals zählen nicht als Eingabe des Menschen
    if (!/^\x1b\[(I|O|<|M|\?|\d+;\d+R)/.test(data)) {
      t.lastInput = Date.now();
      if (t.owner !== viewer) this.own(t, viewer);
      if (!data) return;
      if (/[\r\x03\x15]/.test(data) && !data.startsWith('\x1b')) t.draft = false;
      else if (/[^\x00-\x1f\x7f]/.test(data.replace(/\x1b\[[0-9;?]*[A-Za-z~]/g, ''))) t.draft = true;
    }
    if (!ITSELF.test(data)) this.ev.typed(t, viewer);
    this.tell(t, { op: 'write', data });
  }

  /** Es gilt die Größe dessen, der zuletzt getippt oder hineingeklickt hat, solange er hinsieht. Alle anderen Wünsche werden nur gemerkt. */
  resize(id: string, cols: number, rows: number, viewer = ''): void {
    const t = this.terms.get(id);
    if (!t || t.exited || cols < 2 || rows < 2) return;
    t.sizes.set(viewer, [cols, rows]);
    // Jeder Wunsch bekommt eine Antwort: Wer neu dazukommt, muss erfahren, dass eine andere Größe gilt
    if (t.owner === viewer || !t.seenBy.has(t.owner)) this.own(t, viewer, true); else this.ev.size(t);
  }
  private own(t: Internal, viewer: string, answer = false): void {
    const s = t.sizes.get(viewer), was = t.owner;
    t.owner = viewer;
    const same = !s || (s[0] === t.cols && s[1] === t.rows);
    if (!same) { [t.cols, t.rows] = s; this.tell(t, { op: 'resize', cols: t.cols, rows: t.rows }); }
    if (answer || !same || was !== viewer) this.ev.size(t);
  }
  /** Ein Terminal, das eine Gegenstelle eben selbst geöffnet hat, gehört in seiner Größe ihr */
  claim(id: string, viewer: string, cols: number, rows: number): void {
    const t = this.terms.get(id);
    if (t) { t.seenBy.clear(); this.see(t, viewer, true); t.sizes.set(viewer, [cols, rows]); this.own(t, viewer); }
  }

  setVisible(id: string, visible: boolean, viewer = ''): void {
    const t = this.terms.get(id);
    if (t) this.see(t, viewer, visible);
  }
  private see(t: Internal, viewer: string, on: boolean): void {
    if (on) { t.seenBy.add(viewer); t.lastInput = Math.max(t.lastInput, Date.now()); } else t.seenBy.delete(viewer);
    t.visible = t.seenBy.has(''); t.watchers = [...t.seenBy].filter(Boolean);
    // Wer die Größe bestimmt hat, sieht nicht mehr hin: weiter an jemanden, der es tut
    const next = !on && t.owner === viewer && !t.exited ? [...t.seenBy].find((v) => t.sizes.has(v)) : undefined;
    if (next !== undefined) this.own(t, next);
  }
  viewerGone(viewer: string): void { for (const t of this.terms.values()) { this.see(t, viewer, false); t.sizes.delete(viewer); } }

  replay(id: string): string { return this.terms.get(id)?.buffer.join('') ?? ''; }
  /**
   * Beim Start fragen ConPTY, Shell und Claude nach Kennung und Cursor und warten darauf. Antworten kann nur ein Terminal, das jemand sieht: das erste, wenn es gleich kommt.
   * Für alle anderen ist das Bisherige Verlauf.
   */
  firstLook(id: string): boolean {
    const t = this.terms.get(id), first = !!t && !t.looked && Date.now() - t.startedAt < STARTING;
    if (t) t.looked = true;
    return first;
  }

  kill(id: string): void {
    const t = this.terms.get(id);
    if (!t) return;
    if (t.exited) { t.keepUntil = 0; this.tidy(); return; } // die Meldung ist gelesen
    this.tell(t, { op: 'kill' });
    if (t.pid) this.closing.add(t.pid);
    this.end(t, 0);
  }
  private end(t: Internal, code: number): void {
    t.exited = true; t.keepUntil = Date.now() + (code === 0 || t.kind === 'claude' ? 60_000 : 3_600_000); // bei einem Fehler will noch jemand lesen, warum
    this.ev.exit(t, code);
  }
  /** Vergisst beendete Terminals, jedes hält bis zu 2 MB. Eine Shell aber nicht, solange jemand hinsieht */
  tidy(now = Date.now()): void {
    for (const t of this.terms.values()) if (t.exited && now >= t.keepUntil! && (t.kind === 'claude' || !t.seenBy.size)) this.terms.delete(t.id);
  }
  /** Wartet, bis ein früherer Prozess dieser Sitzung wirklich weg ist: Zwei Claude auf demselben Verlauf gehen nicht. */
  async settled(sessionId: string): Promise<void> { await Promise.all([...this.terms.values()].filter((t) => t.sessionId === sessionId).map((t) => t.done)); }
  /** Beendet alles und wartet kurz darauf, damit nichts verwaist weiterläuft. */
  async killAll(ms = 6000): Promise<void> {
    this.over = true;
    for (const t of this.terms.values()) this.kill(t.id);
    let late: NodeJS.Timeout | undefined;
    await Promise.race([Promise.all([...this.terms.values()].map((t) => t.done)), new Promise((r) => { late = setTimeout(r, ms); })]);
    clearTimeout(late);
    this.spare?.kill();
  }
}
