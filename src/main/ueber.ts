/** Was die Aufnahme über den Bildschirm legt: Auswahl eines Bereichs, Rahmen um die Bereiche, der Hinweis „Wichtig“. Unter Windows ist nichts davon in Aufnahmen und Bildschirmfreigaben zu sehen. Anderswo lässt sich das nicht verlangen (schirm.ts), dort weicht es den Bereichen aus. */
import path from 'node:path';
import { BaseWindow, BrowserWindow, globalShortcut, MessageChannelMain, screen, type BrowserWindowConstructorOptions, type MessagePortMain } from 'electron';
import type { Rect } from '../aufnahme/botschaft';
import { between, chosen, clear, frames, rectOf, screenAt, spot } from '../aufnahme/flaeche';
import type { FromOver, Shown } from '../aufnahme/ueber';
import type { Monitor } from '../aufnahme/win32';
import { t } from '../shared/i18n';
import { recorderSession } from './recorder-fenster';
import { canHide, pointer, put, WINDOWS } from './schirm';

/** Wo die Bildschirme liegen und ob etwas zu sehen sein soll. Prüfungen setzen eigene Testfenster an die Stelle der Bildschirme */
export interface Stage { monitors(): Monitor[]; show: boolean }

// resizable bleibt an: Sonst hält Electron die Größe auf ganzen skalierten Punkten fest, und put() träfe bei 125 oder 150 % nicht. Einen Rand zum Ziehen gibt es ohne thickFrame nicht
const PLAIN: BrowserWindowConstructorOptions = { show: false, frame: false, thickFrame: false, roundedCorners: false, hasShadow: false, skipTaskbar: true, minimizable: false, maximizable: false, fullscreenable: false, enableLargerThanScreen: true };
/** Über allem, auch über Vollbild. In einer Fernsitzung ohne Schutz: Dort sähe ihn auch der Mensch nicht mehr */
function above(w: BaseWindow): void { w.setAlwaysOnTop(true, 'screen-saver'); if (canHide()) w.setContentProtection(true); }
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
  private esc = false;
  /** freeze: hält diese Bildschirme fest und schickt jedes Bild an seinen Anschluss */
  constructor(private stage: Stage, private freeze: (rects: Rect[], ports: MessagePortMain[]) => Promise<void>) {}
  get active(): boolean { return !!this.done; }

  async open(what: string, done: (rect: Rect | undefined) => void): Promise<void> {
    if (this.done) return;
    this.done = done;
    this.late = setTimeout(() => { console.error('Auswahl: Das Bild vom Bildschirm kam nicht an'); this.finish(); }, 8000);
    const all = this.stage.monitors(), lines = all.map(() => new MessageChannelMain()), here = all.indexOf(screenAt(all, pointer()));
    // Zuerst, und erst danach die Fenster: Es gilt der Augenblick, in dem die Taste gedrückt wurde
    try { await this.freeze(all.map(rectOf), lines.map((l) => l.port1)); } catch (e) { console.error('Auswahl:', e); if (this.done === done) this.finish(); return; }
    if (this.done !== done) return; // inzwischen abgebrochen
    let waiting = all.length;
    this.wins = all.map((m, i) => {
      const tell = (box: Rect | null, skip = -1): void => this.wins.forEach((w, k) => { if (k !== skip) w.webContents.send('zug', box); });
      // Ohne Fokus heißt unter X11: ohne Fensterverwaltung. Nur so liegt es genau auf dem Bildschirm, auch über Leisten, und verschwindet ohne Ausblenden
      const { win, loaded } = page({ title: t('recorder.selectWindow'), ...(!WINDOWS && { focusable: false }) }, (x) => {
        if (x.ev === 'cancel') this.finish();
        else if (x.ev === 'drag') tell(between(x.from, x.to), i);
        else if (x.ev === 'end') { const r = chosen(all, x.from, x.to); if (r) this.finish(r); else tell(null); }
        else if (x.ev === 'ready' && !--waiting) this.show(here);
      });
      const [x, y, w, h] = rectOf(m), over = process.platform === 'linux' ? 1 : 0; put(win, [x, y, w + over, h + over]); // genau so groß wie der Bildschirm macht Chromium unter X11 keines: Es nähme ihm rechts und unten einen Punkt
      const shown: Shown = { screen: { x: m.x, y: m.y, width: m.width, height: m.height }, help: i === here ? `${what}   ·   ${t('recorder.selectHelp')}` : '' };
      loaded.then(() => win.webContents.postMessage('auswahl', shown, [lines[i].port2])).catch((e) => { if (this.wins.includes(win)) { console.error('Auswahl:', e); this.finish(); } });
      return win;
    });
  }
  private show(here: number): void {
    clearTimeout(this.late);
    if (this.stage.show) this.wins.forEach((w, i) => { if (i !== here) w.showInactive(); });
    if (this.stage.show && !WINDOWS) { this.wins[here].showInactive(); this.esc = globalShortcut.register('Escape', () => this.finish()); } // Tasten bekommt es ohne Fokus nicht
    else if (this.stage.show) { this.wins[here].show(); this.wins[here].focus(); } // zuletzt, damit Esc dort ankommt
  }
  cancel(): void { this.finish(); }
  private finish(rect?: Rect): void {
    const done = this.done;
    if (!done) return;
    clearTimeout(this.late);
    if (this.esc) { this.esc = false; globalShortcut.unregister('Escape'); }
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
      const key = JSON.stringify([a.rect, a.on, ...(WINDOWS ? [] : areas.map((x) => x.rect))]), old = this.now.get(a.uid);
      if (old?.key === key) continue;
      const wins = frames(a.rect, this.stage.monitors(), canHide(), !a.on).flatMap(({ window, bars }) => {
        if (WINDOWS) return [{ window, bars }];
        const free = clear(window, bars, areas.map((x) => x.rect)); // was in einem anderen Bereich läge, käme in dessen Film
        if (process.platform === 'darwin') return free.map(([x, y, w, h]) => ({ window: [window[0] + x, window[1] + y, w, h] as Rect, bars: [] })); // Fenster in beliebiger Form gibt es dort nicht
        return free.length ? [{ window, bars: free }] : [];
      }).map(({ window, bars }) => {
        const w = new BaseWindow({ ...PLAIN, focusable: false, backgroundColor: a.on ? '#e65100' : '#ffb074' });
        above(w); w.setIgnoreMouseEvents(true); put(w, window);
        // Die Form zählt in skalierten Punkten, der Spalt zum Bereich fängt das Runden auf
        const k = screen.getDisplayMatching(w.getBounds()).scaleFactor;
        if (bars.length) w.setShape(bars.map(([x, y, width, height]) => ({ x: Math.floor(x / k), y: Math.floor(y / k), width: Math.max(1, Math.round(width / k)), height: Math.max(1, Math.round(height / k)) })));
        w.showInactive();
        return w;
      });
      this.drop(a.uid); // erst jetzt, sonst flackert der Wechsel von gestrichelt auf durchgezogen
      this.now.set(a.uid, { key, wins });
    }
  }
  private drop(uid: number): void { for (const w of this.now.get(uid)?.wins ?? []) w.destroy(); this.now.delete(uid); }
  /** Für ein Standbild kurz weg. true = es war etwas zu sehen */
  veil(on: boolean): boolean { const all = [...this.now.values()].flatMap((x) => x.wins); for (const w of all) if (on) w.hide(); else w.showInactive(); return all.length > 0; }
  clear(): void { for (const uid of [...this.now.keys()]) this.drop(uid); }
}

