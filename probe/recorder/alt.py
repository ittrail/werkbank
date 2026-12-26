"""Vergleich mit heute: capture.run auf dem eigenen Testfenster (alt.py bild <Ordner> <x,y,b,h> <fps> <s>) oder der heutige Encoder mit erfundenen Rohbildern (alt.py roh <Datei.bgrx> <b> <h> <fps> <Ziel.mp4>)."""
import json, multiprocessing, os, queue, sys, threading, time
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "recorder"))
import capture, film

if sys.argv[1] == "bild":
    folder, rect, fps, secs = sys.argv[2], tuple(map(int, sys.argv[3].split(","))), int(sys.argv[4]), float(sys.argv[5])
    os.makedirs(os.path.join(folder, "videos"), exist_ok=True)
    stop, q, t0, e0 = multiprocessing.Event(), queue.Queue(), time.perf_counter(), time.time()
    threading.Timer(secs, stop.set).start()
    c = time.process_time()
    capture.run({"id": "video_01", "dir": folder, "rect": rect, "fps": fps, "cursor": False, "lang": "de"}, t0, e0, stop, q)
    print(json.dumps({"cpu": round((time.process_time() - c) / secs * 100, 1), "t0_epoch": e0}))
else:
    path, w, h, fps, out = sys.argv[2], int(sys.argv[3]), int(sys.argv[4]), int(sys.argv[5]), sys.argv[6]
    data, size = open(path, "rb").read(), w * h * 4
    v, n = film.VideoWriter(out, w, h, fps), len(data) // size
    frames, c, t = [data[i * size:(i + 1) * size] for i in range(n)], time.process_time(), time.perf_counter()
    for i in range(n):
        v.write(frames[i], round(i * 1000 / fps))
        d = t + (i + 1) / fps - time.perf_counter()
        if d > 0:
            time.sleep(d)
    v.close()
    print(json.dumps({"cpu": round((time.process_time() - c) / (n / fps) * 100, 1), "s": round(time.perf_counter() - t, 2), "kB": os.path.getsize(out) // 1024}))
