"""Globales Eingabe-Protokoll (Maus, Tastatur, Touch, Stift) - laeuft als eigener Prozess.

Low-Level-Hooks blockieren die Eingabe des ganzen Systems, bis der Callback zurueckkehrt. Im eigenen
Prozess muss der Callback nie auf den GIL des Hauptprogramms (Audio, Video, UI) warten -> kein
Mausruckeln. Der Callback legt nur ein Tupel in eine Queue, ausgewertet wird in einem eigenen Thread.

Ausgabe: input.jsonl, eine JSON-Zeile pro Ereignis. Feld t = Sekunden seit t0 (siehe session.json),
x/y = virtuelle Bildschirmkoordinaten in physischen Pixeln. Typen:
  mouse_move, mouse_down, mouse_up (button), wheel / hwheel (delta, +120 = eine Raste)
     src = "touch" | "pen", wenn Windows die Mauseingabe aus Touch/Stift erzeugt hat
  key_down, key_up (vk, scan, key, ext, mods, repeat, x/y = Mausposition, caret = [x, y, w, h])
  key_press (char) - das erzeugte Zeichen (nach Tastaturlayout, Shift, AltGr ...)
  touch_down, touch_move, touch_up (id = Kontakt, nx/ny = normiert 0..1 auf dem Digitizer; x/y ueber die
     Windows-Zuordnung Digitizer -> Monitor inkl. Drehung, siehe header.digitizers)
  pen_down, pen_move, pen_up (pressure 0..1, barrel, eraser)
  focus (title, exe, rect) - Wechsel des aktiven Fensters oder seines Titels
"""
import collections
import ctypes
import ctypes.wintypes as W
import json
import multiprocessing
import os
import sys
import threading
import time
import traceback

import texte
import winapi
from texte import T
from winapi import kernel32, user32

MOVE_INTERVAL = 0.01  # Mausbewegungen hoechstens alle 10 ms protokollieren (Klicks etc. immer)

WH_KEYBOARD_LL, WH_MOUSE_LL = 13, 14
HOOKPROC = ctypes.WINFUNCTYPE(winapi.LRESULT, ctypes.c_int, W.WPARAM, W.LPARAM)
WNDPROC = ctypes.WINFUNCTYPE(winapi.LRESULT, W.HWND, W.UINT, W.WPARAM, W.LPARAM)

user32.SetWindowsHookExW.argtypes = [ctypes.c_int, HOOKPROC, W.HINSTANCE, W.DWORD]
user32.SetWindowsHookExW.restype = W.HHOOK
user32.CallNextHookEx.argtypes = [W.HHOOK, ctypes.c_int, W.WPARAM, W.LPARAM]
user32.CallNextHookEx.restype = winapi.LRESULT
user32.UnhookWindowsHookEx.argtypes = [W.HHOOK]
user32.DefWindowProcW.argtypes = [W.HWND, W.UINT, W.WPARAM, W.LPARAM]
user32.DefWindowProcW.restype = winapi.LRESULT
user32.CreateWindowExW.argtypes = [W.DWORD, W.LPCWSTR, W.LPCWSTR, W.DWORD, ctypes.c_int, ctypes.c_int, ctypes.c_int,
                                   ctypes.c_int, W.HWND, W.HMENU, W.HINSTANCE, W.LPVOID]
user32.CreateWindowExW.restype = W.HWND
user32.DestroyWindow.argtypes = [W.HWND]
user32.GetRawInputData.argtypes = [W.HANDLE, W.UINT, ctypes.c_void_p, ctypes.POINTER(W.UINT), W.UINT]
user32.GetRawInputData.restype = W.UINT
user32.GetRawInputDeviceInfoW.argtypes = [W.HANDLE, W.UINT, ctypes.c_void_p, ctypes.POINTER(W.UINT)]
user32.GetRawInputDeviceInfoW.restype = W.UINT
user32.GetRawInputDeviceList.argtypes = [ctypes.c_void_p, ctypes.POINTER(W.UINT), W.UINT]
user32.GetRawInputDeviceList.restype = W.UINT
user32.GetKeyNameTextW.argtypes = [W.LONG, W.LPWSTR, ctypes.c_int]
user32.ToUnicodeEx.argtypes = [W.UINT, W.UINT, ctypes.c_void_p, W.LPWSTR, ctypes.c_int, W.UINT, W.HKL]
user32.GetKeyboardLayout.argtypes = [W.DWORD]
user32.GetKeyboardLayout.restype = W.HKL
user32.GetKeyState.restype = ctypes.c_short
user32.ClientToScreen.argtypes = [W.HWND, ctypes.POINTER(W.POINT)]
kernel32.GetModuleHandleW.argtypes = [W.LPCWSTR]
kernel32.GetModuleHandleW.restype = W.HMODULE


