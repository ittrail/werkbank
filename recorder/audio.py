"""Audio-Aufnahme: System-Audio (WASAPI-Loopback) und Mikrofon in je eine Datei (MP3 oder WAV)."""
import queue
import threading
import time
import wave

import lameenc
import numpy as np
import pyaudiowpatch as pyaudio

from texte import T

FORMAT = pyaudio.paInt16
SAMPLE_WIDTH = 2
MP3_BITRATE = {1: 64, 2: 128}  # kbps je nach Kanalanzahl
SYNC_EVERY_S = 30  # alle 30 s einen Sync-Punkt (Sitzungszeit <-> Sample-Index) gegen Uhr-Drift


def downmix_to_stereo(data, channels):
    """Mehrkanal (5.1/7.1: FL FR C LFE BL BR SL SR) -> Stereo, spart massiv Speicherplatz."""
    x = np.frombuffer(data, dtype=np.int16).reshape(-1, channels).astype(np.float32)
    left = x[:, 0] + 0.707 * x[:, 2]
    right = x[:, 1] + 0.707 * x[:, 2]
    if channels > 4:
        left += 0.707 * x[:, 4::2].sum(axis=1)
        right += 0.707 * x[:, 5::2].sum(axis=1)
    out = np.stack([left, right], axis=1)
    return np.clip(out, -32768, 32767).astype(np.int16).tobytes()


class WavWriter:
    def __init__(self, path, channels, rate):
        self.wf = wave.open(path, "wb")
        self.wf.setnchannels(channels)
        self.wf.setsampwidth(SAMPLE_WIDTH)
        self.wf.setframerate(rate)

    def write(self, data):
        self.wf.writeframes(data)

    def close(self):
        self.wf.close()


class Mp3Writer:
    """Schreibt fortlaufend MP3 - die Datei ist auch nach einem Absturz bis kurz davor lesbar."""

    def __init__(self, path, channels, rate):
        self.enc = lameenc.Encoder()
        self.enc.set_bit_rate(MP3_BITRATE[channels])
        self.enc.set_in_sample_rate(rate)
        self.enc.set_channels(channels)
        self.enc.set_quality(2)
        self.f = open(path, "wb")

    def write(self, data):
        self.f.write(self.enc.encode(data))

    def close(self):
        self.f.write(self.enc.flush())
        self.f.close()


class AudioProcessor:
    """WebRTC-Audioverarbeitung am Mikrofon: Echo-Cancelling (das System-Audio dient als Referenz und
    wird aus dem Mikrofon herausgerechnet) und/oder Rauschunterdrueckung."""

    def __init__(self, echo=True, noise=True):
        from livekit import rtc  # erst bei Bedarf laden
        self.rtc = rtc
        self.echo, self.noise = echo, noise
        self.apm = rtc.AudioProcessingModule(echo_cancellation=echo, noise_suppression=noise, high_pass_filter=True)
        self.lock = threading.Lock()
        self.failed = False

    def _process(self, fn, data, rate, channels):
        if self.failed:
            return data
        n = rate // 100  # die APM arbeitet in 10-ms-Bloecken
        step = n * channels * SAMPLE_WIDTH
        end = len(data) - len(data) % step
        out = bytearray()
        try:
            with self.lock:
                for i in range(0, end, step):
                    frame = self.rtc.AudioFrame(data[i:i + step], rate, channels, n)
                    fn(frame)
                    out += bytes(frame.data)
        except Exception:
            self.failed = True  # lieber unbearbeitet weiter aufnehmen als die Aufnahme abbrechen
            return data
        return bytes(out) + data[end:]

    def feed_reference(self, data, rate, channels):
        self._process(self.apm.process_reverse_stream, data, rate, channels)
        return data

    def process_mic(self, data, rate, channels):
        return self._process(self.apm.process_stream, data, rate, channels)


