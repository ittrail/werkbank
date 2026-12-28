/** Führt eigene Daten, Index, Live-Status und Terminals zu dem Zustand zusammen, den die Oberfläche zeigt. */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { Worker } from 'node:worker_threads';
import type { Asset, Link, Live, LiveStatus, Project, Session, SitebinSite } from '../shared/types';
import type { Finds, FromIndexer, Meta, ToIndexer } from './indexer';
import { STARTING, type Asking } from './fragen';
import type { PtyManager, Term } from './pty';
import { isResult } from './nachsehen';
import type { Store } from './store';
import { assignHues, basename, findProject, hash, HUES, inside, isTempDir, markFor, norm, prettyName, projectRootFor } from '../shared/projects';
import { iconFor, isGenericName } from '../shared/title';
import { kindOf } from '../shared/mining';
import { t as text } from '../shared/i18n';
import { system } from './system';

export const CLAUDE_DIR = process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');

interface LiveFile { pid: number; sessionId: string; cwd: string; name?: string; status?: string; waitingFor?: string; startedAt: number; statusUpdatedAt?: number; updatedAt?: number; procStart: string; kind?: string; entrypoint?: string }
interface Prompt { text: string; at: number }
export interface PastedRef { file: string; off: number; len: number; idx: number; type: string }

export class Model {
  metas = new Map<string, Meta>();
  finds = new Map<string, Finds>();
  /** Was Subagents geschrieben haben: Sitzung → Datei → wann zuletzt. Kommt vom Zähler, der ihre Verläufe ohnehin liest */
  written = new Map<string, Record<string, number>>();
  live = new Map<string, LiveFile>();
  prompts = new Map<string, Prompt[]>();
  mem = new Map<number, number>();
  pasted = new Map<string, PastedRef>();
  indexing = 0;
  private historyPos = 0;
  private worker?: Worker;
  private exists = new Map<string, { ok: boolean; size: number; at: number }>();
  private lastStatus = new Map<string, LiveStatus>();
  private openTimer?: NodeJS.Timeout;
  private pulse?: NodeJS.Timeout;
  private watchers: fs.FSWatcher[] = [];
  /** Beendet: Was offen war, ist notiert und wird nicht mehr überschrieben */
  private over = false;
  /** Eben beendete Sitzungen, bis der Index sie kennt: Ordner und Name stehen sonst nirgends */
  private ended = new Map<string, LiveFile>();
  private projectsCache: Project[] = [];

  /** Alle Sitzungen sind einmal gelesen. Vorher weiß niemand, ob es eine gibt */
  known = false;
  /** Wann eine Sitzung nach dem Limit weitermacht, siehe planer.ts */
  again?: (sessionId: string) => number | undefined;
  /** Verläufe, neu oder gewachsen: für die Suche in Antworten */
  onMetas?: (metas: Meta[]) => void;

  constructor(private store: Store, private ptys: PtyManager, private changed: (what: 'sessions' | 'finds' | 'progress') => void, private seenNow: (sessionId: string) => boolean) {}

  start(indexerFile: string): void {
    const secretsLost = !Object.values(this.store.db.sites).some((s) => s.password);
    if (secretsLost && this.store.isNew) fs.rmSync(this.store.cacheFile, { force: true });
    this.readHistory();
    this.readLive();
    this.findLost();
    // Auf einem frischen Rechner legt erst die erste Sitzung diese Ordner an: So lange immer wieder nachsehen
    let missing = [
      () => this.watch(path.join(CLAUDE_DIR, 'sessions'), () => true, 120, () => { this.readLive(); this.changed('sessions'); }),
      () => this.watch(path.join(CLAUDE_DIR, 'projects'), (f) => f.endsWith('.jsonl'), 15000, () => this.worker?.postMessage('run'), true),
      () => this.watch(CLAUDE_DIR, (f) => f === 'history.jsonl', 400, () => { this.readHistory(); this.changed('sessions'); }),
      () => this.index(indexerFile),
    ].filter((begin) => !begin());
    this.pulse = setInterval(() => {
      if (this.dropDead()) this.changed('sessions');
      const still = missing.filter((begin) => !begin());
      if (still.length < missing.length) { this.readHistory(); this.readLive(); this.changed('sessions'); }
      missing = still;
    }, 5000);
  }
  private index(file: string): boolean {
    const root = path.join(CLAUDE_DIR, 'projects');
    if (!fs.existsSync(root)) { this.indexing = 1; this.known = true; return false; }
    this.worker = new Worker(file, { workerData: { root, cacheFile: this.store.cacheFile } });
    this.worker.on('message', (m: FromIndexer) => this.onIndexer(m));
    this.worker.on('error', (e) => console.error('Index-Thread:', e));
    return true;
  }
  stop(): void {
    void this.worker?.terminate();
    this.noteOpen(true);
    this.over = true;
    clearInterval(this.pulse);
    for (const w of this.watchers) w.close();
  }

