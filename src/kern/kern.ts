/**
 * Werkbank ohne Fenster: Zustand, Sitzungen, Terminals, Funde, Dateien und Verbindungen. Kennt weder Electron noch ein bestimmtes
 * Betriebssystem; was das Programm beisteuert, kommt als Umgebung herein. Der Vertrag steht in docs/KERN.md.
 */
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Asset, Contact, Link, LiveStatus, Meeting, PlanInput, RunningApp, Settings, ShareRule, StartScript, State, Trouble, Usage } from '../shared/types';
import type { Result, Size, TermExit, TermInfo } from '../shared/api';
import { CLAUDE_DIR, Model } from './model';
import { Limits } from './limits';
import { Counting, summarize } from './verbrauch';
import { Searching } from './suche';
import { asksTrust, choosing, readStop } from './limitstopp';
import { Planner } from './planer';
import { PtyManager, type Term } from './pty';
import { Questions } from './fragen';
import { Unsaved } from './speicher';
import { ownerOf, Store } from './store';
import { AppFinder, startScripts } from './apps';
import { listMeetings, readMeeting, unlink, writeProtocol } from './meetings';
import { agentFile } from './agenten';
import { assetFinder, readTurns, type Around } from './history';
import { copyInto, listDir, openFile, readPasted, readText, receiveInto, receiveMeeting, type FileSource } from './files';
import { system } from './system';
import type { Umgebung } from './umgebung';
import { Hub } from '../remote/hub';
import { blank } from '../remote/sync';
import { guard, scope } from '../remote/share';
import type { FileCheck, FileKind, HostFile, TermSink } from '../remote/types';
import { Refused } from '../remote/routes';
import { PeerError } from '../remote/wire';
import { peerOf } from '../shared/peer';
import { ITSELF } from '../shared/terminal';
import { basename, findProject, isTempDir, meetingId, norm, place, under } from '../shared/projects';
import { kindOf } from '../shared/mining';
import { endings } from '../shared/ending';
import { locale, msg, pickLang, setLang, t, type Msg } from '../shared/i18n';

/** Teile des Standes, die sich einzeln neu bauen lassen */
export type Part = 'sessions' | 'finds' | 'progress' | 'recorder' | 'apps' | 'settings' | 'remote' | 'limits' | 'plans' | 'troubles' | 'all';

export interface Kern {
  /**
   * Liest die Sitzungen, baut den ersten Stand und startet Wächter und, wenn eingeschaltet, die Verbindungen. shown läuft, sobald der Stand da ist,
   * noch vor allem anderen: Dort geht das Fenster auf. Vor start() darf man nur lesen und hub.setup() rufen.
   */
  start(shown?: () => void): void;
  /** Eigener Stand ohne Gegenstellen: Damit wird hier nachgeschlagen */
  local(): State;
  /** Dieser Rechner und alle Gegenstellen gemischt: was eine Oberfläche zeigt */
  mixed(): State;
  /** Methoden der Api, die der Kern selbst kann: Fragen mit Antwort und Mitteilungen ohne */
  readonly methods: { asks: readonly string[]; tells: readonly string[] };
  /** Aufruf der eigenen Oberfläche; geht bei Bedarf an Gegenstellen. Was ein Fenster braucht (Dialoge, Zwischenablage), kennt der Kern nicht und wirft */
  call(method: string, args: readonly unknown[]): unknown;
  /** Eigene Datei zu einer wb-Adresse. Die von Gegenstellen holt hub.fileOf */
  file(kind: FileKind, id: string, rel?: string): Promise<HostFile | undefined>;
  /** Voller Pfad im Ordner eines eigenen Projekts; '' = gehört nicht dazu */
  projectFile(projectId: string, path: string): string;
  /** Legt ein Bild aus der Zwischenablage im Projekt ab, auch auf einem anderen Rechner. Liefert den Pfad dort */
  addImage(projectId: string, png: Buffer): Promise<string>;
  /** Nimmt einen Ordner mit einer Aufnahme ins Projekt auf. '' = dort ist keine */
  linkMeeting(projectId: string, dir: string): string;
  /** Wohin der Recorder für dieses Projekt aufnimmt und wie es heißt */
  recordTo(projectId: string): { name: string; dir: string };
  readonly hub: Hub;
  readonly store: Store;
  readonly model: Model;
  readonly ptys: PtyManager;
  /** Zeitpläne und Weitermachen nach dem Limit. Läuft von selbst; der Test ruft tick() */
  readonly planner: Planner;
  refresh(part: Part): void;
  /** Der Mensch wendet sich dem Fenster wieder zu: Was darin gerade offen ist, gilt als gesehen */
  attend(): void;
  /** Agents, die gerade arbeiten */
  working(): Term[];
  /** Was mit dem Beenden endet, eine lesbare Zeile je Terminal; Ruhendes fehlt. busy = so viele Agents arbeiten */
  ending(): Promise<{ busy: number; lines: string[] }>;
  /** Was mit den gespeicherten Dateien nicht stimmt. Dasselbe steht als troubles im Stand; Neues geht außerdem an toast */
  troubles(): Trouble[];
  /** Der Rechner ist aus dem Ruhezustand zurück */
  wakeUp(): void;
  /** Beendet Terminals und Verbindungen und schreibt alles auf die Platte. Danach hält nichts mehr den Prozess am Leben */
  stop(): Promise<void>;
}

type Methods = Record<string, (...a: any[]) => unknown>;

const splitArgs = (s: string): string[] => [...s.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);
const safeDir = (d: string): string[] => { try { return fs.readdirSync(d); } catch { return []; } };
const isDir = (d: string): boolean => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const p2 = (n: number) => String(n).padStart(2, '0');
const pasteName = (): string => { const d = new Date(); return t('main.pastedFile', { stamp: `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}.${p2(d.getMinutes())}.${p2(d.getSeconds())}` }); };
const listen = <T>(set: Set<T>, f: T) => { set.add(f); return () => { set.delete(f); }; };