class StreamRecorder:
    """Nimmt einen Input-Stream (Mic oder Loopback) in eine Datei auf und merkt sich, wann (Sitzungszeit)
    das erste Sample aufgenommen wurde."""

    def __init__(self, pa, device, path, fmt, t0, processor=None):
        self.pa = pa
        self.device = device
        self.path = path
        self.fmt = fmt
        self.t0 = t0
        self.processor = processor  # optional (data, rate, channels) -> data, laeuft im Audio-Callback
        self.channels = max(1, int(device["maxInputChannels"]))
        self.out_channels = min(self.channels, 2)
        self.rate = int(device["defaultSampleRate"])
        self.q = queue.Queue()
        self.level = 0.0
        self.stream = None
        self.writer = None
        self.running = False
        self.error = None  # warum nichts mehr in die Datei kommt, etwa eine volle Platte
        self.first_offset = None  # Sitzungszeit des ersten Samples
        self.frames = 0
        self.overflows = 0
        self.sync_points = []  # [t_sitzung, sample_index]
        self._next_sync = 0

    def _callback(self, in_data, frame_count, time_info, status):
        now = time.perf_counter()
        if self.first_offset is None:
            # Callback kommt, wenn der Puffer voll ist -> erstes Sample liegt frame_count Samples davor
            self.first_offset = round(now - self.t0 - frame_count / self.rate, 4)
        if status & pyaudio.paInputOverflow:
            self.overflows += 1
        self.frames += frame_count
        if now - self.t0 >= self._next_sync:
            self.sync_points.append([round(now - self.t0, 4), self.frames])
            self._next_sync += SYNC_EVERY_S
        data = downmix_to_stereo(in_data, self.channels) if self.channels > 2 else in_data
        if self.processor:
            data = self.processor(data, self.rate, self.out_channels)
        self.q.put(data)
        samples = np.frombuffer(data, dtype=np.int16)
        if samples.size:
            self.level = int(np.abs(samples.astype(np.int32)).max()) / 32768.0
        return (None, pyaudio.paContinue)

    def _write_loop(self, out):
        while self.running or not self.q.empty():
            try:
                data = self.q.get(timeout=0.2)
            except queue.Empty:
                continue
            if not self.error:  # sonst nur noch abholen, damit der Ton nicht den Speicher fuellt
                self._try(out.write, data)
        self._try(out.close)

    def _try(self, fn, *args):
        try:
            fn(*args)
        except Exception as e:
            self.error = self.error or e

    def start(self):
        out = (Mp3Writer if self.fmt == "mp3" else WavWriter)(self.path, self.out_channels, self.rate)
        self.running = True
        self.writer = threading.Thread(target=self._write_loop, args=(out,), daemon=True)
        self.writer.start()
        self.stream = self.pa.open(
            format=FORMAT,
            channels=self.channels,
            rate=self.rate,
            input=True,
            input_device_index=self.device["index"],
            frames_per_buffer=self.rate // 100 * 2,  # 20 ms = Vielfaches der 10-ms-Bloecke fuer die AEC
            stream_callback=self._callback,
        )

    def stop(self):
        if self.stream:
            try:
                self.stream.stop_stream()
                self.stream.close()
            except Exception:
                pass
        self.running = False
        if self.writer:
            self.writer.join(timeout=5)

    def info(self, kind):
        import os
        return {
            "kind": kind,
            "file": os.path.basename(self.path),
            "device": self.device["name"],
            "sample_rate": self.rate,
            "channels": self.out_channels,
            "start_offset_s": self.first_offset,
            "samples": self.frames,
            "duration_s": round(self.frames / self.rate, 3),
            "input_overflows": self.overflows,
            "sync_points": self.sync_points,
            "sync": T("file_audio_sync"),
        }


class SilencePlayer:
    """Spielt Stille auf dem Ausgabegeraet ab, damit der Loopback-Stream auch in
    stillen Phasen kontinuierlich Daten liefert (sonst laufen die zwei Dateien zeitlich auseinander)."""

    def __init__(self, pa, device):
        self.pa = pa
        self.device = device
        self.stream = None

    def start(self):
        channels = max(1, int(self.device["maxOutputChannels"]))
        rate = int(self.device["defaultSampleRate"])

        def cb(in_data, frame_count, time_info, status):
            return (b"\x00" * frame_count * channels * SAMPLE_WIDTH, pyaudio.paContinue)

        self.stream = self.pa.open(
            format=FORMAT,
            channels=channels,
            rate=rate,
            output=True,
            output_device_index=self.device["index"],
            frames_per_buffer=1024,
            stream_callback=cb,
        )

    def stop(self):
        if self.stream:
            try:
                self.stream.stop_stream()
                self.stream.close()
            except Exception:
                pass


def list_devices(pa):
    wasapi = pa.get_host_api_info_by_type(pyaudio.paWASAPI)
    loopbacks, mics, outputs = [], [], []
    for i in range(pa.get_device_count()):
        d = pa.get_device_info_by_index(i)
        if d["hostApi"] != wasapi["index"]:
            continue
        if d.get("isLoopbackDevice"):
            loopbacks.append(d)
        elif d["maxInputChannels"] > 0:
            mics.append(d)
        elif d["maxOutputChannels"] > 0:
            outputs.append(d)

    default_out = pa.get_device_info_by_index(wasapi["defaultOutputDevice"])
    default_in = pa.get_device_info_by_index(wasapi["defaultInputDevice"]) if wasapi["defaultInputDevice"] >= 0 else None

    default_loop = next((l for l in loopbacks if l["name"].startswith(default_out["name"])), loopbacks[0] if loopbacks else None)
    return loopbacks, mics, outputs, default_loop, default_in


def output_for_loopback(outputs, loop):
    return next((o for o in outputs if loop["name"].startswith(o["name"])), None)
