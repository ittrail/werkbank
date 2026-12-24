"""Schreibt erfundene Bilder als Videos und stellt Fehlerfaelle nach, fuer test/film.mjs. Nimmt nichts vom Bildschirm auf.
Aufruf: film.py <Ordner>, Ergebnis als JSON auf stdout. film.py <Datei> abbruch endet mitten im Schreiben."""
import ctypes
import json
import multiprocessing
import os
import queue
import random
import stat
import subprocess
import sys
import time
from ctypes import wintypes as W

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "recorder"))
import audio
import capture
import film
import numpy as np

COLORS = [(255, 0, 0), (0, 160, 0), (0, 0, 255), (128, 128, 128), (31, 111, 235)]


def picture(w, h, n):
    """Oben die Nummer in zehn Feldern (schwarz und weiss), unten fuenf Farbflaechen"""
    a = np.zeros((h, w, 4), np.uint8)
    for i in range(10):
        a[:h // 2, i * w // 10:(i + 1) * w // 10] = 255 * (n >> 9 - i & 1)
    for i, (r, g, b) in enumerate(COLORS):
        a[h // 2:, i * w // 5:(i + 1) * w // 5, :3] = b, g, r
    return a.tobytes()


def clip(folder, name, w, h, fps, times):
    path = os.path.join(folder, name + ".mp4")
    out, behind = film.VideoWriter(path, w, h, fps), 0
    for n, ms in enumerate(times):
        out.write(picture(w, h, n), ms)
        numbers = out._numbers()
        behind = max(behind, numbers[6] - numbers[8])
    out.close()
    return {"name": name, "file": path, "w": w, "h": h, "fps": fps, "times": times, "behind": behind}


def record(folder, stopped=True, size=(100, 60)):
    """capture.run ohne ein einziges Bild: Der Stopp kommt vor dem ersten Griff zum Bildschirm. Mit stopped=False laeuft es, bis es von selbst endet."""
    os.makedirs(os.path.join(folder, "videos"), exist_ok=True)
    events, stop = queue.Queue(), multiprocessing.Event()
    if stopped:
        stop.set()
    capture.run({"id": "video_01", "dir": folder, "rect": (0, 0, *size), "fps": 30, "lang": "de"}, time.perf_counter(), time.time(), stop, events)
    return {"events": [e for e in (events.get_nowait()[0] for _ in range(events.qsize())) if e != "video_frames"], "files": sorted(os.listdir(os.path.join(folder, "videos")))}


class Invented:
    """Steht anstelle des Bildschirms. Nach 60 Bildern sperrt es alles hinter dem, was von der Datei schon da ist: Ab da scheitert das Schreiben wie auf einer
    vollen Platte. Danach laesst sich auch die Begleitdatei nicht mehr ersetzen."""
    folder = None

    def __init__(self, w, h):
        self.size, self.n = (w, h), 0

    def grab(self, *_):
        self.n += 1
        if self.n == 60:
            k = ctypes.WinDLL("kernel32", use_last_error=True)
            k.CreateFileW.restype, k.CreateFileW.argtypes = W.HANDLE, [W.LPCWSTR, W.DWORD, W.DWORD, W.LPVOID, W.DWORD, W.DWORD, W.HANDLE]
            k.LockFile.argtypes = [W.HANDLE] + [W.DWORD] * 4
            video = os.path.join(self.folder, "videos", "video_01.mp4")
            if not k.LockFile(k.CreateFileW(video, 0x80000000, 7, None, 3, 0, None), os.path.getsize(video), 0, 0x7FFFFFFF, 0):
                raise ctypes.WinError(ctypes.get_last_error())
            os.chmod(os.path.join(self.folder, "videos", "video_01.json"), stat.S_IREAD)
        if self.n > 600:
            raise TimeoutError("Der Schreibfehler kam nie an")
        return picture(*self.size, self.n - 1)

    def close(self):
        pass


def full_disk(folder):
    real, capture.winapi.ScreenGrabber, Invented.folder = capture.winapi.ScreenGrabber, Invented, folder
    try:
        result = record(folder, stopped=False, size=(320, 180))
    finally:
        capture.winapi.ScreenGrabber = real
    os.chmod(os.path.join(folder, "videos", "video_01.json"), stat.S_IWRITE)
    with open(os.path.join(folder, "fehler.log"), encoding="utf-8") as f:
        result["log"] = f.read()
    return {**result, "file": os.path.join(folder, "videos", "video_01.mp4")}


def full_disk_sound():
    """Die Tonspur auf einer vollen Platte: Nichts davon darf untergehen oder sich im Speicher stauen."""
    class Full:
        def write(self, _data):
            raise OSError(28, "Kein Platz")

        def close(self):
            raise OSError(28, "Kein Platz")
    r = audio.StreamRecorder(None, {"maxInputChannels": 1, "defaultSampleRate": 48000}, "", "wav", 0)
    for _ in range(5):
        r.q.put(b"")
    r._write_loop(Full())
    return {"error": str(r.error), "left": r.q.qsize()}


def main(folder):
    rnd = random.Random(1)
    uneven = [0]
    for i in range(59):  # schwankender Takt, zwei Bilder kurz hintereinander, eine lange Pause
        uneven.append(uneven[-1] + (1700 if i == 30 else 12 if i == 12 else 100 + rnd.randint(-9, 30)))
    steady = [i * 100 for i in range(6)]
    pause = [i * 100 + (900_000 if i >= 60 else 0) for i in range(90)]  # der PC war eine Viertelstunde im Standby
    result = {
        "colors": COLORS, "available": film.available(),
        "fit": [[list(size), list(film.fit(*size))] for size in ((1920, 1200), (3840, 2160), (5120, 1440), (5120, 2880), (7680, 2160), (12000, 1000), (300, 9000), (2, 2))],
        "clips": [clip(folder, "schwankend", 640, 360, 10, uneven), clip(folder, "schnell", 1366, 768, 30, [round(i * 1000 / 30) for i in range(70)]),
                  clip(folder, "standby", 640, 360, 10, pause),
                  clip(folder, "ein-bild", 640, 360, 10, [0]), clip(folder, "schmal", 200, 20, 10, steady), clip(folder, "hoch", 40, 400, 10, steady),
                  clip(folder, "uhd", 3840, 2160, 10, steady), clip(folder, "gross", *film.fit(7680, 2160), 10, steady)],
        "empty": record(os.path.join(folder, "leer")), "full": full_disk(os.path.join(folder, "voll")), "sound": full_disk_sound(),
        "most": film.MAX_BEHIND,
    }
    broken = os.path.join(folder, "abbruch.mp4")
    result["broken"] = {"file": broken, "code": subprocess.run([sys.executable, os.path.abspath(__file__), broken, "abbruch"]).returncode}
    film.CMSH264EncoderMFT = bytes(16)  # als haette dieses Windows keinen Encoder
    result["missing"] = {"available": film.available(), **record(os.path.join(folder, "ohne"))}
    print(json.dumps(result))


def die(path):
    out = film.VideoWriter(path, 640, 360, 10)
    for n in range(100):
        out.write(picture(640, 360, n), n * 100)
    time.sleep(2)  # so lange braeuchte der Encoder hoechstens fuer das, was er schon hat
    os._exit(7)


if __name__ == "__main__":
    die(sys.argv[1]) if "abbruch" in sys.argv else main(sys.argv[1])