class MSLLHOOKSTRUCT(ctypes.Structure):
    _fields_ = [("pt", W.POINT), ("mouseData", W.DWORD), ("flags", W.DWORD), ("time", W.DWORD),
                ("dwExtraInfo", ctypes.c_size_t)]


class KBDLLHOOKSTRUCT(ctypes.Structure):
    _fields_ = [("vkCode", W.DWORD), ("scanCode", W.DWORD), ("flags", W.DWORD), ("time", W.DWORD),
                ("dwExtraInfo", ctypes.c_size_t)]


class GUITHREADINFO(ctypes.Structure):
    _fields_ = [("cbSize", W.DWORD), ("flags", W.DWORD), ("hwndActive", W.HWND), ("hwndFocus", W.HWND),
                ("hwndCapture", W.HWND), ("hwndMenuOwner", W.HWND), ("hwndMoveSize", W.HWND),
                ("hwndCaret", W.HWND), ("rcCaret", W.RECT)]


class WNDCLASSEXW(ctypes.Structure):
    _fields_ = [("cbSize", W.UINT), ("style", W.UINT), ("lpfnWndProc", WNDPROC), ("cbClsExtra", ctypes.c_int),
                ("cbWndExtra", ctypes.c_int), ("hInstance", W.HINSTANCE), ("hIcon", W.HICON), ("hCursor", W.HANDLE),
                ("hbrBackground", W.HBRUSH), ("lpszMenuName", W.LPCWSTR), ("lpszClassName", W.LPCWSTR),
                ("hIconSm", W.HICON)]


class RAWINPUTDEVICE(ctypes.Structure):
    _fields_ = [("usUsagePage", W.USHORT), ("usUsage", W.USHORT), ("dwFlags", W.DWORD), ("hwndTarget", W.HWND)]


class RAWINPUTHEADER(ctypes.Structure):
    _fields_ = [("dwType", W.DWORD), ("dwSize", W.DWORD), ("hDevice", W.HANDLE), ("wParam", W.WPARAM)]


class RAWINPUTDEVICELIST(ctypes.Structure):
    _fields_ = [("hDevice", W.HANDLE), ("dwType", W.DWORD)]


class RID_DEVICE_INFO_HID(ctypes.Structure):
    _fields_ = [("dwVendorId", W.DWORD), ("dwProductId", W.DWORD), ("dwVersionNumber", W.DWORD),
                ("usUsagePage", W.USHORT), ("usUsage", W.USHORT)]


class RID_DEVICE_INFO(ctypes.Structure):
    class _U(ctypes.Union):
        _fields_ = [("hid", RID_DEVICE_INFO_HID), ("_pad", ctypes.c_byte * 24)]
    _fields_ = [("cbSize", W.DWORD), ("dwType", W.DWORD), ("u", _U)]


class HIDP_CAPS(ctypes.Structure):
    _fields_ = [("Usage", W.USHORT), ("UsagePage", W.USHORT), ("InputReportByteLength", W.USHORT),
                ("OutputReportByteLength", W.USHORT), ("FeatureReportByteLength", W.USHORT),
                ("Reserved", W.USHORT * 17), ("NumberLinkCollectionNodes", W.USHORT),
                ("NumberInputButtonCaps", W.USHORT), ("NumberInputValueCaps", W.USHORT),
                ("NumberInputDataIndices", W.USHORT), ("NumberOutputButtonCaps", W.USHORT),
                ("NumberOutputValueCaps", W.USHORT), ("NumberOutputDataIndices", W.USHORT),
                ("NumberFeatureButtonCaps", W.USHORT), ("NumberFeatureValueCaps", W.USHORT),
                ("NumberFeatureDataIndices", W.USHORT)]