  /* ------------------------------------------------------ Wiederfinden nach Neustart oder Absturz */

  /** Merkt sich, was gerade offen ist, auch in fremden Terminals. Eigene Sitzungen enden mit Werkbank absichtlich. */
  private noteOpen(clean: boolean): void {
    clearTimeout(this.openTimer); this.openTimer = undefined;
    const ids: Record<string, 'busy' | 'idle'> = {};
    for (const [id, l] of this.live) if (!clean || !this.ptys.byPid(l.pid)) ids[id] = l.status === 'busy' || l.status === 'shell' ? 'busy' : 'idle';
    try { fs.mkdirSync(path.dirname(this.store.openFile), { recursive: true }); fs.writeFileSync(this.store.openFile, JSON.stringify({ at: Date.now(), clean, ids })); } catch { /* nächstes Mal */ }
  }

  private findLost(): void {
    try {
      const was: { at: number; clean: boolean; ids: Record<string, 'busy' | 'idle'> } = JSON.parse(fs.readFileSync(this.store.openFile, 'utf8'));
      const booted = Date.now() - os.uptime() * 1000;
      if (booted > was.at || !was.clean) {
        const gone = Object.entries(was.ids).filter(([id]) => !this.live.has(id));
        if (gone.length) { this.store.db.lost = { at: was.at, ids: { ...this.store.db.lost?.ids, ...Object.fromEntries(gone) } }; this.store.save(); }
      }
    } catch { /* erster Start */ }
    this.noteOpen(false);
  }

  /** false = den Ordner gibt es noch nicht. Was nicht zählt, fällt vor dem Warten weg: Claude legt vor jedem Auftrag eine Sperrdatei an, und deren Ereignis verdeckte sonst das eigentliche. */
  private watch(dir: string, counts: (file: string) => boolean, wait: number, fn: () => void, recursive = false): boolean {
    let timer: NodeJS.Timeout | undefined;
    try {
      this.watchers.push(fs.watch(dir, { recursive }, (_e, f) => {
        if (!counts(String(f ?? ''))) return;
        timer ??= setTimeout(() => { timer = undefined; if (!this.over) fn(); }, wait).unref();
      }).on('error', () => {}));
      return true;
    } catch { return false; }
  }

  private onIndexer(m: FromIndexer): void {
    if (m.type === 'metas') { for (const x of m.metas) this.metas.set(x.id, x); this.changed('sessions'); this.onMetas?.(m.metas); }
    else if (m.type === 'finds') { this.finds.set(m.id, m.finds); this.changed('finds'); }
    else if (m.type === 'where') this.worker?.postMessage({ type: 'dirs', id: m.id, dirs: this.dirsOf(m.id) } satisfies ToIndexer);
    else if (m.type === 'progress') { this.known = true; this.indexing = m.done; this.changed('progress'); }
    else if (m.type === 'secret') {
      const s = (this.store.db.sites['edit:' + m.editId] ??= {});
      if ((s.passwordAt ?? 0) <= m.at) { s.password = m.password ? this.store.encrypt(m.password) : undefined; s.passwordAt = m.at; this.store.save(); }
    }
  }

