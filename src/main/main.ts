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
import { PeerError } from '../remote/wire';
import { readMeeting, writeProtocol } from '../kern/meetings';
import { Recorder } from './recorder';
import { registerScheme, serveFiles } from './scheme';
import { peerOf } from '../shared/peer';
import { norm } from '../shared/projects';
import { LANGS, msg, pickLang, setLang, t, tx, type Msg } from '../shared/i18n';

const TEST = !!process.env.WERKBANK_TEST;
if (process.env.WERKBANK_DATA) app.setPath('userData', path.join(process.env.WERKBANK_DATA, 'electron'));
if (!app.requestSingleInstanceLock()) app.quit();
app.setAppUserModelId('at.ittrail.werkbank');
// Für Tests: gibt sich als Sprache von Windows aus, für Hauptprozess und Oberfläche zugleich. Eine Wahl in den Einstellungen geht vor
const testLang = LANGS.find((l) => l.id === process.env.WERKBANK_LANG);
if (testLang) app.commandLine.appendSwitch('lang', testLang.locale);
registerScheme();

/** Nur im Test: wie lange die Abschnitte des Starts dauern */
const lap = (what: string): void => { if (TEST) ((globalThis as any).laps ??= []).push(`${what} ${Math.round(Date.now() - (process.getCreationTime() ?? Date.now()))} ms`); };
lap('Hauptprogramm geladen');
const DIR = process.env.WERKBANK_DATA || path.join(os.homedir(), 'Werkbank'), logFile = path.join(DIR, 'protokoll.log');
/** Fehler landen in einer Datei neben den Daten, damit man auch in der installierten App nachsehen kann. */
const consoleError = console.error;
console.error = (...a: unknown[]) => {
  consoleError(...a);
  try { if (fs.existsSync(logFile) && fs.statSync(logFile).size > 1e6) fs.renameSync(logFile, logFile + '.alt'); fs.appendFileSync(logFile, `${new Date().toISOString()} ${util.format(...a)}\n`); } catch { /* Platte voll oder gesperrt */ }
};
let win: BrowserWindow | undefined;
let quitting = false;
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
const recorder = new Recorder(app.isPackaged ? path.join(process.resourcesPath, 'recorder') : path.join(app.getAppPath(), 'recorder'), {
  state: () => kern.refresh('recorder'),
  preview: (uid, jpg) => send('preview', uid, jpg),
  stopped: recorded,
  renamed: (_old, dir) => recorded(dir, recorder.state.projectId),
  changed: (dir) => { if (!recorder.state.recording) { const m = readMeeting(dir, '', false); if (m) writeProtocol(m); } kern.refresh('finds'); },
  message: (kind, text) => toast(kind === 'error' ? 'error' : 'info', text),
});

/** Vorschaubild über Windows, das kann auch PDF, Video und Office */
async function thumb(from: string | Buffer, size: number): Promise<Buffer | undefined> {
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
    setLang(pickLang('auto', app.getPreferredSystemLanguages()));
    dialog.showErrorBox('Werkbank', tx(e.msg));
    process.exit(1);
  }
}
const kern: Kern = openKern({
  dir: DIR, version: app.getVersion(), indexer: path.join(__dirname, 'indexer.js'),
  terminalHost: () => utilityProcess.fork(path.join(__dirname, 'terminal-host.js'), [], { serviceName: 'Werkbank Terminal' }),
  encrypt: (text) => (safeStorage.isEncryptionAvailable() ? 'v1:' + safeStorage.encryptString(text).toString('base64') : ''),
  decrypt: (blob) => { if (!blob.startsWith('v1:')) return ''; try { return safeStorage.decryptString(Buffer.from(blob.slice(3), 'base64')); } catch { return ''; } },
  trash: (file) => shell.trashItem(file), thumb,
  // Dieselbe Liste wie navigator.languages in der Oberfläche, sonst könnten beide verschieden wählen
  languages: () => [app.getLocale(), ...app.getPreferredSystemLanguages()],
  region: () => (app.isReady() ? app.getSystemLocale() : undefined),
  attended: () => !!win?.isFocused(),
  visible: () => !!win?.isVisible() && !win.isMinimized(),
  resting: () => !win || win.isMinimized(),
  recorder: { get state() { return recorder.state; }, recording: (dir) => recorder.state.recording && norm(dir) === norm(recorder.state.dir) },
  trace: TEST ? (kind, text) => { if (kind === 'start') lap(text); else console.log(`push ${text}`); } : undefined,
  on: {
    patch: (p) => { if (p.sessions) announce(); send('patch', p); },
    termData: (id, d, left) => send('termData', id, d, left), termExit: (e) => send('termExit', e), termInfo: (x) => send('termInfo', x), termSize: (e) => send('termSize', e),
    toast, recorded: (id, projectId) => send('recorded', id, projectId),
    language: () => { recorder.langChanged(); badge(...badged); },
  },
});
process.on('uncaughtException', (e) => console.error('Unerwartet:', e));
process.on('unhandledRejection', (e) => console.error('Unerwartet:', e));
const { store } = kern, openTerms = () => kern.ptys.list().filter((x) => !x.exited);
if (TEST) (globalThis as any).termSizes = () => openTerms().map((x) => ({ id: x.id, cols: x.cols, rows: x.rows, owner: x.owner, watchers: x.watchers, visible: x.visible }));
if (TEST) (globalThis as any).termPids = () => openTerms().filter((x) => x.pid).map((x) => x.pid);

