"""Meeting-Recorder ohne eigenes Fenster: dieselbe Aufnahme-Engine wie der Meeting Recorder, gesteuert von Werkbank.

Eingang (stdin) und Ausgang (stdout) sind JSON-Zeilen. Bereichsauswahl, Screenshot-Editor und der Attention-Hinweis
bleiben native Fenster, weil sie ueber allen Monitoren und unsichtbar fuer Aufnahmen und Bildschirmfreigaben laufen muessen.
Eigene Meldungen gehen als Schluessel mit Werten hinaus (key, params), Text macht erst Werkbank daraus. Was hier gezeichnet
oder in Dateien geschrieben wird, steht in texte.py; die Sprache kommt mit --sprache=de und spaeter als Befehl "language".

Neu gegenueber dem Original: Aufnahmen ohne Audio (nur Videos und/oder Screenshots)."""
import multiprocessing

if __name__ == "__main__":
    multiprocessing.freeze_support()

import base64
import io
import json
import os
import queue
import sys
import threading
import time

import texte
from texte import T


def main():
    import tkinter as tk
    import winapi
    texte.set_lang(next((a.split("=", 1)[1] for a in sys.argv if a.startswith("--sprache=")), "de"))
    winapi.set_dpi_awareness()
    root = tk.Tk()
    root.withdraw()
    root.title(T("window"))
    icon = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icon.ico")
    if os.path.exists(icon):
        root.iconbitmap(default=icon)
    Engine(root).run()


def own_stdin():
    """Nimmt die Befehlsleitung aus der Standardeingabe heraus. Kindprozesse wuerden sie sonst erben und beim Start haengen,
    solange hier jemand darauf liest: Windows laesst auf einer Pipe nur einen Zugriff nach dem anderen zu."""
    import ctypes
    import msvcrt
    line = os.fdopen(os.dup(0), encoding="utf-8")
    nul = os.open(os.devnull, os.O_RDONLY)
    os.dup2(nul, 0)
    os.close(nul)
    k = ctypes.windll.kernel32
    k.SetStdHandle.argtypes = (ctypes.c_uint32, ctypes.c_void_p)
    k.SetStdHandle(0xFFFFFFF6, msvcrt.get_osfhandle(0))
    return line


class Region:
    _n = 0

    def __init__(self, rect, thumb=(300, 190)):
        Region._n += 1
        self.uid = Region._n
        self.rect = rect
        self.proc = self.stop_event = self.vid = None
        self.state = "preview"
        self.start_offset = None
        _, _, w, h = rect
        k = min(thumb[0] / w, thumb[1] / h)
        self.thumb = (max(16, round(w * k)), max(16, round(h * k)))