class HIDP_VALUE_CAPS(ctypes.Structure):
    _fields_ = [("UsagePage", W.USHORT), ("ReportID", ctypes.c_ubyte), ("IsAlias", ctypes.c_ubyte),
                ("BitField", W.USHORT), ("LinkCollection", W.USHORT), ("LinkUsage", W.USHORT),
                ("LinkUsagePage", W.USHORT), ("IsRange", ctypes.c_ubyte), ("IsStringRange", ctypes.c_ubyte),
                ("IsDesignatorRange", ctypes.c_ubyte), ("IsAbsolute", ctypes.c_ubyte), ("HasNull", ctypes.c_ubyte),
                ("Reserved", ctypes.c_ubyte), ("BitSize", W.USHORT), ("ReportCount", W.USHORT),
                ("Reserved2", W.USHORT * 5), ("UnitsExp", W.ULONG), ("Units", W.ULONG), ("LogicalMin", W.LONG),
                ("LogicalMax", W.LONG), ("PhysicalMin", W.LONG), ("PhysicalMax", W.LONG),
                ("UsageMin", W.USHORT), ("UsageMax", W.USHORT), ("_rest", W.USHORT * 6)]


WM_INPUT = 0x00FF
RIM_TYPEHID = 2
RID_INPUT = 0x10000003
RIDI_PREPARSEDDATA, RIDI_DEVICENAME, RIDI_DEVICEINFO = 0x20000005, 0x20000007, 0x2000000B
RIDEV_INPUTSINK = 0x100
HIDP_STATUS_SUCCESS = 0x00110000
PAGE_GENERIC, PAGE_DIGITIZER = 0x01, 0x0D
U_X, U_Y = 0x30, 0x31
U_TOUCHSCREEN, U_PEN = 0x04, 0x02
U_TIP, U_IN_RANGE, U_BARREL, U_ERASER, U_INVERT = 0x42, 0x32, 0x44, 0x45, 0x3C
U_PRESSURE, U_CONTACT_ID, U_CONTACT_COUNT = 0x30, 0x51, 0x54

MOUSE_MSG = {0x200: ("mouse_move", None), 0x201: ("mouse_down", "left"), 0x202: ("mouse_up", "left"),
             0x204: ("mouse_down", "right"), 0x205: ("mouse_up", "right"), 0x207: ("mouse_down", "middle"),
             0x208: ("mouse_up", "middle"), 0x20A: ("wheel", None), 0x20B: ("mouse_down", "x"),
             0x20C: ("mouse_up", "x"), 0x20E: ("hwheel", None)}
MI_WP_SIGNATURE = 0xFF515700
VK_SHIFT, VK_CONTROL, VK_MENU, VK_CAPITAL, VK_NUMLOCK = 0x10, 0x11, 0x12, 0x14, 0x90
MOD_VKS = {0xA0: VK_SHIFT, 0xA1: VK_SHIFT, 0xA2: VK_CONTROL, 0xA3: VK_CONTROL, 0xA4: VK_MENU, 0xA5: VK_MENU}
MOD_NAMES = (("shift", (0xA0, 0xA1, VK_SHIFT)), ("ctrl", (0xA2, 0xA3, VK_CONTROL)),
             ("alt", (0xA4, 0xA5, VK_MENU)), ("win", (0x5B, 0x5C)))


def _signed16(v):
    v &= 0xFFFF
    return v - 0x10000 if v & 0x8000 else v


# --- HID-Digitizer (Touchscreen / Stift) ------------------------------------------------------

