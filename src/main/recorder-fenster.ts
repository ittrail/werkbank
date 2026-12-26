/** Das versteckte Fenster, in dem die Aufnahme läuft: eigener Prozess, eigene Sitzung, lädt nur seine eine Datei. */
import path from 'node:path';
import { app, BrowserWindow, session, type MessagePortMain, type Session, type WebContents } from 'electron';
import type { FromRec, Rect, ToRec } from '../aufnahme/botschaft';

/** Eine Prüfung hört nie hin: Ton gibt es dort nur mit der Attrappe von Chromium, und die tritt auch an die Stelle des Systemtons */
export const mayListen = (): boolean => !process.env.WERKBANK_TEST || app.commandLine.hasSwitch('use-fake-device-for-media-stream');
/** Eigene Sitzung für alle Fenster der Aufnahme: kein Speicher und keine Erlaubnis, außer dem Ton für das eine Fenster, das aufnimmt */
export function recorderSession(): Session {
  const ses = session.fromPartition('werkbank-aufnahme'), listens = (wc: WebContents | null): boolean => !!wc && wc === ear?.deref() && mayListen();
  ses.setPermissionRequestHandler((wc, what, ok, d) => ok(listens(wc) && (what === 'display-capture' || (what === 'media' && !('mediaTypes' in d && d.mediaTypes?.includes('video')))))); ses.setPermissionCheckHandler((wc, what, _from, d) => listens(wc) && what === 'media' && d.mediaType !== 'video');
  // Das Bild dazu verlangt Chromium. Es ist das der eigenen leeren Seite, der Bildschirm bleibt zu
  ses.setDisplayMediaRequestHandler((r, cb) => { if (r.frame && r.frame === ear?.deref()?.mainFrame && mayListen()) cb({ video: r.frame, audio: 'loopback' }); else cb({}); });
  return ses;
}
let ear: WeakRef<WebContents> | undefined;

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
    w.webContents.on('console-message', (e) => { if (e.level === 'error') console.error('Aufnahme:', e.message); });
    w.webContents.on('render-process-gone', (_e, d) => { if (!w.isDestroyed()) gone(d.reason); });
    w.loadFile(path.join(dir, 'fenster.html')).catch((e: Error) => { if (!w.isDestroyed()) gone(e.message); });
  }
  send(m: ToRec): void { if (!this.win.isDestroyed()) this.win.webContents.send('aufnahme', m); }
  /** Hält diese Bildschirme für eine Auswahl fest und meldet sich, sobald das geschehen ist. Jedes Bild geht ohne Umweg an seinen Anschluss */
  freeze(rects: Rect[], ports: MessagePortMain[]): Promise<void> { return new Promise((ok) => { if (this.win.isDestroyed()) return; this.win.webContents.ipc.once('frozen', () => ok()); this.win.webContents.postMessage('freeze', rects, ports); }); }
  /** Hängt es, stirbt der Prozess; gone meldet dann, dass seine Dateien frei sind */
  kill(): void { if (!this.win.isDestroyed()) this.win.webContents.forcefullyCrashRenderer(); }
  close(): void { if (!this.win.isDestroyed()) this.win.destroy(); }
}
