/** Die Desktop-App: Fenster, Menüs, Dialoge, Zwischenablage, Meldungen, Recorder und das Protokoll wb://. Alles andere macht der Kern (src/kern). */
import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeImage, nativeTheme, Notification, powerMonitor, safeStorage, screen, session, shell, Tray, utilityProcess, webContents, type WebContents } from 'electron';
import util from 'node:util';
import os from 'node:os';
import fs from 'node:fs';
import path from 'node:path';
import type { Settings } from '../shared/types';
import { createKern, type Kern } from '../kern/kern';
import { Unsaved } from '../kern/speicher';
import type { Umgebung } from '../kern/umgebung';
import { isRunnable } from '../remote/files';
import { PeerError } from '../remote/wire';
import { readMeeting, writeProtocol } from '../kern/meetings';
import { Aufnahme, mendOpen } from './aufnahme';
import { Recorder, type RecorderEvents } from './recorder';
import { registerScheme, serveFiles } from './scheme';
import { Trail } from './zeitachse';
import { autostartEntry, autostartFile, canThumb, DESKTOP, frame, languageTags, leaveAppImage, menuTemplate, overlay, ownThumb, picture, programOf, renewAutostart, secrets, setAutostartFile } from './schreibtisch';
import { peerOf, systemOf } from '../shared/peer';
import { norm } from '../shared/projects';
import { noteTunnel } from '../shared/tunnel';
import { recording } from '../shared/env';
import { getSystem, setSystem, shortcutFor } from '../shared/tasten';
import { LANGS, msg, pickLang, setLang, t, tx, type Msg } from '../shared/i18n';

setSystem(systemOf(process.platform));
const windows = getSystem() === 'win32', mac = getSystem() === 'darwin', linux = getSystem() === 'linux';
const PROGRAM = programOf(process.env, process.execPath);
if (linux) { leaveAppImage(process.env, process.execPath); app.setDesktopName(DESKTOP); }

const TEST = !!process.env.WERKBANK_TEST;
if (process.env.WERKBANK_DATA) app.setPath('userData', path.join(process.env.WERKBANK_DATA, 'electron'));
if (!app.requestSingleInstanceLock()) app.quit();
if (windows) app.setAppUserModelId('at.ittrail.werkbank');
// Für Tests: gibt sich als Sprache von Windows aus, für Hauptprozess und Oberfläche zugleich. Eine Wahl in den Einstellungen geht vor
const testLang = LANGS.find((l) => l.id === process.env.WERKBANK_LANG);
if (testLang) app.commandLine.appendSwitch('lang', testLang.locale);
registerScheme();

/** Nur im Test: wie lange die Abschnitte des Starts dauern */
const lap = (what: string): void => { if (TEST) ((globalThis as any).laps ??= []).push(`${what} ${Math.round(Date.now() - (process.getCreationTime() ?? Date.now()))} ms`); };
lap('Hauptprogramm geladen');
const DIR = process.env.WERKBANK_DATA || path.join(os.homedir(), 'Werkbank'), logFile = path.join(DIR, 'protokoll.log'), ASSETS = path.join(app.getAppPath(), 'assets');
/** Fehler landen in einer Datei neben den Daten, damit man auch in der installierten App nachsehen kann. */
const consoleError = console.error;
console.error = (...a: unknown[]) => {
  consoleError(...a);
  try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1e6) fs.renameSync(logFile, logFile + '.alt'); fs.appendFileSync(logFile, `${new Date().toISOString()} ${util.format(...a)}\n`); } catch { /* Platte voll oder gesperrt */ }
};
let win: BrowserWindow | undefined;
let quitting = false;
/** Nur am Mac: Das Fenster ist zu, die App lebt weiter. isVisible() taugt dafür nicht, dort zählt auch ein ganz verdecktes Fenster als unsichtbar */
let shut = false;
const send = (channel: string, ...a: unknown[]) => { if (win && !win.isDestroyed()) win.webContents.send(channel, ...a); };
const toast = (kind: 'info' | 'error', text: Msg) => send('toast', kind, text);

/* ------------------------------------------------------------------ Kern */

