"""Kleines Fenster oben links mit erfundenem Inhalt, damit test/recorder.mjs nie den Schreibtisch aufnimmt. Es zeigt die Uhrzeit in Zehntelsekunden
als zehn Felder in Schwarz und Weiss (siehe test/abspieler.mjs). Aufruf: testfenster.py <Breite> <Hoehe>, endet mit der Standardeingabe."""
import os
import sys
import threading
import time
import tkinter as tk

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "recorder"))
import winapi

w, h = int(sys.argv[1]), int(sys.argv[2])
winapi.set_dpi_awareness()
root = tk.Tk()
root.overrideredirect(True)
root.attributes("-topmost", True)
root.geometry(f"{w}x{h}+0+0")
canvas = tk.Canvas(root, width=w, height=h, highlightthickness=0, background="#1f6feb")
canvas.pack()
fields = [canvas.create_rectangle(i * w // 10, 0, (i + 1) * w // 10, h // 2, width=0) for i in range(10)]


def tick():
    n = int(time.time() * 10) & 1023
    for i, f in enumerate(fields):
        canvas.itemconfigure(f, fill="white" if n >> 9 - i & 1 else "black")
    root.lift()
    root.after(15, tick)


def wait():
    sys.stdin.read()
    os._exit(0)


threading.Thread(target=wait, daemon=True).start()
tick()
root.update()
print("da", flush=True)
root.mainloop()