  /** Alles, was der Mensch je abgeschickt hat: Grundlage für „zuletzt“ und die Suche. */
  private readHistory(): void {
    const file = path.join(CLAUDE_DIR, 'history.jsonl');
    try {
      const size = fs.statSync(file).size;
      if (size < this.historyPos) { this.historyPos = 0; this.prompts.clear(); }
      if (size === this.historyPos) return;
      const fd = fs.openSync(file, 'r');
      const b = Buffer.alloc(size - this.historyPos);
      fs.readSync(fd, b, 0, b.length, this.historyPos);
      fs.closeSync(fd);
      const end = b.lastIndexOf(10) + 1;
      this.historyPos += end;
      for (const l of b.subarray(0, end).toString('utf8').split('\n')) {
        if (!l) continue;
        try {
          const j = JSON.parse(l);
          if (!j.sessionId || !j.display) continue;
          const list = this.prompts.get(j.sessionId) ?? [];
          list.push({ text: String(j.display).trim(), at: j.timestamp });
          this.prompts.set(j.sessionId, list);
        } catch { /* halbe Zeile */ }
      }
    } catch { /* noch keine Historie */ }
  }

  refreshLive(): void { this.readLive(); this.worker?.postMessage('run'); this.changed('sessions'); }

  /** Verlaufsdatei einer Sitzung, auch wenn der Index sie noch nicht kennt. */
  fileOf(id: string): string | undefined {
    const known = this.metas.get(id)?.file;
    if (known || !/^[\w-]+$/.test(id)) return known;
    const root = path.join(CLAUDE_DIR, 'projects');
    try { return fs.readdirSync(root).map((d) => path.join(root, d, `${id}.jsonl`)).find((f) => fs.existsSync(f)); } catch { return undefined; }
  }

  private readLive(): void {
    const dir = path.join(CLAUDE_DIR, 'sessions');
    const next = new Map<string, LiveFile>();
    let names: string[] = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    for (const f of names) {
      if (!f.endsWith('.json')) continue;
      try {
        const j: LiveFile = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
        if (!system().running(j) || this.ptys.closing.has(j.pid) || (j.entrypoint && /^sdk/.test(j.entrypoint)) || isTempDir(j.cwd)) continue;
        const prev = next.get(j.sessionId);
        if (!prev || this.ptys.byPid(j.pid) || (j.updatedAt ?? 0) > (prev.updatedAt ?? 0) && !this.ptys.byPid(prev.pid)) next.set(j.sessionId, j);
        const t = this.ptys.byPid(j.pid);
        if (t && t.kind === 'claude' && t.sessionId !== j.sessionId) { t.sessionId = j.sessionId; this.onSessionChanged?.(t); }
      } catch { // gerade im Schreiben: alten Stand behalten
        const pid = Number(f.slice(0, -5));
        for (const [id, l] of this.live) if (l.pid === pid) next.set(id, l);
      }
    }
    for (const id of [...this.live.keys()]) if (!next.has(id)) this.gone(id);
    this.live = next;
    this.updateAttention();
    if (!this.over) this.openTimer ??= setTimeout(() => this.noteOpen(false), 5000);
    const lost = this.store.db.lost;
    if (lost) { for (const id of Object.keys(lost.ids)) if (next.has(id)) { delete lost.ids[id]; this.store.save(); } if (!Object.keys(lost.ids).length) this.store.db.lost = null; }
  }
  onSessionChanged?: (t: Term) => void;

  private dropDead(): boolean {
    let gone = false;
    for (const [id, l] of this.live) if (!system().running(l)) { this.gone(id); gone = true; }
    return gone;
  }
  /** Diese Sitzung läuft nicht mehr. Ohne Titel wüsste niemand mehr, dass sie benutzt wurde, darum bleibt sie gemerkt. Fehlt sie noch im Index, wird er gleich nachgezogen. */
  gone(id: string): void {
    const l = this.live.get(id);
    this.live.delete(id); this.lastStatus.delete(id);
    if (l && !this.metas.get(id)?.aiTitle) this.ended.set(id, l);
    if (l && !this.metas.has(id)) this.worker?.postMessage('run');
  }

