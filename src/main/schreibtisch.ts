/**
 * Was am Schreibtisch des jeweiligen Systems hängt: Titelleiste, Menüleiste am Mac, Autostart und Vorschaubilder unter Linux, Geheimnisse ohne Schlüsselbund.
 * Hier stehen nur Regeln und Inhalte, und nichts davon lädt Electron. So lässt sich alles unter jedem System prüfen (test/schreibtisch.test.ts); eingesetzt wird es in main.ts. Übersicht: docs/FENSTER.md.
 */
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { BrowserWindowConstructorOptions, MenuItemConstructorOptions, NativeImage, SafeStorage } from 'electron';
import type { Umgebung } from '../kern/umgebung';
import { replaceFile } from '../kern/schreiben';
import type { PeerSystem } from '../shared/types';
import { t, type Key } from '../shared/i18n';
import { accelerator, type Shortcut } from '../shared/tasten';

/* ------------------------------------------------------------------ Fenster */

/** So hoch ist die Titelleiste der Oberfläche */
const BAR = 43;
/** Die Fensterknöpfe liegen durchsichtig auf der Titelleiste, damit der Lack darunter durchläuft. */
export const overlay = (ink: string) => ({ color: '#00000000', symbolColor: ink, height: BAR });
type Pictures = { createFromPath(file: string): NativeImage };
/** Das erste Bild, das sich wirklich lesen lässt, oder undefined. Ein Pfad, hinter dem nichts Lesbares liegt, würfe beim Öffnen des Fensters, und die App käme wegen eines Symbols nicht hoch */
export function picture(images: Pictures, ...files: string[]): NativeImage | undefined { for (const f of files) { const img = images.createFromPath(f); if (!img.isEmpty()) return img; } }
/** Titelleiste und Symbol des Fensters. ink = Farbe der Fensterknöpfe; am Mac malt sie das System, und das Symbol kommt dort aus dem Paket */
export function frame(s: PeerSystem, assets: string, ink: string, images: Pictures): BrowserWindowConstructorOptions {
  // Das Overlay braucht auch der Mac: Nur damit kennt die Oberfläche titlebar-area-*. Die Ampel ist je nach macOS 14 oder 16 px hoch, mit 14 px Abstand sitzt sie bei beiden mittig
  if (s === 'darwin') return { titleBarStyle: 'hidden', titleBarOverlay: { height: BAR }, trafficLightPosition: { x: 15, y: 14 } };
  const bar = { titleBarStyle: 'hidden' as const, titleBarOverlay: overlay(ink) };
  if (s === 'win32') return { ...bar, icon: path.join(assets, 'werkbank.ico') };
  const icon = picture(images, path.join(assets, 'werkbank.png'));
  return icon ? { ...bar, icon } : bar;
}

/* ------------------------------------------------------------------ Menüleiste am Mac */

/**
 * Bearbeiten besteht aus Rollen: Ohne sie täten ⌘C, ⌘V und ⌘A in keinem Textfeld etwas. Alles andere ruft run mit demselben Namen, den auch die Taste meldet.
 * Einen Tab nach seiner Nummer (⌘1 bis ⌘9) gibt es nur als Taste, neun Zeilen dafür wären keine Hilfe. close = Fenster zu, ohne Taste: ⌘W gehört dem Tab.
 */
export function menuTemplate(run: (name: Shortcut) => void, close: () => void): MenuItemConstructorOptions[] {
  const line: MenuItemConstructorOptions = { type: 'separator' };
  const item = (label: Key, name: Shortcut): MenuItemConstructorOptions => ({ label: t(label), accelerator: accelerator(name, 'darwin'), click: () => run(name) });
  // Die Beschriftung einer Rolle wäre sonst immer englisch
  const role = (label: Key, r: MenuItemConstructorOptions['role']): MenuItemConstructorOptions => ({ label: t(label), role: r });
  return [
    { label: 'Werkbank', submenu: [
      role('main.menuAbout', 'about'), line, item('main.menuSettings', 'settings'), line, role('main.menuServices', 'services'), line,
      role('main.menuHide', 'hide'), role('main.menuHideOthers', 'hideOthers'), role('main.menuShowAll', 'unhide'), line, role('main.menuQuit', 'quit'),
    ] },
    { label: t('main.menuFile'), submenu: [item('main.menuNew', 'new'), line, item('main.menuReopen', 'reopen'), item('main.menuCloseTab', 'closeTab'), { label: t('main.menuCloseWindow'), click: close }] },
    { label: t('main.menuEdit'), submenu: [
      role('main.menuUndo', 'undo'), role('main.menuRedo', 'redo'), line, role('main.menuCut', 'cut'), role('main.menuCopy', 'copy'), role('main.menuPaste', 'paste'), role('main.menuSelectAll', 'selectAll'), line, item('main.menuFind', 'find'),
    ] },
    { label: t('main.menuView'), submenu: [
      item('main.menuHome', 'home'), item('main.menuJump', 'jump'), item('main.menuNext', 'next'), line, item('main.menuSidebar', 'sidebar'), item('main.menuPane', 'pane'), item('main.menuSplit', 'split'), item('main.menuSwitch', 'view'), line,
      item('main.menuBigger', 'bigger'), item('main.menuSmaller', 'smaller'), item('main.menuNormal', 'normal'), line, role('main.menuFullscreen', 'togglefullscreen'),
    ] },
    { label: t('main.menuWindow'), role: 'window', submenu: [role('main.menuMinimize', 'minimize'), role('main.menuZoom', 'zoom'), line, item('main.menuNextTab', 'nextTab'), item('main.menuPrevTab', 'prevTab'), line, role('main.menuFront', 'front')] },
    { label: t('main.menuHelp'), role: 'help', submenu: [item('main.menuKeys', 'keys')] },
  ];
}