/** Eine Aufnahme ist fertig oder heißt jetzt anders: Protokoll schreiben, bei einem entfernten Projekt hinüberschicken */
function recorded(dir: string, projectId: string): void {
  if (peerOf(projectId)) { kern.hub.recorded(dir, projectId); return; }
  const m = readMeeting(dir, projectId, false);
  if (m) { writeProtocol(m); send('recorded', m.id, projectId); }
  kern.refresh('finds');
}
const recorderEvents: RecorderEvents = {
  state: () => kern.refresh('recorder'),
  preview: (uid, jpg) => send('preview', uid, jpg),
  stopped: recorded,
  renamed: (_old, dir) => recorded(dir, recorder.state.projectId),
  changed: (dir) => { if (!recorder.state.recording) { const m = readMeeting(dir, '', false); if (m) writeProtocol(m); } kern.refresh('finds'); },
  message: (kind, text) => toast(kind === 'error' ? 'error' : 'info', text),
};
const python = new Recorder(app.isPackaged ? path.join(process.resourcesPath, 'recorder') : path.join(app.getAppPath(), 'recorder'), recorderEvents), openRecording = path.join(DIR, 'cache', 'aufnahme.json');
/** Klicks und Fehler aus dem eingebauten Browser, für den Recorder ohne Python */
const records = recording(process.platform, process.env) === 'yes', trail = records ? new Trail() : undefined;
/** Der bisherige aus Python oder der ohne (docs/RECORDER.md), je nach Einstellung. Den bisherigen gibt es nur unter Windows */
let recorder: Recorder | Aufnahme = python, neu: Aufnahme | undefined;
const wished = (): Recorder | Aufnahme => (!windows || store.settings.recorder.neu ? neu ??= new Aufnahme(openRecording, recorderEvents, undefined, isDark, trail) : python);
/** Ob die Seite „Aufnahme“ offen ist */
let onStage = false;
/** Gewechselt wird nie während einer Aufnahme. Der andere muss erst ganz zu sein, denn er hält noch die Tastenkürzel */
async function openRecorder(): Promise<void> {
  onStage = true;
  const old = recorder, next = old.state.recording ? old : wished();
  if (next !== old) { recorder = next; kern.refresh('recorder'); await old.shutdown(); if (!onStage || recorder !== next) return; }
  recorder.open();
}
/** Beide, falls es schon beide gibt: Auch der andere kann noch ein Fenster zum Bearbeiten offen haben */
const recorders = (): (Recorder | Aufnahme)[] => (neu ? [python, neu] : [python]);
if (TEST) (globalThis as any).recorder = () => recorder;

/** Vorschaubild über Windows oder Quick Look, das kann auch PDF, Video und Office. Linux hat nichts dergleichen */
async function thumb(from: string | Buffer, size: number): Promise<Buffer | undefined> {
  if (linux) return ownThumb(nativeImage, from, size);
  let img = typeof from === 'string' ? await nativeImage.createThumbnailFromPath(from, { width: size, height: size }) : nativeImage.createFromBuffer(from);
  if (img.isEmpty()) return undefined;
  const { width, height } = img.getSize(), k = Math.min(1, size / Math.max(width, height));
  if (k < 1) img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'better' });
  return img.toJPEG(82);
}

/** Lässt sich der Bestand nicht lesen, gibt es nichts zu zeigen, und jeder Klick schriebe darüber */
function openKern(u: Umgebung): Kern {
  try { return createKern(u); } catch (e) {
    if (!(e instanceof PeerError)) throw e;
    const tell = (): void => { setLang(pickLang('auto', languageTags(app.getPreferredSystemLanguages()))); dialog.showErrorBox('Werkbank', tx(e.msg)); process.exit(1); };
    if (!linux) tell();
    // Vor „ready“ kennt Linux keine Dialoge, der Satz käme nur auf die Konsole. Der Fehler hält den Rest dieser Datei an, bis er zu sehen ist
    process.on('uncaughtException', () => {}); void app.whenReady().then(tell);
    throw e;
  }
}
const kern: Kern = openKern({
  dir: DIR, version: app.getVersion(), indexer: path.join(__dirname, 'indexer.js'), counter: path.join(__dirname, 'zaehler.js'),
  terminalHost: () => utilityProcess.fork(path.join(__dirname, 'terminal-host.js'), [], { serviceName: 'Werkbank Terminal' }),
  ...secrets(safeStorage, path.join(DIR, 'schluessel'), getSystem()),
  trash: (file) => shell.trashItem(file), thumb, thumbs: linux ? canThumb : undefined,
  // Dieselbe Liste wie navigator.languages in der Oberfläche, sonst könnten beide verschieden wählen
  languages: () => languageTags([app.getLocale(), ...app.getPreferredSystemLanguages()]),
  region: () => (app.isReady() ? languageTags([app.getSystemLocale(), app.getLocale()])[0] : undefined),
  attended: () => !!win?.isFocused(),
  visible: () => (mac ? !!win && !shut && !app.isHidden() : !!win?.isVisible()) && !win!.isMinimized(),
  resting: () => !win || win.isMinimized() || shut,
  recorder: { get state() { return recorder.state; }, recording: (dir) => recorder.state.recording && norm(dir) === norm(recorder.state.dir) },
  trace: TEST ? (kind, text) => { if (kind === 'start') lap(text); else console.log(`push ${text}`); } : undefined,
  on: {
    patch: (p) => { if (p.sessions) announce(); send('patch', p); },
    termData: (...a) => send('termData', ...a), termExit: (e) => send('termExit', e), termInfo: (x) => send('termInfo', x), termSize: (e) => send('termSize', e),
    toast, recorded: (id, projectId) => send('recorded', id, projectId),
    language: () => { for (const r of recorders()) r.langChanged(); badge(...badged); if (mac) Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate((name) => command(name, webContents.getFocusedWebContents()), putAway))); },
  },
});
process.on('uncaughtException', (e) => console.error('Unerwartet:', e));
process.on('unhandledRejection', (e) => console.error('Unerwartet:', e));
const { store } = kern, openTerms = () => kern.ptys.list().filter((x) => !x.exited);
if (TEST) (globalThis as any).termSizes = () => openTerms().map((x) => ({ id: x.id, cols: x.cols, rows: x.rows, owner: x.owner, watchers: x.watchers, visible: x.visible }));
if (TEST) (globalThis as any).termPids = () => openTerms().filter((x) => x.pid).map((x) => x.pid);