  /** „Braucht dich“: wartet auf Antwort, oder ist fertig geworden, während du woanders warst. */
  private updateAttention(): void {
    const a = this.store.db.attention;
    let dirty = false;
    for (const [id, l] of this.live) {
      const now = (l.status ?? 'idle') as LiveStatus, before = this.lastStatus.get(id);
      if (now === 'waiting') { if (a[id]?.reason !== 'waiting' && before !== 'waiting' && !this.seenNow(id)) { a[id] = { reason: 'waiting', at: l.statusUpdatedAt || Date.now() }; dirty = true; } }
      else if (now === 'busy') { if (a[id]) { delete a[id]; dirty = true; } }
      else if (now === 'idle' && (before === 'busy' || before === 'shell') && !this.seenNow(id)) { a[id] = { reason: 'done', at: Date.now() }; dirty = true; }
      this.lastStatus.set(id, now);
    }
    if (dirty) this.store.save();
  }

  /** Werkbank kommt hier nicht weiter, etwa weil Claude etwas fragt. Der Hinweis bleibt, bis du nachgesehen hast; wer die Sitzung gerade vor sich hat, braucht keinen */
  needsYou(sessionId: string): void { if (this.seenNow(sessionId)) return; this.store.db.attention[sessionId] = { reason: 'waiting', at: Date.now(), sticky: true }; this.store.save(); this.changed('sessions'); }

  /** Geparkt, ohne dass du das Ergebnis gesehen hast: Der Hinweis bleibt. */
  keepAttention(sessionId: string): void { const a = this.store.db.attention[sessionId]; if (a?.reason === 'done') { a.sticky = true; this.store.save(); } }

  seen(sessionId: string): void {
    if (this.store.db.attention[sessionId]) { delete this.store.db.attention[sessionId]; this.store.save(); this.changed('sessions'); }
  }

  liveInfo(id: string): LiveFile | undefined { return this.live.get(id); }
  /** Was Claude in diesem Augenblick selbst über seinen Zustand sagt. liveInfo sammelt Änderungen und hinkt bis zu 0,2 s nach. undefined = noch keine Angabe, oder sie wird gerade geschrieben */
  statusNow(t: Term): string | undefined { return this.fileNow(t)?.status; }
  private fileNow(t: Term): LiveFile | undefined {
    // Startet ein Hilfsprogramm Claude, hat Claude eine andere Nummer als das Terminal. Dieselbe Sitzung in einem älteren Prozess ist es nicht: Hier fragt Claude dann vielleicht noch, ob es dem Ordner trauen darf
    const l = this.live.get(t.sessionId), pids = l && l.pid !== t.pid && (l.startedAt ?? 0) >= t.startedAt ? [t.pid, l.pid] : [t.pid];
    for (const pid of pids) try { const j: LiveFile = JSON.parse(fs.readFileSync(path.join(CLAUDE_DIR, 'sessions', `${pid}.json`), 'utf8')); if (system().running(j)) return j; } catch { /* gibt es nicht, oder sie wird gerade geschrieben */ }
    return undefined;
  }

  /** Welche Frage Claude in diesem Augenblick stellt, siehe fragen.ts. Wird die Angabe gerade geschrieben, gilt die letzte */
  asking(t: Term): Asking | undefined {
    const l = this.live.get(t.sessionId), j = this.fileNow(t) ?? (l && (l.pid === t.pid || (l.startedAt ?? 0) >= t.startedAt) ? l : undefined);
    if (!j) return { stamp: STARTING, at: t.startedAt };
    if (['idle', 'busy', 'shell'].includes(j.status ?? '')) return undefined;
    return { stamp: createHash('sha256').update(`${j.statusUpdatedAt} ${j.status} ${j.waitingFor}`).digest('base64url').slice(0, 12), at: j.statusUpdatedAt ?? 0 };
  }

  /* ------------------------------------------------------------ Projekte */