/* ------------------------------------------------------------------ Linux: Start und Autostart */

/** So heißen Befehl und Startdatei im Paket (electron-builder.yml); „werkbank“ gehört dem Dienst. Nur wenn der Name passt, ordnet der Desktop Fenster, Hinweise und die Zahl am Symbol der App zu */
export const DESKTOP = 'werkbank-app.desktop';

/** Linux nennt Sprachen auch „en-US@posix“ (LANG=C) oder „de-AT@euro“. Intl wirft bei beidem, und die App käme nicht hoch */
export const languageTags = (list: readonly string[]): string[] => list.map((x) => x.replace(/[@.].*$/, '').replaceAll('_', '-')).filter((x) => { try { return Intl.getCanonicalLocales(x).length > 0; } catch { return false; } });

/** Der Ordner, in den sich ein AppImage bei jedem Start neu einhängt, oder ''. Läuft Werkbank nur in einem Terminal eines anderen AppImage, stehen dessen Angaben in der Umgebung, und die gelten nicht */
const mounted = (env: NodeJS.ProcessEnv, exe: string): string => (env.APPIMAGE && env.APPDIR && exe.startsWith(env.APPDIR.replace(/\/+$/, '') + '/') ? env.APPDIR : '');
/** Womit das System Werkbank wieder starten kann: beim AppImage dessen Datei, denn der eingehängte Ordner heißt jedes Mal anders */
export const programOf = (env: NodeJS.ProcessEnv, exe: string): string => (mounted(env, exe) ? env.APPIMAGE! : exe);
/** Was ein AppImage in der Umgebung hinterlässt, geht Terminals nichts an: Mit ARGV0 startet zsh jedes Programm unter diesem Namen. Erst programOf fragen, dann hier aufräumen */
export function leaveAppImage(env: NodeJS.ProcessEnv, exe: string): void { if (mounted(env, exe)) for (const k of ['APPIMAGE', 'APPDIR', 'ARGV0', 'OWD']) delete env[k]; }

/** Ein Ordner, der nicht mit / beginnt, gilt laut XDG als nicht gesetzt */
export const autostartFile = (env: NodeJS.ProcessEnv, home: string): string => path.posix.join(env.XDG_CONFIG_HOME?.startsWith('/') ? env.XDG_CONFIG_HOME : path.posix.join(home, '.config'), 'autostart', DESKTOP);
const value = (s: string): string => s.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/\r/g, '\\r').replace(/\t/g, '\\t');
/** Zweimal maskiert, wie es die Desktop Entry Specification verlangt: erst als Argument in Anführungszeichen, dann als Wert in der Datei. % leitet dort einen Platzhalter ein */
const argument = (s: string): string => value(`"${s.replace(/[\\"`$]/g, '\\$&').replace(/%/g, '%%')}"`);
/** TryExec: Ist das Programm nicht mehr da, übergeht der Desktop den Eintrag, statt einen Fehler zu zeigen */
export const autostartEntry = (program: string, icon: string): string => ['[Desktop Entry]', 'Type=Application', 'Name=Werkbank', `Exec=${argument(program)}`, `TryExec=${value(program)}`, `Icon=${value(icon)}`, 'Terminal=false', 'X-GNOME-Autostart-enabled=true', ''].join('\n');
/** entry = undefined schaltet aus */
export function setAutostartFile(file: string, entry?: string): void {
  if (entry === undefined) { fs.rmSync(file, { force: true }); return; }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  replaceFile(file, entry);
}
/** Beim Start: Ein neueres AppImage heißt anders, und der Eintrag zeigte sonst weiter auf das alte. Wer ihn gelöscht oder in den Einstellungen seines Desktops abgeschaltet hat, behält recht. */
export function renewAutostart(file: string, entry: string): void {
  let old: string;
  try { old = fs.readFileSync(file, 'utf8'); } catch { return; }
  const exec = (s: string): string | undefined => /^Exec=.*$/m.exec(s)?.[0];
  if (exec(old) !== exec(entry) && !/^(Hidden=true|X-GNOME-Autostart-enabled=false)\s*$/mi.test(old)) setAutostartFile(file, entry);
}