/* ------------------------------------------------------------------ Meldungen */

/** Zahl am Symbol: in der Taskleiste von der Oberfläche fertig gezeichnet, im Dock und unter Linux schreibt sie das System */
let badged: [n: number, png: string] = [0, ''];
function badge(n: number, png: string): void {
  badged = [n, png];
  if (TEST) return;
  const on = n && store.settings.notify !== 'aus';
  if (windows) win?.setOverlayIcon(on ? nativeImage.createFromDataURL(png) : null, n ? t('main.needsYou', { n }) : '');
  else if (mac) app.dock?.setBadge(on ? String(n) : ''); else app.setBadgeCount(on ? n : 0);
}

/** Meldet sich einmal je Anlass, wenn eine Sitzung dich braucht und Werkbank nicht im Vordergrund ist. */
let announced: Set<string> | undefined;
function announce(): void {
  const { sessions, projects } = kern.mixed(), need = sessions.filter((s) => s.attention), key = (s: (typeof need)[number]) => `${s.id} ${s.attention!.reason} ${s.attention!.at}`;
  const fresh = announced ? need.filter((s) => !announced!.has(key(s))) : [];
  announced = new Set(need.map(key));
  const how = store.settings.notify;
  if (!fresh.length || how === 'aus' || TEST || win?.isFocused()) return;
  if (fresh.some((s) => s.attention!.reason === 'waiting')) { if (mac) app.dock?.bounce('informational'); else win?.flashFrame(true); }
  if (how !== 'meldung' || !Notification.isSupported()) return;
  const s = fresh[0], more = fresh.length - 1, body = s.attention!.reason === 'done' ? (more ? 'main.notifyDoneMore' : 'main.notifyDone') : more ? 'main.notifyWaitingMore' : 'main.notifyWaiting';
  const n = new Notification({ title: s.title, body: t(body, { project: projects.find((p) => p.id === s.projectId)?.name ?? '', n: more }), silent: true });
  n.on('click', () => { show(); send('openSession', s.id); });
  n.show();
}
function show(): void { stopWaiting(); shut = false; if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

/* ------------------------------------------------------------------ Fenster */

const COLORS = { tag: { bg: '#3E5246', ink: '#F1F4EA' }, nacht: { bg: '#222C26', ink: '#E4EAE1' } };

/** Bedienung vor Rechenjobs: Werkbank selbst läuft eine Stufe höher. Terminals und Claude starten trotzdem ganz normal. Sonst dürfte das nur root, und Terminals erbten die Stufe. */
function raise(): void {
  if (!windows) return;
  const pids = [process.pid, win?.webContents.getOSProcessId(), ...app.getAppMetrics().filter((m) => m.type === 'GPU').map((m) => m.pid)];
  for (const pid of pids) if (pid) try { os.setPriority(pid, os.constants.priority.PRIORITY_ABOVE_NORMAL); } catch { /* dann eben normal */ }
}

function createWindow(): void {
  const w = store.db.window;
  const visible = w && screen.getAllDisplays().some((d) => w.x < d.bounds.x + d.bounds.width - 80 && w.x + w.width > d.bounds.x + 80 && w.y >= d.bounds.y - 10 && w.y < d.bounds.y + d.bounds.height - 80);
  const area = screen.getPrimaryDisplay().workArea;
  const c = COLORS[isDark() ? 'nacht' : 'tag'];
  win = new BrowserWindow({
    ...(TEST ? { x: -30000, y: 0, width: 1600, height: 1000, skipTaskbar: true, focusable: false } : visible ? { x: w.x, y: w.y, width: w.width, height: w.height } : { width: Math.min(1760, area.width - 60), height: Math.min(1080, area.height - 40) }),
    minWidth: 760, minHeight: 480, show: false, title: 'Werkbank', backgroundColor: c.bg, ...frame(getSystem(), ASSETS, c.ink, nativeImage),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true, spellcheck: false, backgroundThrottling: !TEST },
  });
  if (w?.maximized && !TEST) win.maximize();
  // Sofort zeigen: Auf einem voll ausgelasteten PC braucht Windows mehrere Sekunden, bis die Oberfläche ihren Prozess hat
  if (TEST) win.once('ready-to-show', () => win!.showInactive()); else win.show();
  win.webContents.once('dom-ready', () => { raise(); setTimeout(() => kern.ptys.warm(), 4000); });
  win.on('focus', () => { win?.flashFrame(false); kern.attend(); });
  const keep = () => { if (win && !win.isMinimized() && !TEST) { store.db.window = { ...win.getNormalBounds(), maximized: win.isMaximized() }; store.save(); } };
  win.on('resized', keep); win.on('moved', keep); win.on('maximize', keep); win.on('unmaximize', keep);
  if (linux) { win.on('resize', keep); win.on('move', keep); } // „resized“ und „moved“ kennt es nicht
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); if (mac) putAway(); else void quit(); } });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https?|mailto|tel):/.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  // Eingebettete Seiten sind fremder Inhalt: kein Node, eigene Sitzung, und als Preload höchstens das für die Zeitachse einer Aufnahme. Es zeigt der Seite nichts
  win.webContents.on('will-attach-webview', (_e, prefs, params) => {
    delete prefs.preload; prefs.nodeIntegrationInSubFrames = !!trail; // heißt nur so: Damit läuft das Preload auch in Rahmen
    if (trail) prefs.preload = path.join(__dirname, 'aufnahme', 'seite.js');
    prefs.nodeIntegration = false; prefs.contextIsolation = true; prefs.sandbox = true;
    // Je PC ein eigener Keksvorrat: Alle Tunnel enden auf 127.0.0.1, eine App von A könnte sonst die Anmeldung bei C lesen
    if (!/^persist:werkbank-web(-[a-z2-7]{10})?$/.test(params.partition ?? '')) params.partition = WEB_PARTITION;
    guardWeb(params.partition);
  });
  // Stürzt nur die Oberfläche ab, laufen die Terminals weiter: neu laden, Inhalt kommt aus dem Puffer
  let falls = 0;
  win.webContents.on('render-process-gone', (_e, d) => { if (quitting || d.reason === 'clean-exit') return; console.error('Oberfläche abgestürzt:', d.reason, d.exitCode); if (++falls < 4) win?.webContents.reload(); setTimeout(() => { falls = 0; }, 60_000); });
  // Windows fährt herunter: nicht nachfragen, nur sichern. Was offen war, steht nach dem Neustart auf der Tafel
  win.on('session-end', () => { quitting = true; store.close(); });
  shortcuts(win.webContents);
  void win.loadFile(path.join(__dirname, 'ui', 'index.html'));
}
const WEB_PARTITION = 'persist:werkbank-web';
/** Eingebettete Seiten bekommen keine Geräte- und Ortsrechte */
const guardWeb = (partition: string): void => session.fromPartition(partition).setPermissionRequestHandler((_wc, permission, cb) => cb(['clipboard-sanitized-write', 'fullscreen'].includes(permission)));