class Digitizer:
    """Liest Kontakte aus HID-Reports eines Touchscreens oder Stift-Digitizers."""

    def __init__(self, handle, kind, name, fallback_monitor, pointer_info=None):
        self.hid = ctypes.WinDLL("hid")
        self.handle, self.kind, self.name = handle, kind, name
        # Bildschirmbereich, auf den Windows diesen Digitizer abbildet (Tablet-PC-Einstellungen) -
        # bei mehreren Monitoren also der richtige Monitor. Ohne Info: Hauptmonitor.
        if pointer_info:
            self.display, self.rotation, self.mapping = pointer_info["display"], pointer_info["rotation"], "windows"
        else:
            m = fallback_monitor
            self.display, self.rotation, self.mapping = (m["x"], m["y"], m["width"], m["height"]), 0, "primary_fallback"
        size = W.UINT()
        user32.GetRawInputDeviceInfoW(handle, RIDI_PREPARSEDDATA, None, ctypes.byref(size))
        self.pp = ctypes.create_string_buffer(size.value)
        if user32.GetRawInputDeviceInfoW(handle, RIDI_PREPARSEDDATA, self.pp, ctypes.byref(size)) == 0xFFFFFFFF:
            raise OSError("Preparsed Data nicht lesbar")
        caps = HIDP_CAPS()
        self.hid.HidP_GetCaps(self.pp, ctypes.byref(caps))
        n = W.USHORT(caps.NumberInputValueCaps)
        vcaps = (HIDP_VALUE_CAPS * max(1, n.value))()
        self.hid.HidP_GetValueCaps(0, vcaps, ctypes.byref(n), self.pp)
        vcaps = list(vcaps)[:n.value]

        def find(page, usage):
            return [c for c in vcaps if c.UsagePage == page and c.UsageMin <= usage <= (c.UsageMax if c.IsRange else c.UsageMin)]

        xs = {c.LinkCollection: c for c in find(PAGE_GENERIC, U_X)}
        ys = {c.LinkCollection: c for c in find(PAGE_GENERIC, U_Y)}
        self.lcs = sorted(lc for lc in xs if lc in ys)
        self.ranges = {lc: (xs[lc].LogicalMin, xs[lc].LogicalMax, ys[lc].LogicalMin, ys[lc].LogicalMax) for lc in self.lcs}
        cc = find(PAGE_DIGITIZER, U_CONTACT_COUNT)
        self.count_lc = cc[0].LinkCollection if cc else None
        pr = find(PAGE_DIGITIZER, U_PRESSURE)
        self.pressure = {c.LinkCollection: max(1, c.LogicalMax) for c in pr}
        self.remaining = 0
        self.active = {}  # Kontakt-ID -> Zeit der letzten protokollierten Bewegung
        self.usages = (W.USHORT * 64)()

    def info(self):
        return {"name": self.name, "kind": self.kind, "contacts": len(self.lcs),
                "ranges": {str(lc): r for lc, r in self.ranges.items()},
                "display": self.display, "rotation": self.rotation, "mapping": self.mapping}

    def to_screen(self, nx, ny):
        """Normierte Digitizer-Koordinaten (Panel-Ausrichtung) -> Bildschirmpixel. rotation = Drehung des
        Bildes im Uhrzeigersinn relativ zum Panel (bei 90 Grad liegt die Bild-Oberkante am rechten Panelrand)."""
        r = self.rotation
        sx, sy = {90: (ny, 1 - nx), 180: (1 - nx, 1 - ny), 270: (1 - ny, nx)}.get(r, (nx, ny))
        x, y, w, h = self.display
        return min(x + w - 1, round(x + sx * w)), min(y + h - 1, round(y + sy * h))

    def _value(self, page, lc, usage, report):
        v = W.ULONG()
        st = self.hid.HidP_GetUsageValue(0, page, lc, usage, ctypes.byref(v), self.pp, report, len(report))
        return v.value if (st & 0xFFFFFFFF) == HIDP_STATUS_SUCCESS else None

    def _buttons(self, lc, report):
        n = W.ULONG(len(self.usages))
        st = self.hid.HidP_GetUsages(0, PAGE_DIGITIZER, lc, self.usages, ctypes.byref(n), self.pp, report, len(report))
        return set(self.usages[:n.value]) if (st & 0xFFFFFFFF) == HIDP_STATUS_SUCCESS else set()

    def parse(self, t, report):
        """-> Liste von Ereignissen (dicts)."""
        lcs = self.lcs
        if self.count_lc is not None:  # Hybrid-Modus: Kontakte koennen auf mehrere Reports verteilt sein
            cnt = self._value(PAGE_DIGITIZER, self.count_lc, U_CONTACT_COUNT, report)
            if cnt:
                self.remaining = cnt
            lcs = lcs[:min(self.remaining, len(lcs))]
            self.remaining -= len(lcs)
        events = []
        for lc in lcs:
            rx = self._value(PAGE_GENERIC, lc, U_X, report)
            ry = self._value(PAGE_GENERIC, lc, U_Y, report)
            if rx is None or ry is None:
                continue
            btn = self._buttons(lc, report)
            x0, x1, y0, y1 = self.ranges[lc]
            nx = (rx - x0) / max(1, x1 - x0)
            ny = (ry - y0) / max(1, y1 - y0)
            sx, sy = self.to_screen(nx, ny)
            ev = {"x": sx, "y": sy, "nx": round(nx, 4), "ny": round(ny, 4)}
            if self.kind == "touch":
                cid = self._value(PAGE_DIGITIZER, lc, U_CONTACT_ID, report) or 0
                ev["id"] = cid
                prefix = "touch"
            else:
                cid = 0
                prefix = "pen"
                if lc in self.pressure:
                    ev["pressure"] = round((self._value(PAGE_DIGITIZER, lc, U_PRESSURE, report) or 0) / self.pressure[lc], 3)
                if U_BARREL in btn:
                    ev["barrel"] = True
                if U_ERASER in btn or U_INVERT in btn:
                    ev["eraser"] = True
            tip = U_TIP in btn
            if tip and cid not in self.active:
                self.active[cid] = t
                events.append({"type": f"{prefix}_down", **ev})
            elif tip:
                if t - self.active[cid] >= MOVE_INTERVAL:
                    self.active[cid] = t
                    events.append({"type": f"{prefix}_move", **ev})
            elif cid in self.active:
                del self.active[cid]
                events.append({"type": f"{prefix}_up", **ev})
        return events