/* ------------------------------------------------------------------ Meldungen */

/** Zahl am Taskleistensymbol, von der Oberfläche fertig gezeichnet */
let badged: [n: number, png: string] = [0, ''];
function badge(n: number, png: string): void {
  badged = [n, png];
  if (!TEST) win?.setOverlayIcon(n && store.settings.notify !== 'aus' ? nativeImage.createFromDataURL(png) : null, n ? t('main.needsYou', { n }) : '');
}

/** Meldet sich einmal je Anlass, wenn eine Sitzung dich braucht und Werkbank nicht im Vordergrund ist. */
let announced: Set<string> | undefined;
function announce(): void {
  const { sessions, projects } = kern.mixed(), need = sessions.filter((s) => s.attention), key = (s: (typeof need)[number]) => `${s.id} ${s.attention!.reason} ${s.attention!.at}`;
  const fresh = announced ? need.filter((s) => !announced!.has(key(s))) : [];
  announced = new Set(need.map(key));
  const how = store.settings.notify;
  if (!fresh.length || how === 'aus' || TEST || win?.isFocused()) return;
  if (fresh.some((s) => s.attention!.reason === 'waiting')) win?.flashFrame(true);
  if (how !== 'meldung' || !Notification.isSupported()) return;
  const s = fresh[0], more = fresh.length - 1, body = s.attention!.reason === 'done' ? (more ? 'main.notifyDoneMore' : 'main.notifyDone') : more ? 'main.notifyWaitingMore' : 'main.notifyWaiting';
  const n = new Notification({ title: s.title, body: t(body, { project: projects.find((p) => p.id === s.projectId)?.name ?? '', n: more }), silent: true });
  n.on('click', () => { show(); send('openSession', s.id); });
  n.show();
}
function show(): void { stopWaiting(); if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

/* ------------------------------------------------------------------ Fenster */

/** Die Fensterknöpfe liegen durchsichtig auf der Titelleiste, damit der Lack darunter durchläuft. */
const COLORS = { tag: { bg: '#3E5246', ink: '#F1F4EA' }, nacht: { bg: '#222C26', ink: '#E4EAE1' } };
const CLEAR = '#00000000';

/** Bedienung vor Rechenjobs: Werkbank selbst läuft eine Stufe höher. Terminals und Claude starten trotzdem ganz normal. */
function raise(): void {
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
    minWidth: 760, minHeight: 480, show: false, title: 'Werkbank', backgroundColor: c.bg, icon: path.join(app.getAppPath(), 'assets', 'werkbank.ico'),
    titleBarStyle: 'hidden', titleBarOverlay: { color: CLEAR, symbolColor: c.ink, height: 43 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false, webviewTag: true, spellcheck: false, backgroundThrottling: !TEST },
  });
  if (w?.maximized && !TEST) win.maximize();
  // Sofort zeigen: Auf einem voll ausgelasteten PC braucht Windows mehrere Sekunden, bis die Oberfläche ihren Prozess hat
  if (TEST) win.once('ready-to-show', () => win!.showInactive()); else win.show();
  win.webContents.once('dom-ready', () => { raise(); setTimeout(() => kern.ptys.warm(), 4000); });
  win.on('focus', () => { win?.flashFrame(false); kern.attend(); });
  const keep = () => { if (win && !win.isMinimized() && !TEST) { store.db.window = { ...win.getNormalBounds(), maximized: win.isMaximized() }; store.save(); } };
  win.on('resized', keep); win.on('moved', keep); win.on('maximize', keep); win.on('unmaximize', keep);
  win.on('close', (e) => { if (!quitting) { e.preventDefault(); void quit(); } });
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^(https?|mailto|tel):/.test(url)) void shell.openExternal(url); return { action: 'deny' }; });
  // Eingebettete Seiten sind fremder Inhalt: kein Preload, kein Node, eigene Sitzung
  win.webContents.on('will-attach-webview', (_e, prefs, params) => {
    delete prefs.preload;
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
  shortcuts(wc);
  wc.setWindowOpenHandler(({ url }) => { if (/^https?:/.test(url)) send('openUrl', url, wc.id); return { action: 'deny' }; });
});

