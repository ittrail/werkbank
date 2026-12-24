"""Screenshot-Editor: Markierungen (Rechteck, Pfeil, Stift, Text, Nummer) und Beschreibung.
Die Markierungen werden als Daten (Bildpixel-Koordinaten) in der Begleitdatei gespeichert und zusaetzlich
in ein *_annotated.png gerendert. Das Original bleibt unveraendert, spaeteres Weiterbearbeiten ist moeglich."""
import math
import os
import tkinter as tk
from datetime import datetime
from tkinter import messagebox, simpledialog, ttk

from PIL import Image, ImageDraw, ImageFont, ImageTk

from session import fmt_t
from texte import T

COLORS = ["#e53935", "#fdd835", "#43a047", "#1e88e5", "#212121"]
TOOLS = ["rect", "arrow", "pen", "text", "number"]
LIGHT = {"#fdd835"}


def _font(size):
    for name in ("segoeuib.ttf", "arialbd.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default(size)


def _arrow_head(x0, y0, x1, y1, w):
    length, half = 4 * w + 10, 2 * w + 5
    a = math.atan2(y1 - y0, x1 - x0)
    bx, by = x1 - length * math.cos(a), y1 - length * math.sin(a)
    return [(x1, y1), (bx + half * math.sin(a), by - half * math.cos(a)), (bx - half * math.sin(a), by + half * math.cos(a))]


def render(image, annotations):
    """Markierungen in eine Kopie des Bildes zeichnen."""
    img = image.convert("RGB")
    d = ImageDraw.Draw(img)
    for a in annotations:
        col, w = a["color"], a.get("width", 3)
        kind = a["type"]
        if kind == "rect":
            x0, y0, x1, y1 = a["box"]
            d.rectangle([min(x0, x1), min(y0, y1), max(x0, x1), max(y0, y1)], outline=col, width=w)
        elif kind == "arrow":
            x0, y0, x1, y1 = a["line"]
            head = _arrow_head(x0, y0, x1, y1, w)
            bx, by = (head[1][0] + head[2][0]) / 2, (head[1][1] + head[2][1]) / 2
            d.line([(x0, y0), (bx, by)], fill=col, width=w)
            d.polygon(head, fill=col)
        elif kind == "pen":
            pts = [tuple(p) for p in a["points"]]
            if len(pts) > 1:
                d.line(pts, fill=col, width=w, joint="curve")
        elif kind == "text":
            size = a["size"]
            d.text((a["x"], a["y"]), a["text"], fill=col, font=_font(size), stroke_width=max(1, size // 12),
                   stroke_fill="#000000" if col in LIGHT else "#ffffff")
        elif kind == "number":
            r = a["size"] * 0.75
            x, y = a["x"], a["y"]
            d.ellipse([x - r, y - r, x + r, y + r], fill=col, outline="#ffffff", width=2)
            d.text((x, y), str(a["n"]), fill="#000000" if col in LIGHT else "#ffffff", font=_font(a["size"]), anchor="mm")
    return img


class AnnotationEditor(tk.Toplevel):
    def __init__(self, master, session, meta, on_change):
        super().__init__(master)
        self.session, self.meta, self.on_change = session, meta, on_change
        self.image = Image.open(session.path(meta["file"])).convert("RGB")
        self.anns = [dict(a) for a in meta.get("annotations", [])]
        iw, ih = self.image.size
        self.stroke = max(2, min(8, round(max(iw, ih) / 400)))
        self.text_size = max(16, min(48, round(max(iw, ih) / 50)))
        sw, sh = self.winfo_screenwidth(), self.winfo_screenheight()
        self.scale = min(1.0, sw * 0.8 / iw, sh * 0.62 / ih)
        self.tool = tk.StringVar(value="rect")
        self.color = COLORS[0]
        self.drag = None

        self.title(T("editor_window", id=meta["id"], time=fmt_t(meta["t"])))
        bar = ttk.Frame(self, padding=(8, 6))
        bar.pack(fill="x")
        for key in TOOLS:
            ttk.Radiobutton(bar, text=T("tool_" + key), value=key, variable=self.tool, style="Toolbutton").pack(side="left", padx=1)
        ttk.Separator(bar, orient="vertical").pack(side="left", fill="y", padx=8)
        self.color_btns = {}
        for col in COLORS:
            b = tk.Button(bar, bg=col, activebackground=col, width=2, relief="raised", bd=2,
                          command=lambda c=col: self._set_color(c))
            b.pack(side="left", padx=2)
            self.color_btns[col] = b
        self._set_color(self.color)
        ttk.Separator(bar, orient="vertical").pack(side="left", fill="y", padx=8)
        ttk.Button(bar, text=T("undo"), command=self.undo).pack(side="left")

        dw, dh = round(iw * self.scale), round(ih * self.scale)
        self.photo = ImageTk.PhotoImage(self.image.resize((dw, dh), Image.LANCZOS) if self.scale < 1 else self.image)
        self.canvas = tk.Canvas(self, width=dw, height=dh, highlightthickness=0, cursor="crosshair", bg="#333")
        self.canvas.pack(padx=8)
        self.canvas.create_image(0, 0, image=self.photo, anchor="nw")
        self.canvas.bind("<ButtonPress-1>", self._press)
        self.canvas.bind("<B1-Motion>", self._motion)
        self.canvas.bind("<ButtonRelease-1>", self._release)

        bottom = ttk.Frame(self, padding=8)
        bottom.pack(fill="x")
        ttk.Label(bottom, text=T("description")).pack(anchor="w")
        self.desc = tk.Text(bottom, height=4, wrap="word", font=("Segoe UI", 10))
        self.desc.pack(fill="x", pady=(2, 8))
        self.desc.insert("1.0", meta.get("description", ""))
        btns = ttk.Frame(bottom)
        btns.pack(fill="x")
        ttk.Label(btns, text=T("editor_help", **meta["region"]), foreground="#666").pack(side="left")
        ttk.Button(btns, text=T("save"), command=self.save).pack(side="right")
        ttk.Button(btns, text=T("discard"), command=self.discard).pack(side="right", padx=6)

        self.bind("<Control-s>", lambda e: self.save())
        self.bind("<Control-Return>", lambda e: self.save())
        self.bind("<Control-z>", lambda e: self.undo())
        self.protocol("WM_DELETE_WINDOW", self.save)  # Schliessen = speichern, nichts geht verloren
        self.redraw()
        self.lift()
        self.attributes("-topmost", True)
        self.after(300, lambda: self.attributes("-topmost", False))
        self.focus_force()

    # --- Werkzeuge ---
    def _set_color(self, col):
        self.color = col
        for c, b in self.color_btns.items():
            b.config(relief="sunken" if c == col else "raised", bd=3 if c == col else 2)

    def _img(self, e):
        return round(e.x / self.scale), round(e.y / self.scale)

    def _press(self, e):
        x, y = self._img(e)
        tool = self.tool.get()
        if tool == "text":
            text = simpledialog.askstring(T("mark_title"), T("mark_question"), parent=self)
            if text:
                self._add({"type": "text", "x": x, "y": y, "text": text, "size": self.text_size})
        elif tool == "number":
            n = 1 + sum(1 for a in self.anns if a["type"] == "number")
            self._add({"type": "number", "x": x, "y": y, "n": n, "size": self.text_size})
        else:
            self.drag = {"type": tool, "start": (x, y), "points": [(x, y)]}

    def _motion(self, e):
        if not self.drag:
            return
        x, y = self._img(e)
        d = self.drag
        if d["type"] == "pen":
            d["points"].append((x, y))
        else:
            d["end"] = (x, y)
        self.canvas.delete("preview")
        a = self._from_drag(d)
        if a:
            self._draw(a, tag="preview")

    def _release(self, e):
        if not self.drag:
            return
        self._motion(e)
        a = self._from_drag(self.drag)
        self.drag = None
        self.canvas.delete("preview")
        if a:
            self._add(a)

    def _from_drag(self, d):
        base = {"color": self.color, "width": self.stroke}
        if d["type"] == "pen":
            return {"type": "pen", "points": [list(p) for p in d["points"]], **base} if len(d["points"]) > 1 else None
        if "end" not in d:
            return None
        (x0, y0), (x1, y1) = d["start"], d["end"]
        if abs(x1 - x0) < 3 and abs(y1 - y0) < 3:
            return None
        if d["type"] == "rect":
            return {"type": "rect", "box": [x0, y0, x1, y1], **base}
        return {"type": "arrow", "line": [x0, y0, x1, y1], **base}

    def _add(self, a):
        a.setdefault("color", self.color)
        a.setdefault("width", self.stroke)
        self.anns.append(a)
        self._draw(a)

    def undo(self):
        if self.anns:
            self.anns.pop()
            self.redraw()

    # --- Darstellung auf dem Canvas (skaliert) ---
    def redraw(self):
        self.canvas.delete("ann")
        for a in self.anns:
            self._draw(a)

    def _draw(self, a, tag="ann"):
        s, c = self.scale, self.canvas
        col, w = a["color"], max(1, round(a.get("width", 3) * s))
        kind = a["type"]
        if kind == "rect":
            c.create_rectangle(*[v * s for v in a["box"]], outline=col, width=w, tags=tag)
        elif kind == "arrow":
            c.create_line(*[v * s for v in a["line"]], fill=col, width=w, arrow="last",
                          arrowshape=(4 * w + 10 * s, 4 * w + 10 * s, 2 * w + 5 * s), tags=tag)
        elif kind == "pen":
            c.create_line(*[v * s for p in a["points"] for v in p], fill=col, width=w, smooth=True,
                          capstyle="round", joinstyle="round", tags=tag)
        elif kind == "text":
            c.create_text(a["x"] * s, a["y"] * s, text=a["text"], fill=col, anchor="nw",
                          font=("Segoe UI", -max(8, round(a["size"] * s)), "bold"), tags=tag)
        elif kind == "number":
            r = a["size"] * 0.75 * s
            x, y = a["x"] * s, a["y"] * s
            c.create_oval(x - r, y - r, x + r, y + r, fill=col, outline="white", width=2, tags=tag)
            c.create_text(x, y, text=str(a["n"]), fill="black" if col in LIGHT else "white",
                          font=("Segoe UI", -max(8, round(a["size"] * s)), "bold"), tags=tag)

    # --- Speichern ---
    def save(self):
        m = self.meta
        m["annotations"] = self.anns
        m["description"] = self.desc.get("1.0", "end").strip()
        m["edited_wall"] = datetime.now().astimezone().isoformat(timespec="seconds")
        annotated = f"screenshots/{m['id']}_annotated.png"
        if self.anns:
            render(self.image, self.anns).save(self.session.path(annotated))
            m["annotated_file"] = annotated
        else:
            m["annotated_file"] = None
            try:
                os.remove(self.session.path(annotated))
            except OSError:
                pass
        self.session.save_screenshot(m)
        self.destroy()
        self.on_change(m["id"])

    def discard(self):
        if messagebox.askyesno(T("discard"), T("discard_question"), parent=self):
            self.session.delete_screenshot(self.meta["id"])
            self.destroy()
            self.on_change(self.meta["id"])
