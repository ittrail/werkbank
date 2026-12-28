/** Ein eigenes kleines Fenster mit erfundenem Inhalt, das einzige, was Prüfungen der Aufnahme je aufnehmen. Jede Karte zeigt oben eine Uhr als zehn Felder (siehe abspieler.mjs), darunter eine Farbfläche. */
import { BrowserWindow, screen } from 'electron';
import type { Rect } from '../src/aufnahme/botschaft';
import { screens, WINDOWS } from '../src/main/schirm';

export interface Cards { win: BrowserWindow; /** Bereich jeder Karte in echten Bildpunkten */ rects: Rect[]; /** Nur true, solange an allen Ecken und in der Mitte jeder Karte wirklich dieses Fenster oben liegt. Fragen lässt sich das nur unter Windows */ alone(): boolean }
const user = WINDOWS ? (require('koffi') as typeof import('koffi')).load('user32.dll') : undefined, WindowFromPoint = user?.func('intptr __stdcall WindowFromPoint(int64 point)'), GetWindowThreadProcessId = user?.func('uint32 __stdcall GetWindowThreadProcessId(intptr window, _Out_ uint32 *pid)');
const owner = (x: number, y: number): number => { const pid = [0]; GetWindowThreadProcessId!(WindowFromPoint!(BigInt.asIntN(64, BigInt(y) << 32n | BigInt.asUintN(32, BigInt(x)))), pid); return pid[0]; };

/** Unten links am Hauptbildschirm. unit: Schritt der Uhr in ms. Gezählt wird ab dem Start des PCs (now()), mit wall ab 1970, im Hintergrund, ohne Fokus. cover: Dahinter deckt ein schwarzes Fenster den ganzen Bildschirm zu, damit nichts Privates in den Film kommt, wenn er ganz aufgenommen wird */
export async function cards(sizes: Rect[], unit: number, wall = false, cover = false): Promise<Cards> {
  const w = Math.max(...sizes.map((r) => r[0] + r[2])), h = Math.max(...sizes.map((r) => r[1] + r[3])), { workArea: area, scaleFactor: k } = screen.getPrimaryDisplay();
  if (cover) { const b = new BrowserWindow({ ...screen.getPrimaryDisplay().bounds, frame: false, roundedCorners: false, hasShadow: false, show: false, focusable: false, skipTaskbar: true, resizable: false, enableLargerThanScreen: true, backgroundColor: '#000' }); b.setAlwaysOnTop(true, 'screen-saver'); b.setBounds(screen.getPrimaryDisplay().bounds); b.showInactive(); }
  const win = new BrowserWindow({ x: area.x + 16, y: area.y + Math.floor(area.height - h / k) - 16, width: Math.ceil(w / k), height: Math.ceil(h / k), frame: false, thickFrame: false, roundedCorners: false, show: false, focusable: false, skipTaskbar: true, resizable: false, webPreferences: { nodeIntegration: true, contextIsolation: false, backgroundThrottling: false } });
  win.setAlwaysOnTop(true, 'screen-saver');
  await win.loadURL('data:text/html,<meta charset="utf-8"><body style="margin:0;background:rgb(31,111,235)"><canvas></canvas>');
  await win.webContents.executeJavaScript(`{ const c = document.querySelector('canvas'), g = c.getContext('2d', { alpha: false }), R = ${JSON.stringify(sizes)}; c.style.cssText = 'display:block;width:${w / k}px'; c.width = ${w}; c.height = ${h}; g.fillStyle = 'rgb(31,111,235)'; g.fillRect(0, 0, c.width, c.height);
    let last = -1; const draw = () => { requestAnimationFrame(draw); const n = Math.floor(${wall ? 'Date.now()' : 'Number(process.hrtime.bigint()) / 1e6'} / ${unit}) % 1024; if (n === last) return; last = n; for (const [x, y, w, h] of R) for (let i = 0; i < 10; i++) { g.fillStyle = n >> 9 - i & 1 ? '#fff' : '#000'; g.fillRect(x + Math.floor(i * w / 10), y, Math.ceil(w / 10), h >> 1); } }; draw(); }`);
  win.showInactive();
  await new Promise((r) => setTimeout(r, 600));
  const { x, y } = win.getBounds(), m = WINDOWS ? undefined : screens()[0], b = m ? { x: m.x + Math.round((x - screen.getPrimaryDisplay().bounds.x) * m.scale), y: m.y + Math.round((y - screen.getPrimaryDisplay().bounds.y) * m.scale) } : screen.dipToScreenRect(win, win.getBounds()), rects = sizes.map(([x, y, rw, rh]) => [b.x + x, b.y + y, rw, rh] as Rect);
  return { win, rects, alone: () => !win.isDestroyed() && (!WINDOWS || rects.every(([x, y, rw, rh]) => [[x + 1, y + 1], [x + rw - 2, y + 1], [x + 1, y + rh - 2], [x + rw - 2, y + rh - 2], [x + (rw >> 1), y + (rh >> 1)]].every(([a, c]) => owner(a, c) === process.pid))) };
}