/** Kleiner Hinweis oben am Hauptbildschirm, oder wo Platz ist, den keine Aufnahme sieht. Nimmt nie den Fokus */
export class Badge {
  private win?: BrowserWindow;
  private loaded?: Promise<void>;
  private hiding?: NodeJS.Timeout;
  private size: [number, number] = [0, 0];
  private at = '';
  private text = '';
  private veiled = false;
  /** taken: die Bereiche, die gerade gewählt sind */
  constructor(private stage: Stage, private click: () => void, private taken: () => Rect[] = () => []) {}
  /** seconds: danach verschwindet er von selbst und ist grau statt orange */
  show(text: string, seconds?: number): void {
    if (!this.stage.show) return;
    if (!seconds && !this.hiding && this.win && this.text === text) return;
    clearTimeout(this.hiding); this.text = text;
    if (!this.win) { const p = page({ title: t('recorder.badgeWindow'), focusable: false, width: 10, height: 10 }, (m) => { if (m.ev === 'size') this.fit(m.w, m.h); else if (m.ev === 'click' && !this.hiding) this.click(); }); this.win = p.win; this.loaded = p.loaded; }
    this.hiding = seconds ? setTimeout(() => this.hide(), seconds * 1000) : undefined;
    const w = this.win; void this.loaded!.then(() => { if (!w.isDestroyed()) w.webContents.send('hinweis', { text, quiet: !!seconds }); }).catch((e) => console.error('Hinweis:', e));
  }
  private fit(w: number, h: number): void { this.size = [w, h]; this.place(); }
  /** Auch, wenn sich die Bereiche ändern */
  place(): void {
    const win = this.win, all = this.stage.monitors(), m = all[0], k = m.scale, [w, h] = this.size;
    if (!win || win.isDestroyed() || !w) return;
    const at: Rect | undefined = WINDOWS ? [m.x + (m.width - Math.round(w * k) >> 1), m.y + Math.round(8 * k), Math.round(w * k), Math.round(h * k)] : spot(all, w, h, this.taken()), key = WINDOWS ? String(w) : String(at);
    if (at && this.at !== key) put(win, at);
    this.at = key;
    if (!at) win.hide(); else if (!win.isVisible() && !this.veiled) win.showInactive();
  }
  /** Für ein Standbild kurz weg. true = er war zu sehen */
  veil(on: boolean): boolean { const had = !!this.win?.isVisible(); this.veiled = on; if (on) this.win?.hide(); else this.place(); return had; }
  hide(): void { clearTimeout(this.hiding); this.hiding = undefined; this.win?.destroy(); this.win = undefined; this.size = [0, 0]; this.at = ''; }
}
