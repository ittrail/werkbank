"""Schreibt das Bildschirmvideo mit dem H.264-Encoder, den Windows selbst mitbringt (Media Foundation, ueber ctypes). So steckt in der
Aufnahme weder FFmpeg noch x264, dessen Lizenz (GPL) fuer das ganze Paket gelten wuerde.

Die Datei ist ein MP4 aus kurzen Stuecken: auch nach Absturz oder Stromausfall bis kurz davor abspielbar."""
import ctypes
import math
import time
import uuid

from texte import T


def _guid(text):
    return uuid.UUID(text).bytes_le


def _format(code):
    return _guid(f"{int.from_bytes(code, 'little'):08x}-0000-0010-8000-00aa00389b71")


# Namen wie in den Kopfdateien von Windows (mfapi.h, mfidl.h, mfreadwrite.h, codecapi.h)
MFMediaType_Video, MFVideoFormat_H264, MFVideoFormat_RGB32 = _format(b"vids"), _format(b"H264"), _format(b"\x16")
MF_MT_MAJOR_TYPE, MF_MT_SUBTYPE = _guid("48eba18e-f8c9-4687-bf11-0a74c9f96a8f"), _guid("f7e34c9a-42e8-4714-b74b-cb29d72c35e5")
MF_MT_FRAME_SIZE, MF_MT_FRAME_RATE = _guid("1652c33d-d6b2-4012-b834-72030849a37d"), _guid("c459a2e8-3d2c-4e44-b132-fee5156c7bb0")
MF_MT_PIXEL_ASPECT_RATIO, MF_MT_INTERLACE_MODE = _guid("c6376a1e-8d0a-4027-be45-6d9a0ad39bb6"), _guid("e2724bb8-e676-4806-b4b2-a8d6efb44ccd")
MF_MT_DEFAULT_STRIDE, MF_MT_AVG_BITRATE = _guid("644b4e48-1e02-4516-b0eb-c01ca9d49ac6"), _guid("20332624-fb0d-4d9e-bd0d-cbf6786c102e")
MF_MT_MPEG2_PROFILE, MF_MT_YUV_MATRIX = _guid("ad76a80b-2d5c-4e0b-b375-64e520137036"), _guid("3e23d450-2c75-4d25-a00e-b91670d12327")
MF_MT_VIDEO_PRIMARIES, MF_MT_TRANSFER_FUNCTION = _guid("dbfbe4d7-0740-4ee0-8192-850ab0e21935"), _guid("5fb0fce9-be5c-4935-a811-ec838f8eed93")
MF_MT_VIDEO_NOMINAL_RANGE = _guid("c21b8ee5-b956-4071-8daf-325edf5cab11")
MF_TRANSCODE_CONTAINERTYPE, MFTranscodeContainerType_FMPEG4 = _guid("150ff23f-4abc-478b-ac4f-e1916fba1cca"), _guid("9ba876f1-419f-4b77-a1e0-35959d9d4004")
AVEncCommonRateControlMode, AVEncCommonQuality = _guid("1c0608e9-370c-4710-8a58-cb6181c42423"), _guid("fcbf57a3-7ea5-4b0c-9644-69b40c39c391")
AVEncCommonQualityVsSpeed, AVEncMPVGOPSize = _guid("98332df8-03cd-476b-89fa-3f9e442dec9f"), _guid("95f31b26-95a4-41aa-9303-246a7fc6eef1")
AVEncMPVDefaultBPictureCount, AVEncH264CABACEnable = _guid("8d390aac-dc5c-4200-b57f-814d04babab2"), _guid("ee6cad62-d305-4248-a50e-e1b255f7caf8")
AVEncNumWorkerThreads = _guid("b0c8bf60-16f7-4951-a30b-1db1609293d6")
CMSH264EncoderMFT, IMFTransform = _guid("6ca50344-051a-4ded-9779-a43305165e35"), _guid("bf94c121-5b05-4e6f-8000-ba598961414d")
IMFSinkWriterEx, MFT_CATEGORY_VIDEO_PROCESSOR = _guid("588d72ab-5bc1-496a-8714-b70617141b25"), _guid("302ea3fc-aa5f-47f9-9f7a-c2188bb16302")
MF_XVP_DISABLE_FRC, MF_SINK_WRITER_DISABLE_THROTTLING = _guid("2c0afa19-7a97-4d5a-9ee8-16d4fc518d8c"), _guid("08b845d8-2b74-4afe-9d53-be16d2d5ae4f")