class Engine:
    PREVIEW_FPS = 2

    def __init__(self, root):
        import pyaudiowpatch as pyaudio
        import winapi
        from badge import Badge
        self.winapi = winapi
        self.root = root
        self.pa = pyaudio.PyAudio()
        self.out_lock = threading.Lock()
        self.cmd_q = queue.Queue()
        self.hot_q = queue.Queue()
        self.status_q = multiprocessing.Queue()
        self.input_counts = multiprocessing.Array("q", 4, lock=False)
        self.session = self.last_session = None
        self.silent, self.unsaved = [], False  # schon gemeldet: Spuren ohne Ton, eine session.json, die sich nicht schreiben laesst
        self.recorders, self.regions, self.dying, self.vid_regions, self.editors = [], [], [], {}, {}
        self.can_video = True
        self.loop_rec = self.mic_rec = self.silence = self.input_proc = self.input_stop = self.selector = None
        self.opts = {}
        self.closing, self.last_failure = False, ""
        root.report_callback_exception = lambda _type, e, _trace: self.failed(e)
        self.badge = Badge(root, on_click=self.toggle_attention)
        self.toast = Badge(root)
        ca = winapi.MOD_CONTROL | winapi.MOD_ALT
        self.hotkey_keys = {1: "A", 2: "S", 3: "V"}
        actions = {1: "attention", 2: "screenshot", 3: "region"}
        self.hotkeys = winapi.HotkeyThread({h: (ca, ord(k)) for h, k in self.hotkey_keys.items()},
                                           lambda hid, t: self.hot_q.put((actions[hid], t)))

    # ---------------------------------------------------------------- Protokoll
    def send(self, event, /, **data):
        line = json.dumps({"event": event, **data}, ensure_ascii=False)
        with self.out_lock:
            try:
                sys.stdout.write(line + "\n")
                sys.stdout.flush()
            except OSError:  # Werkbank ist weg. Beendet wird ueber das Ende der Eingabe, siehe _read_stdin
                pass

    def tell(self, event, key, /, **params):  # der Schraegstrich, damit ein Platzhalter heissen darf wie er will
        """Meldung an den Menschen: recorder.<key> in den Textdateien von Werkbank."""
        self.send(event, key=key, params=params)

    def failed(self, e):
        self.send("error", message=f"{type(e).__name__}: {e}")

    def _read_stdin(self):
        for line in self.commands:
            try:
                self.cmd_q.put(json.loads(line))
            except ValueError:
                pass
        self.cmd_q.put({"cmd": "quit"})  # Werkbank ist weg: Aufnahme sauber abschliessen

    def run(self):
        self.commands = own_stdin()
        sys.stdout.reconfigure(encoding="utf-8")
        self.hotkeys.start()
        self.hotkeys.ready.wait(2)
        self.devices()
        self.prepare_spare()
        threading.Thread(target=self._read_stdin, daemon=True).start()
        threading.Thread(target=self._preview_loop, daemon=True).start()
        self.tick()
        self.root.mainloop()

    def devices(self):
        from audio import list_devices
        self.loopbacks, self.mics, self.outputs, dl, dm = list_devices(self.pa)
        self.send("ready", loopbacks=[d["name"] for d in self.loopbacks], mics=[d["name"] for d in self.mics],
                  default_loopback=dl["name"] if dl else "", default_mic=dm["name"] if dm else "",
                  hotkeys_busy=[self.hotkey_keys[h] for h in self.hotkeys.failed])

    def tick(self):
        try:
            self._work()
        except Exception as e:  # ohne den naechsten Takt liesse sich die Aufnahme nicht einmal mehr beenden
            if repr(e) != self.last_failure:  # nicht acht Mal in der Sekunde dasselbe
                self.last_failure = repr(e)
                self.failed(e)
        if not self.closing:
            self.root.after(120, self.tick)

    def _work(self):
        try:
            while True:
                self.handle(self.cmd_q.get_nowait())
        except queue.Empty:
            pass
        try:
            while True:
                action, t = self.hot_q.get_nowait()
                {"attention": self.toggle_attention, "screenshot": self.screenshot, "region": lambda _t: self.add_region()}[action](t)
        except queue.Empty:
            pass
        self._drain_status()
        self.dying = [p for p in self.dying if p.is_alive()]
        self._check_sound()
        if self.session and self.session.attention_active:
            from session import fmt_t
            self.badge.set_text(T("attention", time=fmt_t(self.session.t() - self.session.attention[-1]["start"])))
        self.push_state()

    def _check_sound(self):
        for r in self.recorders:
            if r.error and r not in self.silent:
                self.silent.append(r)
                self.tell("error", "audioStopped", why=str(r.error))

    def handle(self, m):
        cmd = m.get("cmd")
        try:
            if cmd == "start":
                self.start(m)
            elif cmd == "stop":
                self.stop()
            elif cmd == "rename":
                self.rename(m["name"])
            elif cmd == "add_region":
                self.add_region(tuple(int(v) for v in m["rect"])) if m.get("rect") else self.add_region()
            elif cmd == "remove_region":
                self.remove_region(m["uid"])
            elif cmd == "screenshot":
                self.screenshot(time.perf_counter(), tuple(int(v) for v in m["rect"]) if m.get("rect") else None)
            elif cmd == "edit_shot":
                self.open_editor(self.session or self.last_session, m["id"])
            elif cmd == "attention":
                self.toggle_attention()
            elif cmd == "devices":
                self.devices()
            elif cmd == "language":
                texte.set_lang(m["lang"])
            elif cmd == "quit":
                self.quit()
        except Exception as e:  # die Aufnahme darf an einem Bedienfehler nie sterben
            self.failed(e)

    def push_state(self):
        s = self.session or self.last_session
        rec = self.session is not None
        c = self.input_counts
        self.send("state", video_ready=self.video_ready, recording=rec, t=self.session.t() if rec else 0, dir=s.dir if s else "",
                  level_system=round(self.loop_rec.level, 3) if self.loop_rec else 0,
                  level_mic=round(self.mic_rec.level, 3) if self.mic_rec else 0,
                  attention_since=self.session.attention[-1]["start"] if rec and self.session.attention_active else None,
                  inputs={"mouse": c[0], "keyboard": c[1], "touch": c[2]},
                  regions=[{"uid": r.uid, "rect": list(r.rect), "state": r.state, "startS": r.start_offset} for r in self.regions],
                  shots=[{"id": m["id"], "t": m["t"], "description": m.get("description", ""), "marks": len(m.get("annotations", []))}
                         for m in sorted(s.screenshots.values(), key=lambda m: m["t"])] if s else [],
                  attention=[{"start": a["start"], "end": a["end"]} for a in s.attention] if s else [])

    # ---------------------------------------------------------------- Aufnahme
    def start(self, o):
        if self.session:
            return
        import inputlog
        from audio import AudioProcessor, SilencePlayer, StreamRecorder, output_for_loopback
        from session import Session
        winapi = self.winapi
        self.opts = o
        loop = next((d for d in self.loopbacks if d["name"] == o.get("loopback")), None)
        mic = next((d for d in self.mics if d["name"] == o.get("mic")), None)
        fmt = "wav" if o.get("format") == "wav" else "mp3"
        os.makedirs(o["parent_dir"], exist_ok=True)
        s = Session(o["parent_dir"])
        s.data["app"] = "Werkbank"
        s.data["project"] = o.get("project", "")
        echo, noise = bool(o.get("aec")) and loop is not None and mic is not None, bool(o.get("noise")) and mic is not None
        p = None
        if echo or noise:
            try:
                p = AudioProcessor(echo=echo, noise=noise)
            except Exception as e:
                self.tell("warning", "filterOff", why=str(e))
        self.loop_rec = self.mic_rec = None
        self.silent, self.unsaved = [], False
        self.session = s
        try:
            if loop:
                out = output_for_loopback(self.outputs, loop)
                if out:
                    self.silence = SilencePlayer(self.pa, out)
                    try:
                        self.silence.start()
                    except Exception:
                        self.silence = None
                self.loop_rec = StreamRecorder(self.pa, loop, s.path(f"{s.stamp}_system.{fmt}"), fmt, s.t0,
                                               p.feed_reference if p and p.echo else None)
                self.recorders.append(self.loop_rec)
            if mic:
                self.mic_rec = StreamRecorder(self.pa, mic, s.path(f"{s.stamp}_mic.{fmt}"), fmt, s.t0, p.process_mic if p else None)
                self.recorders.append(self.mic_rec)
            for r in self.recorders:
                r.start()
        except Exception as e:
            self.stop()
            self.tell("error", "audioFailed", why=str(e))
            return
        s.data["monitors"] = winapi.monitors()
        s.data["virtual_screen"] = winapi.virtual_screen()
        s.data["dpi_awareness"] = winapi.dpi_awareness()
        s.data["hotkeys"] = {name: T("hotkey", key=self.hotkey_keys[h]) for h, name in ((1, "attention"), (2, "screenshot"), (3, "region"))}
        s.data["settings"] = {"format": fmt, "echo_cancellation": bool(p and p.echo), "noise_suppression": bool(p and p.noise),
                              "video_fps": self.fps(), "cursor_in_video": bool(o.get("cursor"))}
        for r in self.regions:  # zuerst das Bild: Der Start eines weiteren Prozesses kann auf einem vollen PC dauern
            self.start_capture(r)
        if o.get("input_log"):
            self.input_stop = multiprocessing.Event()
            for i in range(4):
                self.input_counts[i] = 0
            self.input_proc = multiprocessing.Process(target=inputlog.run, daemon=True, name="inputlog",
                                                      args=(s.path("input.jsonl"), s.t0, s.t0_epoch, self.input_stop, self.input_counts, texte.get_lang()))
            self.input_proc.start()
            s.data["input_log"] = "input.jsonl"
        self.save(s.save)
        self.send("started", dir=s.dir)

    def save(self, write):
        """Volle Platte oder gesperrte Datei: einmal melden und weitermachen. Beim Stopp muss die Aufnahme trotzdem enden."""
        try:
            write()
        except OSError as e:
            if not self.unsaved:
                self.unsaved = True
                self.tell("error", "saveFailed", why=str(e))

    def fps(self):
        return max(1, min(30, int(self.opts.get("fps") or 10)))

    def stop(self):
        s = self.session
        if not s:
            return
        if self.selector:
            self.selector.cancel()
        for r in self.recorders:
            r.stop()
        self._check_sound()
        if self.silence:
            self.silence.stop()
            self.silence = None
        if self.input_stop:
            self.input_stop.set()
        for r in self.regions:
            self.stop_capture(r)
        deadline = time.time() + 8
        for p in [p for p in [self.input_proc] + self.dying if p]:
            p.join(timeout=max(0.1, deadline - time.time()))
            if p.is_alive():
                p.terminate()
        self.dying = []
        self._drain_status()
        s.data["audio"] = [r.info(kind) for r, kind in ((self.loop_rec, "system"), (self.mic_rec, "mic")) if r]
        if self.input_proc:
            s.data["input_counts"] = {"mouse": self.input_counts[0], "keyboard": self.input_counts[1], "touch_pen": self.input_counts[2]}
        for ed in list(self.editors.values()):
            if ed.winfo_exists():
                self.save(ed.save)
        self.save(s.finish)
        self.recorders = []
        self.loop_rec = self.mic_rec = self.input_proc = self.input_stop = None
        self.session, self.last_session = None, s
        self.badge.hide()
        self.send("stopped", dir=s.dir, duration_s=s.data.get("duration_s") or 0)

    def rename(self, name):
        from session import validate_folder_name
        s = self.last_session
        if self.session or not s:
            return
        clean, wrong = validate_folder_name(name)
        if wrong:
            self.tell("rename_failed", wrong[0], **wrong[1])
            return
        old = s.dir
        try:
            s.rename(clean)
        except FileExistsError:
            self.tell("rename_failed", "renameTaken", name=clean)
            return
        except OSError as e:
            self.tell("rename_failed", "renameFailed", why=str(e))
            return
        self.send("renamed", old=old, dir=s.dir)

    # ---------------------------------------------------------------- Videobereiche
    def _select(self, hint, on_done):
        if self.selector:
            return
        from overlay import RegionSelector
        img, vrect = self.winapi.grab_virtual_screen()

        def done(rect):
            self.selector = None
            on_done(rect, img, vrect)

        self.selector = RegionSelector(self.root, img, vrect, hint, done)

    def add_region(self, rect=None):
        if rect is None:
            self._select(T("select_video"), lambda r, _i, _v: r and self.add_region(tuple(int(v) for v in r)))
            return
        r = Region(rect)
        self.regions = self.regions + [r]
        if not self.can_video:
            self.tell("warning", "videoMissing")
        if self.session:
            self.start_capture(r)

    def remove_region(self, uid):
        r = next((r for r in self.regions if r.uid == uid), None)
        if not r:
            return
        s = self.session
        if r.proc and s and r.vid in s.videos:
            s.videos[r.vid]["removed_t"] = s.t()
            self.save(s.save)
        self.stop_capture(r)
        self.regions = [x for x in self.regions if x is not r]

    def prepare_spare(self):
        """Startet den naechsten Videoprozess im Hintergrund: Auf einem ausgelasteten PC dauert das Sekunden, so lange darf hier nichts stehen."""
        self.video_ready = False
        self.spare_thread = threading.Thread(target=self._make_spare, daemon=True)
        self.spare_thread.start()

    def _make_spare(self):
        import capture  # im Modul statt hier, damit auch das gepackte Programm die Funktion im Kindprozess findet
        conn, child = multiprocessing.Pipe()
        stop = multiprocessing.Event()
        p = multiprocessing.Process(target=capture.standby, args=(child, stop, self.status_q), daemon=True, name="bereit")
        p.start()
        child.close()
        self.spare = (p, conn, stop)

    def start_capture(self, r):
        s = self.session
        r.vid = s.next_video_id()
        r.state, r.start_offset = "starting", None
        self.spare_thread.join()
        if not self.spare[0].is_alive():
            self._make_spare()
        r.proc, conn, r.stop_event = self.spare
        cfg = {"id": r.vid, "dir": s.dir, "rect": r.rect, "fps": self.fps(), "cursor": bool(self.opts.get("cursor")), "label": T("area", n=r.uid), "lang": texte.get_lang()}
        conn.send((cfg, s.t0, s.t0_epoch))
        conn.close()
        self.prepare_spare()
        self.vid_regions[r.vid] = r
        x, y, w, h = r.rect
        info = {"id": r.vid, "video": f"videos/{r.vid}.mp4", "meta": f"videos/{r.vid}.json",
                "region": {"x": x, "y": y, "width": max(2, w - w % 2), "height": max(2, h - h % 2)},
                "added_t": s.t(), "start_offset_s": None, "stop_offset_s": None}
        self.save(lambda: s.set_video(r.vid, info))

    def stop_capture(self, r):
        if r.proc:
            r.stop_event.set()
            self.dying.append(r.proc)
        r.proc = r.stop_event = None
        r.state = "preview"

    def _drain_status(self):
        from session import read_json
        while True:
            try:
                kind, vid, val = self.status_q.get_nowait()
            except queue.Empty:
                for r in self.regions:  # stirbt der Videoprozess ohne Meldung, darf der Bereich nicht ewig auf den Start warten
                    if r.state in ("starting", "rec") and r.proc and not r.proc.is_alive():
                        r.state = "error"
                        self.tell("warning", "videoDied", area=r.uid)
                return
            if kind == "bereit":
                self.video_ready, self.can_video = True, val
                continue
            r, s = self.vid_regions.get(vid), self.session or self.last_session
            info = s.videos.get(vid) if s else None
            if kind == "video_started":
                if r and r.vid == vid:
                    r.state, r.start_offset = "rec", val
                if info:
                    info["start_offset_s"] = val
            elif kind in ("video_error", "video_missing"):
                if r and r.vid == vid:
                    r.state = "error"
                if info:
                    info["error"] = val
                if kind == "video_missing":
                    self.tell("warning", "videoMissing")
                else:
                    self.tell("warning", "videoFailed", id=vid, why=val)
            elif kind == "video_stopped" and info:
                meta = read_json(s.path("videos", f"{vid}.json"), {})
                info.update(stop_offset_s=meta.get("stop_offset_s"), frame_count=val)
            if s and info is not None and kind != "video_frames":
                self.save(s.save)

    def _preview_loop(self):
        from PIL import Image
        self.winapi.set_dpi_awareness()
        grabbers = {}
        while not self.closing:
            time.sleep(1 / self.PREVIEW_FPS)
            regions = list(self.regions)
            for uid in [u for u in grabbers if u not in {r.uid for r in regions}]:
                grabbers.pop(uid).close()
            for r in regions:
                try:
                    if r.uid not in grabbers:
                        grabbers[r.uid] = self.winapi.ScreenGrabber(*r.thumb)
                    data = grabbers[r.uid].grab(*r.rect, cursor=True)
                    b = io.BytesIO()
                    Image.frombuffer("RGB", r.thumb, data, "raw", "BGRX", 0, 1).save(b, "JPEG", quality=70)
                    self.send("preview", uid=r.uid, jpg=base64.b64encode(b.getvalue()).decode())
                except Exception:
                    pass

    # ---------------------------------------------------------------- Screenshots
    def screenshot(self, t_perf, rect=None):
        s = self.session
        if not s:
            self.toast.show(T("shot_needs_recording"), "#555", 2.5)
            return
        t_hot, t_cap = s.t(t_perf), s.t()

        def done(area, img, vrect):
            if not area:
                return
            x, y, w, h = area
            vx, vy = vrect[0], vrect[1]
            meta = s.add_screenshot(img.crop((x - vx, y - vy, x - vx + w, y - vy + h)), area, t_hot, t_cap)
            if rect is None:
                self.open_editor(s, meta["id"])

        if rect:
            img, vrect = self.winapi.grab_virtual_screen()
            done(rect, img, vrect)
        else:
            self._select(T("select_shot"), done)

    def open_editor(self, s, sid):
        from annotate import AnnotationEditor
        ed = self.editors.get(sid)
        if ed and ed.winfo_exists():
            ed.lift()
        elif s and sid in s.screenshots:
            self.editors[sid] = AnnotationEditor(self.root, s, s.screenshots[sid], lambda _id: self.send("shots_changed", dir=s.dir))

    # ---------------------------------------------------------------- Attention
    def toggle_attention(self, t_perf=None):
        from session import fmt_t
        s = self.session
        if not s:
            self.toast.show(T("attention_needs_recording"), "#555", 2.5)
            return
        t = s.t(t_perf)
        if s.attention_active:
            s.stop_attention(t)
            self.badge.hide()
            self.toast.show(T("attention_over", time=fmt_t(s.attention[-1]["duration_s"])), "#555", 1.5)
        else:
            s.start_attention(t)
            self.badge.show(T("attention", time=fmt_t(0)), "#e65100")

    def quit(self):
        self.closing = True
        self.stop()
        self.hotkeys.stop()
        for p in self.dying:
            p.join(timeout=3)
        self.spare_thread.join()
        self.spare[1].close()
        self.spare[0].terminate()
        self.pa.terminate()
        self.root.destroy()


def selftest():
    """aufnahme.exe --selbsttest: Sind im gepackten Programm alle Bausteine dabei? Nimmt nichts auf und oeffnet kein Fenster."""
    import annotate, badge, capture, inputlog, overlay  # noqa: F401,E401
    import film
    import lameenc
    from audio import AudioProcessor
    p, block = AudioProcessor(echo=True, noise=True), b"\0" * 9600
    p.feed_reference(block, 48000, 1)
    result = {"texte": texte.complete(), "filter": len(p.process_mic(block, 48000, 1)) == 9600 and not p.failed, "h264": film.available(), "mp3": bool(lameenc.Encoder())}
    print(json.dumps(result), flush=True)
    os._exit(0 if all(result.values()) else 1)


if __name__ == "__main__":
    selftest() if "--selbsttest" in sys.argv else main()
