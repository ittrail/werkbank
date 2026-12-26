"""Dasselbe Echo durch den heutigen Filter (recorder/audio.py): echo-alt.py <Ordner>. Nur Dateien, kein Gerät."""
import os, sys, wave
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "recorder"))
import numpy as np
from audio import AudioProcessor
read = lambda n: wave.open(os.path.join(sys.argv[1], n), "rb").readframes(1 << 30)
far, mic, near = read("fern.wav"), read("mikro.wav"), np.frombuffer(read("nah.wav"), np.int16) / 32768
db = lambda x: round(float(10 * np.log10((x ** 2).mean() + 1e-12)), 1)
for echo, noise in ((False, False), (True, False), (True, True)):
    p, out = AudioProcessor(echo=echo, noise=noise) if echo else None, bytearray()
    for i in range(0, len(mic) - 1919, 1920):
        if p: p.feed_reference(far[i:i + 1920], 48000, 1)
        out += p.process_mic(mic[i:i + 1920], 48000, 1) if p else mic[i:i + 1920]
    y = np.frombuffer(bytes(out), np.int16) / 32768
    print(f"heute, Echo {'ausgerechnet' if echo else 'roh'}{', Rauschen gedämpft' if noise else ''}: nur ferne Seite {db(y[6*48000:int(13.5*48000)])} dB, wenn beide reden {db(y[int(14.5*48000):int(18.5*48000)])} dB (nahe Seite allein {db(near[int(14.5*48000):int(18.5*48000)])})")