app.on('web-contents-created', (_e, wc) => {
  if (wc.getType() !== 'webview') return;
  shortcuts(wc); trail?.add(wc);
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) send('openUrl', url, wc.id); return { action: 'deny' }; });
});

/** Der rote Knopf am Mac: Das Fenster geht zu, die Agents arbeiten weiter, und das Dock-Symbol holt es zurück */
function putAway(): void {
  const w = win, hide = (): void => { shut = true; w?.hide(); };
  // Ein Fenster, das im Vollbild verschwindet, ließe seinen Schreibtisch schwarz zurück
  if (w?.isFullScreen()) { w.once('leave-full-screen', hide); w.setFullScreen(false); } else hide();
}
/** ⌘W ohne offenen Tab schließt das Fenster. Ob noch einer offen ist, weiß nur die Oberfläche; über einem Dialog gilt die Taste nicht */
async function closeTab(): Promise<void> {
  if (!win || shut) return;
  if (await win.webContents.executeJavaScript('!!(window.__dock?.activePanel || document.querySelector("dialog[open]"))').catch(() => false)) send('shortcut', 'closeTab'); else putAway();
}

/** Ein Befehl von der Tastatur oder aus der Menüleiste. wc = wo der Fokus steht: Über einer Webseite ändert die Schriftgröße deren Zoom */
function command(name: string, wc: WebContents | null): void {
  if (wc?.getType() === 'webview' && /^(bigger|smaller|normal)$/.test(name)) { wc.setZoomLevel(name === 'normal' ? 0 : wc.getZoomLevel() + (name === 'bigger' ? 0.5 : -0.5)); return; }
  if (name === 'devtools') { win?.webContents.toggleDevTools(); return; }
  if (mac && name === 'closeTab') { void closeTab(); return; }
  if (shut) show(); // Die Menüleiste ist auch ohne Fenster da
  send('shortcut', name);
}
/** Tasten, die überall gelten, auch wenn ein Terminal oder eine Webseite den Fokus hat. preventDefault hält auch die Menüleiste am Mac davon ab, denselben Befehl noch einmal zu geben. */
function shortcuts(wc: WebContents): void {
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    const web = wc.getType() === 'webview', found = shortcutFor(i);
    // In einer Webseite sucht auch Strg+F; im Terminal gehört die Taste dem Programm darin
    const name = found || (web && !mac && i.control && !i.alt && !i.meta && i.key.toLowerCase() === 'f' ? 'find' : i.key === 'F12' && process.env.WERKBANK_DEV ? 'devtools' : '');
    if (!name) return;
    e.preventDefault();
    command(name, wc);
  });
}

