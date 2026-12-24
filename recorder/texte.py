"""Texte, die der Recorder selbst zeichnet oder in seine Dateien schreibt. Meldungen an Werkbank stehen dort (src/shared/i18n/*/recorder.json).
Neue Sprache: Tabelle kopieren und uebersetzen. Der Selbsttest (bridge.py --selbsttest) meldet, wenn etwas fehlt."""
import re

TEXTE = {
    "de": {
        "window": "Werkbank Aufnahme",
        "badge_window": "Werkbank Hinweis",
        "select_window": "Meeting Recorder – Bereichsauswahl",
        "hotkey": "Strg+Alt+{key}",
        "area": "Bereich {n}",

        "attention": "⚑ ATTENTION  {time}",
        "attention_over": "⚑ Attention beendet ({time})",
        "attention_needs_recording": "Attention nur während einer Aufnahme",
        "shot_needs_recording": "Screenshots nur während einer Aufnahme",
        "select_video": "Videobereich aufziehen",
        "select_shot": "Screenshot: Bereich aufziehen",
        "select_help": "Klick ohne Ziehen = ganzer Monitor   ·   Esc / Rechtsklick = Abbrechen",

        "editor_window": "Screenshot {id} – {time}",
        "tool_rect": "▭ Rechteck",
        "tool_arrow": "➜ Pfeil",
        "tool_pen": "✎ Stift",
        "tool_text": "T Text",
        "tool_number": "① Nummer",
        "undo": "↶ Rückgängig",
        "description": "Beschreibung:",
        "editor_help": "Bereich {width}×{height} @ {x},{y}   ·   Strg+S speichern   ·   Strg+Z rückgängig",
        "save": "Speichern",
        "discard": "Verwerfen",
        "discard_question": "Diesen Screenshot löschen?",
        "mark_title": "Text",
        "mark_question": "Text für die Markierung:",

        "file_clock": "Alle Zeitangaben t / *_offset_s sind Sekunden seit t0 (Aufnahmestart). Absolute Zeit = t0_epoch + t.",
        "file_coords": "Alle Koordinaten sind virtuelle Bildschirmkoordinaten in physischen Pixeln "
                       "(gleiches System fuer Eingaben, Videobereiche und Screenshots).",
        "file_attention": "Attention-Intervalle (per Hotkey markiert). start/end = Sekunden seit t0, end = null solange aktiv.",
        "file_shot": "t = Zeitpunkt des Hotkeys (Sekunden seit t0). Annotationskoordinaten sind Pixel im Bild; "
                     "Bildschirmposition = region.x + x, region.y + y.",
        "file_video_coords": "region = virtuelle Bildschirmkoordinaten in physischen Pixeln (wie input.jsonl). "
                             "Videopixel (px, py) = Bildschirm (region.x + px, region.y + py); "
                             "Bildschirmpunkt (sx, sy) = Videopixel (sx - region.x, sy - region.y).",
        "file_video_coords_scaled": "region = virtuelle Bildschirmkoordinaten in physischen Pixeln (wie input.jsonl). Der Bereich ist groesser, "
                                    "als der Encoder von Windows erlaubt, darum ist das Video um den Faktor scale = {scale} verkleinert: "
                                    "Videopixel (px, py) = Bildschirm (region.x + px / scale, region.y + py / scale); "
                                    "Bildschirmpunkt (sx, sy) = Videopixel ((sx - region.x) * scale, (sy - region.y) * scale).",
        "file_video_sync": "Videozeit v (s) entspricht Sitzungszeit t = start_offset_s + v.",
        "file_video_codec": "h264 (Media Foundation), variable Bildrate",
        "video_frames_missing": "Nur {n} von {all} Bildern sind in der Datei angekommen.",
        "file_audio_sync": "Sample i liegt bei t = start_offset_s + i / sample_rate (Sekunden seit t0). "
                           "sync_points = [t, i] Paare zur Drift-Korrektur bei langen Aufnahmen.",
        "file_input_clock": "t = Sekunden seit t0 (session.json)",
        "file_input_coords": "x/y = virtuelle Bildschirmkoordinaten in physischen Pixeln",
    },
    "en": {
        "window": "Werkbank Recording",
        "badge_window": "Werkbank Notice",
        "select_window": "Meeting Recorder – Select an area",
        "hotkey": "Ctrl+Alt+{key}",
        "area": "Area {n}",

        "attention": "⚑ ATTENTION  {time}",
        "attention_over": "⚑ Attention ended ({time})",
        "attention_needs_recording": "Attention only works while recording",
        "shot_needs_recording": "Screenshots only work while recording",
        "select_video": "Drag to select the video area",
        "select_shot": "Screenshot: drag to select an area",
        "select_help": "Click without dragging = whole monitor   ·   Esc / right-click = cancel",

        "editor_window": "Screenshot {id} – {time}",
        "tool_rect": "▭ Rectangle",
        "tool_arrow": "➜ Arrow",
        "tool_pen": "✎ Pen",
        "tool_text": "T Text",
        "tool_number": "① Number",
        "undo": "↶ Undo",
        "description": "Description:",
        "editor_help": "Area {width}×{height} @ {x},{y}   ·   Ctrl+S to save   ·   Ctrl+Z to undo",
        "save": "Save",
        "discard": "Discard",
        "discard_question": "Delete this screenshot?",
        "mark_title": "Text",
        "mark_question": "Text to put on the screenshot:",

        "file_clock": "All times t / *_offset_s are seconds since t0 (start of the recording). Absolute time = t0_epoch + t.",
        "file_coords": "All coordinates are virtual screen coordinates in physical pixels "
                       "(the same system for input, video areas and screenshots).",
        "file_attention": "Attention intervals (marked with the hotkey). start/end = seconds since t0, end = null while active.",
        "file_shot": "t = moment of the hotkey (seconds since t0). Annotation coordinates are pixels in the image; "
                     "screen position = region.x + x, region.y + y.",
        "file_video_coords": "region = virtual screen coordinates in physical pixels (as in input.jsonl). "
                             "Video pixel (px, py) = screen (region.x + px, region.y + py); "
                             "screen point (sx, sy) = video pixel (sx - region.x, sy - region.y).",
        "file_video_coords_scaled": "region = virtual screen coordinates in physical pixels (as in input.jsonl). The area is larger than the "
                                    "Windows encoder allows, so the video is scaled down by scale = {scale}: "
                                    "Video pixel (px, py) = screen (region.x + px / scale, region.y + py / scale); "
                                    "screen point (sx, sy) = video pixel ((sx - region.x) * scale, (sy - region.y) * scale).",
        "file_video_sync": "Video time v (s) equals session time t = start_offset_s + v.",
        "file_video_codec": "h264 (Media Foundation), variable frame rate",
        "video_frames_missing": "Only {n} of {all} pictures made it into the file.",
        "file_audio_sync": "Sample i is at t = start_offset_s + i / sample_rate (seconds since t0). "
                           "sync_points = [t, i] pairs for drift correction in long recordings.",
        "file_input_clock": "t = seconds since t0 (session.json)",
        "file_input_coords": "x/y = virtual screen coordinates in physical pixels",
    },
}
_lang = "de"


def set_lang(lang):
    """Gilt je Prozess: Kindprozesse bekommen die Sprache mitgegeben. Kennt nur Werkbank eine Sprache schon, ist es hier Englisch."""
    global _lang
    _lang = lang if lang in TEXTE else "en"


def get_lang():
    return _lang


def T(key, /, **values):  # der Schraegstrich, weil auch ein Platzhalter {key} heisst
    return TEXTE[_lang][key].format(**values)


def complete():
    """Hat jede Sprache dieselben Texte mit denselben Platzhaltern, und lassen sie sich alle einsetzen?"""
    shape = [{k: sorted(set(re.findall(r"\{(\w+)\}", v))) for k, v in t.items()} for t in TEXTE.values()]
    for k, names in shape[0].items():
        T(k, **{n: n for n in names})  # so, wie die Aufnahme sie holt: Bis 1.2.0 vertrug sich {key} nicht mit einem Parameter von T
    return all(s == shape[0] for s in shape)
