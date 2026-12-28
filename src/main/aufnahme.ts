/** Der Recorder ohne Python, nach außen wie Recorder aus recorder.ts. Er hält Zustand und session.json, die Arbeit macht das versteckte Fenster (src/aufnahme/fenster.ts). */
import fs from 'node:fs';
import path from 'node:path';
import { globalShortcut, screen, type MessagePortMain } from 'electron';
import type { FromRec, Rect } from '../aufnahme/botschaft';
import { onOne, screenAt } from '../aufnahme/flaeche';
import { folderName, mendSession, Session } from '../aufnahme/sitzung';
import { replaceFile } from '../kern/schreiben';
import { msg, t, tx, type Msg } from '../shared/i18n';
import type { RecorderOptions, RecorderState } from '../shared/types';
import { ShotEditors } from './bild';
import { IDLE, type Recorder, type RecorderEvents } from './recorder';
import { mayListen, RecorderWindow } from './recorder-fenster';
import type { PagePicture, Sink, Trail } from './zeitachse';
import { dpiAwareness, monitors, screenOf, screens, virtualScreen, WINDOWS } from './schirm';
import { Badge, Frames, Selection, type Stage } from './ueber';

interface Region { uid: number; rect: Rect; state: 'preview' | 'starting' | 'rec' | 'error'; startS: number | null; /** Das Video, in das er gerade aufnimmt, und ob es ohne Grafikkarte entsteht */ id?: string; software?: boolean }
/** So lange darf das Fenster nach dem Stopp noch schreiben. Danach gilt es als abgestürzt */
const STOP_MS = 10_000, TEST = !!process.env.WERKBANK_TEST;
/** Außerhalb von Windows: So lange braucht der Bildschirm, bis nichts mehr von dem zu sehen ist, was gerade darüberlag (docs/RECORDER.md) */
const GONE_MS = 120;
const NEW: RecorderState = { ...IDLE, neu: true };
/** Tasten während einer Aufnahme und solange die Seite offen ist. Prüfungen nehmen unter Windows welche, die keine Tastatur hat: Die echten gehören der Werkbank, mit der gerade jemand arbeitet */
const KEYS = { A: 'F13', S: 'F14', V: 'F15' }, combo = (k: keyof typeof KEYS): string => (TEST && WINDOWS ? `Control+Alt+Shift+${KEYS[k]}` : `Control+Alt+${k}`);
const clock = (s: number): string => [s / 3600, (s % 3600) / 60, s % 60].map((x) => String(Math.floor(x)).padStart(2, '0')).join(':');

export class Aufnahme implements Pick<Recorder, 'state' | 'open' | 'close' | 'shutdown' | 'start' | 'send' | 'langChanged'> {
  state: RecorderState = { ...NEW };
  private win?: RecorderWindow;
  private s?: Session;
  private last?: Session;
  private regions: Region[] = [];
  private uid = 0;
  private wanted = false;
  /** Die Grafikkarte hat in dieser Sitzung versagt: ab da mit Software */
  private software = false;
  private stopping?: NodeJS.Timeout;
  private clock?: NodeJS.Timeout;
  private asked = new Map<string, { rect: Rect; t: number; edit: boolean }>();
  private unsaved = false;
  private ended: (() => void)[] = [];
  private lastSent = '';
  private texts: { error: Msg; hotkeysBusy: string[] } = { error: '', hotkeysBusy: [] };

  /** open: Datei, in der steht, wohin gerade aufgenommen wird. Liegt sie beim Start noch da, ist die App dabei abgestürzt */
  constructor(private openFile: string, private ev: RecorderEvents, private stage: Stage = { monitors, show: !TEST }, dark = (): boolean => false, private trail?: Trail) {
    this.editors = new ShotEditors(stage.show, dark); this.frames = new Frames(stage); this.badge = new Badge(stage, () => this.mark(), () => this.regions.map((r) => r.rect));
    this.picker = new Selection(stage, (rects, ports) => this.hold(rects, ports));
  }
  private editors: ShotEditors;
  private frames: Frames;
  private badge: Badge;
  private picker: Selection;
  /** Ein Bildschirm kam dazu, ging weg oder ist anders skaliert */
  private moved = (): void => { this.picker.cancel(); this.frames.clear(); if (!WINDOWS) this.watch(); this.push(); };

