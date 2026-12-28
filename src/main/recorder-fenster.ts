/** Das versteckte Fenster, in dem die Aufnahme läuft: eigener Prozess, eigene Sitzung, lädt nur seine eine Datei. */
import path from 'node:path';
import { app, BrowserWindow, session, type MessagePortMain, type Session, type WebContents } from 'electron';
import type { FromRec, Rect, ToRec } from '../aufnahme/botschaft';
import { now } from '../aufnahme/video';
import { source, stills, WINDOWS } from './schirm';

/** Eine Prüfung hört nie hin: Ton gibt es dort nur mit der Attrappe von Chromium, und die tritt auch an die Stelle des Systemtons */
export const mayListen = (): boolean => !process.env.WERKBANK_TEST || app.commandLine.hasSwitch('use-fake-device-for-media-stream');
/** Eigene Sitzung für alle Fenster der Aufnahme: kein Speicher und keine Erlaubnis, außer Ton und Bildschirm für das eine Fenster, das aufnimmt */
export function recorderSession(): Session {
  const ses = session.fromPartition('werkbank-aufnahme'), listens = (wc: WebContents | null): boolean => !!wc && wc === ear?.deref() && mayListen(), looks = (wc: WebContents | null): boolean => !WINDOWS && !!wc && wc === ear?.deref();
  ses.setPermissionRequestHandler((wc, what, ok, d) => ok(what === 'display-capture' ? listens(wc) || looks(wc) : listens(wc) && what === 'media' && !('mediaTypes' in d && d.mediaTypes?.includes('video')))); ses.setPermissionCheckHandler((wc, what, _from, d) => listens(wc) && what === 'media' && d.mediaType !== 'video');
  // Zum Systemton verlangt Chromium ein Bild. Es ist das der eigenen leeren Seite, der Bildschirm bleibt zu. Ohne Ton geht es um den Bildschirm selbst, und den gibt es so nur außerhalb von Windows
  ses.setDisplayMediaRequestHandler((r, cb) => {
    const wc = ear?.deref(), mine = !!r.frame && r.frame === wc?.mainFrame;
    if (mine && r.audioRequested && mayListen()) cb({ video: r.frame!, audio: 'loopback' });
    else if (mine && !r.audioRequested && looks(wc!) && eyeOn !== undefined) void source(eyeOn).then((s) => cb(s ? { video: s } : {}), (e) => { console.error('Bildschirm:', e); cb({}); });
    else cb({});
  });
  return ses;
}
let ear: WeakRef<WebContents> | undefined;
/** Den Bildschirm mit dieser Nummer meint die nächste Anfrage */
let eyeOn: number | undefined;

export class RecorderWindow {
  private win: BrowserWindow;
  /** gone: Der Prozess ist unerwartet weg */
  constructor(on: (m: FromRec) => void, gone: (why: string) => void, dir = path.join(__dirname, 'aufnahme')) {
    // Node-Zugriff braucht es für Dateien und die Systemaufrufe. Darum gibt es hier keine fremde Seite, keine Navigation und kein zweites Fenster
    const w = this.win = new BrowserWindow({ show: false, skipTaskbar: true, focusable: false, title: 'Werkbank Aufnahme', webPreferences: { session: recorderSession(), nodeIntegration: true, nodeIntegrationInWorker: true, contextIsolation: false, sandbox: false, backgroundThrottling: false, spellcheck: false, devTools: false } });
    ear = new WeakRef(w.webContents);
    w.webContents.on('will-navigate', (e) => e.preventDefault()); w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-attach-webview', (e) => e.preventDefault());
    w.webContents.ipc.on('aufnahme', (_e, m: FromRec) => on(m));
    w.webContents.ipc.handle('schirm', (_e, id: number) => { eyeOn = id; });
    w.webContents.on('console-message', (e) => { if (e.level === 'error') console.error('Aufnahme:', e.message); });
    w.webContents.on('render-process-gone', (_e, d) => { if (!w.isDestroyed()) gone(d.reason); });
    w.loadFile(path.join(dir, 'fenster.html')).catch((e: Error) => { if (!w.isDestroyed()) gone(e.message); });
  }
  send(m: ToRec): void { if (!this.win.isDestroyed()) this.win.webContents.send('aufnahme', m); }
  /** Hält diese Bildschirme für eine Auswahl oder einen Screenshot fest und meldet sich, sobald das geschehen ist. Jedes Bild geht ohne Umweg an seinen Anschluss */
  async freeze(rects: Rect[], ports: MessagePortMain[] = []): Promise<void> {
    const data = WINDOWS ? undefined : await stills(rects), have = data && { at: now(), data };
    return new Promise((ok) => { if (this.win.isDestroyed()) return; const wc = this.win.webContents; wc.ipc.once('frozen', () => ok()); wc.postMessage('freeze', have ? { rects, ...have } : { rects }, ports); });
  }
  /** Hängt es, stirbt der Prozess; gone meldet dann, dass seine Dateien frei sind */
  kill(): void { if (!this.win.isDestroyed()) this.win.webContents.forcefullyCrashRenderer(); }
  close(): void { if (!this.win.isDestroyed()) this.win.destroy(); }
}
