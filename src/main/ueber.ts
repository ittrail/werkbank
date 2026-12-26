/** Was die Aufnahme über den Bildschirm legt: Auswahl eines Bereichs, Rahmen um die Bereiche, der Hinweis „Wichtig“. Nichts davon ist in Aufnahmen und Bildschirmfreigaben zu sehen. */
import path from 'node:path';
import { BaseWindow, BrowserWindow, MessageChannelMain, screen, type BrowserWindowConstructorOptions, type MessagePortMain } from 'electron';
import type { Rect } from '../aufnahme/botschaft';
import { between, chosen, frames, rectOf, screenAt } from '../aufnahme/flaeche';
import type { FromOver, Shown } from '../aufnahme/ueber';
import type { Monitor } from '../aufnahme/win32';
import { t } from '../shared/i18n';
import { recorderSession } from './recorder-fenster';

const win32 = (): typeof import('../aufnahme/win32') => require('../aufnahme/win32');
/** Alle Bildschirme in echten Bildpunkten, der Hauptbildschirm zuerst */
export function monitors(): Monitor[] {
  return screen.getAllDisplays().map(({ bounds: b }) => { const r = screen.dipToScreenRect(null, b); return win32().monitorAt(r.x + (r.width >> 1), r.y + (r.height >> 1)); })
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.x - b.x || a.y - b.y);
}
/** Wo die Bildschirme liegen und ob etwas zu sehen sein soll. Prüfungen setzen eigene Testfenster an die Stelle der Bildschirme */
export interface Stage { monitors(): Monitor[]; show: boolean }

// resizable bleibt an: Sonst hält Electron die Größe auf ganzen skalierten Punkten fest, und put() träfe bei 125 oder 150 % nicht. Einen Rand zum Ziehen gibt es ohne thickFrame nicht
const PLAIN: BrowserWindowConstructorOptions = { show: false, frame: false, thickFrame: false, roundedCorners: false, hasShadow: false, skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false, enableLargerThanScreen: true };
/** Legt ein Fenster auf echte Bildpunkte. Electron rechnet mit skalierten und rundet; bei verschieden skalierten Bildschirmen landet es darum erst mit dem zweiten Schritt genau dort */
function put(w: BaseWindow, [x, y, width, height]: Rect): void { w.setBounds(screen.screenToDipRect(null, { x, y, width, height })); win32().place(w.getNativeWindowHandle(), [x, y, width, height]); }
/** Über allem, auch über Vollbild. In einer Fernsitzung ohne Schutz: Dort sähe ihn auch der Mensch nicht mehr */
function above(w: BaseWindow): void { w.setAlwaysOnTop(true, 'screen-saver'); if (!win32().isRemote()) w.setContentProtection(true); }
function page(o: BrowserWindowConstructorOptions, on: (m: FromOver) => void): { win: BrowserWindow; loaded: Promise<void> } {
  const win = new BrowserWindow({ ...PLAIN, backgroundColor: '#101010', ...o, webPreferences: { session: recorderSession(), preload: path.join(__dirname, 'aufnahme', 'ueber.js'), sandbox: true, backgroundThrottling: false, spellcheck: false, devTools: false } });
  above(win);
  win.webContents.on('will-navigate', (e) => e.preventDefault()); win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.ipc.on('ueber', (_e, m: FromOver) => on(m));
  return { win, loaded: win.loadFile(path.join(__dirname, 'aufnahme', 'ueber.html')) };
}

/** Ein Rechteck mit der Maus aufziehen, über alle Bildschirme hinweg und auf einem eingefrorenen Bild. Klick = ganzer Bildschirm, Esc oder rechte Taste = abbrechen */
export class Selection {
  private wins: BrowserWindow[] = [];
  private done?: (rect: Rect | undefined) => void;
  private late?: NodeJS.Timeout;
  /** freeze: hält diese Bildschirme fest und schickt jedes Bild an seinen Anschluss */
  constructor(private stage: Stage, private freeze: (rects: Rect[], ports: MessagePortMain[]) => Promise<void>) {}
  get active(): boolean { return !!this.done; }