const isDark = () => store.settings.theme === 'nacht' || (store.settings.theme === 'auto' && nativeTheme.shouldUseDarkColors);

const autostart = (): [file: string, entry: string] => [autostartFile(process.env, os.homedir()), autostartEntry(PROGRAM, path.basename(process.execPath))];
function setAutostart(on: boolean): void {
  if (!app.isPackaged || TEST) return;
  if (!linux) { app.setLoginItemSettings({ openAtLogin: on }); return; }
  const [file, entry] = autostart();
  try { setAutostartFile(file, on ? entry : undefined); } catch (e) { console.error('Autostart:', e); toast('error', (e as Error).message); }
}

/** Fenster zu, aber die Agents arbeiten noch: Werkbank bleibt als Symbol neben der Uhr, am Mac im Dock, und beendet sich, sobald alle fertig sind. */
let tray: Tray | undefined, waitTimer: NodeJS.Timeout | undefined;
function finishFirst(): void {
  if (mac) putAway();
  else {
    win?.hide();
    // Nicht jeder Linux-Desktop zeigt solche Symbole. Dort holt ein zweiter Start das Fenster zurück
    tray ??= new Tray(windows ? path.join(ASSETS, 'werkbank.ico') : picture(nativeImage, path.join(ASSETS, 'leiste.png'), path.join(ASSETS, 'werkbank.png')) ?? nativeImage.createEmpty());
    tray.on('click', show);
    tray.setContextMenu(Menu.buildFromTemplate([{ label: t('main.trayOpen'), click: show }, { label: t('main.quitNow'), click: () => void end() }]));
  }
  const look = () => { const n = kern.working().length; tray?.setToolTip(t('main.trayWorking', { n })); if (!n) void end(); };
  waitTimer = setInterval(look, 3000); look();
}
function stopWaiting(): void { clearInterval(waitTimer); waitTimer = undefined; tray?.destroy(); tray = undefined; }

