/** Eine Aufnahme auf der Platte: Ordner, session.json, attention.json und die Angaben zu Videos und Screenshots. Aufbau und Namen wie beim Recorder in Python (recorder/session.py), damit jede Fassung von Werkbank sie liest. */
import fs from 'node:fs';
import path from 'node:path';
import { replaceFile } from '../kern/schreiben';
import { t as text } from '../shared/i18n';
import type { Rect } from './botschaft';
import type { Line } from './ereignis';
import type { Mark } from './marken';
import { mend } from './mp4';
import { SOUND } from './ton';
import { fit, now } from './video';
import type { Monitor } from './win32';

const INVALID = '<>:"/\\|?*';
const TIMELINE = 'timeline.jsonl';
const pad = (n: number, w = 2): string => String(n).padStart(w, '0'), ms3 = (s: number): number => Math.round(s * 1000) / 1000;
/** Ortszeit mit Abstand zu UTC: 2026-12-25T10:03:12.345+01:00 */
export function wallIso(epochS: number): string {
  const d = new Date(Math.round(epochS * 1000)), off = -d.getTimezoneOffset(), a = Math.abs(off);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}.${pad(d.getMilliseconds(), 3)}${off < 0 ? '-' : '+'}${pad(Math.floor(a / 60))}:${pad(a % 60)}`;
}
/** Ganz oder gar nicht. Auf einer vollen Platte bleibt nicht auch noch das halbe Stück liegen */
function write(file: string, data: unknown): void {
  try { replaceFile(file, JSON.stringify(data, null, 2)); } catch (e) { try { fs.rmSync(file + '.tmp', { force: true }); } catch { /* gesperrt */ } throw e; }
}
const read = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return undefined; } };

/** Der Name, bereinigt, oder was daran nicht geht */
export function folderName(name: string): { name: string } | { wrong: 'nameEmpty' | 'nameChars' | 'nameEnd'; chars: string } {
  const n = name.trim(), wrong = !n ? 'nameEmpty' : [...n].some((c) => INVALID.includes(c) || c < ' ') ? 'nameChars' : n.endsWith('.') ? 'nameEnd' : undefined;
  return wrong ? { wrong, chars: INVALID } : { name: n };
}

export interface SessionInfo { project: string; fps: number; cursor: boolean; aec: boolean; noise: boolean; monitors: Monitor[]; virtualScreen: Rect; dpi: number }
export interface VideoInfo { id: string; video: string; meta: string; region: Region; added_t: number; start_offset_s: number | null; stop_offset_s: number | null; frame_count?: number; removed_t?: number; error?: string }
interface Region { x: number; y: number; width: number; height: number }
export interface Shot { id: string; t: number; file: string; meta_file: string; description: string; annotated_file: string | null; annotations: Mark[]; [more: string]: unknown }
interface Important { nr: number; start: number; start_wall: string; end: number | null; end_wall: string | null; duration_s: number | null }

export class Session {
  dir: string;
  /** Beginnt den Namen der Tonspuren, auch nach dem Umbenennen des Ordners */
  readonly stamp: string;
  /** Beginn auf der Uhr now() und als Zeit seit 1970 */
  readonly t0 = now();
  readonly epoch = Date.now() / 1000;
  readonly videos = new Map<string, VideoInfo>();
  readonly shots = new Map<string, Shot>();
  readonly important: Important[] = [];
  private metas = new Map<string, Record<string, unknown>>();
  private videoN = 0;
  private shotN = 0;
  private pictureN = 0;
  private data: Record<string, any>;

  constructor(parent: string, private info: SessionInfo) {
    const d = new Date(this.epoch * 1000);
    this.stamp = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
    fs.mkdirSync(parent, { recursive: true });
    for (let n = 1; ; n++) {
      this.dir = path.join(parent, n > 1 ? `${this.stamp}_${n}` : this.stamp);
      try { fs.mkdirSync(this.dir); break; } catch (e) { if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e; }
    }
    const key = (k: string): string => text('recorder.hotkey', { key: k });
    this.data = {
      app: 'Werkbank', format_version: 1, name: '', t0_wall: wallIso(this.epoch), t0_epoch: this.epoch, clock: text('recorder.fileClock'), coords: text('recorder.fileCoords'), ended_wall: null, duration_s: null,
      monitors: info.monitors, audio: [], input_log: null, attention: 'attention.json', videos: [], screenshots: [], project: info.project, virtual_screen: info.virtualScreen, dpi_awareness: info.dpi,
      hotkeys: { attention: key('A'), screenshot: key('S'), region: key('V') },
      settings: { format: SOUND, echo_cancellation: info.aec, noise_suppression: info.noise, video_fps: info.fps, cursor_in_video: info.cursor },
    };
  }

  /** Sekunden seit Beginn */
  t(at = now()): number { return Math.round(at - this.t0) / 1000; }
  wall(t: number): string { return wallIso(this.epoch + t); }
  path(...p: string[]): string { return path.join(this.dir, ...p); }

  save(): void {
    Object.assign(this.data, { name: path.basename(this.dir), videos: [...this.videos.values()], screenshots: this.list().map((m) => ({ id: m.id, t: m.t, file: m.file, meta: m.meta_file, description: m.description })) });
    write(this.path('session.json'), this.data);
  }
  finish(t: number): void { Object.assign(this.data, { ended_wall: this.wall(t), duration_s: t }); this.save(); }
  /** Wirft, wenn es den Namen dort schon gibt (EEXIST) oder etwas im Ordner offen ist */
  rename(name: string): void {
    const to = path.join(path.dirname(this.dir), name);
    if (to === this.dir) return;
    if (to.toLowerCase() !== this.dir.toLowerCase() && fs.existsSync(to)) throw Object.assign(new Error(name), { code: 'EEXIST' });
    fs.renameSync(this.dir, to);
    this.dir = to;
    this.save();
  }
  /** Eine Zeile mehr in timeline.jsonl. Nur angehängt, darum nach einem Absturz lesbar; geordnet wird beim Lesen */
  event(l: Line): void {
    fs.appendFileSync(this.path(TIMELINE), JSON.stringify(l) + '\n');
    if (!this.data.timeline) { this.data.timeline = TIMELINE; this.save(); }
  }
  nextPicture(): string { fs.mkdirSync(this.path('timeline'), { recursive: true }); return `timeline/${pad(++this.pictureN, 4)}.png`; }
  log(who: string, what: string): void { try { fs.appendFileSync(this.path('fehler.log'), `--- ${this.wall(this.t())} ${who}\n${what}\n\n`); } catch { /* volle Platte */ } }

  /* ---- Wichtiges */
  get marking(): Important | undefined { const a = this.important.at(-1); return a?.end === null ? a : undefined; }
  mark(on: boolean, t: number): void {
    const a = this.marking;
    if (on === !!a) return;
    if (a) Object.assign(a, { end: t, end_wall: this.wall(t), duration_s: ms3(t - a.start) }); else this.important.push({ nr: this.important.length + 1, start: t, start_wall: this.wall(t), end: null, end_wall: null, duration_s: null });
    write(this.path('attention.json'), { description: text('recorder.fileAttention'), intervals: this.important });
    if (a) this.event({ t: a.start, kind: 'important', end: t });
  }

  /* ---- Videos: Das Fenster schreibt mp4 und csv, die Angaben dazu stehen hier */
  addVideo([x, y, w, h]: Rect, label: string, monitor: Monitor): string {
    const id = `video_${pad(++this.videoN)}`, region = { x, y, width: Math.max(2, w - w % 2), height: Math.max(2, h - h % 2) }, scale = Math.round(fit(region.width, region.height)[0] / region.width * 1e4) / 1e4;
    this.videos.set(id, { id, video: `videos/${id}.mp4`, meta: `videos/${id}.json`, region, added_t: this.t(), start_offset_s: null, stop_offset_s: null });
    this.metas.set(id, {
      id, label, video: `${id}.mp4`, frames_csv: `${id}.frames.csv`, region, monitor, dpi_awareness: this.info.dpi, scale, coords: scale === 1 ? text('recorder.fileVideoCoords') : text('recorder.fileVideoCoordsScaled', { scale: String(scale) }),
      sync: text('recorder.fileVideoSync'), fps_target: this.info.fps, cursor_drawn: this.info.cursor, codec: text('recorder.fileVideoCodec'), status: 'starting', start_offset_s: null, start_wall: null, stop_offset_s: null, stop_wall: null, frame_count: 0,
    });
    fs.mkdirSync(this.path('videos'), { recursive: true });
    return id;
  }
  private meta(id: string, more: object): void { const m = Object.assign(this.metas.get(id)!, more); write(this.path('videos', `${id}.json`), m); }
  videoStarted(id: string, t: number): void { this.videos.get(id)!.start_offset_s = t; this.meta(id, { status: 'recording', start_offset_s: t, start_wall: this.wall(t) }); }
  videoEnded(id: string, t: number, frames: number, error?: string): void {
    Object.assign(this.videos.get(id)!, { stop_offset_s: t, frame_count: frames, ...(error ? { error } : {}) });
    this.meta(id, { status: error ? 'error' : 'done', stop_offset_s: t, stop_wall: this.wall(t), frame_count: frames, ...(error ? { error } : {}) });
  }

  /* ---- Ton */
  sound(a: { kind: 'mic' | 'system'; file: string; device: string; startS: number; rate: number; channels: number; samples: number }): void {
    const rest = (this.data.audio as { kind: string }[]).filter((x) => x.kind !== a.kind);
    this.data.audio = [...rest, { kind: a.kind, file: a.file, device: a.device, sample_rate: a.rate, channels: a.channels, start_offset_s: a.startS, samples: a.samples, duration_s: ms3(a.samples / a.rate), sync: text('recorder.fileAudioSync') }];
  }

  /* ---- Screenshots */
  list(): Shot[] { return [...this.shots.values()].sort((a, b) => a.t - b.t); }
  nextShot(): string { fs.mkdirSync(this.path('screenshots'), { recursive: true }); return `shot_${pad(++this.shotN, 3)}`; }
  /** Das Bild liegt schon auf der Platte. at: wann es entstand, t: wann es verlangt wurde */
  addShot(id: string, [x, y, width, height]: Rect, t: number, at: number): void {
    const m: Shot = { id, t, wall: this.wall(t), t_capture: at, region: { x, y, width, height }, file: `screenshots/${id}.png`, annotated_file: null, meta_file: `screenshots/${id}.json`, description: '', annotations: [], note: text('recorder.fileShot') };
    this.shots.set(id, m);
    write(this.path(m.meta_file), m);
    this.save(); this.event({ t, kind: 'screenshot', file: m.file });
  }
  /** Markierungen und Beschreibung nachtragen. png: das Bild samt Markierungen, wenn es welche gibt. Das Original bleibt */
  describe(id: string, marks: Mark[], description: string, png?: Uint8Array): void {
    const m = this.shots.get(id)!, file = `screenshots/${id}_annotated.png`;
    if (png) replaceFile(this.path(file), png); else fs.rmSync(this.path(file), { force: true });
    Object.assign(m, { annotations: marks, description, annotated_file: png ? file : null, edited_wall: wallIso(Date.now() / 1000) });
    write(this.path(m.meta_file), m);
    this.save();
  }
  dropShot(id: string): void {
    const m = this.shots.get(id);
    if (!m) return;
    this.shots.delete(id); this.save(); // zuerst aus der Liste: Bleibt eine Datei gesperrt liegen, verweist nichts mehr auf sie
    for (const f of [m.file, m.annotated_file, m.meta_file]) if (f) fs.rmSync(this.path(f), { force: true });
  }
  /** Nach einem Absturz hat mendSession mehr in die Datei geschrieben, als hier steht. Wer danach noch einen Screenshot bearbeitet, darf es nicht überschreiben */
  adopt(): void { const j = read(this.path('session.json')); if (!j) return; this.data = j; this.videos.clear(); for (const v of j.videos) this.videos.set(v.id, v); }
}

/**
 * Schließt eine Aufnahme ab, die mittendrin abbrach: Dateien bis zum letzten ganzen Stück, Enden und Dauer nachgetragen. Darf mehrmals laufen.
 * Wirft, wenn sich etwas noch nicht retten ließ, etwa weil die Datei gesperrt ist; alles andere ist dann trotzdem schon gespeichert.
 */
export function mendSession(dir: string): void {
  const s = read(path.join(dir, 'session.json')); let end = 0, failed: Error | undefined;
  if (!s) return;
  /** Zahl und Länge; 0, wenn es die Datei nicht gibt oder nichts darin steht */
  const save = (file: string): { count: number; endS: number } | undefined => {
    if (!fs.existsSync(file)) return { count: 0, endS: 0 };
    try { const m = mend(file); if (!m.count) fs.rmSync(file); return m; } catch (e) { failed ??= e as Error; return undefined; }
  };
  for (const v of (s.videos ?? []) as VideoInfo[]) {
    const file = path.join(dir, v.video), list = file.replace(/mp4$/, 'frames.csv'), m = save(file);
    let rows: string[] = []; try { rows = fs.readFileSync(list, 'utf8').split('\n').slice(0, -1); } catch { /* fehlt */ }
    if (!m) continue;
    try { if (!m.count) fs.rmSync(list, { force: true }); else if (rows.length > m.count + 1) fs.writeFileSync(list, rows.slice(0, m.count + 1).join('\n') + '\n'); } catch (e) { failed ??= e as Error; }
    if (v.stop_offset_s === null && m.count) {
      v.start_offset_s ??= Number(rows[1]?.split(',')[2]) || v.added_t; v.stop_offset_s = ms3(v.start_offset_s + m.endS); v.frame_count = m.count;
      const file = path.join(dir, v.meta), meta = read(file) ?? { id: v.id, video: path.basename(v.video), region: v.region };
      try { write(file, { ...meta, status: 'recovered', start_offset_s: v.start_offset_s, stop_offset_s: v.stop_offset_s, stop_wall: wallIso(s.t0_epoch + v.stop_offset_s), frame_count: m.count }); } catch (e) { failed ??= e as Error; }
    }
    end = Math.max(end, v.stop_offset_s ?? 0);
  }
  s.audio = (s.audio ?? []).filter((a: any) => {
    const m = save(path.join(dir, a.file));
    if (m?.count) { a.samples = Math.round(m.endS * a.sample_rate); a.duration_s = ms3(m.endS); end = Math.max(end, a.start_offset_s + a.duration_s); }
    return !m || m.count;
  });
  const file = path.join(dir, 'attention.json'), marks = read(file), open = marks?.intervals?.at(-1) as Important | undefined;
  for (const t of [...(s.screenshots ?? []).map((x: Shot) => x.t), open?.end ?? open?.start ?? 0]) end = Math.max(end, t);
  if (s.ended_wall === null) Object.assign(s, { duration_s: ms3(end), ended_wall: wallIso(s.t0_epoch + end) });
  if (open?.end === null) { try { fs.appendFileSync(path.join(dir, TIMELINE), JSON.stringify({ t: open.start, kind: 'important', end: s.duration_s }) + '\n'); s.timeline = TIMELINE; } catch (e) { failed ??= e as Error; } }
  if (open?.end === null) write(file, { ...marks, intervals: [...marks.intervals.slice(0, -1), { ...open, end: s.duration_s, end_wall: s.ended_wall, duration_s: ms3(s.duration_s - open.start) }] });
  write(path.join(dir, 'session.json'), s);
  if (failed) throw failed;
}
