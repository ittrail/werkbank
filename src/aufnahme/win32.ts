/** Bildschirm unter Windows über GDI. Chromium selbst liefert dort Bilder, die ein bis zwei Takte alt sind, siehe docs/RECORDER.md. Nur laden, wenn dieses System Windows ist. */
import koffi from 'koffi';
import type { Rect } from './botschaft';

const user = koffi.load('user32.dll'), gdi = koffi.load('gdi32.dll'), kernel = koffi.load('kernel32.dll'), shcore = koffi.load('shcore.dll');
const GetDC = user.func('intptr __stdcall GetDC(intptr window)'), ReleaseDC = user.func('int __stdcall ReleaseDC(intptr window, intptr dc)');
const CreateCompatibleDC = gdi.func('intptr __stdcall CreateCompatibleDC(intptr dc)'), DeleteDC = gdi.func('int __stdcall DeleteDC(intptr dc)');
const SelectObject = gdi.func('intptr __stdcall SelectObject(intptr dc, intptr object)'), DeleteObject = gdi.func('int __stdcall DeleteObject(intptr object)');
const CreateDIBSection = gdi.func('intptr __stdcall CreateDIBSection(intptr dc, const uint8 *info, uint32 usage, _Out_ int64 *bits, intptr section, uint32 offset)');
const SetStretchBltMode = gdi.func('int __stdcall SetStretchBltMode(intptr dc, int mode)'), SetBrushOrgEx = gdi.func('int __stdcall SetBrushOrgEx(intptr dc, int x, int y, intptr old)');
const BitBlt = gdi.func('int __stdcall BitBlt(intptr to, int x, int y, int w, int h, intptr from, int fx, int fy, uint32 how)');
const StretchBlt = gdi.func('int __stdcall StretchBlt(intptr to, int x, int y, int w, int h, intptr from, int fx, int fy, int fw, int fh, uint32 how)');
const GdiFlush = gdi.func('int __stdcall GdiFlush()'), copy = kernel.func('void __stdcall RtlMoveMemory(_Out_ uint8 *to, int64 from, size_t n)');
const GetCursorInfo = user.func('int __stdcall GetCursorInfo(_Inout_ uint8 *info)'), GetIconInfo = user.func('int __stdcall GetIconInfo(intptr icon, _Out_ uint8 *info)');
const DrawIconEx = user.func('int __stdcall DrawIconEx(intptr dc, int x, int y, intptr icon, int w, int h, uint32 step, intptr brush, uint32 flags)');
const MonitorFromPoint = user.func('intptr __stdcall MonitorFromPoint(int64 point, uint32 how)'), GetMonitorInfoW = user.func('int __stdcall GetMonitorInfoW(intptr monitor, _Inout_ uint8 *info)');
const GetDpiForMonitor = shcore.func('int32 __stdcall GetDpiForMonitor(intptr monitor, int kind, _Out_ uint32 *x, _Out_ uint32 *y)'), GetSystemMetrics = user.func('int __stdcall GetSystemMetrics(int what)');
const GetThreadDpiAwarenessContext = user.func('intptr __stdcall GetThreadDpiAwarenessContext()'), GetAwarenessFromDpiAwarenessContext = user.func('int __stdcall GetAwarenessFromDpiAwarenessContext(intptr context)');
const SRCCOPY = 0x00cc0020, HALFTONE = 4, NORMAL = 3, SHOWING = 1, NEAREST = 2;

/** Kopiert einen Bereich des Bildschirms in ein festes Bild von w x h; ist er größer, wird er verkleinert. Einer je Thread */
export class Grabber {
  private screen = GetDC(0);
  private dc = CreateCompatibleDC(this.screen);
  private bitmap: number;
  private old: number;
  private bits = [0n];
  private data: Uint8Array;
  constructor(readonly w: number, readonly h: number) {
    const info = Buffer.alloc(40);
    info.writeUInt32LE(40, 0); info.writeInt32LE(w, 4); info.writeInt32LE(-h, 8); info.writeUInt16LE(1, 12); info.writeUInt16LE(32, 14); // negativ = oberste Zeile zuerst
    this.bitmap = CreateDIBSection(this.dc, info, 0, this.bits, 0, 0);
    if (!this.bitmap) { DeleteDC(this.dc); ReleaseDC(0, this.screen); throw new Error(`CreateDIBSection ${w} x ${h}`); }
    this.old = SelectObject(this.dc, this.bitmap);
    SetStretchBltMode(this.dc, HALFTONE); SetBrushOrgEx(this.dc, 0, 0, 0);
    this.data = new Uint8Array(w * h * 4);
  }