/** Tasten, die überall gelten, auch wenn ein Terminal oder eine Webseite den Fokus hat. */
function shortcuts(wc: WebContents): void {
  wc.on('before-input-event', (e, i) => {
    if (i.type !== 'keyDown') return;
    const k = i.key.toLowerCase(), cs = i.control && i.shift && !i.alt;
    const name = i.control && !i.alt && (k === ' ' || i.code === 'Space') ? (i.shift ? 'next' : 'jump')
      : i.control && !i.alt && k === 'tab' ? (i.shift ? 'prevTab' : 'nextTab')
      : cs && k === 'n' ? 'new' : cs && k === 'w' ? 'closeTab' : cs && k === 'e' ? 'split' : cs && k === 'b' ? 'sidebar' : cs && k === 'h' ? 'home' : cs && k === 't' ? 'reopen'
      : i.control && !i.alt && k === 'f' && (i.shift || wc.getType() === 'webview') ? 'find'
      : i.control && !i.alt && !i.shift && /^[1-9]$/.test(k) ? `tab${k}` : i.control && !i.alt && (k === '+' || k === '=') ? 'bigger' : i.control && !i.alt && k === '-' ? 'smaller' : i.control && !i.alt && k === '0' ? 'normal' : k === 'f1' ? 'keys'
      : k === 'f6' ? 'pane' : i.key === 'F12' && process.env.WERKBANK_DEV ? 'devtools' : '';
    if (!name) return;
    e.preventDefault();
    if (wc.getType() === 'webview' && /^(bigger|smaller|normal)$/.test(name)) { wc.setZoomLevel(name === 'normal' ? 0 : wc.getZoomLevel() + (name === 'bigger' ? 0.5 : -0.5)); return; }
    if (name === 'devtools') win?.webContents.toggleDevTools(); else send('shortcut', name);
  });
}

const isDark = () => store.settings.theme === 'nacht' || (store.settings.theme === 'auto' && nativeTheme.shouldUseDarkColors);

const setAutostart = (on: boolean) => { if (app.isPackaged && !TEST) app.setLoginItemSettings({ openAtLogin: on }); };

/** Fenster zu, aber die Agents arbeiten noch: Werkbank bleibt als Symbol neben der Uhr und beendet sich, sobald alle fertig sind. */
let tray: Tray | undefined, waitTimer: NodeJS.Timeout | undefined;
function finishFirst(): void {
  win?.hide();
  tray ??= new Tray(path.join(app.getAppPath(), 'assets', 'werkbank.ico'));
  tray.on('click', show);
  tray.setContextMenu(Menu.buildFromTemplate([{ label: t('main.trayOpen'), click: show }, { label: t('main.quitNow'), click: () => void end() }]));
  const look = () => { const n = kern.working().length; tray?.setToolTip(t('main.trayWorking', { n })); if (!n) void end(); };
  waitTimer = setInterval(look, 3000); look();
}
function stopWaiting(): void { clearInterval(waitTimer); waitTimer = undefined; tray?.destroy(); tray = undefined; }

