/** Steuert die Python-Aufnahme-Engine. Der Prozess läuft nur, solange das Aufnahmefenster offen ist oder aufgenommen wird. */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import type { RecorderOptions, RecorderState } from '../shared/types';
import { getLang, msg, t, tx, type Key, type Msg } from '../shared/i18n';

export const IDLE: RecorderState = {
  videoReady: false,
  running: false, recording: false, starting: false, projectId: '', error: '', loopbacks: [], mics: [], defaultLoopback: '', defaultMic: '', hotkeysBusy: [],
  dir: '', t: 0, levelSystem: 0, levelMic: 0, attentionSince: null, inputs: { mouse: 0, keyboard: 0, touch: 0 }, regions: [], shots: [], attention: [],
};

export interface RecorderEvents {
  state(s: RecorderState): void;
  preview(uid: number, jpg: string): void;
  stopped(dir: string, projectId: string): void;
  renamed(old: string, dir: string): void;
  changed(dir: string): void;
  message(kind: 'error' | 'warning', text: Msg): void;
}

/** Eigene Meldungen kommen als Schlüssel mit Werten, Fehler von Python oder Windows als fertiger Text */
const told = (m: any): Msg => (m.key ? msg(`recorder.${m.key}` as Key, m.params) : m.message);

export class Recorder {
  state: RecorderState = { ...IDLE };
  private proc?: ChildProcessWithoutNullStreams;
  private lastSent = '';
  /** Die Texte im Stand, noch ohne Sprache: So stehen sie nach einem Wechsel sofort in der neuen da */
  private texts: { error: Msg; hotkeysBusy: string[] } = { error: '', hotkeysBusy: [] };
  private wanted = false;

  constructor(private home: string, private ev: RecorderEvents) {}

  /** In der installierten App eine fertige Programmdatei, beim Entwickeln die Python-Umgebung. */
  private get exe(): string { return path.join(this.home, 'aufnahme.exe'); }
  get available(): boolean { return fs.existsSync(this.exe) || fs.existsSync(this.python); }
  private get python(): string { return path.join(this.home, '.venv', 'Scripts', 'python.exe'); }

  open(): void {
    this.wanted = true;
    if (this.proc) return;
    if (!this.available) { this.set({ error: msg('recorder.missing') }); return; }
    this.set({ ...IDLE, starting: true });
    const frozen = fs.existsSync(this.exe), p = spawn(frozen ? this.exe : this.python, [...(frozen ? [] : ['-u', 'bridge.py']), `--sprache=${getLang()}`], { cwd: this.home, windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    this.proc = p;
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    readline.createInterface({ input: p.stdout }).on('line', (l) => { try { this.on(JSON.parse(l)); } catch { /* keine Protokollzeile */ } });
    p.on('error', (e) => { this.proc = undefined; this.set({ ...IDLE, error: e.message }); });
    p.on('exit', (code) => {
      this.proc = undefined;
      const crashed = code !== 0 && this.wanted;
      this.set({ ...IDLE, error: crashed ? msg('recorder.crashed', { why: err.trim().split('\n').pop() ?? '' }) : '' });
    });
  }

  /** Fenster geschlossen: Prozess beenden, aber nie eine laufende Aufnahme. */
  close(): void {
    this.wanted = false;
    if (!this.state.recording) this.send({ cmd: 'quit' });
  }

  /** Beim Beenden der App: Aufnahme sauber abschließen und darauf warten. */
  async shutdown(): Promise<void> {
    const p = this.proc;
    if (!p) return;
    this.wanted = false;
    this.send({ cmd: 'quit' });
    await new Promise<void>((r) => { p.on('exit', () => r()); setTimeout(() => { p.kill(); r(); }, 12_000); });
  }

  start(projectId: string, project: string, parentDir: string, o: RecorderOptions): void {
    this.state = { ...this.state, projectId };
    this.send({ cmd: 'start', project, parent_dir: parentDir, loopback: o.loopback, mic: o.mic, format: o.format, aec: o.aec, noise: o.noise, input_log: o.inputLog, cursor: o.cursor, fps: o.fps });
  }

  send(m: object): void { if (this.proc?.stdin.writable) this.proc.stdin.write(JSON.stringify(m) + '\n'); }

  langChanged(): void { this.send({ cmd: 'language', lang: getLang() }); this.set({}); }

  private set({ error = this.texts.error, hotkeysBusy = this.texts.hotkeysBusy, ...p }: Partial<Omit<RecorderState, 'error'> & { error: Msg }>): void {
    this.texts = { error, hotkeysBusy };
    this.state = { ...this.state, ...p, error: tx(error), hotkeysBusy: hotkeysBusy.map((key) => t('recorder.hotkey', { key })) };
    const key = JSON.stringify(this.state);
    if (key !== this.lastSent) { this.lastSent = key; this.ev.state(this.state); }
  }

  private on(m: any): void {
    switch (m.event) {
      case 'ready':
        this.set({ running: true, starting: false, error: '', loopbacks: m.loopbacks, mics: m.mics, defaultLoopback: m.default_loopback, defaultMic: m.default_mic, hotkeysBusy: m.hotkeys_busy });
        break;
      case 'state':
        this.set({ videoReady: !!m.video_ready, recording: m.recording, t: Math.floor(m.t), dir: m.dir, levelSystem: m.level_system, levelMic: m.level_mic, attentionSince: m.attention_since, inputs: m.inputs, regions: m.regions, shots: m.shots, attention: m.attention });
        break;
      case 'preview': this.ev.preview(m.uid, m.jpg); break;
      case 'stopped': this.ev.stopped(m.dir, this.state.projectId); if (!this.wanted) this.send({ cmd: 'quit' }); break;
      case 'renamed': this.ev.renamed(m.old, m.dir); break;
      case 'shots_changed': this.ev.changed(m.dir); break;
      case 'rename_failed': case 'error': this.ev.message('error', told(m)); break;
      case 'warning': this.ev.message('warning', told(m)); break;
    }
  }
}