/* ------------------------------------------------------------------ Geheimnisse */

const NAME = Buffer.from('werkbank-schluesseldatei-1'), KEY = 32, IV = 12, TAG = 16;
type Vault = Pick<Umgebung, 'encrypt' | 'decrypt'>;
/**
 * AES-256-GCM mit einem zufälligen Schlüssel in einer eigenen Datei, wie im Dienst (werkbank-headless, tresor.ts). Das schützt gegen andere Konten und eine kopierte werkbank.json,
 * nicht gegen root und nicht gegen jemanden mit dem ganzen Datenordner.
 */
export function fileVault(file: string): Vault {
  const make = (): void => {
    const tmp = `${file}.${randomUUID()}`, fd = fs.openSync(tmp, 'wx', 0o600);
    try { try { fs.writeSync(fd, randomBytes(KEY)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); } fs.renameSync(tmp, file); } catch (e) { fs.rmSync(tmp, { force: true }); throw e; }
  };
  const key = (create: boolean): Buffer => {
    if (create && !fs.lstatSync(file, { throwIfNoEntry: false })) make();
    const s = fs.lstatSync(file), me = process.getuid?.();
    if (!s.isFile() || (me !== undefined && s.uid !== me)) throw new Error(`${file} ist keine eigene Datei`);
    if (me !== undefined && s.mode & 0o077) fs.chmodSync(file, 0o600); // etwa aus einer Sicherung zurückgeholt
    const k = fs.readFileSync(file);
    // Nie durch einen neuen ersetzen: Mit ihm wäre alles verloren, was der richtige noch öffnet
    if (k.length !== KEY) throw new Error(`${file} ist beschädigt`);
    return k;
  };
  return {
    encrypt: (text) => {
      try {
        const iv = randomBytes(IV), c = createCipheriv('aes-256-gcm', key(true), iv, { authTagLength: TAG }).setAAD(NAME), data = Buffer.concat([c.update(text, 'utf8'), c.final()]);
        return 'v2:' + Buffer.concat([iv, c.getAuthTag(), data]).toString('base64');
      } catch (e) { console.error('Schlüsseldatei:', e); return ''; }
    },
    decrypt: (blob) => {
      try {
        const b = Buffer.from(blob.slice(3), 'base64');
        if (!blob.startsWith('v2:') || b.length < IV + TAG) return '';
        const d = createDecipheriv('aes-256-gcm', key(false), b.subarray(0, IV), { authTagLength: TAG }).setAAD(NAME).setAuthTag(b.subarray(IV, IV + TAG));
        return Buffer.concat([d.update(b.subarray(IV + TAG)), d.final()]).toString('utf8');
      } catch (e) { console.error('Schlüsseldatei:', e); return ''; }
    },
  };
}
/**
 * v1 = safeStorage, v2 = Schlüsseldatei. Ohne Schlüsselbund nimmt Electron unter Linux einen festen Schlüssel, den jeder kennt (basic_text): Das ist keine Verschlüsselung, dann gilt die Datei.
 * Gelesen wird beides, denn ein Schlüsselbund kann dazukommen und wieder fehlen.
 */
export function secrets(safe: Pick<SafeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString' | 'getSelectedStorageBackend'>, keyFile: string, s: PeerSystem): Vault {
  const file = s === 'linux' ? fileVault(keyFile) : undefined, ring = (): boolean => safe.isEncryptionAvailable() && (!file || !/^(basic_text|unknown)$/.test(safe.getSelectedStorageBackend()));
  return {
    encrypt: (text) => {
      if (ring()) try { return 'v1:' + safe.encryptString(text).toString('base64'); } catch (e) { if (!file) throw e; }
      return file?.encrypt(text) ?? '';
    },
    decrypt: (blob) => {
      if (file && blob.startsWith('v2:')) return file.decrypt(blob);
      if (!blob.startsWith('v1:')) return '';
      try { return safe.decryptString(Buffer.from(blob.slice(3), 'base64')); } catch { return ''; }
    },
  };
}

