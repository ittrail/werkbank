// Greift einen Bereich des Schirms wie der heutige Recorder (GDI), aber über koffi, das die App schon mitbringt. Nur Windows.
const koffi = require('../../node_modules/koffi');
const u = koffi.load('user32.dll'), g = koffi.load('gdi32.dll'), k = koffi.load('kernel32.dll');
const GetDC = u.func('void* __stdcall GetDC(void*)'), ReleaseDC = u.func('int __stdcall ReleaseDC(void*, void*)');
const CreateCompatibleDC = g.func('void* __stdcall CreateCompatibleDC(void*)'), SelectObject = g.func('void* __stdcall SelectObject(void*, void*)'), DeleteObject = g.func('int __stdcall DeleteObject(void*)'), DeleteDC = g.func('int __stdcall DeleteDC(void*)');
const CreateDIBSection = g.func('void* __stdcall CreateDIBSection(void*, void*, uint32, _Out_ void**, void*, uint32)'), BitBlt = g.func('int __stdcall BitBlt(void*, int, int, int, int, void*, int, int, uint32)'), GdiFlush = g.func('int __stdcall GdiFlush()');
const Copy = k.func('void __stdcall RtlMoveMemory(_Out_ uint8_t*, void*, size_t)');
const CI = koffi.struct('CURSORINFO', { cbSize: 'uint32', flags: 'uint32', hCursor: 'void*', x: 'int32', y: 'int32' }), II = koffi.struct('ICONINFO', { fIcon: 'int32', hx: 'uint32', hy: 'uint32', mask: 'void*', color: 'void*' });
const GetCursorInfo = u.func('int __stdcall GetCursorInfo(_Inout_ CURSORINFO*)'), GetIconInfo = u.func('int __stdcall GetIconInfo(void*, _Out_ ICONINFO*)'), DrawIconEx = u.func('int __stdcall DrawIconEx(void*, int, int, void*, int, int, uint32, void*, uint32)');
class Gdi {
  constructor(w, h) {
    this.w = w; this.h = h; this.screen = GetDC(null); this.dc = CreateCompatibleDC(this.screen);
    const bi = Buffer.alloc(40); bi.writeUInt32LE(40, 0); bi.writeInt32LE(w, 4); bi.writeInt32LE(-h, 8); bi.writeUInt16LE(1, 12); bi.writeUInt16LE(32, 14);
    const out = [null]; this.bmp = CreateDIBSection(this.dc, bi, 0, out, null, 0); this.bits = out[0]; this.old = SelectObject(this.dc, this.bmp); this.data = new Uint8Array(w * h * 4);
  }
  /** Nur greifen, ohne die Bilder aus dem Speicher von Windows herauszuholen */
  blit(x, y) { BitBlt(this.dc, 0, 0, this.w, this.h, this.screen, x, y, 0x00CC0020); GdiFlush(); }
  grab(x, y, cursor) {
    BitBlt(this.dc, 0, 0, this.w, this.h, this.screen, x, y, 0x00CC0020);
    if (cursor) { const c = { cbSize: koffi.sizeof(CI), flags: 0, hCursor: null, x: 0, y: 0 }; if (GetCursorInfo(c) && c.flags & 1 && c.hCursor) { const i = {}; GetIconInfo(c.hCursor, i); if (i.mask) DeleteObject(i.mask); if (i.color) DeleteObject(i.color); DrawIconEx(this.dc, c.x - x - i.hx, c.y - y - i.hy, c.hCursor, 0, 0, 0, null, 3); } }
    GdiFlush(); Copy(this.data, this.bits, this.data.length); return this.data;
  }
  close() { SelectObject(this.dc, this.old); DeleteObject(this.bmp); DeleteDC(this.dc); ReleaseDC(null, this.screen); }
}
module.exports = { Gdi };
