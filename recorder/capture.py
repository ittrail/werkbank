"""Video-Aufnahme eines Bildschirmbereichs - laeuft als eigener Prozess (eigener GIL), damit das
Encoding weder die Audio-Callbacks noch die Oberflaeche ausbremst.

Pro Aufnahme entstehen in videos/:
  video_XX.mp4         H.264, variable Bildrate, Zeitstempel = echte Aufnahmezeitpunkte (ms genau)
  video_XX.json        Begleitdatei: Bereich (Bildschirmkoordinaten), Monitor, Start/Stopp (Sitzungszeit)
  video_XX.frames.csv  pro Bild: Index, Videozeit, Sitzungszeit
"""
import multiprocessing
import os
import time
import traceback

import film
import texte
import winapi
from session import wall_iso, write_json
from texte import T


def standby(conn, stop_event, status_q):
    """Wartet mit geladenen Bibliotheken auf einen Bereich. Schon der Start eines Prozesses dauert auf einem ausgelasteten PC Sekunden."""
    status_q.put(("bereit", None, film.available()))
    try:
        cfg, t0, t0_epoch = conn.recv()
    except EOFError:
        return
    run(cfg, t0, t0_epoch, stop_event, status_q)


def run(cfg, t0, t0_epoch, stop_event, status_q):
    """Prozess-Einstieg. cfg: id, dir (Sitzungsordner), rect (x, y, w, h), fps, cursor, label, lang."""
    texte.set_lang(cfg["lang"])
    winapi.set_dpi_awareness()
    vid = cfg["id"]
    meta_path = os.path.join(cfg["dir"], "videos", f"{vid}.json")
    x, y, w, h = cfg["rect"]
    w, h = max(2, w - w % 2), max(2, h - h % 2)  # H.264 braucht gerade Masse
    out_w, out_h = film.fit(w, h)
    scale = round(out_w / w, 4)
    fps = max(1, int(cfg["fps"]))
    meta = {
        "id": vid,
        "label": cfg.get("label", ""),
        "video": f"{vid}.mp4",
        "frames_csv": f"{vid}.frames.csv",
        "region": {"x": x, "y": y, "width": w, "height": h},
        "monitor": winapi.monitor_for_rect(x, y, w, h),
        "dpi_awareness": winapi.dpi_awareness(),  # 2 = Per-Monitor: Bereich/Bild in physischen Pixeln
        "scale": scale,
        "coords": T("file_video_coords") if scale == 1 else T("file_video_coords_scaled", scale=scale),
        "sync": T("file_video_sync"),
        "fps_target": fps,
        "cursor_drawn": bool(cfg.get("cursor")),
        "codec": T("file_video_codec"),
        "status": "starting",
        "start_offset_s": None, "start_wall": None,
        "stop_offset_s": None, "stop_wall": None,
        "frame_count": 0,
    }
    parent = multiprocessing.parent_process()
    video = os.path.join(cfg["dir"], "videos", meta["video"])
    grabber = writer = csv = None
    n = 0
    try:
        grabber = winapi.ScreenGrabber(out_w, out_h)
        writer = film.VideoWriter(video, out_w, out_h, fps)
        csv = open(os.path.join(cfg["dir"], "videos", meta["frames_csv"]), "w", encoding="utf-8", buffering=1 << 16)
        csv.write("frame,video_s,session_s\n")

        interval = 1.0 / fps
        start = None
        last_ms = -1
        next_t = time.perf_counter()
        last_flush = next_t
        while not stop_event.is_set():
            now = time.perf_counter()
            if now < next_t:
                stop_event.wait(next_t - now)
                continue
            if parent is not None and not parent.is_alive():
                break
            data = grabber.grab(x, y, w, h, cfg.get("cursor", False))
            t_cap = time.perf_counter()  # danach: Der Griff wartet auf den Bildschirm, 25 ms und unter Last auch 150, und zeigt, was am Ende dieser Zeit zu sehen war
            if start is None:
                start = t_cap
                meta.update(status="recording", start_offset_s=round(start - t0, 3),
                            start_wall=wall_iso(t0_epoch + start - t0))
                write_json(meta_path, meta)
                status_q.put(("video_started", vid, meta["start_offset_s"]))
            last_ms = max(int(round((t_cap - start) * 1000)), last_ms + 1)
            writer.write(data, last_ms)
            csv.write(f"{n},{last_ms / 1000:.3f},{t_cap - t0:.3f}\n")
            n += 1
            if t_cap - last_flush > 2:
                csv.flush()
                last_flush = t_cap
                status_q.put(("video_frames", vid, n))
            next_t += interval
            if next_t < time.perf_counter():  # zu langsam -> Bilder auslassen statt Rueckstau
                next_t = time.perf_counter()

        t_end = time.perf_counter()
        writer.close()
        meta.update(status="done", stop_offset_s=round(t_end - t0, 3),
                    stop_wall=wall_iso(t0_epoch + t_end - t0))
    except Exception as e:
        meta.update(status="error", error=f"{type(e).__name__}: {e}")
        _log_error(cfg["dir"], vid)
        status_q.put(("video_missing" if isinstance(e, film.Missing) else "video_error", vid, str(e)))
    finally:
        for obj in (writer, csv):
            try:
                if obj:
                    obj.close()
            except Exception:
                pass
        if grabber:
            grabber.close()
        meta["frame_count"] = n
        try:
            if not n and os.path.exists(video):  # nie ein Video ohne Bild hinterlassen
                os.remove(video)
            write_json(meta_path, meta)
        except OSError:  # volle Platte: Das Ende muss trotzdem gemeldet werden
            _log_error(cfg["dir"], vid)
        status_q.put(("video_stopped", vid, meta["frame_count"]))


def _log_error(folder, who):
    try:
        with open(os.path.join(folder, "fehler.log"), "a", encoding="utf-8") as f:
            f.write(f"--- {time.strftime('%Y-%m-%d %H:%M:%S')} {who}\n{traceback.format_exc()}\n")
    except OSError:
        pass