BT709 = {MF_MT_YUV_MATRIX: 1, MF_MT_VIDEO_PRIMARIES: 2, MF_MT_TRANSFER_FUNCTION: 5}  # gilt nur, wenn alle drei gesetzt sind
MIN_SIDE, MAX_SIDE, MAX_BLOCKS = 48, 8192, 36864  # Grenzen des Encoders: Kanten, groesstes Bild in Bloecken zu 16 x 16 (4096 x 2304)
CODING = {
    AVEncCommonRateControlMode: 3,  # feste Guete statt fester Bitrate
    AVEncCommonQuality: 60,  # 1 bis 100. Bei Text kleiner und schaerfer als frueher x264 mit crf 26, bei bewegtem Bild etwa gleich
    AVEncCommonQualityVsSpeed: 50,  # ueber 66 liefert Windows 11 (26200) mit CABAC einen Strom, den FFmpeg und damit Chromium nicht lesen kann
    AVEncH264CABACEnable: 1,
    AVEncMPVDefaultBPictureCount: 0,  # ohne B-Bilder: Videozeit == Aufnahmezeit, kein Versatz
    AVEncNumWorkerThreads: 4,  # sonst einer je Kern: mehr Last, und nach einem Absturz fehlt so viele Bilder mehr
}
MAX_BEHIND = 12  # so viele Bilder darf der Encoder hinterherhinken. Fuenf hat er immer in Arbeit, ein Bild in 4K braucht 32 MB
PTR, U32, I64 = ctypes.c_void_p, ctypes.c_uint32, ctypes.c_int64


class Missing(Exception):
    """Diesem Windows fehlt der H.264-Encoder: Windows N ohne Media Feature Pack oder ein Server ohne Media Foundation."""


class _Com:
    """Zeiger auf eine COM-Schnittstelle. Methoden ruft man ueber ihre Nummer in der Tabelle auf, Fehler kommen als OSError."""

    def __init__(self, create=None, *first):
        self.p = PTR()
        if create:
            create(*first, ctypes.byref(self.p))

    def _method(self, index, result, types):
        return ctypes.WINFUNCTYPE(result, PTR, *types)(ctypes.cast(self.p, ctypes.POINTER(ctypes.POINTER(PTR)))[0][index])

    def call(self, index, *args):
        """args: Zahlen als ctypes-Werte, alles andere als Zeiger"""
        types = [type(a) if isinstance(a, (U32, I64, ctypes.c_uint64)) else PTR for a in args]
        self._method(index, ctypes.HRESULT, types)(self.p, *(a.p if isinstance(a, _Com) else a for a in args))

    def get(self, index, *args):
        out = _Com()
        self.call(index, *args, ctypes.byref(out.p))
        return out

    def close(self):
        if self.p:
            self._method(2, ctypes.c_ulong, [])(self.p)
            self.p = PTR()

    def __enter__(self):
        return self

    def __exit__(self, *_):
        self.close()

    # IMFAttributes
    def fill(self, values):
        for key, v in values.items():
            if isinstance(v, int):
                self.call(21, key, U32(v))
            elif isinstance(v, tuple):
                self.call(22, key, ctypes.c_uint64(v[0] << 32 | v[1]))
            else:
                self.call(24, key, v)
        return self


def _load():
    """(mfplat, mfreadwrite), oder Missing. Auf Windows N fehlen die Bibliotheken ganz oder sind leere Huellen."""
    try:
        plat, rw, ole = ctypes.OleDLL("mfplat"), ctypes.OleDLL("mfreadwrite"), ctypes.OleDLL("ole32")
        ole.CoInitializeEx(None, 0)
        plat.MFStartup(0x00020070, 1)
        _Com(ole.CoCreateInstance, CMSH264EncoderMFT, None, 1, IMFTransform).close()
    except (OSError, AttributeError) as e:
        raise Missing(str(e)) from e
    return plat, rw


def available():
    try:
        _load()
        return True
    except Missing:
        return False


