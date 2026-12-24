"""Bereichsauswahl per Maus: Vollbild-Overlay ueber ALLE Monitore mit eingefrorenem Screenshot
(wie das Snipping Tool). Liefert ein Rechteck in virtuellen Bildschirmkoordinaten (physische Pixel)."""
import tkinter as tk

from PIL import ImageEnhance, ImageTk

import winapi
from texte import T

MIN_SIZE = 16


class RegionSelector(tk.Toplevel):
    """on_done((x, y, w, h)) bei Auswahl, on_done(None) bei Abbruch (Esc / Rechtsklick)."""

    def __init__(self, master, image, vrect, hint, on_done):
        super().__init__(master)
        self.on_done = on_done
        self.vx, self.vy, vw, vh = vrect
        self.image = image
        self.start = None
        self.box = None
        self._pending = False
        self.title(T("select_window"))
        self.withdraw()
        self.overrideredirect(True)
        self.geometry(f"{vw}x{vh}+{self.vx}+{self.vy}")
        self.attributes("-topmost", True)

        self.dim = ImageTk.PhotoImage(ImageEnhance.Brightness(image).enhance(0.5))
        self.bright = None
        c = self.canvas = tk.Canvas(self, width=vw, height=vh, highlightthickness=0, bd=0, cursor="crosshair")
        c.pack()
        c.create_image(0, 0, image=self.dim, anchor="nw")
        self.crop_item = c.create_image(0, 0, anchor="nw")
        self.rect_item = c.create_rectangle(0, 0, 0, 0, outline="#ff3d00", width=2, state="hidden")
        self.size_item = c.create_text(0, 0, text="", fill="white", anchor="sw", font=("Segoe UI", 11, "bold"), state="hidden")

        # Hinweis oben auf dem Monitor, auf dem die Maus gerade steht
        m = winapi.monitor_at(*winapi.cursor_pos())
        hx, hy = m["x"] - self.vx + m["width"] // 2, m["y"] - self.vy + 40
        text = f"{hint}   ·   {T('select_help')}"
        t = c.create_text(hx, hy, text=text, fill="white", font=("Segoe UI", 13, "bold"))
        x0, y0, x1, y1 = c.bbox(t)
        c.tag_lower(c.create_rectangle(x0 - 16, y0 - 10, x1 + 16, y1 + 10, fill="#202020", outline="#ff3d00"), t)

        c.bind("<ButtonPress-1>", self._press)
        c.bind("<B1-Motion>", self._motion)
        c.bind("<ButtonRelease-1>", self._release)
        c.bind("<Button-3>", lambda e: self._finish(None))
        self.bind("<Escape>", lambda e: self._finish(None))

        self.deiconify()
        self.update_idletasks()
        winapi.exclude_from_capture(self)  # weder in den eigenen Videos noch in Teams/Zoom sichtbar
        self.lift()
        self.focus_force()
        self.grab_set()

    def _press(self, e):
        self.start = (e.x, e.y)
        self.box = (e.x, e.y, e.x, e.y)

    def _motion(self, e):
        if not self.start:
            return
        sx, sy = self.start
        self.box = (min(sx, e.x), min(sy, e.y), max(sx, e.x), max(sy, e.y))
        x0, y0, x1, y1 = self.box
        c = self.canvas
        c.coords(self.rect_item, x0, y0, x1, y1)
        c.itemconfigure(self.rect_item, state="normal")
        c.coords(self.size_item, x0 + 2, y0 - 4 if y0 > 24 else y1 + 22)
        c.itemconfigure(self.size_item, text=f"{x1 - x0} × {y1 - y0}", state="normal")
        if not self._pending:  # Ausschnitt in Originalhelligkeit, gedrosselt
            self._pending = True
            self.after(30, self._update_crop)

    def _update_crop(self):
        self._pending = False
        if not self.box:
            return
        x0, y0, x1, y1 = self.box
        if x1 - x0 > 1 and y1 - y0 > 1:
            self.bright = ImageTk.PhotoImage(self.image.crop((x0, y0, x1, y1)))
            self.canvas.itemconfigure(self.crop_item, image=self.bright)
            self.canvas.coords(self.crop_item, x0, y0)
            self.canvas.tag_raise(self.rect_item)
            self.canvas.tag_raise(self.size_item)

    def _release(self, e):
        if not self.start:
            return
        sx, sy = self.start  # Endpunkt aus dem Loslassen-Ereignis (Mausbewegungen koennen zusammengefasst sein)
        x0, y0, x1, y1 = self.box = (min(sx, e.x), min(sy, e.y), max(sx, e.x), max(sy, e.y))
        if x1 - x0 < 5 and y1 - y0 < 5:  # Klick -> ganzer Monitor
            m = winapi.monitor_at(e.x + self.vx, e.y + self.vy)
            self._finish((m["x"], m["y"], m["width"], m["height"]))
        elif x1 - x0 < MIN_SIZE or y1 - y0 < MIN_SIZE:
            self.start = None
            self.canvas.itemconfigure(self.rect_item, state="hidden")
            self.canvas.itemconfigure(self.size_item, state="hidden")
            self.canvas.itemconfigure(self.crop_item, image="")
        else:
            self._finish((x0 + self.vx, y0 + self.vy, x1 - x0, y1 - y0))

    def _finish(self, rect):
        try:
            self.grab_release()
        except tk.TclError:
            pass
        self.destroy()
        self.on_done(rect)

    def cancel(self):
        if self.winfo_exists():
            self._finish(None)