def list_digitizers():
    """{handle: (kind, name)} aller Touchscreens und Stift-Digitizer."""
    n = W.UINT()
    user32.GetRawInputDeviceList(None, ctypes.byref(n), ctypes.sizeof(RAWINPUTDEVICELIST))
    devs = (RAWINPUTDEVICELIST * max(1, n.value))()
    n.value = user32.GetRawInputDeviceList(devs, ctypes.byref(n), ctypes.sizeof(RAWINPUTDEVICELIST))
    found = {}
    for d in list(devs)[:n.value if n.value != 0xFFFFFFFF else 0]:
        if d.dwType != RIM_TYPEHID:
            continue
        info = RID_DEVICE_INFO()
        info.cbSize = size = ctypes.sizeof(info)
        sz = W.UINT(size)
        if user32.GetRawInputDeviceInfoW(d.hDevice, RIDI_DEVICEINFO, ctypes.byref(info), ctypes.byref(sz)) == 0xFFFFFFFF:
            continue
        h = info.u.hid
        if h.usUsagePage == PAGE_DIGITIZER and h.usUsage in (U_TOUCHSCREEN, U_PEN):
            sz = W.UINT(512)
            buf = ctypes.create_unicode_buffer(512)
            user32.GetRawInputDeviceInfoW(d.hDevice, RIDI_DEVICENAME, buf, ctypes.byref(sz))
            found[d.hDevice] = ("touch" if h.usUsage == U_TOUCHSCREEN else "pen", buf.value)
    return found


# --- Logger -----------------------------------------------------------------------------------