  private buildProjects(cwds: { cwd: string; at: number }[]): Project[] {
    const { db, settings } = this.store;
    const map = new Map<string, Project>();
    const add = (root: string, at: number): Project => {
      const id = norm(root), own = db.projects[id] ?? {};
      let p = map.get(id);
      if (!p) {
        const isHome = norm(root) === norm(os.homedir());
        const name = own.name || (isHome ? text('common.general') : prettyName(root));
        p = { id, name, root: own.root ?? root, dirs: own.dirs ?? [], hue: own.hue ?? hash(id) % HUES, mark: markFor(name), pinned: !!own.pinned, hidden: !!own.hidden, lastActivity: 0 };
        map.set(id, p);
      }
      p.lastActivity = Math.max(p.lastActivity, at);
      return p;
    };
    // Projekte mit eigenen Regeln zuerst: selbst angelegte und solche mit zusätzlichen Ordnern
    const own: Project[] = [];
    for (const o of Object.values(db.projects)) if (o.root && (o.manual || o.dirs?.length)) own.push(add(o.root, 0));
    for (const { cwd, at } of cwds) {
      const id = findProject(cwd, own), hit = own.find((p) => p.id === id);
      if (hit) hit.lastActivity = Math.max(hit.lastActivity, at);
      else add(projectRootFor(cwd, settings.roots), at);
    }
    const list = [...map.values()];
    if (assignHues(list, db.projects, db.hues)) this.store.save();
    return list;
  }

  projectOf(cwd: string, sessionId?: string): string {
    const o = sessionId ? this.store.db.sessionProject[sessionId] : undefined;
    if (o && this.projectsCache.some((p) => p.id === o)) return o;
    const withDirs = this.projectsCache.filter((p) => p.dirs.length || this.store.db.projects[p.id]?.manual);
    return findProject(cwd, withDirs) ?? norm(projectRootFor(cwd, this.store.settings.roots));
  }

  /** Alle Ordner des Projekts, zu dem diese Sitzung gehört */
  private dirsOf(sessionId: string): string[] {
    const cwd = this.metas.get(sessionId)?.cwd;
    if (!cwd) return [];
    const id = this.projectOf(cwd, sessionId), p = this.projectsCache.find((x) => x.id === id);
    return p ? [p.root, ...p.dirs] : [projectRootFor(cwd, this.store.settings.roots)];
  }

  /* ------------------------------------------------------------ Sitzungen */

  build(): { projects: Project[]; sessions: Session[] } {
    const { db } = this.store;
    const ids = new Set([...this.metas.keys(), ...this.live.keys(), ...this.ptys.list().filter((t) => t.kind === 'claude').map((t) => t.sessionId), ...this.ended.keys()]);
    const raw: Omit<Session, 'projectId'>[] = [];
    for (const id of ids) {
      if (db.hiddenSessions[id]) continue;
      const m = this.metas.get(id), l = this.live.get(id), t = this.ptys.bySession(id), p = this.prompts.get(id) ?? [];
      // Eben beendet und im Index noch gar nicht oder ohne Titel: Das Terminal oder die letzte Statusdatei weiß noch Ordner und Namen
      if (m?.aiTitle) this.ended.delete(id);
      const was = m?.aiTitle ? undefined : this.ptys.list().find((x) => x.kind === 'claude' && x.sessionId === id) ?? this.ended.get(id);
      const cwd = t?.cwd ?? l?.cwd ?? m?.cwd ?? was?.cwd;
      if (!cwd || isTempDir(cwd)) continue;
      if (!l && !t && !p.length && !m?.aiTitle && !(was && (m || this.fileOf(id)))) continue; // nie benutzt
      const last = p.at(-1);
      const status = (l?.status ?? (t ? 'starting' : undefined)) as LiveStatus | undefined;
      const live: Live | undefined = status ? {
        pid: l?.pid ?? t!.pid, status, waitingFor: l?.waitingFor, where: t ? 'hier' : 'extern', startedAt: l?.startedAt ?? t!.startedAt,
        statusAt: l?.statusUpdatedAt ?? l?.startedAt ?? t!.startedAt, memMB: this.mem.get(l?.pid ?? t!.pid),
      } : undefined;
      raw.push({
        id, cwd, title: this.titleOf(id, m, l, t ?? was, p), icon: t?.icon || iconFor(status), lastPrompt: last?.text.replace(/\s+/g, ' ').slice(0, 300) ?? '',
        lastActivity: Math.max(last?.at ?? 0, m?.lastTs ?? 0, (t ?? was)?.startedAt ?? 0, l?.status === 'busy' ? l.statusUpdatedAt ?? 0 : 0) || l?.startedAt || 0,
        createdAt: m?.firstTs || p[0]?.at || l?.startedAt || (t ?? was)?.startedAt || 0, live, ptyId: t?.id, attention: l || t || db.attention[id]?.sticky ? pick(db.attention[id]) : undefined, lost: l || t ? undefined : db.lost?.ids[id], keep: !!db.keep[id],
        // Arbeitet sie wieder, weiß es der Verlauf erst ein paar Sekunden später. Was seit Wochen steht, hat jemand aufgegeben
        limit: m?.stop && status !== 'busy' && m.stop.resets > Date.now() - 14 * 864e5 ? { ...m.stop, again: this.again?.(id) } : undefined,
      });
    }
    this.projectsCache = this.buildProjects(raw.map((s) => ({ cwd: s.cwd, at: s.lastActivity })));
    const sessions = raw.map((s) => ({ ...s, projectId: this.projectOf(s.cwd, s.id) })).sort((a, b) => b.lastActivity - a.lastActivity);
    for (const p of this.projectsCache) p.lastActivity = 0;
    const byId = new Map(this.projectsCache.map((p) => [p.id, p]));
    for (const s of sessions) { const p = byId.get(s.projectId); if (p) p.lastActivity = Math.max(p.lastActivity, s.lastActivity); }
    return { projects: this.projectsCache.filter((p) => p.lastActivity || db.projects[p.id]?.manual), sessions };
  }

