"""Windows-Hilfsfunktionen (ctypes): DPI-Awareness, Monitore, GDI-Bildschirmaufnahme, globale Hotkeys,
Fensterinfos. Alle Koordinaten sind virtuelle Bildschirmkoordinaten in physischen Pixeln (kann bei
Monitoren links/oberhalb des Hauptmonitors negativ sein)."""
import ctypes
import ctypes.wintypes as W
import threading
import time

user32 = ctypes.WinDLL("user32", use_last_error=True)
gdi32 = ctypes.WinDLL("gdi32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

LRESULT = ctypes.c_ssize_t
HCURSOR = W.HANDLE

# --- Signaturen (64-bit-Handles duerfen nicht auf int gekuerzt werden) ---
user32.GetDC.argtypes = [W.HWND]
user32.GetDC.restype = W.HDC
user32.ReleaseDC.argtypes = [W.HWND, W.HDC]
gdi32.CreateCompatibleDC.argtypes = [W.HDC]
gdi32.CreateCompatibleDC.restype = W.HDC
gdi32.CreateDIBSection.argtypes = [W.HDC, ctypes.c_void_p, W.UINT, ctypes.POINTER(ctypes.c_void_p), W.HANDLE, W.DWORD]
gdi32.CreateDIBSection.restype = W.HBITMAP
gdi32.SelectObject.argtypes = [W.HDC, W.HGDIOBJ]
gdi32.SelectObject.restype = W.HGDIOBJ
gdi32.DeleteObject.argtypes = [W.HGDIOBJ]
gdi32.DeleteDC.argtypes = [W.HDC]
gdi32.BitBlt.argtypes = [W.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.HDC, ctypes.c_int, ctypes.c_int, W.DWORD]
gdi32.StretchBlt.argtypes = [W.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, W.DWORD]
gdi32.SetStretchBltMode.argtypes = [W.HDC, ctypes.c_int]
gdi32.SetBrushOrgEx.argtypes = [W.HDC, ctypes.c_int, ctypes.c_int, ctypes.c_void_p]
user32.DrawIconEx.argtypes = [W.HDC, ctypes.c_int, ctypes.c_int, HCURSOR, ctypes.c_int, ctypes.c_int, W.UINT, W.HBRUSH, W.UINT]
user32.GetIconInfo.argtypes = [HCURSOR, ctypes.c_void_p]
user32.GetForegroundWindow.restype = W.HWND
user32.GetWindowThreadProcessId.argtypes = [W.HWND, ctypes.POINTER(W.DWORD)]
user32.GetWindowThreadProcessId.restype = W.DWORD
user32.GetWindowTextLengthW.argtypes = [W.HWND]
user32.GetWindowTextW.argtypes = [W.HWND, W.LPWSTR, ctypes.c_int]
user32.GetWindowRect.argtypes = [W.HWND, ctypes.POINTER(W.RECT)]
user32.SetWindowDisplayAffinity.argtypes = [W.HWND, W.DWORD]
user32.MonitorFromPoint.argtypes = [W.POINT, W.DWORD]
user32.MonitorFromPoint.restype = W.HMONITOR
user32.GetMonitorInfoW.argtypes = [W.HMONITOR, ctypes.c_void_p]
user32.RegisterHotKey.argtypes = [W.HWND, ctypes.c_int, W.UINT, W.UINT]
user32.UnregisterHotKey.argtypes = [W.HWND, ctypes.c_int]
user32.GetMessageW.argtypes = [ctypes.POINTER(W.MSG), W.HWND, W.UINT, W.UINT]
user32.PostThreadMessageW.argtypes = [W.DWORD, W.UINT, W.WPARAM, W.LPARAM]
kernel32.OpenProcess.restype = W.HANDLE
kernel32.QueryFullProcessImageNameW.argtypes = [W.HANDLE, W.DWORD, W.LPWSTR, ctypes.POINTER(W.DWORD)]
kernel32.CloseHandle.argtypes = [W.HANDLE]

SRCCOPY = 0x00CC0020
HALFTONE = 4
DI_NORMAL = 3
CURSOR_SHOWING = 1
WM_HOTKEY = 0x0312
WM_QUIT = 0x0012
MOD_ALT, MOD_CONTROL, MOD_SHIFT, MOD_WIN, MOD_NOREPEAT = 0x1, 0x2, 0x4, 0x8, 0x4000
WDA_EXCLUDEFROMCAPTURE = 0x11


def set_dpi_awareness():
    """Per-Monitor-DPI-aware: Hook-, Capture- und Fensterkoordinaten sind dann alle physische Pixel,
    auch bei Monitoren mit unterschiedlicher Skalierung. Muss in JEDEM Prozess aufgerufen werden."""
    try:
        if user32.SetProcessDpiAwarenessContext(ctypes.c_void_p(-4)):  # PER_MONITOR_AWARE_V2
            return
    except AttributeError:
        pass
    try:
        ctypes.windll.shcore.SetProcessDpiAwareness(2)
        return
    except Exception:
        pass
    try:
        user32.SetProcessDPIAware()
    except Exception:
        pass


def virtual_screen():
    """(x, y, w, h) des gesamten virtuellen Desktops ueber alle Monitore."""
    g = user32.GetSystemMetrics
    return g(76), g(77), g(78), g(79)


class MONITORINFOEXW(ctypes.Structure):
    _fields_ = [("cbSize", W.DWORD), ("rcMonitor", W.RECT), ("rcWork", W.RECT),
                ("dwFlags", W.DWORD), ("szDevice", W.WCHAR * 32)]


def _monitor_dict(hmon):
    mi = MONITORINFOEXW()
    mi.cbSize = ctypes.sizeof(mi)
    user32.GetMonitorInfoW(hmon, ctypes.byref(mi))
    r = mi.rcMonitor
    dpi = 96
    try:
        dx, dy = ctypes.c_uint(), ctypes.c_uint()
        ctypes.windll.shcore.GetDpiForMonitor(hmon, 0, ctypes.byref(dx), ctypes.byref(dy))
        dpi = dx.value
    except Exception:
        pass
    return {"device": mi.szDevice, "x": r.left, "y": r.top, "width": r.right - r.left, "height": r.bottom - r.top,
            "primary": bool(mi.dwFlags & 1), "dpi": dpi, "scale": round(dpi / 96, 2)}


def monitors():
    """Liste aller Monitore (physische Pixel, virtuelle Koordinaten), Hauptmonitor zuerst."""
    result = []
    proc = ctypes.WINFUNCTYPE(ctypes.c_int, W.HMONITOR, W.HDC, ctypes.POINTER(W.RECT), W.LPARAM)

    def cb(hmon, hdc, rect, lparam):
        result.append(_monitor_dict(hmon))
        return 1

    user32.EnumDisplayMonitors(None, None, proc(cb), 0)
    result.sort(key=lambda m: (not m["primary"], m["x"], m["y"]))
    return result


def dpi_awareness():
    """DPI-Awareness des aktuellen Threads: 0 = unaware, 1 = System, 2 = Per-Monitor (Soll)."""
    try:
        user32.GetThreadDpiAwarenessContext.restype = ctypes.c_void_p
        user32.GetAwarenessFromDpiAwarenessContext.argtypes = [ctypes.c_void_p]
        return user32.GetAwarenessFromDpiAwarenessContext(user32.GetThreadDpiAwarenessContext())
    except AttributeError:
        return -1


class POINTER_DEVICE_INFO(ctypes.Structure):
    _fields_ = [("displayOrientation", W.DWORD), ("device", W.HANDLE), ("pointerDeviceType", W.DWORD),
                ("monitor", W.HMONITOR), ("startingCursorId", W.ULONG), ("maxActiveContacts", W.USHORT),
                ("productString", W.WCHAR * 520)]


POINTER_TYPES = {1: "integrated_pen", 2: "external_pen", 3: "touch", 4: "touchpad"}
ROTATION_DEG = {1: 0, 2: 90, 3: 180, 4: 270}  # DISPLAYCONFIG_ROTATION (im Uhrzeigersinn)


def pointer_devices():
    """Touch-/Stift-Geraete laut Windows-Zuordnung (Einstellungen > Tablet-PC):
    {geraete_handle: {type, display: (x, y, w, h), rotation (Grad, Bild im Uhrzeigersinn), monitor, product}}.
    display ist der Bildschirmbereich, auf den der Digitizer abgebildet wird."""
    result = {}
    try:
        n = ctypes.c_uint32(0)
        if not user32.GetPointerDevices(ctypes.byref(n), None) or not n.value:
            return result
        arr = (POINTER_DEVICE_INFO * n.value)()
        if not user32.GetPointerDevices(ctypes.byref(n), arr):
            return result
        for d in arr[:n.value]:
            dev_rect, disp = W.RECT(), W.RECT()
            if not user32.GetPointerDeviceRects(W.HANDLE(d.device), ctypes.byref(dev_rect), ctypes.byref(disp)):
                continue
            result[d.device] = {
                "type": POINTER_TYPES.get(d.pointerDeviceType, str(d.pointerDeviceType)),
                "display": (disp.left, disp.top, disp.right - disp.left, disp.bottom - disp.top),
                "rotation": ROTATION_DEG.get(d.displayOrientation, 0),
                "monitor": _monitor_dict(d.monitor)["device"] if d.monitor else None,
                "product": d.productString,
            }
    except (AttributeError, OSError):
        pass
    return result


def monitor_at(x, y):
    """Monitor, auf dem der Punkt liegt (oder der naechste)."""
    return _monitor_dict(user32.MonitorFromPoint(W.POINT(int(x), int(y)), 2))  # MONITOR_DEFAULTTONEAREST


def monitor_for_rect(x, y, w, h):
    return monitor_at(x + w // 2, y + h // 2)


def cursor_pos():
    pt = W.POINT()
    user32.GetCursorPos(ctypes.byref(pt))
    return pt.x, pt.y


# --- GDI-Bildschirmaufnahme -------------------------------------------------------------------

class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [("biSize", W.DWORD), ("biWidth", W.LONG), ("biHeight", W.LONG), ("biPlanes", W.WORD),
                ("biBitCount", W.WORD), ("biCompression", W.DWORD), ("biSizeImage", W.DWORD),
                ("biXPelsPerMeter", W.LONG), ("biYPelsPerMeter", W.LONG), ("biClrUsed", W.DWORD),
                ("biClrImportant", W.DWORD)]


class CURSORINFO(ctypes.Structure):
    _fields_ = [("cbSize", W.DWORD), ("flags", W.DWORD), ("hCursor", HCURSOR), ("ptScreenPos", W.POINT)]


class ICONINFO(ctypes.Structure):
    _fields_ = [("fIcon", W.BOOL), ("xHotspot", W.DWORD), ("yHotspot", W.DWORD),
                ("hbmMask", W.HBITMAP), ("hbmColor", W.HBITMAP)]


_hotspots = {}


def _cursor_hotspot(hcur):
    hs = _hotspots.get(hcur)
    if hs is None:
        ii = ICONINFO()
        if user32.GetIconInfo(hcur, ctypes.byref(ii)):
            hs = (ii.xHotspot, ii.yHotspot)
            if ii.hbmMask:
                gdi32.DeleteObject(ii.hbmMask)
            if ii.hbmColor:
                gdi32.DeleteObject(ii.hbmColor)
        else:
            hs = (0, 0)
        _hotspots[hcur] = hs
    return hs


class ScreenGrabber:
    """Kopiert einen Bildschirmbereich per GDI in einen festen BGRA-Puffer der Groesse out_w x out_h
    (bei abweichender Groesse wird skaliert). Ein Grabber pro Thread verwenden."""

    def __init__(self, out_w, out_h):
        self.w, self.h = int(out_w), int(out_h)
        self.screen_dc = user32.GetDC(None)
        self.mem_dc = gdi32.CreateCompatibleDC(self.screen_dc)
        bmi = BITMAPINFOHEADER()
        bmi.biSize = ctypes.sizeof(bmi)
        bmi.biWidth, bmi.biHeight = self.w, -self.h  # negativ = top-down
        bmi.biPlanes, bmi.biBitCount = 1, 32
        self.bits = ctypes.c_void_p()
        self.bmp = gdi32.CreateDIBSection(self.mem_dc, ctypes.byref(bmi), 0, ctypes.byref(self.bits), None, 0)
        if not self.bmp:
            raise OSError("CreateDIBSection fehlgeschlagen")
        self.old = gdi32.SelectObject(self.mem_dc, self.bmp)
        gdi32.SetStretchBltMode(self.mem_dc, HALFTONE)
        gdi32.SetBrushOrgEx(self.mem_dc, 0, 0, None)

    def grab(self, x, y, w, h, cursor=False):
        """Liefert BGRA-Bytes (out_w * out_h * 4)."""
        if (w, h) == (self.w, self.h):
            gdi32.BitBlt(self.mem_dc, 0, 0, w, h, self.screen_dc, x, y, SRCCOPY)
        else:
            gdi32.StretchBlt(self.mem_dc, 0, 0, self.w, self.h, self.screen_dc, x, y, w, h, SRCCOPY)
        if cursor:
            ci = CURSORINFO()
            ci.cbSize = ctypes.sizeof(ci)
            if user32.GetCursorInfo(ctypes.byref(ci)) and ci.flags & CURSOR_SHOWING and ci.hCursor:
                hx, hy = _cursor_hotspot(ci.hCursor)
                cx = int((ci.ptScreenPos.x - x) * self.w / w) - hx
                cy = int((ci.ptScreenPos.y - y) * self.h / h) - hy
                user32.DrawIconEx(self.mem_dc, cx, cy, ci.hCursor, 0, 0, 0, None, DI_NORMAL)
        gdi32.GdiFlush()
        return ctypes.string_at(self.bits, self.w * self.h * 4)

    def close(self):
        if self.mem_dc:
            gdi32.SelectObject(self.mem_dc, self.old)
            gdi32.DeleteObject(self.bmp)
            gdi32.DeleteDC(self.mem_dc)
            user32.ReleaseDC(None, self.screen_dc)
            self.mem_dc = None


def grab_image(x, y, w, h, out_size=None, cursor=False):
    """Bildschirmbereich als PIL-Image (RGB)."""
    from PIL import Image
    ow, oh = out_size or (w, h)
    g = ScreenGrabber(ow, oh)
    try:
        data = g.grab(x, y, w, h, cursor)
    finally:
        g.close()
    return Image.frombuffer("RGB", (ow, oh), data, "raw", "BGRX", 0, 1)


def grab_virtual_screen():
    """(PIL-Image des gesamten Desktops, (x, y, w, h))."""
    vx, vy, vw, vh = virtual_screen()
    return grab_image(vx, vy, vw, vh), (vx, vy, vw, vh)


# --- Fenster ----------------------------------------------------------------------------------

def toplevel_hwnd(tk_window):
    """HWND des echten Top-Level-Fensters eines Tk-Toplevels."""
    try:
        return int(tk_window.wm_frame(), 16)
    except Exception:
        return user32.GetParent(tk_window.winfo_id())


def is_remote_session():
    return bool(user32.GetSystemMetrics(0x1000))  # SM_REMOTESESSION


def exclude_from_capture(tk_window):
    """Fenster unsichtbar fuer Bildschirmaufnahmen (eigene Videos, Teams/Zoom-Freigabe). Ab Win10 2004.
    Nicht in RDP-Sitzungen: dort koennte das Fenster sonst auch fuer den Benutzer selbst unsichtbar sein."""
    if is_remote_session():
        return
    try:
        user32.SetWindowDisplayAffinity(toplevel_hwnd(tk_window), WDA_EXCLUDEFROMCAPTURE)
    except Exception:
        pass


def window_info(hwnd):
    """Titel, Prozess-EXE und Rechteck eines Fensters."""
    n = user32.GetWindowTextLengthW(hwnd)
    buf = ctypes.create_unicode_buffer(n + 1)
    user32.GetWindowTextW(hwnd, buf, n + 1)
    pid = W.DWORD()
    user32.GetWindowThreadProcessId(hwnd, ctypes.byref(pid))
    exe = ""
    hproc = kernel32.OpenProcess(0x1000, False, pid.value)  # PROCESS_QUERY_LIMITED_INFORMATION
    if hproc:
        size = W.DWORD(1024)
        pbuf = ctypes.create_unicode_buffer(size.value)
        if kernel32.QueryFullProcessImageNameW(hproc, 0, pbuf, ctypes.byref(size)):
            exe = pbuf.value.rsplit("\\", 1)[-1]
        kernel32.CloseHandle(hproc)
    r = W.RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(r))
    return {"title": buf.value, "exe": exe, "pid": pid.value,
            "rect": [r.left, r.top, r.right - r.left, r.bottom - r.top]}


# --- globale Hotkeys --------------------------------------------------------------------------

class HotkeyThread(threading.Thread):
    """Registriert globale Hotkeys (RegisterHotKey) in einem eigenen Thread mit Message-Loop.
    bindings: {id: (mods, vk)}; callback(id, perf_counter_zeitpunkt) laeuft in diesem Thread."""

    def __init__(self, bindings, callback):
        super().__init__(daemon=True, name="hotkeys")
        self.bindings = bindings
        self.callback = callback
        self.failed = []
        self.ready = threading.Event()
        self.tid = None

    def run(self):
        self.tid = kernel32.GetCurrentThreadId()
        ok = []
        for hid, (mods, vk) in self.bindings.items():
            if user32.RegisterHotKey(None, hid, mods | MOD_NOREPEAT, vk):
                ok.append(hid)
            else:
                self.failed.append(hid)
        self.ready.set()
        msg = W.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            if msg.message == WM_HOTKEY:
                try:
                    self.callback(int(msg.wParam), time.perf_counter())
                except Exception:
                    pass
        for hid in ok:
            user32.UnregisterHotKey(None, hid)

    def stop(self):
        if self.tid:
            user32.PostThreadMessageW(self.tid, WM_QUIT, 0, 0)