/* ------------------------------------------------------------------ Vorschaubilder unter Linux */

/** Linux hat keinen Dienst dafür, den Electron kennt. Diese beiden liest nativeImage selbst */
export const canThumb = (ext: string): boolean => /^(png|jpe?g)$/.test(ext);
const MAX_FILE = 40 << 20, MAX_PIXELS = 50_000_000;
export interface Picture { kind: 'png' | 'jpeg'; width: number; height: number; /** Lage laut Kamera, 1 bis 8 wie in EXIF; 1 = steht richtig */ turn: number }
/** Art, Maße und Lage aus den ersten Bytes, ohne zu entpacken: Ein paar Kilobyte können ein Bild mit Milliarden Punkten beschreiben */
export function measure(b: Buffer): Picture | undefined {
  if (b.length > 24 && b.readUInt32BE(0) === 0x89504e47) return { kind: 'png', width: b.readUInt32BE(16), height: b.readUInt32BE(20), turn: 1 };
  if (b.length < 4 || b.readUInt16BE(0) !== 0xffd8) return undefined;
  for (let at = 2, turn = 1; at + 9 < b.length && b[at] === 0xff;) {
    const m = b[at + 1];
    if (m === 0xff) { at++; continue; }
    if (m >= 0xc0 && m <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(m)) return { kind: 'jpeg', width: b.readUInt16BE(at + 7), height: b.readUInt16BE(at + 5), turn };
    if (m === 0xe1 && b.toString('latin1', at + 4, at + 10) === 'Exif\0\0') turn = lie(b.subarray(at + 10, at + 2 + b.readUInt16BE(at + 2)));
    at += 2 + b.readUInt16BE(at + 2);
  }
  return undefined;
}
function lie(b: Buffer): number {
  try {
    const le = b.toString('latin1', 0, 2) === 'II', u16 = (o: number): number => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), first = le ? b.readUInt32LE(4) : b.readUInt32BE(4);
    for (let i = 0; i < u16(first); i++) if (u16(first + 2 + 12 * i) === 0x0112) { const v = u16(first + 10 + 12 * i); return v >= 1 && v <= 8 ? v : 1; }
  } catch { /* abgeschnitten */ }
  return 1;
}
/** Stellt ein Bild aus vier Bytes je Punkt auf, wie es die Kamera gemeint hat. Ohne das lägen Hochformate vom Handy auf der Seite */
export function upright(data: Buffer, width: number, height: number, turn: number): { data: Buffer; width: number; height: number } {
  const across = turn >= 5, w = across ? height : width, h = across ? width : height, out = Buffer.alloc(data.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const [a, b] = across ? [y, x] : [x, y], sx = [2, 3, 7, 8].includes(turn) ? width - 1 - a : a, sy = [3, 4, 6, 7].includes(turn) ? height - 1 - b : b;
    data.copy(out, (y * w + x) * 4, (sy * width + sx) * 4, (sy * width + sx) * 4 + 4);
  }
  return { data: out, width: w, height: h };
}
const seeThrough = (data: Buffer): boolean => { for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return true; return false; };
let line: Promise<unknown> = Promise.resolve();
/** Eins nach dem anderen und mit Luft dazwischen: Entpackt wird im Hauptprozess, durch den auch alle Terminals laufen */
export function ownThumb(images: { createFromBuffer(b: Buffer): NativeImage; createFromBitmap(b: Buffer, o: { width: number; height: number }): NativeImage }, from: string | Buffer, size: number): Promise<Buffer | undefined> {
  const job = line.then(async () => {
    if (typeof from === 'string' && (await fs.promises.stat(from)).size > MAX_FILE) return undefined;
    const data = typeof from === 'string' ? await fs.promises.readFile(from) : from, p = measure(data);
    if (!p || !p.width || !p.height || p.width * p.height > MAX_PIXELS) return undefined;
    let img = images.createFromBuffer(data);
    if (img.isEmpty()) return undefined;
    const k = Math.min(1, size / Math.max(p.width, p.height));
    if (k < 1) img = img.resize({ width: Math.max(1, Math.round(p.width * k)), height: Math.max(1, Math.round(p.height * k)), quality: 'better' });
    if (p.turn > 1) { const now = img.getSize(), up = upright(img.toBitmap(), now.width, now.height, p.turn); img = images.createFromBitmap(up.data, up); }
    return p.kind === 'png' && seeThrough(img.toBitmap()) ? img.toPNG() : img.toJPEG(82); // JPEG stellte Durchsichtiges auf Schwarz
  });
  line = job.catch(() => {}).then(() => new Promise((r) => setImmediate(r)));
  return job;
}