export function createKern(u: Umgebung): Kern {
  const store = new Store(u);
  const toast = (kind: 'info' | 'error', text: Msg) => u.on.toast?.(kind, text);
  let viewingSession = '';

  /* ---------------------------------------------------------------- Zustand */

  const ptys = new PtyManager(() => u.terminalHost(), {
    data: (id, d) => { asked.output(id); u.on.termData?.(id, d); for (const s of sinks.get(id)?.keys() ?? []) s.data(d); },
    exit: (x, code) => {
      const e: TermExit = { ptyId: x.id, sessionId: x.sessionId, code, early: Date.now() - x.startedAt < 8000 && code !== 0 };
      u.on.termExit?.(e); for (const f of tell.exit) f(e);
      for (const s of sinks.get(x.id)?.keys() ?? []) s.end(code);
      sinks.delete(x.id); asked.forget(x.id);
      model.refreshLive();
    },
    change: (x) => { termInfo(x); if (x.kind === 'claude') refresh('sessions'); },
    size: (x) => { sizeHere(x); for (const s of sinks.get(x.id)?.keys() ?? []) s.size(x.cols, x.rows); },
    typed: (x, viewer) => { if (x.kind === 'claude') asked.typed(x.id, viewer); },
  }, u.terminalEnv);
  /** Gegenstellen, die einem Terminal zusehen */
  const sinks = new Map<string, Map<TermSink, string>>();
  const asked = new Questions({
    asking: (id) => { const x = ptys.get(id); return x?.kind === 'claude' && !x.exited ? model.asking(x) : undefined; },
    tell: (id) => { for (const [s, viewer] of sinks.get(id) ?? []) s.asks?.(asked.mark(id, viewer)); },
  });
  /** Was die Gegenstellen außer dem Stand mitbekommen */
  const tell = { state: new Set<() => void>(), info: new Set<(x: TermInfo) => void>(), exit: new Set<(e: TermExit) => void>() };
  const info = (x: Term): TermInfo => ({ id: x.id, kind: x.kind, sessionId: x.sessionId, projectId: x.sessionId ? model.projectOf(x.cwd, x.sessionId) : x.projectId, name: x.name, icon: x.icon, exited: x.exited });
  const termInfo = (x: Term): void => { const i = info(x); u.on.termInfo?.(i); for (const f of tell.info) f(i); };
  const sizeHere = (x: Term): void => u.on.termSize?.({ ptyId: x.id, cols: x.cols, rows: x.rows, mine: !x.owner, by: peerName(x.owner) });
  const peerName = (id: string): string => (id && hub.state().peers.find((p) => p.id === id)?.name) || '';

  const model = new Model(store, ptys, (what) => { if (what === 'sessions') for (const id of sinks.keys()) asked.look(id); refresh(what); }, (id) => (id === viewingSession && u.attended()) || [...farViews.values()].includes(id));
  model.onSessionChanged = termInfo;
  const limits = new Limits(path.join(store.dir, 'cache'), CLAUDE_DIR, () => refresh('limits')), counting = new Counting(), searching = new Searching(() => refresh('progress'));
  counting.onWritten = (files) => model.addWritten(files);
  model.onMetas = (metas) => searching.files(metas.map(({ id, file, size }) => ({ id, file, size })));
  /** Sitzung, die eine Gegenstelle mit dem Recht „arbeiten“ gerade vor sich hat: Sie gilt damit als gesehen */
  const farViews = new Map<string, string>();

  /** Sprache laut Einstellung, bei „auto“ die des Systems */
  function chooseLang(): void {
    const langs = u.languages(), region = u.region();
    setLang(pickLang(store.settings.language, langs), region ? [region, ...langs] : langs);
    u.on.language?.();
  }

  let apps: RunningApp[] = [];
  let scripts: StartScript[] = [];
  /** Nur dieser Rechner. Alles, was hier etwas nachschlägt oder an Gegenstellen geht, benutzt diesen Stand */
  let current: State | undefined;
  /** Dieser Rechner und alle Gegenstellen gemischt: was die Oberfläche zeigt */
  let mixed: State | undefined;
  let foundAssets: Asset[] = [];

  const dirty = new Set<Part>();
  let timer: NodeJS.Timeout | undefined, slowTimer: NodeJS.Timeout | undefined, over = false;
  function refresh(what: Part): void {
    if (over) return;
    if (what === 'finds') { slowTimer ??= setTimeout(() => { slowTimer = undefined; dirty.add('finds'); push(); }, current ? 900 : 50); return; }
    dirty.add(what);
    timer ??= setTimeout(push, 90);
  }

  const sent = new Map<string, { ref: unknown; text: string }>();
  function push(): void {
    const t0 = performance.now();
    clearTimeout(timer); timer = undefined;
    if (!dirty.size) return;
    const parts = current ? new Set(dirty) : new Set<Part>(['all']); // der erste Stand ist immer ein ganzer
    dirty.clear();
    const patch: Partial<State> = {};
    const has = (...p: Part[]) => parts.has('all') || p.some((x) => parts.has(x));
    if (has('sessions', 'finds')) {
      Object.assign(patch, model.build()); patch.lostAt = store.db.lost?.at ?? 0;
      patch.projects = patch.projects!.map((p) => { const to = [p.root, ...p.dirs].map((d) => ways.get(d)?.to ?? '').filter(Boolean); return to.length ? { ...p, ways: to } : p; });
    }
    if (has('finds')) {
      const f = model.buildFinds();
      foundAssets = [...f.assets, ...ownAssets()].sort((a, b) => b.at - a.at);
      Object.assign(patch, { assets: foundAssets, links: f.links, sitebin: f.sitebin, contacts: store.db.contacts, meetings: allMeetings() });
    }
    if (has('progress', 'finds')) patch.indexing = slowTimer ? Math.min(model.indexing, 0.99) : model.indexing; // fertig erst, wenn auch die Funde da sind
    if (has('progress')) patch.answersReady = Math.floor(searching.ready * 100) / 100;
    if (has('recorder')) patch.recorder = u.recorder?.state ?? blank().recorder;
    if (has('apps')) { patch.apps = apps; patch.scripts = scripts; }
    if (has('settings')) patch.settings = store.settings;
    if (has('troubles')) patch.troubles = troubles();
    if (has('limits')) patch.accounts = limits.accounts();
    if (has('plans')) patch.plans = planner.list();
    current = { ...current, ...patch } as State;
    mixed = hub.mix(current);
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(mixed)) {
      const was = sent.get(k);
      if (was && was.ref === v) continue;
      const text = JSON.stringify(v);
      sent.set(k, { ref: v, text });
      if (was?.text !== text) out[k] = v;
    }
    if (Object.keys(out).length) u.on.patch?.(out);
    if (out.remote) u.on.remote?.(mixed.remote);
    if (Object.keys(patch).length) for (const f of tell.state) f();
    u.trace?.('push', `${[...parts]} ${Math.round(performance.now() - t0)} ms, ${Object.keys(out)}`);
  }
  const state = (): State => { if (!current) { dirty.add('all'); push(); } return current!; };

  const projects = () => current?.projects ?? [];

  /** Projektordner, die auf der Platte woanders liegen: aufgelöst, '' = nirgends sonst. again = wann noch einmal zu fragen ist */
  const ways = new Map<string, { to: string; again: number }>();
  let asking = false;
  /** Einer nach dem anderen und nicht im Hauptthread: Ein Netzlaufwerk, das gerade fehlt, antwortet erst nach vielen Sekunden. Ohne Gegenstellen braucht es niemand */
  async function findWays(): Promise<void> {
    if (asking || !hub.state().peers.length) return;
    asking = true;
    try {
      for (const d of new Set(projects().flatMap((p) => [p.root, ...p.dirs]))) {
        if (over || !d || (ways.get(d)?.again ?? 0) > Date.now()) continue;
        const was = ways.get(d)?.to ?? '', real = await system().where(d).catch(() => undefined), to = real === undefined ? was : place(real) === place(d) ? '' : real;
        ways.set(d, { to, again: Date.now() + 10 * 60_000 });
        if (to !== was) refresh('sessions');
      }
    } finally { asking = false; }
  }
  const projectName = (id: string) => projects().find((p) => p.id === id)?.name ?? (basename(id) || t('common.general'));

  /** Dateien, die der Mensch in Werkbank abgelegt hat. */
  function ownAssets(): Asset[] {
    const out: Asset[] = [];
    for (const { projectId, dir } of ownDirs('Assets')) {
      for (const f of safeDir(dir)) {
        const p = path.join(dir, f);
        try { const s = fs.statSync(p); if (s.isFile()) out.push({ id: 'o' + createHash('sha256').update(norm(p)).digest('base64url'), projectId, name: f, path: p, kind: kindOf(f), by: 'du', at: s.birthtimeMs || s.mtimeMs, size: s.size }); } catch { /* weg */ }
      }
    }
    return out;
  }
  function ownDirs(sub: string): { projectId: string; dir: string }[] {
    const base = path.join(store.dir, 'Projekte');
    return safeDir(base).flatMap((n) => { try { return [{ projectId: ownerOf(path.join(base, n)), dir: path.join(base, n, sub) }]; } catch { return []; } });
  }
  const dirFor = (projectId: string, sub: 'Assets' | 'Meetings'): string => {
    const hit = ownDirs(sub).find((d) => d.projectId === projectId);
    if (hit) { fs.mkdirSync(hit.dir, { recursive: true }); return hit.dir; }
    return store.projectDir(projectId, projectName(projectId), sub);
  };
  function allMeetings(): Meeting[] {
    return [
      ...ownDirs('Meetings').flatMap(({ projectId, dir }) => listMeetings(dir, projectId)),
      ...store.db.meetingLinks.map((l) => readMeeting(l.dir, l.projectId, true)).filter((m): m is Meeting => !!m),
    ].filter((m) => !u.recorder?.recording(m.dir)).sort((a, b) => b.at - a.at);
  }
  const meeting = (id: string) => current?.meetings.find((m) => m.id === id);
  const asset = (id: string) => foundAssets.find((a) => a.id === id);
  /** Ob ein Ort im Ordner eines Projekts liegt, gilt hier nach dem Pfad: Verknüpfungen darin darf man am eigenen PC folgen. Für Gegenstellen prüft share.ts auch, wohin sie führen */
  const projectFile = (projectId: string, raw: string): string => {
    const p = state().projects.find((x) => x.id === projectId), f = p && (raw ? path.isAbsolute(raw) && path.resolve(raw) : p.root);
    return f && [p.root, ...p.dirs].some((d) => under(f, path.resolve(d))) ? f : '';
  };
  /** Was ein Verlauf über seine Sitzung wissen muss: ob sie läuft und welche Assets es zu ihr gibt */
  const around = (id: string): Around => {
    const s = state().sessions.find((x) => x.id === id), m = model.metas.get(id), projectId = s?.projectId ?? (m ? model.projectOf(m.cwd, id) : '');
    return { live: s?.live && { since: s.live.startedAt, busy: s.live.status === 'busy' }, assets: assetFinder(foundAssets.filter((a) => a.projectId === projectId), id), pasted: (off, n) => { const k = `p${id}-${off}-${n}`; return model.pasted.has(k) ? k : undefined; } };
  };

  /* ---------------------------------------------------------------- Verbrauch */

  /** rule = für eine Gegenstelle: Gezählt wird nur, was sie auch sieht. Ein ausgeblendetes Projekt fehlt, ohne dass es jemand merkt */
  function usage(edges: number[], rule?: ShareRule): Usage {
    const all = state(), seen = rule ? scope(all, rule) : all, names = new Map(seen.projects.map((p) => [p.id, p.name])), closed = new Set(rule ? all.projects.filter((p) => !names.has(p.id)).map((p) => p.id) : []);
    const titles = new Map(seen.sessions.map((s) => [s.id, s.title])), limited = !!rule && rule.projects !== 'alle';
    return summarize(counting.counts, edges, counting.ready, {
      project: (id, cwd) => {
        const at = model.metas.get(id)?.cwd ?? cwd, p = at && !isTempDir(at) ? model.projectOf(at, id) : '';
        // Ohne Verläufe steht ein Projekt nicht mehr im Stand. Ausgeblendet bleibt es trotzdem
        return names.has(p) ? p : limited || closed.has(p) || (rule && store.db.projects[p]?.hidden) ? undefined : '';
      },
      name: (id) => names.get(id) ?? '', title: (id) => titles.get(id),
    });
  }

  /* ---------------------------------------------------------------- Sitzungen */

  const longPrompts = new Map<string, string>();

  function startClaude(o: { args: string[]; prompt?: string; cwd: string; projectId: string; sessionId: string; name?: string } & Size): Result<{ ptyId: string }> {
    if (!isDir(o.cwd)) return { ok: false, error: msg('main.folderGone', { dir: o.cwd }) };
    if (path.isAbsolute(store.settings.claudePath) && !fs.existsSync(store.settings.claudePath)) return { ok: false, error: msg('main.claudeMissing', { file: store.settings.claudePath }) };
    const given = splitArgs(store.settings.claudeArgs), args = [...o.args, ...given, ...limits.hook(o.cwd, given)];
    const long = (o.prompt?.length ?? 0) > 6000;
    if (o.prompt && !long) args.push(...(o.prompt.startsWith('-') ? ['--'] : []), o.prompt);
    try {
      const x = ptys.spawn({ kind: 'claude', file: store.settings.claudePath, args, cwd: o.cwd, projectId: o.projectId, sessionId: o.sessionId, cols: o.cols, rows: o.rows, name: o.name });
      if (o.prompt && long) longPrompts.set(x.id, o.prompt);
      refresh('sessions');
      return { ok: true, ptyId: x.id };
    } catch (e: any) { return { ok: false, error: msg('main.claudeFailed', { file: store.settings.claudePath, why: e.message }) }; }
  }

  const wait = (ms: number) => new Promise<void>((r) => { setTimeout(r, ms); }), PASTED = 300, /** So lange nach dem Einfügen gilt das Enter noch; danach stand der PC still, vielleicht im Schlaf */ STALE = 10_000, /** So lange darf Claude zum Starten brauchen */ STARTUP = 20_000;
  /**
   * Schickt Claude einen Auftrag: einfügen, kurz warten, Enter. Ist eine Freigabe offen, bestätigte das Enter „1. Ja“, und niemand hätte zugestimmt. Darum die Frage vor dem Einfügen und noch
   * einmal unmittelbar vor dem Enter. Wirft es, ist nichts geschrieben; danach heißt alles, was schiefgeht, 'pasted'. may wirft, wenn der Absender nicht mehr darf.
   */
  function submit(id: string, text: string, viewer = '', may = (): void => {}): Promise<'sent' | 'pasted'> {
    // Je Terminal nacheinander: Zwei Aufträge zugleich ständen sonst zusammen im Eingabefeld
    const turn = (turns.get(id) ?? Promise.resolve()).then(() => put(id, text, viewer, may)), done = turn.then(() => {}, () => {}).then(() => { if (turns.get(id) === done) turns.delete(id); });
    turns.set(id, done);
    return turn;
  }
  const turns = new Map<string, Promise<void>>();
  async function put(id: string, text: string, viewer: string, may: () => void): Promise<'sent' | 'pasted'> {
    const x = ptys.get(id);
    if (!x || x.kind !== 'claude') throw new Refused('fremd'); // in einer Shell gibt es keine Freigabe, nach der zu sehen wäre; dort bleibt es beim Tippen
    // Ohne Angabe startet Claude noch und fragt vielleicht, ob es dem Ordner trauen darf; auch das bestätigte ein Enter. Wird sie gerade geschrieben, steht sie gleich da
    const free = async (): Promise<boolean> => { for (let i = 0; ; i++) { const s = model.statusNow(x); if (s || i === 5) return ['idle', 'busy', 'shell'].includes(s ?? ''); await wait(20); } };
    const ready = await free();
    if (x.exited) throw new Refused('fremd');
    if (!ready) throw new PeerError(msg('remote.errAsks'));
    may();
    const plain = text.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, ''), at = Date.now(); // ein ESC beendete das Einfügen, und der Rest wäre getippt
    if (plain) { ptys.write(id, `\x1b[200~${plain}\x1b[201~`, viewer); await wait(PASTED); }
    if (plain && (!(await free()) || Date.now() - at > STALE)) return 'pasted';
    try { may(); } catch { return 'pasted'; }
    if (x.exited) return 'pasted';
    ptys.write(id, '\r', viewer);
    return 'sent';
  }

  /** may wie bei submit: Bis alles bereit ist, vergehen manchmal Sekunden */
  async function openSession(o: { sessionId: string; prompt?: string } & Size, viewer = '', may = (): void => {}): Promise<Result<{ ptyId: string; pasted?: true }>> {
    await system().ready;
    if (!ptys.bySession(o.sessionId)) await ptys.settled(o.sessionId);
    const open = ptys.bySession(o.sessionId);
    if (open) return o.prompt ? handOver(open, o.prompt, o, viewer, may) : { ok: true, ptyId: open.id };
    const live = model.liveInfo(o.sessionId);
    if (live) return { ok: false, error: msg('main.sessionElsewhere') };
    const s = current?.sessions.find((x) => x.id === o.sessionId);
    if (!s) return { ok: false, error: msg('main.sessionGone') };
    const cwd = model.metas.get(s.id)?.cwd ?? s.cwd;
    model.seen(s.id);
    may();
    return startClaude({ args: ['--resume', s.id], prompt: o.prompt, cwd, projectId: s.projectId, sessionId: s.id, cols: o.cols, rows: o.rows });
  }
  async function newSession(o: { projectId: string; cwd: string; prompt?: string } & Size): Promise<Result<{ ptyId: string; sessionId: string }>> {
    await system().ready;
    const sessionId = randomUUID();
    if (model.projectOf(o.cwd) !== o.projectId) { store.db.sessionProject[sessionId] = o.projectId; store.save(); }
    const r = startClaude({ args: ['--session-id', sessionId], prompt: o.prompt, cwd: o.cwd, projectId: o.projectId, sessionId, cols: o.cols, rows: o.rows });
    return r.ok ? { ...r, sessionId } : r;
  }
  /**
   * Eine Nachricht an eine Sitzung, die schon läuft: Ein anderes Gerät hat sie eben geweckt, oder die Anzeige war einen Augenblick alt. Sie geht hinaus wie jeder Auftrag. Ein Fehler heißt,
   * niemand hat sie bekommen, und der Entwurf bleibt. Steht sie schon im Eingabefeld (pasted), ist es keiner, sonst schickte sie jemand ein zweites Mal.
   */
  async function handOver(x: Term, prompt: string, o: { sessionId: string; prompt?: string } & Size, viewer: string, may: () => void): Promise<Result<{ ptyId: string; pasted?: true }>> {
    // Startet sie gerade erst, wartet die Nachricht, und zuerst kommt dran, womit sie gestartet wurde. Danach heißt keine Angabe, dass dort eine Frage offen ist
    while (!x.exited && Date.now() < x.startedAt + STARTUP && (longPrompts.has(x.id) || !model.statusNow(x))) await wait(100);
    try {
      const r = await submit(x.id, prompt, viewer, may);
      return { ok: true, ptyId: x.id, ...(r === 'pasted' ? { pasted: true as const } : {}) };
    } catch (e) {
      if (x.exited) return openSession(o, viewer, may); // eben zu Ende gegangen: neu starten, geschrieben ist nichts
      if (e instanceof PeerError) return { ok: false, error: e.msg };
      throw e;
    }
  }

  /** Sehr lange Prompts passen nicht in die Befehlszeile: einfügen, sobald die Sitzung bereit ist. */
  function sendLong(): void {
    for (const [id, prompt] of longPrompts) {
      const x = ptys.get(id);
      if (!x || x.exited) { longPrompts.delete(id); continue; }
      if (model.liveInfo(x.sessionId)?.status !== 'idle') continue;
      longPrompts.delete(id);
      // Ging gerade eine Frage auf, kommt er dran, sobald sie beantwortet ist
      submit(id, prompt).then((r) => { if (r === 'pasted') toast('info', msg('remote.errPasted')); }, () => longPrompts.set(id, prompt));
    }
  }

  async function parkIdle(): Promise<void> {
    const min = store.settings.parkAfterMinutes;
    if (!min) return;
    const now = Date.now(), quiet = min * 60_000;
    const names: string[] = [], ready: Term[] = [];
    for (const x of ptys.list()) {
      if (x.kind !== 'claude' || x.exited || x.draft || x.watchers.some(works) || store.db.keep[x.sessionId]) continue;
      if (x.visible && u.visible()) continue;
      const l = model.liveInfo(x.sessionId);
      if (l?.status !== 'idle') continue;
      // Bewegt sich im Terminal noch etwas, läuft im Hintergrund noch Arbeit
      if (now - Math.max(x.lastInput, l.statusUpdatedAt ?? 0) < quiet || now - x.lastOutput < Math.min(quiet, 300_000)) continue;
      ready.push(x);
    }
    if (!ready.length) return;
    await scanApps(true);
    for (const x of ready) {
      // Ein Webserver, den die Sitzung gestartet hat, würde mit ihr enden
      if (x.exited || x.visible && u.visible() || model.liveInfo(x.sessionId)?.status !== 'idle' || apps.some((a) => a.sessionId === x.sessionId)) continue;
      names.push(x.name);
      model.keepAttention(x.sessionId);
      ptys.kill(x.id);
    }
    if (names.length) toast('info', names.length > 1 ? msg('main.parkedManyToast', { n: names.length }) : names[0] ? msg('main.parkedToast', { name: names[0] }) : msg('main.parkedUnnamedToast'));
  }

  const working = () => ptys.list().filter((x) => x.kind === 'claude' && !x.exited && ['busy', 'shell', undefined].includes(model.liveInfo(x.sessionId)?.status));

  async function ending(): Promise<{ busy: number; lines: string[] }> {
    const open = ptys.list().filter((x) => !x.exited);
    // Kurz nachsehen, ob ein Terminal inzwischen einen Webserver betreibt; länger als eine gute Sekunde wartet niemand gern
    if (open.length) await Promise.race([scanApps(true), new Promise((r) => setTimeout(r, 1200))]);
    return endings(open.map((x) => ({ id: x.id, kind: x.kind, draft: x.draft, project: projectName(x.projectId), status: x.kind === 'claude' ? model.liveInfo(x.sessionId)?.status as LiveStatus | undefined : undefined,
      name: (x.kind === 'claude' && current?.sessions.find((s) => s.id === x.sessionId)?.title) || x.name })), apps);
  }

  /* ---------------------------------------------------------------- Zeitpläne und Weitermachen nach dem Limit */

  /** Eine Sitzung, die niemand vor sich hat. Wer sie öffnet, gibt ihr seine Größe */
  const UNSEEN: Size = { cols: 120, rows: 30 };
  const planner = new Planner({
    now: Date.now, random: Math.random, db: store.db, save: () => store.save(), changed: (what) => refresh(what), toast,
    look: (id) => {
      const x = ptys.bySession(id), l = model.liveInfo(id);
      if (store.db.hiddenSessions[id] || (!x && !l && !model.fileOf(id))) return undefined;
      const raw = x ? ptys.replay(x.id) : '';
      return { where: x ? 'hier' : l ? 'extern' : 'zu', status: x ? model.statusNow(x) ?? (l?.pid === x.pid ? l.status : undefined) : l?.status, draft: !!x?.draft, choosing: choosing(raw), trust: asksTrust(raw), lastInput: x?.lastInput ?? 0 };
    },
    stop: (id) => { const f = model.fileOf(id); return f ? readStop(f) : null; },
    blocked: () => Math.max(0, ...(limits.accounts().find((a) => a.on.includes(''))?.limits ?? []).filter((x) => x.used >= 100).map((x) => x.resets)),
    goOn: async (id) => {
      const r = await openSession({ sessionId: id, prompt: t('plan.goOn'), ...UNSEEN });
      if (!r.ok && !ptys.bySession(id)) toast('error', r.error); // sonst fragt dort Claude etwas, und das meldet die Sitzung
      return r.ok && !r.pasted;
    },
    start: (p) => newSession({ projectId: p.projectId, cwd: projects().find((x) => x.id === p.projectId)?.root ?? p.root, prompt: p.prompt, ...UNSEEN }),
    needsYou: (id) => model.needsYou(id),
    project: (id) => { const p = projects().find((x) => x.id === id); return p && { root: p.root, hidden: p.hidden }; },
  });
  model.again = (id) => planner.again(id);

  /* ---------------------------------------------------------------- Regelmäßiges */

  const finder = new AppFinder();
  let scanning = false;
  async function scanApps(always = false): Promise<void> {
    if (scanning || (u.resting() && !always && !shared())) return;
    scanning = true;
    try {
      const list = projects().map((p) => ({ id: p.id, root: p.root, dirs: p.dirs })).filter((p) => p.root.length > 3 && norm(p.root) !== norm(os.homedir()) && !store.settings.roots.some((r) => norm(r) === norm(p.root)));
      apps = await finder.find({
        projectByPath: (f) => findProject(f, list),
        owner: (pid) => {
          const x = ptys.byPid(pid);
          if (x) return { projectId: x.projectId, sessionId: x.kind === 'claude' ? x.sessionId : undefined, ptyId: x.id };
          for (const [id, l] of model.live) if (l.pid === pid) return { projectId: model.projectOf(l.cwd, id), sessionId: id };
          return undefined;
        },
      });
      refresh('apps');
    } catch (e) { console.error('Apps:', e); } finally { scanning = false; }
  }
  /** Sieht gerade eine Gegenstelle zu? Dann muss der Stand auch stimmen, wenn hier niemand hinschaut */
  const shared = (): boolean => hub.state().peers.some((p) => p.status === 'verbunden');
  function scanScripts(): void {
    scripts = projects().filter((p) => !p.hidden && Date.now() - p.lastActivity < 180 * 864e5).slice(0, 60).flatMap((p) => startScripts(p.id, [p.root, ...p.dirs]));
    refresh('apps');
  }
  async function scanMemory(): Promise<void> {
    if (u.resting() && !shared()) return;
    try { model.mem = await system().claudeMemory(); refresh('sessions'); } catch (e) { console.error('Speicher:', e); }
  }

  /* ---------------------------------------------------------------- Schnittstelle */

  /** Fragen mit Antwort. Gegenstellen rufen dasselbe über die HostApi auf, geprüft in src/remote. */
  const asks: Methods = {
    state: () => { if (!mixed) { dirty.add('all'); push(); } return mixed; },
    terms: () => ptys.list().map(info), submit: (id: string, text: string) => submit(id, text),
    // Wie bei Gegenstellen zuerst die Größe: In einer anderen Breite eingelesen, stünde das Bild falsch da, bis das Programm neu zeichnet
    replay: (id: string) => { const x = ptys.get(id); if (x) sizeHere(x); return ptys.replay(id); },
    firstLook: (id: string) => ptys.firstLook(id),

    // Alle drei warten zuerst: Vorher kennt ein Dienst nur ein karges PATH, und nach der Prüfung darf keine Lücke mehr kommen, sonst liefe eine Sitzung doppelt
    openSession: (o: { sessionId: string; prompt?: string } & Size) => openSession(o),
    newSession,
    /** Fehlt der Ordner, geht es hier im Benutzerordner los. Nicht für eine Gegenstelle (far): Der ist nicht freigegeben */
    openShell: async (o: { projectId: string; cwd: string; command?: string } & Size, far = false) => {
      await system().ready;
      const there = isDir(o.cwd);
      if (far && !there) return { ok: false, error: msg('main.folderGone', { dir: o.cwd }) };
      try {
        const { file, args, name } = system().shell(o.command);
        const x = ptys.spawn({ kind: 'shell', file, args, cwd: there ? o.cwd : os.homedir(), projectId: o.projectId, sessionId: '', cols: o.cols, rows: o.rows, name: o.command ?? name });
        return { ok: true, ptyId: x.id };
      } catch (e: any) { return { ok: false, error: e.message }; }
    },
    park: (ids: string[]) => { let n = 0; for (const id of ids) { const x = ptys.bySession(id); if (x) { ptys.kill(x.id); n++; } } return n; },
    /** Beendet Sitzungen in fremden Terminals. Nur auf ausdrücklichen Klick und nur, wenn sie gerade nichts tun. */
    endExternal: async (ids: string[]) => {
      const items = ids.map((id) => ({ id, l: model.liveInfo(id) })).filter((x) => x.l && !ptys.byPid(x.l.pid) && ['idle', 'waiting'].includes(x.l.status ?? 'idle'));
      // Ab jetzt zählt die Sitzung nicht mehr als laufend, auch wenn das System den Prozess erst in ein paar Sekunden los ist
      for (const x of items) ptys.closing.add(x.l!.pid);
      const done = new Set(await system().endClaude(items.map((x) => x.l!)));
      for (const x of items) ptys.closing.delete(x.l!.pid);
      for (const x of items) if (done.has(x.l!.pid)) model.gone(x.id);
      model.refreshLive(); push();
      return items.filter((x) => done.has(x.l!.pid)).map((x) => x.id);
    },
    history: async (id: string, before?: number) => { const f = model.fileOf(id); return f ? readTurns(f, before, undefined, around(id)) : { turns: [], before: 0 }; },
    agentHistory: async (id: string, agentId: string, before?: number) => {
      const session = model.fileOf(id), f = session && await agentFile(session, agentId), a = around(id);
      return f ? readTurns(f, before, 30, { session, assets: a.assets, live: a.live && { ...a.live, busy: false } }) : { turns: [], before: 0 };
    },
    search: (q: string) => model.search(q),
    searchAnswers: (q: string) => searching.ask('', q, state().sessions.map((s) => s.id)),
    usage: async (_peer: string, edges: number[]) => usage(edges),

    // Was nicht geht, steht in der Antwort; gespeichert wird nur, was gilt
    setGoOn: (id: string, on: boolean) => kept('sessions', planner.setGoOn(id, on)),
    savePlan: (p: PlanInput) => kept('plans', planner.save(p)), setPlan: (id: string, on: boolean) => kept('plans', planner.set(id, on)),

    createProject: (o: { name: string; root: string }) => { const root = system().spelling(o.root), id = norm(root); store.db.projects[id] = { ...store.db.projects[id], name: o.name || undefined, root, manual: true, hidden: false }; dirty.add('all'); push(); return store.keep(id); },
    cwds: (id: string) => model.cwdsOf(id),

    addAssets: (projectId: string, paths: string[]) => { const out = paths.filter((p) => p && fs.existsSync(p) && fs.statSync(p).isFile()).map((p) => copyInto(dirFor(projectId, 'Assets'), p)); refresh('finds'); return out; },
    // Nur den Anfang lesen: Ein großes Video als Text angefordert hielte sonst alles an
    assetText: async (id: string, check?: FileCheck) => { const a = asset(id); return a?.path ? readText(a.path, check, 1_500_000) : ''; },
    listFiles: async (projectId: string, dir: string) => { const d = projectFile(projectId, dir); return d ? listDir(d) : { dir: '', entries: [], rest: 0 }; },
    fileText: async (projectId: string, file: string, check?: FileCheck) => { const f = file && projectFile(projectId, file); if (!f) throw new Refused('ordner'); return readText(f, check, 1_500_000); },
    assetFile: (id: string) => {
      const a = asset(id), p = model.pasted.get(id);
      if (!p) return a?.path ?? '';
      const i = readPasted(p);
      if (!i || !a) return '';
      const dir = dirFor(a.projectId, 'Assets'), tail = ` ${id.slice(1, 9)}-${p.off}-${p.idx}.${i.type.split('/')[1] ?? 'png'}`;
      // Liegt das Bild schon da, heißt es vielleicht noch wie in einer anderen Sprache
      const old = safeDir(dir).find((f) => f.endsWith(tail)), file = path.join(dir, old ?? t('main.fromChat') + tail);
      if (!old) fs.writeFileSync(file, i.data);
      return file;
    },

    sitePassword: (id: string) => { const s = current?.sitebin.find((x) => x.id === id); return s ? store.decrypt(model.sitePassword(id, s.editUrl)) : ''; },

    removeMeeting: async (id: string) => {
      const m = meeting(id);
      if (!m) return false;
      if (m.linked) store.db.meetingLinks = unlink(store.db.meetingLinks, m); else await u.trash(m.dir);
      dirty.add('finds'); push();
      return store.keep(true);
    },
    meetingProtocol: (id: string) => { const m = meeting(id); return m ? writeProtocol(m) : ''; },
    meetingText: async (id: string, check?: FileCheck) => { const m = meeting(id); return m?.transcript ? readText(path.join(m.dir, m.transcript), check) : ''; },
    renameMeeting: (id: string, name: string) => {
      const m = meeting(id), clean = name.trim();
      if (!m) return { ok: false, error: msg('main.recordingGone') };
      if (!clean || /[<>:"/\\|?*\x00-\x1f]/.test(clean) || /[. ]$/.test(clean)) return { ok: false, error: msg('main.nameInvalid') };
      const dir = path.join(path.dirname(m.dir), clean), out = { ok: true, id: meetingId(dir, m.linked ? m.projectId : '') };
      try {
        if (norm(dir) !== norm(m.dir)) { if (fs.existsSync(dir)) return { ok: false, error: msg('main.nameTaken', { name: clean }) }; fs.renameSync(m.dir, dir); }
        for (const l of store.db.meetingLinks) if (norm(l.dir) === norm(m.dir)) l.dir = dir;
        const n = readMeeting(dir, m.projectId, m.linked); if (n) writeProtocol(n);
      } catch (e: any) { return { ok: false, error: msg('main.renameFailed', { why: e.message }) }; }
      dirty.add('finds'); push();
      return store.keep(out);
    },
    loadLayout: () => store.db.layout,

    remoteSetup: (p: { deviceName?: string; proxy?: string; code?: string }) => hub.setup(p),
    remoteInvite: (share: ShareRule) => hub.invite(share),
    remoteJoin: (link: string, share: ShareRule) => hub.join(link, share),
    localUrl: (projectId: string, url: string) => hub.localUrl(projectId, url),
    folders: (_target: unknown, dir: string) => system().folders(dir),
  };

  /** Was der Mensch selbst ändert, steht sofort da, auf dem Bildschirm und auf der Platte; nur Funde aus Verläufen dürfen gesammelt nachkommen. Wirft Unsaved, darum in jeder Methode als Letztes. */
  const own = (what: Part) => { dirty.add(what); setImmediate(push); store.keep(); };
  const kept = <R extends Result>(what: Part, r: R): R => { if (r.ok) own(what); return r; };
  /** Wie sich das zuletzt Entfernte zurückholen lässt, bis Werkbank beendet wird. */
  const undos = new Map<string, () => void>();
  /** Mitteilungen ohne Antwort */
  const tells: Methods = {
    write: (id: string, d: string) => { if (!d || ITSELF.test(d) || asked.here(id)) ptys.write(id, d); },
    resize: (id: string, c: number, r: number) => ptys.resize(id, c, r),
    closeTerm: (id: string) => ptys.kill(id),
    showTerm: (id: string) => {
      const tell = (text: string, left?: number) => u.on.termData?.(id, text, left, true);
      // Von drüben kommt der Inhalt als Strom. Ab jetzt gilt also schon das nächste Stück
      if (peerOf(id)) { tell(''); void hub.call('replay', [id], () => ''); return; }
      const first = ptys.firstLook(id), x = ptys.get(id); if (x) sizeHere(x); tell(ptys.replay(id), first ? undefined : 0);
    },
    viewing: (ids: string[], sessionId: string) => { look(ids); viewingSession = sessionId; if (sessionId && u.attended()) model.seen(sessionId); },
    seen: (id: string) => model.seen(id),
    setKeep: (id: string, keep: boolean) => { if (keep) store.db.keep[id] = true; else delete store.db.keep[id]; own('sessions'); },
    moveSession: (id: string, projectId: string) => { store.db.sessionProject[id] = projectId; own('finds'); },
    hideSession: (id: string) => { store.db.hiddenSessions[id] = true; undos.set(id, () => { delete store.db.hiddenSessions[id]; }); own('finds'); },
    undo: (id: string) => { undos.get(id)?.(); undos.delete(id); own('finds'); },
    removePlan: (id: string) => { const back = planner.remove(id); if (back) undos.set(id, back); own('plans'); },
    dismissLost: () => { store.db.lost = null; own('sessions'); },
    dismissTrouble: (file: Trouble['file']) => { store.db.damaged = store.db.damaged.filter((x) => x.file !== file); own('troubles'); },
    updateProject: (id: string, p: { name?: string; dirs?: string[]; hue?: number; pinned?: boolean; hidden?: boolean }) => {
      const { root, dirs: had = [] } = projects().find((x) => x.id === id) ?? {}; // Gespeicherte Ordner bleiben, wie sie sind: Einer kann seither eine Verknüpfung sein, die woandershin zeigt
      store.db.projects[id] = { ...store.db.projects[id], root: store.db.projects[id]?.root ?? root, ...p, ...(p.dirs ? { dirs: p.dirs.map((d) => (had.includes(d) ? d : system().spelling(d))) } : {}) }; own('finds');
    },
    hideAsset: (id: string) => { const a = asset(id); if (id.startsWith('o') && a) void u.trash(a.path).then(() => refresh('finds'), (e) => console.error('Papierkorb:', e)); else { store.db.assetHidden[id] = true; undos.set(id, () => { delete store.db.assetHidden[id]; }); own('finds'); } },
    saveLink: (l: Partial<Link> & { projectId: string; url: string }) => {
      const url = /^[a-z]+:\/\//i.test(l.url) ? l.url : 'https://' + l.url, id = l.projectId + ' ' + url;
      store.db.links = store.db.links.filter((x) => x.id !== l.id && x.id !== id);
      delete store.db.linkHidden[id];
      store.db.links.push({ id, projectId: l.projectId, url, title: l.title ?? '', pinned: true, manual: true, by: 'du', at: Date.now() }); own('finds');
    },
    pinLink: (id: string, pinned: boolean) => { const m = store.db.links.find((l) => l.id === id); if (m) m.pinned = pinned; else if (pinned) store.db.linkPins[id] = true; else delete store.db.linkPins[id]; own('finds'); },
    removeLink: (id: string) => { const old = store.db.links; undos.set(id, () => { const l = old.find((x) => x.id === id); if (l) store.db.links = [...store.db.links, l]; delete store.db.linkHidden[id]; }); store.db.links = store.db.links.filter((l) => l.id !== id); store.db.linkHidden[id] = true; own('finds'); },
    saveSite: (s: { id?: string; projectId: string; name: string; url: string; password?: string }) => {
      const url = /^https?:/.test(s.url) ? s.url : 'https://' + s.url;
      const id = s.id ?? `${s.projectId} ${new URL(url).hostname}`, old = store.db.sites[id], known = current?.sitebin.find((x) => x.id === id);
      store.db.sites[id] = { ...old, projectId: s.projectId, name: s.name || undefined, url, manual: old?.manual ?? !known, hidden: false, ...(s.password !== undefined ? { password: s.password ? store.encrypt(s.password) : undefined, passwordAt: Date.now() } : {}) }; own('finds');
    },
    removeSite: (id: string) => { const old = store.db.sites[id]; undos.set(id, () => { if (old) store.db.sites[id] = old; else delete store.db.sites[id]; }); store.db.sites[id] = { ...store.db.sites[id], hidden: true, password: undefined }; own('finds'); },
    saveContact: (c: Contact) => { const id = c.id || randomUUID(); store.db.contacts = [...store.db.contacts.filter((x) => x.id !== id), { ...c, id }].sort((a, b) => a.name.localeCompare(b.name, locale())); own('finds'); },
    removeContact: (id: string) => { const old = store.db.contacts.find((c) => c.id === id); undos.set(id, () => { if (old) store.db.contacts = [...store.db.contacts, old].sort((a, b) => a.name.localeCompare(b.name, locale())); }); store.db.contacts = store.db.contacts.filter((c) => c.id !== id); own('finds'); },
    saveSettings: (p: Partial<Settings>) => {
      const { dataDir: _d, region: _r, ...rest } = p;
      if ('claudeArgs' in rest) rest.claudeArgs ??= ''; // zurück zur Vorgabe
      store.db.settings = { ...store.db.settings, ...rest, ...(p.roots ? { roots: p.roots.map(system().spelling) } : {}) };
      if (p.roots) refresh('finds');
      if (p.language) { chooseLang(); dirty.add('all'); }
      own('settings');
    },
    saveLayout: (l: unknown) => { store.db.layout = l; store.save(); },
    remoteEnable: (on: boolean) => hub.enable(on),
    remoteConfirm: (same: boolean) => hub.confirm(same),
    remoteCancelPairing: () => hub.cancelPairing(),
    remoteUpdate: (id: string, p: { name?: string; color?: string; share?: ShareRule }) => hub.update(id, p),
    remoteRemove: (id: string) => hub.remove(id),
  };
  const method = (name: string) => {
    const f = Object.hasOwn(asks, name) ? asks[name] : Object.hasOwn(tells, name) ? tells[name] : undefined;
    if (!f) throw new Error(`Unbekannter Aufruf ${name}`);
    return f;
  };
  const isFar = (a: readonly unknown[]) => a.some((x) => typeof x === 'string' && !!peerOf(x));

  /* ---------------------------------------------------------------- Andere Werkbanken */

  const files: FileSource = { thumbs: u.thumbs, assetPath: (id) => asset(id)?.path || undefined, pasted: (id) => model.pasted.get(id), meetingDir: (id) => meeting(id)?.dir, projectFile, thumbDir: path.join(store.dir, 'cache', 'vorschau'), thumb: (from, size) => u.thumb(from, size) };

  /** Dieser Rechner aus Sicht der Gegenstellen. Ob sie dürfen, prüft src/remote, bevor hier etwas ankommt. */
  const hub: Hub = new Hub({
    dir: store.dir, cache: path.join(store.dir, 'cache', 'fern'), version: u.version, deviceName: os.hostname(), real: system().real, dials: u.dials,
    encrypt: (x) => store.encrypt(x), decrypt: (x) => store.decrypt(x),
    discard: (dir) => u.trash(dir),
    recording: (dir) => !!u.recorder?.recording(dir),
    on: {
      change: () => refresh('remote'), toast, recorded: (id, projectId) => u.on.recorded?.(id, projectId),
      termData: (id, d, left) => u.on.termData?.(id, d, left), termInfo: (x) => u.on.termInfo?.(x), termExit: (e) => u.on.termExit?.(e), termSize: (e) => u.on.termSize?.(e),
    },
    api: {
      state,
      onState: (f) => listen(tell.state, f), onTermInfo: (f) => listen(tell.info, f), onTermExit: (f) => listen(tell.exit, f),
      call: async (viewer, name, args) => {
        const [a, b, c] = args as any[];
        if (name === 'write') { const x = ptys.get(a); if (!x || x.exited) throw new Refused('fremd'); if (c && b && x.kind === 'claude' && !ITSELF.test(b)) asked.check(a, viewer, c); return ptys.write(a, b, viewer); } // sonst verschwände Getipptes still
        if (name === 'resize') return ptys.resize(a, b, c, viewer);
        const still = (): void => void guard(name, args, shareOf(viewer), state(), { terms: ptys.list().map(info) });
        if (name === 'submit') return submit(a, b, viewer, still);
        if (name === 'viewing') { look(a, viewer); if (b && works(viewer)) { farViews.set(viewer, b); model.seen(b); } else farViews.delete(viewer); return undefined; }
        if (name === 'usage') return usage(b, shareOf(viewer));
        if (name === 'search') return model.search(a, Infinity); // gekürzt wird erst nach dem Filtern, sonst verrieten Lücken fremde Treffer
        if (name === 'searchAnswers') return searching.ask(viewer, a, scope(state(), shareOf(viewer)).sessions.map((s) => s.id));
        // Geprüft hat src/remote schon, aber am Pfad. Dieselbe Frage noch einmal, wenn die Datei offen ist: Dazwischen kann sie zur Verknüpfung nach draußen geworden sein
        if (name === 'assetText' || name === 'meetingText') return method(name)(a, (real: (p: string) => string) => void guard(name, args, shareOf(viewer), state(), { terms: [], real }));
        if (name === 'fileText') return method(name)(a, b, (real: (p: string) => string) => void guard(name, args, shareOf(viewer), state(), { terms: [], real }));
        const out = await (async () => (name === 'openShell' ? method(name)(a, true) : name === 'openSession' ? openSession(a, viewer, still) : method(name)(...args)))()
          // Dieselbe Meldung läse drüben jemand, als wäre das eigene Laufwerk voll
          .catch((e) => { throw e instanceof Unsaved ? new PeerError(msg('remote.errNotSavedThere')) : e; }) as { ok?: boolean; ptyId?: string } | undefined;
        if (/^(openSession|newSession|openShell)$/.test(name) && out?.ok && out.ptyId) ptys.claim(out.ptyId, viewer, a.cols, a.rows);
        return out;
      },
      attach: (viewer, id, sink) => {
        const x = ptys.get(id), set = sinks.get(id) ?? new Map<TermSink, string>();
        if (!x) { sink.end(0); return () => {}; }
        sinks.set(id, set.set(sink, viewer)); sink.size(x.cols, x.rows);
        if (works(viewer) && ptys.firstLook(id)) sink.live?.(); // wer nur zusieht, kann nichts beantworten
        sink.data(ptys.replay(id)); if (x.exited) sink.end(0); else if (x.kind === 'claude') { asked.look(id); sink.asks?.(asked.mark(id, viewer)); }
        return () => { set.delete(sink); if (!set.size && sinks.get(id) === set) sinks.delete(id); };
      },
      file: (kind, id, rel, check) => openFile(files, kind, id, rel, check),
      receive: async (projectId, name, body, meet) => {
        if (!meet) { const f = await receiveInto(dirFor(projectId, 'Assets'), name, body); refresh('finds'); return f; }
        const f = await receiveMeeting(dirFor(projectId, 'Meetings'), meet, name, body);
        if (/^session\.json$/i.test(name)) { const m = readMeeting(path.dirname(f), projectId, false); if (m) writeProtocol(m); }
        refresh('finds'); return f;
      },
      folders: (dir) => system().folders(dir),
      viewerGone: (viewer) => { ptys.viewerGone(viewer); farViews.delete(viewer); },
    },
  });
  /** Beim Start beschädigt gefundene Dateien überstehen Neustarts im Bestand selbst, bis jemand den Hinweis gelesen hat */
  for (const [file, text] of [[store.disk, store.disk.copy && msg('main.damaged', { copy: store.disk.copy })], [hub.disk, hub.damage]] as const)
    if (text) { store.db.damaged.push({ file: path.basename(file.file) as Trouble['file'], kind: 'damaged', text, at: Date.now(), copy: file.copy }); store.disk.save(0); }
  const troubles = (): Trouble[] => [...store.db.damaged, ...[store.disk.trouble, hub.disk.trouble].filter((x) => x !== undefined)];
  for (const d of [store.disk, hub.disk]) d.onTrouble = (told) => { refresh('troubles'); if (!d.trouble) toast('info', msg('main.savedAgain')); else if (!told) toast('error', d.trouble.text); };

  const shareOf = (viewer: string): ShareRule => hub.state().peers.find((p) => p.id === viewer)?.share ?? { projects: 'keine', ids: [], level: 'lesen' };
  const works = (viewer: string): boolean => shareOf(viewer).level === 'arbeiten';
  const look = (ids: string[], viewer = ''): void => { for (const x of ptys.list()) ptys.setVisible(x.id, ids.includes(x.id), viewer); };

  /* ---------------------------------------------------------------- Anfang und Ende */

  const clocks: NodeJS.Timeout[] = [];
  const every = (ms: number, f: () => void, first?: number) => { clocks.push(setInterval(f, ms)); if (first !== undefined) clocks.push(setTimeout(f, first)); };

  function start(shown?: () => void): void {
    chooseLang();
    for (const x of store.db.damaged) toast('error', x.text);
    model.start(u.indexer);
    u.trace?.('start', 'Sitzungen gelesen');
    dirty.add('all'); push();
    u.trace?.('start', 'Stand gebaut');
    shown?.();
    every(700, sendLong);
    every(30_000, () => void parkIdle());
    every(30_000, () => ptys.tidy());
    every(10_000, () => void scanMemory(), 1500);
    every(4000, () => void scanApps(), 2500);
    every(120_000, scanScripts, 9000);
    every(5000, () => void findWays(), 200);
    // Vorher weiß niemand, welche Sitzungen es gibt. Kommt der Index nicht zustande, laufen die Pläne trotzdem
    const began = Date.now(); every(10_000, () => { if (model.known || Date.now() - began > 120_000) void planner.tick(); }, 5000);
    limits.start();
    every(10_000, () => { limits.read(); refresh('limits'); }); // auch damit Abgelaufenes verschwindet
    if (u.counter) { counting.start(u.counter, path.join(CLAUDE_DIR, 'projects'), path.join(store.dir, 'cache')); searching.start(u.counter, path.join(store.dir, 'cache')); }
    hub.start();
  }

  let ended: Promise<void> | undefined;
  async function stop(): Promise<void> {
    for (const x of ptys.list()) if (x.kind === 'claude' && !x.exited) model.keepAttention(x.sessionId);
    for (const c of clocks) clearInterval(c);
    model.stop(); limits.stop();
    hub.close();
    await Promise.all([ptys.killAll(), counting.stop(), searching.stop()]);
    over = true;
    clearTimeout(timer); clearTimeout(slowTimer);
    store.close();
  }

  return {
    start, local: state, mixed: () => { state(); return mixed!; },
    methods: { asks: Object.keys(asks), tells: Object.keys(tells) },
    call: (name, args) => {
      const f = method(name), a = args as any[];
      if (name === 'assetFile') return hub.assetFile(a[0], a[1], (id) => f(id) as string);
      if (name === 'localUrl') return f(...a); // kennt selbst den Weg zu anderen Rechnern
      return name === 'addAssets' && isFar(a) ? hub.addFiles(a[0], a[1]) : hub.call(name, a, f);
    },
    file: (kind, id, rel) => openFile(files, kind, id, rel), projectFile,
    addImage: async (projectId, png) => {
      if (peerOf(projectId)) return hub.addData(projectId, pasteName(), png);
      const file = path.join(dirFor(projectId, 'Assets'), pasteName());
      fs.writeFileSync(file, png);
      refresh('finds');
      return file;
    },
    linkMeeting: (projectId, dir) => {
      const m = readMeeting(dir, projectId, true);
      if (!m) { toast('error', msg('main.noRecordingHere')); return ''; }
      // Liegt sie ohnehin in diesem Projekt, stünde sie dort sonst doppelt
      const own = meeting(meetingId(dir));
      if (own?.projectId === projectId) return own.id;
      if (!store.db.meetingLinks.some((l) => l.projectId === projectId && norm(l.dir) === norm(dir))) store.db.meetingLinks.push({ projectId, dir });
      dirty.add('finds'); push();
      return store.keep(m.id);
    },
    recordTo: (projectId) => (peerOf(projectId) ? { name: mixed?.projects.find((p) => p.id === projectId)?.name ?? '', dir: hub.recordingDir(projectId) } : { name: projectName(projectId), dir: dirFor(projectId, 'Meetings') }),
    hub, store, model, ptys, planner, refresh,
    attend: () => { if (viewingSession) model.seen(viewingSession); },
    working, ending, troubles, wakeUp: () => hub.wakeUp(),
    stop: () => (ended ??= stop()),
  };
}