class InputLogger:
    def __init__(self, path, t0, t0_epoch, counts):
        self.path, self.t0, self.t0_epoch, self.counts = path, t0, t0_epoch, counts
        self.q = collections.deque()
        self.keys_down = set()
        self.kbstate = (ctypes.c_ubyte * 256)()
        self.kbstate[VK_CAPITAL] = user32.GetKeyState(VK_CAPITAL) & 1
        self.kbstate[VK_NUMLOCK] = user32.GetKeyState(VK_NUMLOCK) & 1
        self.mouse_pos = winapi.cursor_pos()
        self.last_move = {}  # src -> t der letzten protokollierten Bewegung
        self.pending_move = {}  # src -> zurueckgehaltene Bewegung (damit die Endposition nicht fehlt)
        self.key_names = {}
        self.digitizers = {}
        self.monitors = []
        self.focus = (None, None)
        self.n = collections.Counter()
        self.running = True
        self._hook_refs = []

    # --- Hook-Callbacks: so kurz wie moeglich ---
    def _mouse_proc(self, code, wparam, lparam):
        if code >= 0:
            m = MSLLHOOKSTRUCT.from_address(lparam)
            self.q.append(("m", time.perf_counter(), wparam, m.pt.x, m.pt.y, m.mouseData, m.flags, m.dwExtraInfo))
        return user32.CallNextHookEx(None, code, wparam, lparam)

    def _key_proc(self, code, wparam, lparam):
        if code >= 0:
            k = KBDLLHOOKSTRUCT.from_address(lparam)
            self.q.append(("k", time.perf_counter(), wparam, k.vkCode, k.scanCode, k.flags))
        return user32.CallNextHookEx(None, code, wparam, lparam)

    def _wndproc(self, hwnd, msg, wparam, lparam):
        if msg == WM_INPUT:
            t = time.perf_counter()
            size = W.UINT()
            hdr = ctypes.sizeof(RAWINPUTHEADER)
            user32.GetRawInputData(lparam, RID_INPUT, None, ctypes.byref(size), hdr)
            buf = ctypes.create_string_buffer(size.value)
            if user32.GetRawInputData(lparam, RID_INPUT, buf, ctypes.byref(size), hdr) == size.value:
                head = RAWINPUTHEADER.from_buffer(buf)
                if head.dwType == RIM_TYPEHID:
                    size_hid, count = W.DWORD.from_buffer(buf, hdr).value, W.DWORD.from_buffer(buf, hdr + 4).value
                    raw = buf.raw[hdr + 8:hdr + 8 + size_hid * count]
                    for i in range(count):
                        self.q.append(("h", t, head.hDevice, raw[i * size_hid:(i + 1) * size_hid]))
        return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

    # --- Threads ---
    def _raw_input_thread(self):
        """Eigenes (unsichtbares) Fenster, das HID-Rohdaten von Touchscreen/Stift empfaengt -
        auch im Hintergrund (RIDEV_INPUTSINK)."""
        self.raw_tid = kernel32.GetCurrentThreadId()
        hinst = kernel32.GetModuleHandleW(None)
        self._wndproc_ref = WNDPROC(self._wndproc)
        wc = WNDCLASSEXW()
        wc.cbSize = ctypes.sizeof(wc)
        wc.lpfnWndProc = self._wndproc_ref
        wc.hInstance = hinst
        wc.lpszClassName = "MeetingRecorderRawInput"
        user32.RegisterClassExW(ctypes.byref(wc))
        hwnd = user32.CreateWindowExW(0, wc.lpszClassName, None, 0, 0, 0, 0, 0, W.HWND(-3), None, hinst, None)
        devs = (RAWINPUTDEVICE * 2)(RAWINPUTDEVICE(PAGE_DIGITIZER, U_TOUCHSCREEN, RIDEV_INPUTSINK, hwnd),
                                    RAWINPUTDEVICE(PAGE_DIGITIZER, U_PEN, RIDEV_INPUTSINK, hwnd))
        self.raw_registered = bool(user32.RegisterRawInputDevices(devs, 2, ctypes.sizeof(RAWINPUTDEVICE)))
        msg = W.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))
        user32.DestroyWindow(hwnd)

    def _watch(self, stop_event, main_tid):
        parent = multiprocessing.parent_process()
        while not stop_event.wait(0.3):
            if parent is not None and not parent.is_alive():
                break
        self.running = False
        user32.PostThreadMessageW(main_tid, winapi.WM_QUIT, 0, 0)
        if getattr(self, "raw_tid", None):
            user32.PostThreadMessageW(self.raw_tid, winapi.WM_QUIT, 0, 0)

    def _process_loop(self):
        last_flush = last_focus = 0
        while True:
            alive = self.running
            now = time.perf_counter()
            while self.q:
                ev = self._convert(self.q.popleft())
                if ev:
                    self._write(ev)
            for src, ev in list(self.pending_move.items()):  # Endposition nach Bewegung nachtragen
                if now - ev["_pt"] >= MOVE_INTERVAL:
                    del self.pending_move[src]
                    self.last_move[src] = ev["_pt"]
                    self._write(ev)
            if now - last_focus >= 0.2:
                last_focus = now
                self._check_focus(now)
            if now - last_flush >= 0.5 or not alive:
                last_flush = now
                self.f.flush()
                self.counts[0], self.counts[1], self.counts[2] = self.n["mouse"], self.n["key"], self.n["touch"]
            if not alive and not self.q:
                break
            time.sleep(0.03)

    # --- Auswertung ---
    def _write(self, ev):
        ev.pop("_pt", None)
        typ = ev["type"]
        self.n["key" if typ.startswith("key") else "touch" if typ.startswith(("touch", "pen")) else
               "mouse" if typ.startswith(("mouse", "wheel", "hwheel")) else "other"] += 1
        self.f.write(json.dumps(ev, ensure_ascii=False, separators=(",", ":")) + "\n")

    def _t(self, perf):
        return round(perf - self.t0, 4)

    def _convert(self, item):
        kind = item[0]
        if kind == "m":
            return self._mouse(*item[1:])
        if kind == "k":
            return self._key(*item[1:])
        if kind == "h":
            self._hid(*item[1:])
        return None

    def _mouse(self, pt, msg, x, y, data, flags, extra):
        typ, button = MOUSE_MSG.get(msg, (f"mouse_{msg:#x}", None))
        self.mouse_pos = (x, y)
        src = "mouse"
        if extra & 0xFFFFFF00 == MI_WP_SIGNATURE:
            src = "touch" if extra & 0x80 else "pen"
        ev = {"t": self._t(pt), "type": typ, "x": x, "y": y}
        if src != "mouse":
            ev["src"] = src
        if flags & 0x01:
            ev["injected"] = True
        if typ == "mouse_move":
            ev["_pt"] = pt
            if pt - self.last_move.get(src, -1) < MOVE_INTERVAL:
                self.pending_move[src] = ev
                return None
            self.pending_move.pop(src, None)
            self.last_move[src] = pt
            return ev
        if button == "x":
            button = "x1" if (data >> 16) == 1 else "x2"
        if button:
            ev["button"] = button
        if typ in ("wheel", "hwheel"):
            ev["delta"] = _signed16(data >> 16)
        return ev

    def _key_name(self, scan, ext):
        key = (scan, ext)
        if key not in self.key_names:
            buf = ctypes.create_unicode_buffer(64)
            user32.GetKeyNameTextW((scan << 16) | (ext << 24), buf, 64)
            self.key_names[key] = buf.value
        return self.key_names[key]

    def _key(self, pt, msg, vk, scan, flags):
        up = bool(flags & 0x80)
        ext = 1 if flags & 0x01 else 0
        repeat = not up and vk in self.keys_down
        if up:
            self.keys_down.discard(vk)
        else:
            self.keys_down.add(vk)
        state = 0 if up else 0x80
        self.kbstate[vk] = (self.kbstate[vk] & 1) | state
        if vk in MOD_VKS:
            g = MOD_VKS[vk]
            pair = [k for k, v in MOD_VKS.items() if v == g]
            self.kbstate[g] = (self.kbstate[g] & 1) | (0x80 if any(k in self.keys_down for k in pair) else 0)
        if not up and not repeat and vk in (VK_CAPITAL, VK_NUMLOCK):
            self.kbstate[vk] ^= 1

        ev = {"t": self._t(pt), "type": "key_up" if up else "key_down", "vk": vk, "scan": scan,
              "key": self._key_name(scan, ext)}
        if ext:
            ev["ext"] = True
        mods = [name for name, vks in MOD_NAMES if any(k in self.keys_down for k in vks)]
        if mods:
            ev["mods"] = mods
        if repeat:
            ev["repeat"] = True
        if flags & 0x10:
            ev["injected"] = True
        ev["x"], ev["y"] = self.mouse_pos
        if up:
            return ev

        fg = user32.GetForegroundWindow()
        tid = user32.GetWindowThreadProcessId(fg, None)
        gui = GUITHREADINFO()
        gui.cbSize = ctypes.sizeof(gui)
        if user32.GetGUIThreadInfo(tid, ctypes.byref(gui)) and gui.hwndCaret:
            r = gui.rcCaret
            p = W.POINT(r.left, r.top)
            user32.ClientToScreen(gui.hwndCaret, ctypes.byref(p))
            ev["caret"] = [p.x, p.y, r.right - r.left, r.bottom - r.top]
        buf = ctypes.create_unicode_buffer(8)
        # wFlags=4: Tastaturzustand (tote Tasten wie ^ ´) der Ziel-App NICHT veraendern (ab Win10 1607)
        n = user32.ToUnicodeEx(vk, scan, self.kbstate, buf, 8, 4, user32.GetKeyboardLayout(tid))
        self._write(ev)
        if n != 0:
            ch = buf.value[:abs(n)] if n > 0 else buf.value[:1]
            ch = "\n" if ch == "\r" else ch
            if ch and (ch.isprintable() or ch in "\n\t"):
                press = {"t": ev["t"], "type": "key_press", "char": ch}
                if n < 0:
                    press["dead"] = True
                return press
        return None

    def _hid(self, pt, handle, report):
        dev = self.digitizers.get(handle)
        if dev is None:
            try:
                kind, name = list_digitizers().get(handle, (None, None))
                if kind is None:
                    self.digitizers[handle] = False
                    return
                dev = self.digitizers[handle] = Digitizer(handle, kind, name, self.monitors[0],
                                                          winapi.pointer_devices().get(handle))
            except Exception:
                self.digitizers[handle] = False
                return
        if not dev:
            return
        for ev in dev.parse(pt, report):
            self._write({"t": self._t(pt), **ev})

    def _check_focus(self, now):
        hwnd = user32.GetForegroundWindow()
        if not hwnd:
            return
        info = winapi.window_info(hwnd)
        key = (hwnd, info["title"])
        if key != self.focus:
            self.focus = key
            self._write({"t": self._t(now), "type": "focus", **info})

    # --- Ablauf ---
    def run(self, stop_event):
        mons = self.monitors = winapi.monitors()
        pointer = winapi.pointer_devices()
        for h, (kind, name) in list_digitizers().items():
            try:
                self.digitizers[h] = Digitizer(h, kind, name, mons[0], pointer.get(h))
            except Exception:
                pass
        self.f = open(self.path, "w", encoding="utf-8", buffering=1 << 16)
        self.f.write(json.dumps({
            "type": "header", "format_version": 1, "t0_epoch": self.t0_epoch,
            "clock": T("file_input_clock"),
            "coords": T("file_input_coords"),
            "virtual_screen": winapi.virtual_screen(), "monitors": mons,
            "dpi_awareness": winapi.dpi_awareness(),
            "digitizers": [d.info() for d in self.digitizers.values() if d],
            "move_interval_s": MOVE_INTERVAL,
        }, ensure_ascii=False) + "\n")

        main_tid = kernel32.GetCurrentThreadId()
        if os.environ.get("WERKBANK_TEST"):  # Attrappe: Tests schreiben nie mit, was hier wirklich getippt, geklickt und geoeffnet wird
            self._watch(stop_event, main_tid)
            self._end()
            return
        threading.Thread(target=self._raw_input_thread, daemon=True, name="rawinput").start()
        threading.Thread(target=self._watch, args=(stop_event, main_tid), daemon=True, name="watch").start()
        proc = threading.Thread(target=self._process_loop, name="process")
        proc.start()

        hinst = kernel32.GetModuleHandleW(None)
        self._hook_refs = [HOOKPROC(self._mouse_proc), HOOKPROC(self._key_proc)]
        hooks = [user32.SetWindowsHookExW(WH_MOUSE_LL, self._hook_refs[0], hinst, 0),
                 user32.SetWindowsHookExW(WH_KEYBOARD_LL, self._hook_refs[1], hinst, 0)]
        if not all(hooks):
            self._write({"t": self._t(time.perf_counter()), "type": "error", "message": "Hook-Installation fehlgeschlagen"})
        msg = W.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            pass
        for h in hooks:
            if h:
                user32.UnhookWindowsHookEx(h)
        self.running = False
        proc.join(timeout=5)
        self._end()

    def _end(self):
        self.f.write(json.dumps({"t": self._t(time.perf_counter()), "type": "end", "counts": dict(self.n)}) + "\n")
        self.f.close()


def run(path, t0, t0_epoch, stop_event, counts, lang):
    """Prozess-Einstieg."""
    texte.set_lang(lang)
    winapi.set_dpi_awareness()
    sys.setswitchinterval(0.001)  # Hook-Callback bekommt den GIL schnell
    try:
        InputLogger(path, t0, t0_epoch, counts).run(stop_event)
    except Exception:
        try:
            with open(os.path.join(os.path.dirname(path), "fehler.log"), "a", encoding="utf-8") as f:
                f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} inputlog\n{traceback.format_exc()}\n")
        except OSError:
            pass