/** Zeigt vor dem Schließen, was damit endet. Ruht alles, geht Werkbank ohne Frage zu. */
let asking = false;
async function quit(): Promise<void> {
  if (asking) return;
  const answer = TEST ? (globalThis as any).quitAnswer as number | undefined : undefined;
  // Am Mac fragt ⌘Q auch, wenn das Fenster zu ist: Die Agents laufen ja noch
  if (win && (mac || win.isVisible()) && (!TEST || answer !== undefined)) {
    asking = true;
    try { if (!(await mayQuit(win, answer)) || (quitting && !windows)) return; } finally { asking = false; }
  }
  await end();
}
async function mayQuit(w: BrowserWindow, answer?: number): Promise<boolean> {
  const { busy, lines } = await kern.ending();
  const rec = recorder.state.recording;
  if (!lines.length && !rec) return true;
  const buttons = [...(busy ? [t('main.quitFinishFirst')] : []), t(rec ? 'main.quitSaveRecording' : busy ? 'main.quitNow' : 'main.quit'), t('main.quitStay')];
  const detail = [
    ...lines.slice(0, 8).map((l) => `•  ${l}`), lines.length > 8 && `•  ${t('main.quitMore', { n: lines.length - 8 })}`, rec && `•  ${t('main.quitRecordingSaved')}`,
    busy && `\n${t('main.quitBackground', { n: busy })}`, `\n${t('main.quitHistoryKept')}`,
  ].filter(Boolean).join('\n');
  const message = busy ? t('main.quitBusy', { n: busy }) : t(lines.length ? 'main.quitEnds' : 'main.quitRecording');
  if (mac && answer === undefined) show(); // Die Frage hängt am Fenster
  if (answer !== undefined) (globalThis as any).quitAsked = `${message}\n${detail}\n[${buttons.join(' | ')}]`;
  const r = answer !== undefined ? (answer < 0 ? buttons.length - 1 : answer) : (await dialog.showMessageBox(w, { type: 'question', title: t('main.quitTitle'), message, detail, buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true })).response;
  if (r === buttons.length - 1) return false;
  if (busy && r === 0) { if (rec) recorder.send({ cmd: 'stop' }); finishFirst(); return false; }
  return true;
}
/** Die Aufteilung schreibt die Oberfläche verzögert mit. Antwortet sie nicht, gilt die zuletzt gespeicherte. */
async function lastLayout(): Promise<unknown> {
  let late: NodeJS.Timeout | undefined;
  const ask = win && !win.isDestroyed() ? win.webContents.executeJavaScript('window.__layout?.()').catch(() => null) : null;
  try { return await Promise.race([ask, new Promise((r) => { late = setTimeout(r, 1000, null); })]); } finally { clearTimeout(late); }
}
async function end(): Promise<void> {
  quitting = true;
  stopWaiting();
  win?.hide();
  const layout = await lastLayout(); if (layout) store.db.layout = layout; // vor kern.stop(): Danach schließen sich die Bereiche der Terminals
  await Promise.all([kern.stop(), ...recorders().map((r) => r.shutdown())]);
  store.close(); // eine Aufnahme, die eben noch fertig wurde, kann etwas geändert haben
  ended = true;
  app.quit();
}
let ended = false;
/** macOS und Linux: Der Mensch meldet sich ab, fährt herunter, oder jemand schickt SIGTERM. Nie nachfragen, zuerst sichern, dann aufräumen, solange das System noch wartet. Unter Windows heißt das session-end */
function heedSystem(): void {
  const over = (): void => { if (quitting) return; store.close(); void end(); };
  // preventDefault bittet das System um einen Augenblick. Die Typen von Electron verschweigen das Ereignis
  (powerMonitor as NodeJS.EventEmitter).on('shutdown', (e?: { preventDefault(): void }) => { e?.preventDefault(); over(); });
  // Erst nach „ready“: Chromium setzt beim Start eigene Handler darüber, und die führten über before-quit zur Rückfrage
  for (const s of ['SIGTERM', 'SIGHUP'] as const) process.on(s, over);
}

/* ------------------------------------------------------------------ Schnittstelle */

type Methods = Record<string, (...a: any[]) => unknown>;
let shown = false;
const meetingDir = (id: string) => kern.local().meetings.find((m) => m.id === id)?.dir;
/** Über einem Dateidialog zeigt der Mac keinen Titel, wohl aber eine Nachricht */
const heading = (text: string) => (mac ? { message: text } : { title: text });
const sitePassword = async (id: string): Promise<string> => String((await kern.call('sitePassword', [id])) ?? '');

