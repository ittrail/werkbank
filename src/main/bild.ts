/** Fenster „Screenshot bearbeiten“, eines je Screenshot. Ein gewöhnliches Fenster ohne Zugriff auf Node; gespeichert wird hier. */
import fs from 'node:fs';
import path from 'node:path';
import { BrowserWindow, screen } from 'electron';
import type { Edited, Look, Shown } from '../aufnahme/bild-bruecke';
import type { Session } from '../aufnahme/sitzung';
import { getLang, locale } from '../shared/i18n';
import { recorderSession } from './recorder-fenster';

/** Antwortet die Seite so lange nicht, geht das Fenster ohne sie zu */
const LATE_MS = 10_000;
interface Editor { win: BrowserWindow; /** Speichert und schließt. Erfüllt sich auch, wenn das Speichern scheitert: Dann bleibt das Fenster mit der Meldung stehen */ finish(): Promise<void> }

export class ShotEditors {
  private open = new Map<string, Editor>();
  /** show: false in Prüfungen, dann geht kein Fenster auf */
  constructor(private show: boolean, private dark: () => boolean) {}
  private look(): Look { return { lang: getLang(), region: [locale()], dark: this.dark() }; }

  /** changed: gespeichert oder gelöscht */
  edit(s: Session, id: string, changed: () => void): void {
    const shot = s.shots.get(id), key = `${s.stamp}/${s.epoch}/${id}`, have = this.open.get(key)?.win;
    if (have) { if (this.show) { if (have.isMinimized()) have.restore(); have.show(); have.focus(); } return; }
    if (!shot) return;
    const { x, y, width, height } = shot.region as { x: number; y: number; width: number; height: number }, d = screen.getDisplayMatching(screen.screenToDipRect(null, { x, y, width, height })), area = d.workArea;
    // So groß, dass das Bild in Originalgröße hineinpasst, wenn der Bildschirm es hergibt
    const w = Math.round(Math.min(area.width * 0.9, Math.max(760, width / d.scaleFactor + 40))), h = Math.round(Math.min(area.height * 0.9, Math.max(560, height / d.scaleFactor + 330)));
    const win = new BrowserWindow({ x: area.x + (area.width - w >> 1), y: area.y + (area.height - h >> 1), width: w, height: h, minWidth: 560, minHeight: 440, show: false, title: 'Werkbank', backgroundColor: this.look().dark ? '#1A211D' : '#F4F6F0', autoHideMenuBar: true,
      webPreferences: { session: recorderSession(), preload: path.join(__dirname, 'aufnahme', 'bild.js'), sandbox: true, contextIsolation: true, spellcheck: false, devTools: false, backgroundThrottling: this.show } });
    let loaded = false, failed = false, late: NodeJS.Timeout | undefined, told = (): void => {};
    const end = (): void => { clearTimeout(late); this.open.delete(key); if (!win.isDestroyed()) win.destroy(); told(); };
    const finish = (): Promise<void> => new Promise((ok) => {
      const before = told; told = () => { before(); ok(); };
      if (!loaded || win.isDestroyed()) { end(); return; }
      win.webContents.send('close'); clearTimeout(late); late = setTimeout(() => { console.error('Screenshot bearbeiten: Die Seite antwortet nicht'); end(); }, LATE_MS);
    });
    /** Führt aus, was die Seite will, und schließt danach. Die Seite bekommt gesagt, was nicht ging, und bleibt offen */
    const last = (what: () => void): string => {
      clearTimeout(late);
      try { what(); } catch (e) { console.error('Screenshot:', e); failed = true; told(); told = () => {}; return (e as Error).message; }
      setImmediate(end); return '';
    };
    const { ipc } = win.webContents;
    ipc.handle('load', (): Shown => { const m = s.shots.get(id)!, png = fs.readFileSync(s.path(m.file)); loaded = true; return { ...this.look(), png, t: m.t, marks: m.annotations, description: m.description }; });
    ipc.handle('save', (_e, x?: Edited) => last(() => { if (x) { failed = false; s.describe(id, x.marks, x.description, x.png); changed(); } }));
    ipc.handle('remove', () => last(() => { s.dropShot(id); changed(); }));
    win.webContents.on('will-navigate', (e) => e.preventDefault()); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.webContents.on('render-process-gone', (_e, x) => { console.error('Screenshot bearbeiten abgestürzt:', x.reason); end(); });
    win.on('close', (e) => { e.preventDefault(); if (failed) end(); else void finish(); }); // Schließen heißt speichern. Nur wenn das eben scheiterte, geht es ohne
    win.once('ready-to-show', () => { if (this.show) { win.show(); win.focus(); } });
    this.open.set(key, { win, finish });
    win.loadFile(path.join(__dirname, 'ui', 'bild.html')).catch((e) => { if (!win.isDestroyed()) { console.error('Screenshot bearbeiten:', e); end(); } });
  }
  /** Sprache oder Farben haben sich geändert */
  relook(): void { for (const { win } of this.open.values()) win.webContents.send('look', this.look()); }
  /** Alle speichern und schließen, bevor die Aufnahme oder die App endet */
  async finish(): Promise<void> { await Promise.all([...this.open.values()].map((e) => e.finish())); }
}