  /** BGRA, gültig bis zum nächsten Aufruf. Ist der Bildschirm gesperrt, bleibt es das vorige Bild */
  grab([x, y, w, h]: Rect, cursor = false): Uint8Array {
    if (w === this.w && h === this.h) BitBlt(this.dc, 0, 0, w, h, this.screen, x, y, SRCCOPY); else StretchBlt(this.dc, 0, 0, this.w, this.h, this.screen, x, y, w, h, SRCCOPY);
    if (cursor) this.drawCursor([x, y, w, h]);
    GdiFlush();
    copy(this.data, this.bits[0], this.data.length);
    return this.data;
  }

  private spots = new Map<number, [number, number]>();
  private drawCursor([x, y, w, h]: Rect): void {
    const c = Buffer.alloc(24); c.writeUInt32LE(24, 0);
    if (!GetCursorInfo(c) || !(c.readUInt32LE(4) & SHOWING)) return;
    const icon = Number(c.readBigInt64LE(8));
    if (!icon) return;
    let spot = this.spots.get(icon);
    if (!spot) {
      const i = Buffer.alloc(32); spot = [0, 0];
      if (GetIconInfo(icon, i)) { spot = [i.readUInt32LE(4), i.readUInt32LE(8)]; for (const at of [16, 24]) { const b = Number(i.readBigInt64LE(at)); if (b) DeleteObject(b); } }
      this.spots.set(icon, spot);
    }
    DrawIconEx(this.dc, Math.trunc((c.readInt32LE(16) - x) * this.w / w) - spot[0], Math.trunc((c.readInt32LE(20) - y) * this.h / h) - spot[1], icon, 0, 0, 0, 0, NORMAL);
  }

  close(): void { SelectObject(this.dc, this.old); DeleteObject(this.bitmap); DeleteDC(this.dc); ReleaseDC(0, this.screen); }
}

export interface Monitor { device: string; x: number; y: number; width: number; height: number; primary: boolean; dpi: number; scale: number }
/** Der Bildschirm an dieser Stelle oder der nächste */
export function monitorAt(x: number, y: number): Monitor {
  const m = MonitorFromPoint(BigInt.asIntN(64, BigInt(Math.trunc(y)) << 32n | BigInt.asUintN(32, BigInt(Math.trunc(x)))), NEAREST), i = Buffer.alloc(104), dx = [96], dy = [96];
  i.writeUInt32LE(104, 0); GetMonitorInfoW(m, i); GetDpiForMonitor(m, 0, dx, dy);
  const at = (o: number) => i.readInt32LE(o);
  return { device: i.toString('utf16le', 40, 104).replace(/\0.*$/s, ''), x: at(4), y: at(8), width: at(12) - at(4), height: at(16) - at(8), primary: !!(i.readUInt32LE(36) & 1), dpi: dx[0], scale: Math.round(dx[0] / 96 * 100) / 100 };
}
export const virtualScreen = (): Rect => [76, 77, 78, 79].map((n) => GetSystemMetrics(n)) as Rect;
/** Sitzt der Mensch über Remotedesktop an diesem PC? */
export const isRemote = (): boolean => !!GetSystemMetrics(0x1000);
/** 2 = je Bildschirm: Alle Angaben sind echte Bildpunkte, auch bei verschiedener Skalierung */
export const dpiAwareness = (): number => GetAwarenessFromDpiAwarenessContext(GetThreadDpiAwarenessContext());

const SetWindowPos = user.func('int __stdcall SetWindowPos(intptr window, intptr after, int x, int y, int w, int h, uint32 flags)'), GetWindowRect = user.func('int __stdcall GetWindowRect(intptr window, _Out_ int32 *rect)'), KEEP = 0x14; // weder Reihenfolge noch Fokus
/** Setzt ein eigenes Fenster auf echte Bildpunkte. handle: getNativeWindowHandle() */
export function place(handle: Buffer, [x, y, w, h]: Rect): void { const id = Number(handle.readBigInt64LE()), now = whereIs(handle); if (now.join() !== [x, y, w, h].join()) SetWindowPos(id, 0, x, y, w, h, KEEP); }
export function whereIs(handle: Buffer): Rect { const b = new Int32Array(4); GetWindowRect(Number(handle.readBigInt64LE()), b); return [b[0], b[1], b[2] - b[0], b[3] - b[1]]; }