/** Zeigt vor dem Schließen, was damit endet. Ruht alles, geht Werkbank ohne Frage zu. */
let asking = false;
async function quit(): Promise<void> {
  if (asking) return;
  const answer = TEST ? (globalThis as any).quitAnswer as number | undefined : undefined;
  if (win?.isVisible() && (!TEST || answer !== undefined)) {
    asking = true;
    try { if (!(await mayQuit(win, answer))) return; } finally { asking = false; }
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
  await Promise.all([kern.stop(), recorder.shutdown()]);
  store.close(); // eine Aufnahme, die eben noch fertig wurde, kann etwas geändert haben
  app.quit();
}

/* ------------------------------------------------------------------ Schnittstelle */

type Methods = Record<string, (...a: any[]) => unknown>;
let shown = false;
const meetingDir = (id: string) => kern.local().meetings.find((m) => m.id === id)?.dir;
const sitePassword = async (id: string): Promise<string> => String((await kern.call('sitePassword', [id])) ?? '');

/** Fragen, für die es dieses Fenster braucht. Alle anderen beantwortet der Kern. */
const asks: Methods = {
  state: () => { shown = true; setTimeout(join, 300); return kern.call('state', []); },
  pickFolder: async (start?: string) => { const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory', 'createDirectory'], defaultPath: start }); return r.filePaths[0] ?? ''; },
  pickAssets: async (projectId: string) => { const r = await dialog.showOpenDialog(win!, { properties: ['openFile', 'multiSelections'], title: t('main.pickAssetsTitle') }); return (await kern.call('addAssets', [projectId, r.filePaths]) as string[]).length; },
  pasteImage: async (projectId: string) => { const png = await clipboardPng(); return png ? kern.addImage(projectId, png) : ''; },
  clipboardText: () => clipboard.readText(),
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
    const r = await dialog.showOpenDialog(win!, { properties: ['openDirectory'], title: t('main.pickMeetingTitle') });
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
  revealMeeting: (id: string) => { const dir = meetingDir(id); if (dir) void shell.openPath(dir); },
  recorderOpen: () => recorder.open(),
  recorderClose: () => recorder.close(),
  recorderStart: (projectId: string) => { const { name, dir } = kern.recordTo(projectId); recorder.start(projectId, name, dir, store.settings.recorder); },
  recorderCmd: (cmd: string) => recorder.send({ cmd }),
  recorderRemoveRegion: (uid: number) => recorder.send({ cmd: 'remove_region', uid }),
  recorderEditShot: (id: string) => recorder.send({ cmd: 'edit_shot', id }),
  saveSettings: (p: Partial<Settings>) => { if (p.autostart !== undefined) setAutostart(p.autostart); return kern.call('saveSettings', [p]); },
  copy: (text: string) => void clipboard.writeText(text),
  openExternal: (u: string) => { if (/^(https?|mailto|tel):/.test(u)) void shell.openExternal(u); },
  revealPath: (p: string) => { if (fs.existsSync(p)) void shell.openPath(fs.statSync(p).isDirectory() ? p : path.dirname(p)); },
  setTheme: (dark: boolean) => { const c = COLORS[dark ? 'nacht' : 'tag']; try { win?.setTitleBarOverlay({ color: CLEAR, symbolColor: c.ink, height: 43 }); } catch { /* nur Windows */ } win?.setBackgroundColor(c.bg); },
};

/** Dasselbe bei Projekten auf anderen PCs: Den Explorer gibt es dafür nicht, geöffnet wird eine Kopie */
const far: Methods = {
  openAsset: async (id: string) => { const f = await kern.hub.openable(id); if (f) void shell.openPath(f); },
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

/** Angeklickter Magic Link: Windows startet Werkbank mit ihm als Argument, auch wenn sie schon läuft */
let joinLink = '';
const takeLink = (argv: string[]): void => { joinLink = argv.find((x) => /^werkbank:/i.test(x)) ?? joinLink; };
function join(): void { if (joinLink && shown) { send('joinLink', joinLink); joinLink = ''; } }
takeLink(process.argv.slice(1));
if (app.isPackaged && !TEST) app.setAsDefaultProtocolClient('werkbank');

app.on('second-instance', (_e, argv) => { takeLink(argv); show(); join(); });
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (e) => { if (!quitting) { e.preventDefault(); void quit(); } });

void app.whenReady().then(() => {
  lap('Electron bereit');
  Menu.setApplicationMenu(null);
  serveFiles(kern);
  guardWeb(WEB_PARTITION);
  kern.start(() => {
    createWindow();
    win?.webContents.once('dom-ready', () => lap('Oberfläche geladen'));
  });
  nativeTheme.on('updated', () => kern.refresh('settings'));
  powerMonitor.on('resume', () => kern.wakeUp());
});