/** Fragen, für die es dieses Fenster braucht. Alle anderen beantwortet der Kern. */
const asks: Methods = {
  state: () => { shown = true; setTimeout(join, 300); return kern.call('state', []); },
  pickFolder: async (start?: string) => { const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], ...(start ? { defaultPath: start } : {}) }); return r.filePaths[0] ?? ''; },
  pickAssets: async (projectId: string) => { const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'], ...heading(t('main.pickAssetsTitle')) }); return (await kern.call('addAssets', [projectId, r.filePaths]) as string[]).length; },
  pasteImage: async (projectId: string) => { const png = await clipboardPng(); return png ? kern.addImage(projectId, png) : ''; },
  clipboardText: () => clipboard.readText(),
  localUrl: async (projectId: string, url: string) => { const u = await kern.call('localUrl', [projectId, url]) as string; noteTunnel(u, url); return u; }, // auch die Zeitachse nennt eine Seite, wie sie drüben heißt
  copySitePassword: async (id: string) => { const p = await sitePassword(id); if (p) void clipboard.writeText(p); return !!p; },
  /** Füllt das Passwortfeld der Sitebin-Seite aus. Nur auf der Adresse, zu der das Passwort gehört. */
  unlockSite: async (id: string, wcId: number) => {
    const s = kern.mixed().sitebin.find((x) => x.id === id), wc = webContents.fromId(wcId), p = s?.hasPassword ? await sitePassword(id) : '';
    if (!s || !wc || !p || wc.getType() !== 'webview') return false;
    const u = new URL(wc.getURL());
    if ((u.protocol !== 'https:' && u.hostname !== '127.0.0.1') || ![new URL(s.url).hostname, ...s.domains].includes(u.hostname)) return false;
    return wc.executeJavaScript(`(()=>{const f=document.querySelector('form[action$="/_sitebin/unlock"]');const i=f&&f.querySelector('input[name=password]');if(!i)return false;i.value=${JSON.stringify(p)};f.submit();return true})()`).catch(() => false);
  },
  linkMeeting: async (projectId: string) => {
    const last = kern.store.db.meetingLinks.at(-1)?.dir; // Aufnahmen liegen meist nebeneinander
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'], ...heading(t('main.pickMeetingTitle')), ...(last ? { defaultPath: path.dirname(last) } : {}) });
    return r.filePaths[0] ? kern.linkMeeting(projectId, r.filePaths[0]) : '';
  },
  removeMeeting: async (id: string) => {
    const m = kern.mixed().meetings.find((x) => x.id === id);
    if (!m) return false;
    // Gefragt wird, wer klickt, nicht der PC, auf dem die Aufnahme liegt
    if (!m.linked) {
      const r = await dialog.showMessageBox(win!, { type: 'warning', title: t('main.trashMeetingTitle'), message: t('main.trashMeeting', { name: m.name }), detail: m.dir, buttons: [t('main.trashMeetingYes'), t('main.trashMeetingNo')], defaultId: 1, cancelId: 1, noLink: true });
      if (r.response !== 0) return false;
    }
    return !!(await kern.call('removeMeeting', [id]));
  },
};
async function clipboardPng(): Promise<Buffer | undefined> {
  if (!(await clipboard.has('image/png'))) return undefined;
  const item = (await clipboard.read()).find((x) => x.types.includes('image/png')), png = item && Buffer.from(await (await item.getType('image/png') as Blob).arrayBuffer());
  return png?.length ? png : undefined;
}

/** Mitteilungen ohne Antwort, für die es dieses Fenster braucht */
const tells: Methods = {
  badge,
  openAsset: async (id: string) => { const f = await kern.call('assetFile', [id]) as string; if (f) void shell.openPath(f); },
  revealAsset: async (id: string) => { const f = await kern.call('assetFile', [id]) as string; if (f) shell.showItemInFolder(f); },
  // Ein Doppelklick auf build.bat soll nichts starten. Im Explorer entscheidet es der Mensch selbst
  openFile: (projectId: string, path: string) => { const f = kern.projectFile(projectId, path); if (f && fs.existsSync(f)) if (isRunnable(f)) shell.showItemInFolder(f); else void shell.openPath(f); },
  revealMeeting: (id: string) => { const dir = meetingDir(id); if (dir) void shell.openPath(dir); },
  recorderOpen: openRecorder,
  recorderClose: () => { onStage = false; recorder.close(); },
  recorderStart: (projectId: string) => { const { name, dir } = kern.recordTo(projectId); recorder.start(projectId, name, dir, store.settings.recorder); },
  recorderCmd: (cmd: string) => recorder.send({ cmd }),
  recorderRemoveRegion: (uid: number) => recorder.send({ cmd: 'remove_region', uid }),
  recorderEditShot: (id: string) => recorder.send({ cmd: 'edit_shot', id }),
  saveSettings: async (p: Partial<Settings>) => {
    if (p.autostart !== undefined) setAutostart(p.autostart);
    await kern.call('saveSettings', [p]);
    if (windows && p.recorder && onStage && wished() !== recorder) await openRecorder();
  },
  copy: (text: string) => void clipboard.writeText(text),
  openExternal: (u: string) => { if (/^(https?|mailto|tel):/.test(u)) void shell.openExternal(u); },
  revealPath: (p: string) => { if (fs.existsSync(p)) void shell.openPath(fs.statSync(p).isDirectory() ? p : path.dirname(p)); },
  setTheme: (dark: boolean) => { const c = COLORS[dark ? 'nacht' : 'tag']; if (!mac) try { win?.setTitleBarOverlay(overlay(c.ink)); } catch { /* nicht jeder Linux-Desktop */ } win?.setBackgroundColor(c.bg); neu?.relook(); },
};
// Wo Werkbank nicht aufnehmen kann, bietet es die Oberfläche nicht an; käme doch ein Aufruf, legte recorderStart schon einen Ordner an
if (!records) for (const k of Object.keys(tells)) if (k.startsWith('recorder')) tells[k] = () => {};