  open(): void {
    this.wanted = true;
    if (this.win) return;
    this.win = new RecorderWindow((m) => this.on(m), (why) => this.gone(why));
    const act = { A: () => this.mark(), S: () => this.choose('shot'), V: () => this.choose('video') }, busy = (Object.keys(act) as (keyof typeof act)[]).filter((k) => !globalShortcut.register(combo(k), act[k]));
    for (const e of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.on(e as 'display-added', this.moved);
    this.set({ ...NEW, error: '', hotkeysBusy: busy, starting: true });
  }
  /** Seite geschlossen: Fenster weg, aber nie mitten in einer Aufnahme */
  close(): void { this.wanted = false; if (!this.s) this.shut(); }
  private shut(): void {
    this.picker.cancel(); this.frames.clear(); this.badge.hide();
    if (this.win) { for (const k of ['A', 'S', 'V'] as const) globalShortcut.unregister(combo(k)); for (const e of ['display-added', 'display-removed', 'display-metrics-changed'] as const) screen.off(e as 'display-added', this.moved); }
    this.win?.close(); this.win = this.last = undefined; this.regions = []; this.set({ ...NEW, projectId: this.state.projectId, error: '', hotkeysBusy: [] });
  }
  /** Beim Beenden der App: Aufnahme sauber abschließen und darauf warten */
  async shutdown(): Promise<void> {
    this.wanted = false;
    if (this.s) { const done = new Promise<void>((r) => this.ended.push(r)); this.stop(); await done; } else await this.editors.finish();
    this.shut();
  }
  langChanged(): void { this.set({}); this.editors.relook(); }
  /** Hell oder dunkel hat gewechselt */
  relook(): void { this.editors.relook(); }

  start(projectId: string, project: string, parentDir: string, o: RecorderOptions): void {
    if (this.s || !this.win) return;
    const loops = process.platform !== 'linux', system = loops && o.loopback !== '-' && mayListen(), aec = loops && !!o.aec, // ohne den Ton des PCs gibt es auch nichts, womit sich das Echo vergleichen ließe
      mic = o.mic === '-' ? '' : this.state.mics.includes(o.mic) ? o.mic : this.state.defaultMic, fps = Math.max(1, Math.min(30, Math.trunc(Number(o.fps)) || 10)), cursor = !WINDOWS || !!o.cursor; // im Strom ist der Mauszeiger immer dabei
    try { this.s = new Session(parentDir, { project, fps, cursor, aec: !!mic && aec, noise: !!mic && !!o.noise, monitors: this.stage.monitors(), virtualScreen: virtualScreen(), dpi: dpiAwareness() }); } catch (e) { this.ev.message('error', (e as Error).message); return; }
    const s = this.s;
    this.unsaved = this.software = false;
    try { fs.mkdirSync(path.dirname(this.openFile), { recursive: true }); replaceFile(this.openFile, JSON.stringify({ dir: s.dir, projectId })); } catch (e) { console.error('Merker der Aufnahme:', e); }
    this.win.send({ cmd: 'start', dir: s.dir, stamp: s.stamp, t0: s.t0, fps, cursor, system, mic, aec, noise: !!o.noise });
    for (const r of this.regions) this.film(r);
    this.keep(() => s.save());
    this.clock = setInterval(() => this.push(), 250);
    if (o.timeline !== false) this.trail?.start(this.sink(s));
    this.push({ projectId });
  }

  private stop(): void {
    if (!this.s || this.stopping) return;
    this.picker.cancel();
    this.stopping = setTimeout(() => this.win?.kill(), STOP_MS);
    this.trail?.stop(); // vorher, damit noch jede Zeile in die Sitzung kommt
    if (this.holding) void this.holding.then(() => this.win?.send({ cmd: 'stop' })); else this.win!.send({ cmd: 'stop' }); // ein Screenshot, der gerade entsteht, gehört noch dazu
    this.edited = this.editors.finish(); // ihre Änderungen gehören noch in die Sitzung
  }
  private edited = Promise.resolve();
  /** Alles geschrieben. broken: Das Fenster ist mittendrin gestorben, dann werden die Dateien gerettet */
  private finish(broken = false): void {
    const s = this.s!, t = s.t();
    this.trail?.stop(); for (const f of [...this.pictures.values()]) f('');
    clearTimeout(this.stopping); clearInterval(this.clock); this.badge.hide();
    this.stopping = this.clock = undefined;
    if (!broken) { this.keep(() => s.mark(false, t)); this.keep(() => s.finish(t)); }
    // Ließ sich etwas nicht speichern, bleibt der Merker liegen, und der nächste Start trägt es nach
    try { if (broken) try { mendSession(s.dir); } finally { s.adopt(); } if (broken || !this.unsaved) fs.rmSync(this.openFile, { force: true }); } catch (e) { console.error('Aufnahme abschließen:', e); }
    this.s = undefined; this.last = s; this.asked.clear();
    for (const r of this.regions) Object.assign(r, { state: 'preview', startS: null, id: undefined });
    this.push({ dir: s.dir });
    this.ev.stopped(s.dir, this.state.projectId);
    this.ended.splice(0).forEach((f) => f());
    if (!this.wanted) this.shut();
  }
  private gone(why: string): void {
    const told = msg('recorder.crashed', { why }), wanted = this.wanted;
    console.error('Das Recorder-Fenster ist weg:', why);
    if (this.s) { this.finish(true); this.ev.message('error', told); }
    this.shut();
    if (wanted) this.set({ error: told });
  }

  /* ---- Zeitachse: Klicks und Konsolenfehler aus dem eingebauten Browser */
  /** Zeilen, die noch auf ihr Bild warten */
  private pictures = new Map<number, (file: string) => void>();
  private pictureN = 0;
  private sink(s: Session): Sink {
    return {
      t: () => s.t(), line: (l) => this.keep(() => s.event(l)),
      picture: ({ image, size, hide, frame }: PagePicture, done) => {
        const scaleFactor = Math.max(...image.getScaleFactors()), { width, height } = image.getSize(scaleFactor), data = image.toBitmap({ scaleFactor }), w = Math.round(width * Math.sqrt(data.length / 4 / (width * height))), h = data.length / 4 / w; // in echten Bildpunkten, auch bei Skalierung
        let file = ''; this.keep(() => { file = s.nextPicture(); });
        if (!file || !Number.isInteger(h) || !this.win || this.stopping) { done(''); return; }
        const n = ++this.pictureN;
        this.pictures.set(n, (f) => { this.pictures.delete(n); done(f && file); });
        this.win.send({ cmd: 'picture', n, file: s.path(file), data, w, h, size, hide, frame });
      },
    };
  }

  /** Volle Platte oder gesperrte Datei: einmal melden und weitermachen. Beim Stopp muss die Aufnahme trotzdem enden */
  private keep(write: () => void): void {
    try { write(); } catch (e) {
      if (!this.unsaved) this.ev.message('error', msg('recorder.saveFailed', { why: (e as Error).message }));
      this.unsaved = true;
    }
  }

  send(m: { cmd?: string; [more: string]: any }): void {
    switch (m.cmd) {
      case 'stop': this.stop(); break;
      case 'rename': this.rename(String(m.name)); break;
      case 'add_region': if (m.rect) this.addRegion(m.rect); else this.choose('video'); break;
      case 'remove_region': this.removeRegion(m.uid); break;
      case 'screenshot': if (m.rect) this.shoot(m.rect); else this.choose('shot'); break;
      case 'attention': this.mark(); break;
      case 'edit_shot': this.edit(String(m.id)); break;
    }
  }

  /* ---- Bereiche */
  private addRegion(rect: Rect): void {
    if (!this.win) return;
    const whole = rect.map((v) => Math.trunc(v)) as Rect, r: Region = { uid: ++this.uid, rect: WINDOWS ? whole : onOne(whole, screens()), state: 'preview', startS: null };
    this.regions.push(r);
    this.watch();
    if (this.s && !this.stopping) { this.film(r); this.keep(() => this.s!.save()); }
    this.push();
  }
  private removeRegion(uid: number): void {
    const r = this.regions.find((x) => x.uid === uid), v = r?.id && this.s?.videos.get(r.id);
    if (!r) return;
    if (v) { v.removed_t = this.s!.t(); this.keep(() => this.s!.save()); this.win?.send({ cmd: 'cut', uid }); }
    this.regions = this.regions.filter((x) => x !== r);
    this.watch(); this.push();
  }
  private watch(): void { this.win?.send({ cmd: 'watch', areas: this.regions.map(({ uid, rect }) => ({ uid, rect, ...(!WINDOWS && { screen: screenOf(rect) }) })) }); if (!WINDOWS) this.badge.place(); }
  private film(r: Region): void {
    const s = this.s!, [x, y, w, h] = r.rect;
    r.id = undefined; // Geht das Anlegen schief, darf er nicht in die alte Datei schreiben
    this.keep(() => { r.id = s.addVideo(r.rect, t('recorder.area', { n: r.uid }), screenAt(this.stage.monitors(), [x + (w >> 1), y + (h >> 1)])); });
    if (!r.id) { r.state = 'error'; return; }
    Object.assign(r, { state: 'starting', startS: null, software: this.software });
    this.win!.send({ cmd: 'film', uid: r.uid, id: r.id, rect: r.rect, ...(!WINDOWS && { screen: screenOf(r.rect) }), software: this.software });
  }
  private filmEnded(m: Extract<FromRec, { ev: 'ended' }>): void {
    const s = this.s!, r = this.regions.find((x) => x.uid === m.uid && x.id === m.id);
    this.keep(() => { s.videoEnded(m.id, m.stopS, m.frames, m.error); s.save(); });
    if (!m.error) return;
    s.log(m.id, m.error);
    if (r && m.why === 'encoder' && !r.software && !this.stopping) { // Die Grafikkarte hat aufgegeben, womöglich bei mehreren zugleich. Der Film geht ohne sie in einer neuen Datei weiter
      this.software = true; this.film(r); this.keep(() => s.save());
      return;
    }
    if (r) r.state = 'error';
    this.ev.message('warning', m.why === 'missing' ? msg('recorder.videoMissing') : msg('recorder.videoFailed', { id: m.id, why: m.error }));
  }

  /* ---- Screenshots und Wichtiges */
  /** Mit der Maus wählen, was aufgenommen oder festgehalten wird. Es gilt der Augenblick des Tastendrucks */
  private choose(what: 'video' | 'shot'): void {
    const at = this.s?.t();
    if (what === 'shot' && at === undefined) { this.badge.show(t('recorder.shotNeedsRecording'), 2.5); return; }
    if (!this.state.running || this.stopping) return;
    if (!WINDOWS) this.blind(true);
    void this.picker.open(t(what === 'shot' ? 'recorder.selectShot' : 'recorder.selectVideo'), (rect) => {
      if (!WINDOWS) this.blind(false);
      if (rect && what === 'shot') { this.shoot(rect, at, true); return; }
      this.win?.send({ cmd: 'thaw' });
      if (rect) this.addRegion(rect);
    });
  }
  /** Solange die Auswahl offen ist, stehen die Filme: Sie läge sonst darin */
  private clearing?: NodeJS.Timeout;
  private blind(on: boolean): void { clearTimeout(this.clearing); if (on) this.win?.send({ cmd: 'blind', on }); else this.clearing = setTimeout(() => this.win?.send({ cmd: 'blind', on }), GONE_MS); }
  /** Hält Bildschirme fest. Wo sich Rahmen und Hinweis nicht ausnehmen lassen, sind sie so lange weg */
  private holding?: Promise<void>;
  private hold(rects: Rect[], ports?: MessagePortMain[]): Promise<void> {
    if (WINDOWS) return this.win?.freeze(rects, ports) ?? Promise.resolve();
    const all = (async () => {
      const seen = [this.frames.veil(true), this.badge.veil(true)].some(Boolean);
      try { if (seen) await new Promise((r) => setTimeout(r, GONE_MS)); await this.win?.freeze(rects, ports); } finally { if (seen) this.frames.veil(false); this.badge.veil(false); }
    })(), quiet: Promise<void> = all.catch((e: Error) => { this.dark(e.message); }).then(() => { if (this.holding === quiet) this.holding = undefined; });
    this.holding = quiet;
    return all;
  }
  private dark(why: string): void { console.error('Bildschirm:', why); this.s?.log('screen', why); this.ev.message('warning', msg('recorder.screenFailed', { why })); }
  private shoot(rect: Rect, t = this.s?.t(), frozen = false): void {
    const s = this.s;
    if (!s || t === undefined || this.stopping) return;
    this.keep(() => { const id = s.nextShot(); this.asked.set(id, { rect, t, edit: frozen }); const go = (frozen: boolean): void => this.win?.send({ cmd: 'shot', id, file: s.path('screenshots', `${id}.png`), rect, frozen }); if (WINDOWS || frozen) go(frozen); else void this.hold([rect]).then(() => go(true), () => this.asked.delete(id)); });
  }
  private edit(id: string): void { const s = this.s ?? this.last; if (s && !this.stopping) this.editors.edit(s, id, () => { this.push(); this.ev.changed(s.dir); }); }
  private mark(): void {
    const s = this.s, on = !s?.marking;
    if (!s) { if (this.win) this.badge.show(t('recorder.importantNeedsRecording'), 2.5); return; }
    if (this.stopping) return;
    this.keep(() => s.mark(on, s.t()));
    if (!on) this.badge.show(t('recorder.importantOver', { time: clock(s.important.at(-1)!.duration_s ?? 0) }), 1.5);
    this.push();
  }

  private rename(name: string): void {
    const s = this.last, n = folderName(name);
    if (this.s || !s) return;
    if ('wrong' in n) { this.ev.message('error', msg(`recorder.${n.wrong}`, { chars: n.chars })); return; }
    const old = s.dir;
    try { s.rename(n.name); } catch (e) { this.ev.message('error', (e as NodeJS.ErrnoException).code === 'EEXIST' ? msg('recorder.renameTaken', { name: n.name }) : msg('recorder.renameFailed', { why: (e as Error).message })); return; }
    this.push();
    this.ev.renamed(old, s.dir);
  }

  private on(m: FromRec): void {
    const s = this.s, r = 'uid' in m ? this.regions.find((x) => x.uid === m.uid) : undefined;
    switch (m.ev) {
      case 'ready': this.set({ running: true, starting: false }); return;
      case 'devices': this.set({ mics: m.mics, defaultMic: m.defaultMic }); return;
      case 'video': this.set({ videoReady: m.ready }); return;
      case 'preview': if (r) this.ev.preview(m.uid, m.jpg); return;
      case 'error': console.error('Aufnahme:', m.text); this.ev.message('error', m.text); return;
      case 'level': if (s) this.set({ levelSystem: m.system, levelMic: m.mic }); return;
      case 'started':
        if (r && r.id === m.id) Object.assign(r, { state: 'rec', startS: m.startS });
        if (s) this.keep(() => { s.videoStarted(m.id, m.startS); s.save(); });
        break;
      case 'ended': if (s) this.filmEnded(m); break;
      case 'sound':
        if (!s) return;
        s.sound(m); this.keep(() => s.save());
        if (m.error) { s.log(m.kind, m.error); this.ev.message('error', msg('recorder.audioStopped', { why: m.error })); }
        return;
      case 'silent':
        if (!s || this.stopping) return;
        console.error('Ton:', m.kind, m.error); s.log(m.kind, m.error);
        this.ev.message(m.blocked ? 'error' : 'warning', m.kind === 'system' ? msg('recorder.systemLost') : m.blocked ? msg('recorder.micBlocked') : m.device ? msg('recorder.micLost', { name: m.device }) : msg('recorder.micFailed', { why: m.error }));
        return;
      case 'back': if (s) this.ev.message('warning', m.kind === 'system' ? msg('recorder.systemBack') : msg('recorder.micBack', { name: m.device })); return;
      case 'dark': this.dark(m.error); return;
      case 'echo': if (s) this.ev.message('warning', msg('recorder.echoOff')); return;
      case 'shot': {
        const a = this.asked.get(m.id); this.asked.delete(m.id);
        if (s && a) this.keep(() => { if (m.error) throw new Error(m.error); s.addShot(m.id, a.rect, a.t, m.at); });
        if (a?.edit && !m.error) this.edit(m.id); // Wer gerade etwas ausgewählt hat, will es meist auch beschreiben
        break;
      }
      case 'picture': if (m.error) console.error('Bild der Zeitachse:', m.error); this.pictures.get(m.n)?.(m.error ? '' : 'da'); return;
      case 'stopped': void this.edited.then(() => { if (s && this.s === s) this.finish(); }); return;
    }
    this.push();
  }

  /** Was sich aus der Sitzung ergibt, dazu more */
  private push(more: Partial<Omit<RecorderState, 'error'>> = {}): void {
    const s = this.s ?? this.last, on = !!this.s, since = this.s?.marking?.start;
    if (since !== undefined && !this.stopping) this.badge.show(t('recorder.important', { time: clock(this.s!.t() - since) }));
    this.frames.show(this.regions.map(({ uid, rect, state }) => ({ uid, rect, on: state === 'rec' })));
    this.set({
      recording: on, t: on ? Math.floor(s!.t()) : 0, dir: s?.dir ?? '', attentionSince: on ? s!.marking?.start ?? null : null, ...(on ? {} : { levelSystem: 0, levelMic: 0 }),
      regions: this.regions.map(({ uid, rect, state, startS }) => ({ uid, rect, state, startS })), attention: s?.important.map(({ start, end }) => ({ start, end })) ?? [],
      shots: s?.list().map((x) => ({ id: x.id, t: x.t, description: x.description, marks: x.annotations.length })) ?? [], ...more,
    });
  }
  private set({ error = this.texts.error, hotkeysBusy = this.texts.hotkeysBusy, ...p }: Partial<Omit<RecorderState, 'error'> & { error: Msg }>): void {
    this.texts = { error, hotkeysBusy };
    this.state = { ...this.state, ...p, error: tx(error), hotkeysBusy: hotkeysBusy.map((key) => t('recorder.hotkey', { key })) };
    const key = JSON.stringify(this.state);
    if (key !== this.lastSent) { this.lastSent = key; this.ev.state(this.state); }
  }
}

/** Beim Start: Ist die App mitten in einer Aufnahme abgestürzt, wird sie jetzt abgeschlossen */
export function mendOpen(openFile: string, done: (dir: string, projectId: string) => void): void {
  let o: { dir: string; projectId: string };
  try { o = JSON.parse(fs.readFileSync(openFile, 'utf8')); } catch { return; }
  try { mendSession(o.dir); fs.rmSync(openFile, { force: true }); } catch (e) { console.error('Aufnahme retten:', e); }
  if (fs.existsSync(o.dir)) done(o.dir, o.projectId);
}