  async open(what: string, done: (rect: Rect | undefined) => void): Promise<void> {
    if (this.done) return;
    this.done = done;
    this.late = setTimeout(() => { console.error('Auswahl: Das Bild vom Bildschirm kam nicht an'); this.finish(); }, 8000);
    const all = this.stage.monitors(), lines = all.map(() => new MessageChannelMain()), p = screen.dipToScreenPoint(screen.getCursorScreenPoint()), here = all.indexOf(screenAt(all, [p.x, p.y]));
    // Zuerst, und erst danach die Fenster: Es gilt der Augenblick, in dem die Taste gedrückt wurde
    await this.freeze(all.map(rectOf), lines.map((l) => l.port1));
    if (this.done !== done) return; // inzwischen abgebrochen
    let waiting = all.length;
    this.wins = all.map((m, i) => {
      const tell = (box: Rect | null, skip = -1): void => this.wins.forEach((w, k) => { if (k !== skip) w.webContents.send('zug', box); });
      const { win, loaded } = page({ title: t('recorder.selectWindow') }, (x) => {
        if (x.ev === 'cancel') this.finish();
        else if (x.ev === 'drag') tell(between(x.from, x.to), i);
        else if (x.ev === 'end') { const r = chosen(all, x.from, x.to); if (r) this.finish(r); else tell(null); }
        else if (x.ev === 'ready' && !--waiting) this.show(here);
      });
      put(win, rectOf(m));
      const shown: Shown = { screen: { x: m.x, y: m.y, width: m.width, height: m.height }, help: i === here ? `${what}   ·   ${t('recorder.selectHelp')}` : '' };
      loaded.then(() => win.webContents.postMessage('auswahl', shown, [lines[i].port2])).catch((e) => { if (this.wins.includes(win)) { console.error('Auswahl:', e); this.finish(); } });
      return win;
    });
  }
  private show(here: number): void {
    clearTimeout(this.late);
    if (this.stage.show) this.wins.forEach((w, i) => { if (i !== here) w.showInactive(); });
    if (this.stage.show) { this.wins[here].show(); this.wins[here].focus(); } // zuletzt, damit Esc dort ankommt
  }
  cancel(): void { this.finish(); }
  private finish(rect?: Rect): void {
    const done = this.done;
    if (!done) return;
    clearTimeout(this.late);
    this.done = undefined;
    for (const w of this.wins.splice(0)) w.destroy();
    done(rect);
  }
}

/** Rahmen um die gewählten Bereiche: gestrichelt, solange nur vorgemerkt, durchgezogen während der Aufnahme. Fenster ohne Seite, die Balken sind ihre Form; dazwischen ist nichts, was Klicks abfängt */
export class Frames {
  private now = new Map<number, { key: string; wins: BaseWindow[] }>();
  constructor(private stage: Stage) {}
  show(areas: { uid: number; rect: Rect; on: boolean }[]): void {
    if (!this.stage.show) return;
    for (const uid of [...this.now.keys()]) if (!areas.some((a) => a.uid === uid)) this.drop(uid);
    for (const a of areas) {
      const key = JSON.stringify([a.rect, a.on]), old = this.now.get(a.uid);
      if (old?.key === key) continue;
      const wins = frames(a.rect, this.stage.monitors(), !win32().isRemote(), !a.on).map(({ window, bars }) => {
        const w = new BaseWindow({ ...PLAIN, focusable: false, backgroundColor: a.on ? '#e65100' : '#ffb074' });
        above(w); w.setIgnoreMouseEvents(true); put(w, window);
        // Die Form zählt in skalierten Punkten, der Spalt zum Bereich fängt das Runden auf
        const k = screen.getDisplayMatching(w.getBounds()).scaleFactor;
        w.setShape(bars.map(([x, y, width, height]) => ({ x: Math.floor(x / k), y: Math.floor(y / k), width: Math.max(1, Math.round(width / k)), height: Math.max(1, Math.round(height / k)) })));
        w.showInactive();
        return w;
      });
      this.drop(a.uid); // erst jetzt, sonst flackert der Wechsel von gestrichelt auf durchgezogen
      this.now.set(a.uid, { key, wins });
    }
  }
  private drop(uid: number): void { for (const w of this.now.get(uid)?.wins ?? []) w.destroy(); this.now.delete(uid); }
  clear(): void { for (const uid of [...this.now.keys()]) this.drop(uid); }
}

/** Kleiner Hinweis oben am Hauptbildschirm. Nimmt nie den Fokus */
export class Badge {
  private win?: BrowserWindow;
  private loaded?: Promise<void>;
  private hiding?: NodeJS.Timeout;
  private width = 0;
  private text = '';
  constructor(private stage: Stage, private click: () => void) {}
  /** seconds: danach verschwindet er von selbst und ist grau statt orange */
  show(text: string, seconds?: number): void {
    if (!this.stage.show) return;
    if (!seconds && !this.hiding && this.win && this.text === text) return;
    clearTimeout(this.hiding); this.text = text;
    if (!this.win) { const p = page({ title: t('recorder.badgeWindow'), focusable: false, width: 10, height: 10 }, (m) => { if (m.ev === 'size') this.fit(m.w, m.h); else if (m.ev === 'click' && !this.hiding) this.click(); }); this.win = p.win; this.loaded = p.loaded; }
    this.hiding = seconds ? setTimeout(() => this.hide(), seconds * 1000) : undefined;
    const w = this.win; void this.loaded!.then(() => { if (!w.isDestroyed()) w.webContents.send('hinweis', { text, quiet: !!seconds }); }).catch((e) => console.error('Hinweis:', e));
  }
  private fit(w: number, h: number): void {
    const win = this.win, m = this.stage.monitors()[0], k = m.scale;
    if (!win || win.isDestroyed()) return;
    if (this.width !== w) { this.width = w; const pw = Math.round(w * k); put(win, [m.x + (m.width - pw >> 1), m.y + Math.round(8 * k), pw, Math.round(h * k)]); }
    if (!win.isVisible()) win.showInactive();
  }
  hide(): void { clearTimeout(this.hiding); this.hiding = undefined; this.win?.destroy(); this.win = undefined; this.width = 0; }
}
