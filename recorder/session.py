"""Eine Aufnahme-Sitzung: eigener Ordner, gemeinsame Uhr und Metadaten-Dateien.

Zeitbasis fuer ALLE Dateien: t = Sekunden seit t0 (time.perf_counter() beim Aufnahmestart, unter
Windows = QueryPerformanceCounter, prozessuebergreifend identisch). session.json enthaelt t0 auch als
Wanduhrzeit, damit sich jeder t-Wert in eine absolute Uhrzeit umrechnen laesst."""
import json
import os
import re
import time
from datetime import datetime

from texte import T

INVALID_CHARS = r'<>:"/\|?*'


def write_json(path, data):
    """Atomar schreiben: bei Absturz bleibt immer eine gueltige Datei stehen."""
    tmp = path + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    except OSError:  # auf einer vollen Platte nicht auch noch das halbe Stueck liegen lassen
        try:
            os.remove(tmp)
        except OSError:
            pass
        raise


def read_json(path, default=None):
    try:
        with open(path, encoding="utf-8") as f:
            return json.load(f)
    except (OSError, ValueError):
        return default


def wall_iso(epoch):
    return datetime.fromtimestamp(epoch).astimezone().isoformat(timespec="milliseconds")


def fmt_t(t):
    """Sekunden -> hh:mm:ss"""
    t = max(0, int(t))
    return f"{t // 3600:02d}:{t % 3600 // 60:02d}:{t % 60:02d}"


def validate_folder_name(name):
    """(Name, None) oder (None, (Schluessel, Werte)) fuer die Meldung in Werkbank"""
    name = name.strip()
    if not name:
        return None, ("nameEmpty", {})
    if any(c in name for c in INVALID_CHARS) or re.search(r"[\x00-\x1f]", name):
        return None, ("nameChars", {"chars": INVALID_CHARS})
    if name.endswith((".", " ")):
        return None, ("nameEnd", {})
    return name, None


class Session:
    def __init__(self, parent_dir):
        self.stamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
        base = os.path.join(parent_dir, self.stamp)
        path, n = base, 2
        while os.path.exists(path):
            path, n = f"{base}_{n}", n + 1
        os.makedirs(path)
        self.dir = path
        self.t0 = time.perf_counter()
        self.t0_epoch = time.time()
        self.attention = []
        self.screenshots = {}  # id -> meta
        self.videos = {}  # id -> kurzinfo
        self._video_n = 0
        self._shot_n = 0
        self.data = {
            "app": "Meeting Recorder",
            "format_version": 1,
            "name": os.path.basename(path),
            "t0_wall": wall_iso(self.t0_epoch),
            "t0_epoch": self.t0_epoch,
            "clock": T("file_clock"),
            "coords": T("file_coords"),
            "ended_wall": None,
            "duration_s": None,
            "monitors": [],
            "audio": [],
            "input_log": None,
            "attention": "attention.json",
            "videos": [],
            "screenshots": [],
        }

    # --- Zeit ---
    def t(self, perf=None):
        return round((time.perf_counter() if perf is None else perf) - self.t0, 3)

    def wall(self, t):
        return wall_iso(self.t0_epoch + t)

    def path(self, *parts):
        return os.path.join(self.dir, *parts)

    def save(self):
        self.data["name"] = os.path.basename(self.dir)
        self.data["videos"] = list(self.videos.values())
        self.data["screenshots"] = [
            {"id": m["id"], "t": m["t"], "file": m["file"], "meta": m["meta_file"], "description": m["description"]}
            for m in sorted(self.screenshots.values(), key=lambda m: m["t"])
        ]
        write_json(self.path("session.json"), self.data)

    def finish(self):
        t = self.t()
        self.stop_attention(t)
        self.data["ended_wall"] = self.wall(t)
        self.data["duration_s"] = t
        self.save()

    def rename(self, new_name):
        new_dir = os.path.join(os.path.dirname(self.dir), new_name)
        if os.path.normcase(new_dir) == os.path.normcase(self.dir):
            return
        if os.path.exists(new_dir):
            raise FileExistsError(new_name)
        os.rename(self.dir, new_dir)
        self.dir = new_dir
        self.save()

    # --- Attention ---
    @property
    def attention_active(self):
        return bool(self.attention) and self.attention[-1]["end"] is None

    def start_attention(self, t):
        if self.attention_active:
            return
        self.attention.append({"nr": len(self.attention) + 1, "start": t, "start_wall": self.wall(t),
                               "end": None, "end_wall": None, "duration_s": None})
        self._save_attention()

    def stop_attention(self, t):
        if not self.attention_active:
            return
        a = self.attention[-1]
        a["end"], a["end_wall"], a["duration_s"] = t, self.wall(t), round(t - a["start"], 3)
        self._save_attention()

    def _save_attention(self):
        write_json(self.path("attention.json"), {
            "description": T("file_attention"),
            "intervals": self.attention,
        })

    # --- Videos ---
    def next_video_id(self):
        self._video_n += 1
        os.makedirs(self.path("videos"), exist_ok=True)
        return f"video_{self._video_n:02d}"

    def set_video(self, vid, info):
        self.videos[vid] = info
        self.save()

    # --- Screenshots ---
    def add_screenshot(self, image, rect, t_hotkey, t_capture):
        """Speichert den Original-Ausschnitt sofort und legt die Metadaten an."""
        self._shot_n += 1
        sid = f"shot_{self._shot_n:03d}"
        os.makedirs(self.path("screenshots"), exist_ok=True)
        x, y, w, h = rect
        meta = {
            "id": sid,
            "t": t_hotkey,
            "wall": self.wall(t_hotkey),
            "t_capture": t_capture,
            "region": {"x": x, "y": y, "width": w, "height": h},
            "file": f"screenshots/{sid}.png",
            "annotated_file": None,
            "meta_file": f"screenshots/{sid}.json",
            "description": "",
            "annotations": [],
            "note": T("file_shot"),
        }
        image.save(self.path(meta["file"]))
        self.screenshots[sid] = meta
        self.save_screenshot(meta)
        return meta

    def save_screenshot(self, meta):
        write_json(self.path(meta["meta_file"]), meta)
        self.save()

    def delete_screenshot(self, sid):
        meta = self.screenshots.pop(sid, None)
        if meta:
            for key in ("file", "annotated_file", "meta_file"):
                if meta.get(key):
                    try:
                        os.remove(self.path(meta[key]))
                    except OSError:
                        pass
            self.save()