  private titleOf(id: string, m: Meta | undefined, l: LiveFile | undefined, t: { name?: string } | undefined, prompts: Prompt[]): string {
    for (const c of [m?.customTitle, t?.name, m?.aiTitle, l?.name]) if (c && !isGenericName(c)) return c;
    const first = prompts.find((p) => !p.text.startsWith('/')) ?? prompts[0];
    if (first) return shorten(first.text.replace(/\[(Pasted text|Image)[^\]]*\]/g, '').replace(/\s+/g, ' ').trim() || first.text, 80);
    return t ? text('main.newSession') : l?.name ?? id.slice(0, 8);
  }

  cwdsOf(projectId: string): string[] {
    const out = new Map<string, string>();
    const p = this.projectsCache.find((x) => x.id === projectId);
    for (const d of p ? [p.root, ...p.dirs] : []) out.set(norm(d), d);
    for (const [id, m] of [...this.metas].sort((a, b) => b[1].lastTs - a[1].lastTs)) if (this.projectOf(m.cwd, id) === projectId) out.set(norm(m.cwd), out.get(norm(m.cwd)) ?? m.cwd);
    return [...out.values()].filter((d) => fs.existsSync(d)).slice(0, 30);
  }

  /* ------------------------------------------------------------ Funde */

  private stat(file: string): { ok: boolean; size: number } {
    const c = this.exists.get(file);
    if (c && Date.now() - c.at < (c.ok ? 300_000 : 60_000)) return c;
    let r = { ok: false, size: 0, at: Date.now() };
    try { const s = fs.statSync(file); r = { ok: s.isFile() && isResult(file), size: s.size, at: Date.now() }; } catch { /* weg */ }
    this.exists.set(file, r);
    return r;
  }

  addWritten(files: Record<string, Record<string, number>>): void { for (const id in files) this.written.set(id, files[id]); this.changed('finds'); }

  buildFinds(): { assets: Asset[]; links: Link[]; sitebin: SitebinSite[] } {
    const { db } = this.store;
    const assets = new Map<string, Asset>(), links = new Map<string, Link>(), sites = new Map<string, SitebinSite>();
    for (const l of db.links) links.set(l.projectId + ' ' + l.url, l);
    this.pasted.clear();
    for (const [id, f] of this.finds) {
      const m = this.metas.get(id);
      if (!m || db.hiddenSessions[id]) continue;
      const projectId = this.projectOf(m.cwd, id);
      const roots = this.projectsCache.find((p) => p.id === projectId);
      const agents = Object.entries(this.written.get(id) ?? {}).map(([file, at]) => [file, { at, wrote: false }] as const);
      for (const [file, x] of [...Object.entries(f.files), ...agents]) {
        // Nur Erwähntes und was Subagents schreiben, zählt, wenn es im Projekt liegt; selbst Geschriebenes immer
        if (!x.wrote && !(roots && [roots.root, ...roots.dirs].some((d) => inside(file, d)))) continue;
        const key = 'f' + hash(projectId + norm(file)).toString(36) + hash(norm(file) + '#').toString(36);
        const old = assets.get(key);
        if (db.assetHidden[key] || old && old.at >= x.at) continue;
        const st = this.stat(file);
        if (st.ok) assets.set(key, { id: key, projectId, name: basename(file), path: file, kind: kindOf(file), by: 'claude', at: x.at, size: st.size, sessionId: id });
      }
      f.images.forEach((im, n) => {
        const key = `p${id}-${im.off}-${im.idx}`;
        if (db.assetHidden[key]) return;
        this.pasted.set(key, { file: m.file, off: im.off, len: im.len, idx: im.idx, type: im.type });
        assets.set(key, { id: key, projectId, name: text('main.pastedImage', { n: String(n + 1) }), path: '', kind: 'image', by: 'du', at: im.at, size: 0, sessionId: id });
      });
      for (const [url, x] of Object.entries(f.urls)) {
        const key = projectId + ' ' + url, old = links.get(key);
        if (db.linkHidden[key] || old?.manual) continue;
        if (!old || old.at < x.at || !old.title && x.title) links.set(key, { id: key, projectId, url, title: x.title || old?.title || '', pinned: !!db.linkPins[key], manual: false, by: old?.by ?? x.by, at: Math.max(x.at, old?.at ?? 0), sessionId: id });
      }
      for (const [host, x] of Object.entries(f.sites)) {
        const key = projectId + ' ' + host, own = db.sites[key], old = sites.get(key);
        if (own?.hidden) continue;
        const newer = !old || x.at >= old.at, editUrl = x.editUrl || old?.editUrl || '';
        sites.set(key, {
          id: key, projectId, name: own?.name || (newer && x.name || old?.name || x.name) || host.split('.')[0], url: x.url, domains: x.domains.length ? x.domains : old?.domains ?? [],
          isProtected: newer && x.editUrl ? x.isProtected : old?.isProtected || x.isProtected, hasPassword: !!this.sitePassword(key, editUrl), editUrl, at: Math.max(x.at, old?.at ?? 0), manual: false,
        });
      }
    }
    for (const [key, s] of Object.entries(db.sites)) {
      if (s.manual && s.projectId && s.url && !s.hidden) sites.set(key, { id: key, projectId: s.projectId, name: s.name || s.url, url: s.url, domains: [], isProtected: !!s.password, hasPassword: !!s.password, editUrl: '', at: s.passwordAt ?? 0, manual: true });
    }
    // Was als eigene Domain einer Sitebin-Seite bekannt ist, gehört nicht zusätzlich in die Linkliste
    for (const s of sites.values()) for (const d of s.domains) for (const [k, l] of links) if (l.projectId === s.projectId && !l.manual && hostOf(l.url) === d) links.delete(k);
    const newest = <T extends { at: number }>(m: Map<string, T>) => [...m.values()].sort((a, b) => b.at - a.at);
    return { assets: newest(assets), links: newest(links), sitebin: newest(sites) };
  }

  sitePassword(key: string, editUrl: string): string | undefined {
    const own = this.store.db.sites[key]?.password;
    return own ?? this.store.db.sites['edit:' + editUrl.split('/').pop()]?.password;
  }

  /** Volltext über alle eigenen Prompts. */
  search(q: string, most = 80): { sessionId: string; text: string; at: number }[] {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return [];
    const out: { sessionId: string; text: string; at: number }[] = [];
    for (const [sessionId, list] of this.prompts) {
      for (let i = list.length - 1; i >= 0; i--) {
        const low = list[i].text.toLowerCase();
        if (words.every((w) => low.includes(w))) {
          const at = Math.max(0, low.indexOf(words[0]) - 60);
          out.push({ sessionId, text: (at ? '… ' : '') + list[i].text.slice(at, at + 220).replace(/\s+/g, ' '), at: list[i].at });
          break;
        }
      }
    }
    return out.sort((a, b) => b.at - a.at).slice(0, most);
  }
}

const hostOf = (u: string): string => { try { return new URL(u).hostname; } catch { return ''; } };
const shorten = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1).trimEnd() + '…' : s);
const pick = (a: { reason: 'waiting' | 'done'; at: number } | undefined): Session['attention'] => a && { reason: a.reason, at: a.at };
