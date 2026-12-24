"""Kleiner Hinweis oben am Hauptmonitor; stiehlt keinen Fokus und ist in Aufnahmen unsichtbar (aus app.py des Meeting Recorders)."""
import ctypes
import os
import tkinter as tk

import winapi
from texte import T


class Badge(tk.Toplevel):
    def __init__(self, master, on_click=None):
        super().__init__(master)
        self.title(T("badge_window"))
        self.withdraw()
        self.overrideredirect(True)
        self.attributes("-topmost", True)
        self.label = tk.Label(self, font=("Segoe UI", 12, "bold"), fg="white", padx=14, pady=6, cursor="hand2")
        self.label.pack()
        if on_click:
            self.label.bind("<Button-1>", lambda e: on_click())
        self._hide_job = None
        self._prepared = False

    def show(self, text, color, seconds=None):
        if os.environ.get("WERKBANK_TEST"):  # Tests blenden nichts über die Arbeit des Nutzers
            return
        self.label.config(text=text, bg=color)
        self.configure(bg=color)
        self.update_idletasks()
        m = winapi.monitors()[0]
        self.geometry(f"+{m['x'] + (m['width'] - self.label.winfo_reqwidth()) // 2}+{m['y'] + 8}")
        if not self._prepared:
            hwnd = winapi.toplevel_hwnd(self)
            ex = ctypes.windll.user32.GetWindowLongW(hwnd, -20)
            ctypes.windll.user32.SetWindowLongW(hwnd, -20, ex | 0x08000000 | 0x80)  # NOACTIVATE | TOOLWINDOW
            winapi.exclude_from_capture(self)
            self._prepared = True
        self.deiconify()
        self.lift()
        if self._hide_job:
            self.after_cancel(self._hide_job)
            self._hide_job = None
        if seconds:
            self._hide_job = self.after(int(seconds * 1000), self.withdraw)

    def set_text(self, text):
        self.label.config(text=text)

    def hide(self):
        self.withdraw()
