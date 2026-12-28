/**
 * Was je Betriebssystem anders ist, wenn es um den Bildschirm geht: wo welcher liegt, wie ein Fenster auf echte Bildpunkte kommt, woher ein Standbild kommt. Unter Windows antwortet Windows selbst (win32.ts), anderswo Electron.
 * win32.ts darf nur unter Windows geladen werden: Die Bibliotheken dahinter gibt es sonst nirgends.
 */
import { desktopCapturer, screen, type BaseWindow, type Display } from 'electron';
import type { Rect } from '../aufnahme/botschaft';
import { clip, placed, rectOf, screenAt, toDip, type Placed, type Point } from '../aufnahme/flaeche';
import type { Monitor } from '../aufnahme/win32';

export const WINDOWS = process.platform === 'win32';
const win32 = (): typeof import('../aufnahme/win32') => require('../aufnahme/win32');
/** Die Bildschirme, wie Chromium sie kennt, in echten Bildpunkten. Nur außerhalb von Windows */
export const screens = (): Placed[] => placed(screen.getAllDisplays(), screen.getPrimaryDisplay().id);
/** Alle Bildschirme in echten Bildpunkten, der Hauptbildschirm zuerst */
export function monitors(): Monitor[] {
  if (!WINDOWS) return screens().map(({ id: _, ...m }) => m);
  return screen.getAllDisplays().map(({ bounds: b }) => { const r = screen.dipToScreenRect(null, b); return win32().monitorAt(r.x + (r.width >> 1), r.y + (r.height >> 1)); })
    .sort((a, b) => Number(b.primary) - Number(a.primary) || a.x - b.x || a.y - b.y);
}
/** Das Rechteck um alle Bildschirme */
export function virtualScreen(): Rect {
  if (WINDOWS) return win32().virtualScreen();
  const all = screens(), x = Math.min(...all.map((s) => s.x)), y = Math.min(...all.map((s) => s.y));
  return [x, y, Math.max(...all.map((s) => s.x + s.width)) - x, Math.max(...all.map((s) => s.y + s.height)) - y];
}
/** 2 = alle Angaben sind echte Bildpunkte, auch bei verschiedener Skalierung. Dafür sorgt außerhalb von Windows placed() */
export const dpiAwareness = (): number => (WINDOWS ? win32().dpiAwareness() : 2);
/**
 * Lässt sich ein Fenster von Aufnahmen ausnehmen? Unter X11 nicht (gemessen), am Mac seit macOS 15 womöglich auch nicht. In einer Fernsitzung sähe es dann auch der Mensch nicht mehr.
 * Wo es nicht geht, liegt alles, was die Aufnahme zeichnet, außerhalb der Bereiche oder ist weg, solange ein Bild entsteht.
 */
export const canHide = (): boolean => WINDOWS && !win32().isRemote();
/** Legt ein Fenster auf echte Bildpunkte. Electron rechnet mit skalierten und rundet; bei verschieden skalierten Bildschirmen landet es unter Windows darum erst mit dem zweiten Schritt genau dort */
export function put(w: BaseWindow, [x, y, width, height]: Rect): void {
  if (!WINDOWS) { w.setBounds(toDip([x, y, width, height], screens(), screen.getAllDisplays())); return; }
  w.setBounds(screen.screenToDipRect(null, { x, y, width, height })); win32().place(w.getNativeWindowHandle(), [x, y, width, height]);
}
/** Der Bildschirm, auf dem das meiste davon liegt */
export const displayOf = ([x, y, width, height]: Rect): Display => screen.getDisplayMatching(WINDOWS ? screen.screenToDipRect(null, { x, y, width, height }) : toDip([x, y, width, height], screens(), screen.getAllDisplays()));
/** Wo die Maus steht, in echten Bildpunkten */
export function pointer(): Point {
  const at = screen.getCursorScreenPoint();
  if (WINDOWS) { const p = screen.dipToScreenPoint(at); return [p.x, p.y]; }
  const d = screen.getDisplayNearestPoint(at), s = screens().find((x) => x.id === d.id)!;
  return [Math.round(s.x + (at.x - d.bounds.x) * s.scale), Math.round(s.y + (at.y - d.bounds.y) * s.scale)];
}

/* ---- Bilder über Chromium, nur außerhalb von Windows */
/** Der Bildschirm, aus dem ein Bereich kommt */
export function screenOf([x, y, w, h]: Rect): { id: number; rect: Rect } { const s = screenAt(screens(), [x + (w >> 1), y + (h >> 1)]); return { id: s.id, rect: rectOf(s) }; }
/** Wie Chromium den Bildschirm als Quelle nennt. Gibt es nur einen, ist es der */
const sourceOf = <S extends { display_id: string }>(all: S[], id: number): S | undefined => all.find((s) => s.display_id === String(id)) ?? (all.length === 1 ? all[0] : undefined);
export async function source(id: number): Promise<{ id: string; name: string } | undefined> { return sourceOf(await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }), id); }
/** Was dort gerade zu sehen ist, ohne Mauszeiger und ohne Verlust, je Rechteck ein Bild in BGRA */
export async function stills(rects: Rect[]): Promise<Uint8Array[]> {
  const all = screens().filter((s) => rects.some((r) => clip(r, rectOf(s)))), sizes = new Map(all.map((s) => [`${s.width}x${s.height}`, s])); // je Größe eine Anfrage: Chromium vergrößerte sonst das Bild des kleineren
  const got = new Map(await Promise.all([...sizes].map(async ([key, { width, height }]) => [key, await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width, height } })] as const)));
  const pictures = all.map((s) => {
    let image = sourceOf(got.get(`${s.width}x${s.height}`)!, s.id)?.thumbnail;
    if (!image || image.isEmpty()) throw new Error('Der Bildschirm liefert kein Bild');
    const { width, height } = image.getSize(); if (width !== s.width || height !== s.height) image = image.resize({ width: s.width, height: s.height });
    return { rect: rectOf(s), data: image.toBitmap() };
  });
  return rects.map((r) => {
    const whole = pictures.find((p) => p.rect.join() === r.join());
    if (whole) return whole.data;
    const out = new Uint8Array(r[2] * r[3] * 4);
    for (const { rect: s, data } of pictures) {
      const c = clip(r, s); if (!c) continue;
      for (let y = 0; y < c[3]; y++) { const from = ((c[1] - s[1] + y) * s[2] + c[0] - s[0]) * 4; out.set(data.subarray(from, from + c[2] * 4), ((c[1] - r[1] + y) * r[2] + c[0] - r[0]) * 4); }
    }
    return out;
  });
}