/** Dasselbe bei Projekten auf anderen PCs: Den Explorer gibt es dafür nicht, geöffnet wird eine Kopie */
const far: Methods = {
  openAsset: async (id: string) => { const f = await kern.hub.openable(id); if (f) void shell.openPath(f); },
  openFile: async (projectId: string, path: string) => { const f = await kern.hub.openableFile(projectId, path); if (f) void shell.openPath(f); },
  revealAsset: () => toast('info', msg('main.farNoExplorer')), revealMeeting: () => toast('info', msg('main.farNoExplorer')),
  linkMeeting: () => { toast('info', msg('main.farNoLink')); return ''; },
};
function run(name: string, a: any[]): unknown {
  const f = asks[name] ?? tells[name];
  return !f ? kern.call(name, a) : far[name] && a.some((x) => typeof x === 'string' && peerOf(x)) ? far[name](...a) : f(...a);
}

// Nur die eigene Oberfläche darf Befehle geben, nie eine eingebettete Webseite
const trusted = (wc: WebContents) => !!win && wc === win.webContents;
const failed = (k: string) => (e: any): void => { if (!(e instanceof Unsaved)) console.error(k, e); toast('error', e.msg ?? e.message); };
/** Nicht gespeichert, aber gültig: Die Oberfläche macht mit dem Ergebnis weiter, und der Mensch liest, dass er Platz schaffen muss */
const unsaved = (e: unknown): unknown => { if (!(e instanceof Unsaved)) throw e; toast('error', e.msg); return e.value; };
for (const k of new Set([...kern.methods.asks, ...Object.keys(asks)])) ipcMain.handle(k, async (e, ...a) => { if (!trusted(e.sender)) throw new Error('nicht erlaubt'); try { return await run(k, a); } catch (x) { return unsaved(x); } });
for (const k of new Set([...kern.methods.tells, ...Object.keys(tells)])) ipcMain.on(k, (e, ...a) => { if (trusted(e.sender)) try { void Promise.resolve(run(k, a)).catch(failed(k)); } catch (err) { failed(k)(err); } });

/** Angeklickter Magic Link: Windows und Linux starten Werkbank mit ihm als Argument, auch wenn sie schon läuft. macOS meldet ihn als Ereignis, beim Start womöglich noch vor „ready“ */
let joinLink = '';
const takeLink = (argv: string[]): void => { joinLink = argv.find((x) => /^werkbank:/i.test(x)) ?? joinLink; };
function join(): void { if (joinLink && shown) { send('joinLink', joinLink); joinLink = ''; } }
takeLink(process.argv.slice(1));
if (mac) app.on('open-url', (e, url) => { e.preventDefault(); takeLink([url]); show(); join(); });
if (app.isPackaged && !TEST && !linux) app.setAsDefaultProtocolClient('werkbank'); // unter Linux steht es in der .desktop-Datei des Pakets

app.on('second-instance', (_e, argv) => { takeLink(argv); show(); join(); });
app.on('window-all-closed', () => app.quit());
if (mac) app.on('activate', show);
app.on('before-quit', (e) => {
  if (!quitting) { e.preventDefault(); void quit(); }
  else if (!windows && !ended) e.preventDefault(); // end() räumt noch auf und ruft selbst noch einmal
});

void app.whenReady().then(() => {
  lap('Electron bereit');
  if (!mac) Menu.setApplicationMenu(null); // am Mac baut sie sich auf, sobald die Sprache feststeht
  serveFiles(kern);
  guardWeb(WEB_PARTITION);
  kern.start(() => {
    createWindow();
    win?.webContents.once('dom-ready', () => lap('Oberfläche geladen'));
    mendOpen(openRecording, recorded);
  });
  nativeTheme.on('updated', () => kern.refresh('settings'));
  powerMonitor.on('resume', () => kern.wakeUp());
  if (!windows) heedSystem();
  if (linux && app.isPackaged && !TEST && store.settings.autostart) try { renewAutostart(...autostart()); } catch (e) { console.error('Autostart:', e); }
});