def fit(w, h):
    """Groesse, in der ein Bereich aufgenommen wird: dieselbe, solange der Encoder sie schafft, sonst im Verhaeltnis kleiner."""
    k = min(1.0, math.sqrt(MAX_BLOCKS * 256 / (w * h)), MAX_SIDE / w, MAX_SIDE / h)
    while True:
        a, b = max(2, int(w * k) // 2 * 2), max(2, int(h * k) // 2 * 2)
        if -(-a // 16) * -(-b // 16) <= MAX_BLOCKS:
            return a, b
        k *= 0.999


class VideoWriter:
    """H.264 mit variabler Bildrate: Jedes Bild behaelt genau die Zeit (ms), zu der es aufgenommen wurde."""

    def __init__(self, path, w, h, fps):
        self.waiting, self.count = None, 0
        self.plat, rw = _load()
        self.w, self.h, self.frame_ms = w, h, round(1000 / fps)
        size = self.out_w, self.out_h = max(w, MIN_SIDE), max(h, MIN_SIDE)  # schmale Bereiche bekommen rechts und unten schwarzen Rand
        picture = {MF_MT_MAJOR_TYPE: MFMediaType_Video, MF_MT_FRAME_SIZE: size, MF_MT_FRAME_RATE: (fps, 1), MF_MT_PIXEL_ASPECT_RATIO: (1, 1),
                   MF_MT_INTERLACE_MODE: 2}  # Vollbilder
        # Die eingebaute Bremse rechnet in Videozeit: Nach einer Pause von Minuten, etwa im Standby, gaebe sie nie wieder frei. Darum bremst _keep_pace
        with self._attributes({MF_TRANSCODE_CONTAINERTYPE: MFTranscodeContainerType_FMPEG4, MF_SINK_WRITER_DISABLE_THROTTLING: 1}) as options:
            self.writer = _Com(rw.MFCreateSinkWriterFromURL, ctypes.c_wchar_p(path), None, options.p)
        try:
            with _Com(self.plat.MFCreateMediaType) as out:
                # Die Bitrate ist Pflicht, zaehlt bei fester Guete aber nicht
                out.fill({**picture, MF_MT_SUBTYPE: MFVideoFormat_H264, MF_MT_MPEG2_PROFILE: 100, MF_MT_AVG_BITRATE: 4_000_000, MF_MT_VIDEO_NOMINAL_RANGE: 2, **BT709})
                self.writer.call(3, out, ctypes.byref(U32()))
            with _Com(self.plat.MFCreateMediaType) as rgb, self._attributes(CODING | {AVEncMPVGOPSize: fps * 2}) as coding:
                rgb.fill({**picture, MF_MT_SUBTYPE: MFVideoFormat_RGB32, MF_MT_DEFAULT_STRIDE: self.out_w * 4, MF_MT_VIDEO_NOMINAL_RANGE: 1})
                self.writer.call(4, U32(0), rgb, coding)
            self._set_up_converter()
            self.writer.call(5)
        except BaseException:
            self.writer.close()
            raise

    def _attributes(self, values):
        return _Com(lambda out: self.plat.MFCreateAttributes(out, len(values))).fill(values)

    def _set_up_converter(self):
        """Stellt den Farbumrechner ein, den Windows vor den Encoder setzt. Von sich aus macht er eine feste Bildrate daraus (er verdoppelt und
        verschluckt Bilder und rueckt ihre Zeiten zurecht) und waehlt die Farbmatrix nach der Bildgroesse statt nach dem, was in der Datei steht."""
        with self.writer.get(0, IMFSinkWriterEx) as ex:
            index = 0
            while True:
                kind = ctypes.create_string_buffer(16)
                try:
                    step = ex.get(14, U32(0), U32(index), kind)
                except OSError:  # keiner mehr da
                    return
                with step:
                    if kind.raw == MFT_CATEGORY_VIDEO_PROCESSOR:
                        with step.get(8) as options, step.get(18, U32(0)) as out:
                            options.fill({MF_XVP_DISABLE_FRC: 1})
                            step.call(16, U32(0), out.fill(BT709), U32(0))
                index += 1

    def write(self, bgra, ms):
        """bgra: w * h * 4 Bytes, oberste Zeile zuerst"""
        self._keep_pace()
        sample = _Com(self.plat.MFCreateSample)
        size, data = self.out_w * self.out_h * 4, PTR()
        with _Com(self.plat.MFCreateMemoryBuffer, U32(size)) as buffer:
            buffer.call(3, ctypes.byref(data), None, None)
            if (self.w, self.h) != (self.out_w, self.out_h):
                ctypes.memset(data, 0, size)
            self.plat.MFCopyImage(data, self.out_w * 4, bgra, self.w * 4, self.w * 4, self.h)
            buffer.call(4)
            buffer.call(6, U32(size))
            sample.call(42, buffer)
        sample.call(36, I64(ms * 10_000))
        self._pass_on(ms)
        self.waiting = sample, ms

    def _numbers(self):
        """MF_SINK_WRITER_STATISTICS: vorne die eigene Groesse in Bytes, an Stelle 6 die angenommenen und an Stelle 8 die geschriebenen Bilder"""
        numbers = (I64 * 14)(112)
        self.writer.call(13, U32(0), numbers)
        return numbers

    def _keep_pace(self):
        """Wartet, solange der Encoder nicht mitkommt, sonst fuellen die Bilder den Speicher. Dauert es Sekunden, geht es trotzdem weiter:
        Ist das Schreiben gescheitert, meldet es erst das naechste Bild."""
        for _ in range(600):
            numbers = self._numbers()
            if numbers[6] - numbers[8] < MAX_BEHIND:
                return
            time.sleep(0.005)

    def _pass_on(self, until):
        """Die Datei speichert zu jedem Bild, wie lange es steht. Das ist erst klar, wenn das naechste kommt, darum wartet immer eines."""
        if self.waiting:
            (sample, ms), self.waiting = self.waiting, None
            with sample:
                sample.call(38, I64((until - ms) * 10_000))
                self.writer.call(6, U32(0), sample)
            self.count += 1

    def close(self):
        """Schreibt den Rest und schliesst die Datei ab. Meldet einen Fehler, wenn nicht jedes Bild angekommen ist."""
        if not self.writer.p:
            return
        try:
            if self.waiting:
                self._pass_on(self.waiting[1] + self.frame_ms)
            if self.count:
                self.writer.call(11)
                done = self._numbers()[8]
                if done != self.count:
                    raise OSError(T("video_frames_missing", n=done, all=self.count))
        finally:
            self.writer.close()
