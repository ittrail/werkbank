# Aufnahme ohne Python

Bauplan nach einer Technikprüfung am 25.12.2026 (Windows 11, Ryzen 9 7950X, RTX 3070, Electron 45.8.2, Chromium 156). **Electron reicht unter Windows für alles.** Dazu kommt nur `koffi`, das die App
schon mitbringt. Kein Python, kein Hilfsprogramm, keine neue Abhängigkeit. **Unter Linux mit X11 geht es seit dem 26.12.2026 auch**, gemessen im Ubuntu 24.04 (WSL) an einem gedachten Bildschirm (Xvfb). macOS ist gebaut, aber zu: Am Mac gelaufen ist noch nichts.
Der alte Recorder bleibt, bis der neue gleich gut ist.

**Stand 25.12.2026:** Paket 1 bis 8 sind gebaut (`src/aufnahme`, `src/main/aufnahme.ts`, `src/main/ueber.ts`, `src/main/bild.ts`, `src/main/zeitachse.ts`), geprüft mit `test/film.mjs --neu`, `test/bereiche.mjs`, `test/recorder.mjs --neu`,
`test/zeitachse.mjs`, `test/systemton.mjs` und `test/e2e.mjs --aufnahme`. Gewählt wird der Recorder in den Einstellungen unter „Aufnahme“ (`settings.recorder.neu`), nur unter Windows; unter Linux gibt es nur den neuen. **Ab Werk nimmt weiter der bisherige auf**, bis der Besitzer den neuen im Alltag probiert hat (Paket 9).
Offen: der neue Recorder mit echtem Mikrofon, gleichzeitiges Sprechen, Auswahl mit echter Maus, Fokus und Esc beim Tastenkürzel, Bildschirme mit **verschiedener** Skalierung (gerechnet und mit gleicher Skalierung 1,25 und 1,5 geprüft).

## 1. Gewählter Weg je System

| | Windows | macOS (ab 14.2) | Linux |
|---|---|---|---|
| Bild holen | GDI (`BitBlt`) über koffi, wie heute | `getDisplayMedia`, Ausschnitt im Speicher | X11 wie macOS; Wayland noch nicht |
| Bild kodieren | WebCodecs, H.264, Grafikkarte, sonst OpenH264 | WebCodecs (VideoToolbox) | WebCodecs, meist OpenH264 |
| Systemton | `getDisplayMedia` mit `restrictOwnAudio` | dasselbe über Core Audio Taps | noch nicht (Abschnitt 7) |
| Mikrofon, Echo, Rauschen | `getUserMedia` mit `echoCancellation: 'all'` | dasselbe | Mikrofon und Rauschen ja, Echo nein: `'all'` gibt es dort nicht |
| Bereich wählen, Rahmen | ein Fenster je Bildschirm | dasselbe, der Rahmen liegt ganz außerhalb | X11 wie macOS |
| Mauszeiger im Video | wählbar | immer | immer: Chromium übergeht `cursor: 'never'` |
| Bereich über zwei Bildschirme | ja | nein | nein |
| Tastenkürzel | `globalShortcut` | `globalShortcut` | X11 ja |
| Freigegeben | ja, wählbar | nein, nur mit `WERKBANK_RECORD=1` | X11 ja; unter Wayland sagt die Seite „Meetings“, dass es nicht geht |

## 2. Messwerte

### Bild holen
Eigenes Testfenster 420 x 260, das eine Uhr malt. Alter = Zeit in der fertigen Datei minus gemalte Uhr, in ms. Last in Prozent eines Kerns, zweimal gemessen, ohne das Testfenster.

| Weg | verlangt | geliefert | Alter Mitte / 95 % / max | Last |
|---|---|---|---|---|
| heute (Python, GDI) | 10 / 30 | 10 / 30 | 15 / 19 / 21 und 14 / 18 / 20 | 3 / 9 % |
| **neu (GDI in Electron)** | 10 / 30 | 10 / 30 | **15 bis 16 / 18 / 18 bis 21** | 0 bis 3 / 5 bis 10 % |
| Chromium | 10 | 2,4 bis 9,9 | 211 / 217 / 219 | 8 bis 11 % |
| Chromium | 30 | 14 bis 29 | 78 / 112 / 115 | 25 bis 37 % |

- Chromium liefert unter Windows immer den ganzen Schirm und ein bis zwei Takte alte Bilder, unter Last bis 1,3 s alt und mit Lücken über 600 ms. **Darum GDI.** Auf Mac und Linux gibt es nur den Weg über Chromium;
  dort zählt der Zeitstempel des Bildes, nicht seine Ankunft.
- Ein ganzer Schirm über GDI kostet je Bild 36 ms (3440 x 1440) oder 21 ms (1920 x 1080). Gerechnet gehen 30 Bilder/s damit bis 1920 x 1080, bei
  3440 x 1440 höchstens 27. Es ist derselbe Griff wie heute.
- **Last ohne Vorschau** (Seite „Aufnahme“ nicht offen), ein Bereich mit 10 Bildern/s: 0,8 bis 1,5 % eines Kerns im Recorder-Fenster, mit Vorschau 1,3 bis 1,9 %, mit 30 Bildern/s 3 bis 5 %. Über alle Prozesse gerechnet schwankt der Wert um
  mehr als 10 Punkte, weil das Testfenster selbst mal mehr, mal weniger braucht: `test/bereiche.mjs` nennt darum beide. Das Ziel von 0 bis 3 % ist damit erreicht, geändert wurde nichts.
- Drei Bereiche zugleich mit 30 Bildern/s, je Bereich ein Worker: je 151 Bilder in 5 s, längste Lücke 48 ms, zusammen rund 40 % eines Kerns ohne das Testfenster.
- **In einer Fernsitzung** (Remotedesktop, 26.12.2026) setzt Windows den Bildschirm nur rund 32-mal je Sekunde neu zusammen. Die Bilder sind dann je nach Lauf 39 oder 70 ms alt, und drei Bereiche mit 30 Bildern/s bekommen nur je 10.
  Das war vor und nach dem Umbau für Linux gleich (je sieben Läufe abwechselnd: je fünfmal 39 ms, zweimal 70); `test/bereiche.mjs` meldet dort darum `FEHLT`.
- Mauszeiger an und aus geht (GDI zeichnet ihn dazu). Der eigene Rahmen ist mit `setContentProtection` zu 0 % im Bild, ohne zu 100 %.

### Bild holen unter Linux (X11)
Ubuntu 24.04 im WSL, Xvfb, keine Grafikkarte: Kodiert wird mit OpenH264. Gleiches Testfenster, je 5 s, mit Vorschau, `test/bereiche.mjs`. Last im Recorder-Fenster, ohne das Testfenster.

| Schirm 1920 x 1200 | Abstand der Bilder | Alter jüngstes / Mitte / 95 % / max | Last |
|---|---|---|---|
| ein Bereich, 10 Bilder/s | 100,4 bis 100,6 ms | 19 bis 27 / 26 bis 36 / 29 bis 39 / 39 bis 42 ms | 3 bis 5 % |
| ein Bereich, 30 Bilder/s | 33,6 ms | 20 / 31 / 40 / 48 ms | 6 bis 7 % |
| drei Bereiche, 30 Bilder/s | 33,5 ms | 20 / 33 / 41 / 45 ms | 8 bis 13 % |
| ganzer Schirm, 10 Bilder/s | 100,5 ms | 18 bis 30 / 29 bis 34 / 37 bis 45 / 41 bis 45 ms | 17 bis 19 % |
| ganzer Schirm, 30 Bilder/s | 35,2 ms | 20 / 31 / 40 / 45 ms | 29 bis 35 % |

- Beim ganzen Schirm mit 30 Bildern/s fehlen gleich nach dem Start einige Bilder: eine Lücke von 234 ms, danach läuft es im Takt. Die Zeiten stimmen auch dort.
- **5120 x 2880 ist zu viel für die Software:** Kleine Bereiche gehen mit 10 Bildern/s genau (100,3 ms, Alter in der Mitte 44 ms), mit 30 kommen 25 bis 28. Der ganze Schirm schafft statt 10 nur 6 Bilder/s mit Lücken bis 1 s, bei 113 % Last;
  statt 30 rund 13, bei 179 %.
- **Nie ein Bild des Stroms auf eine Zeichenfläche malen:** Chromium hebt dann jedes ganz auf, bis 512 MB beisammen sind; das Recorder-Fenster kam nach 10 s auf über 900 MB. Vorschau und schmale Bereiche holen ihren Ausschnitt darum mit `copyTo`.
- **Dauerlauf** mit ganzem Schirm, einem Bereich, Vorschau und Mikrofon-Attrappe: 20 Minuten mit 12.036 Bildern, Bild und Ton gleich lang (auf 0,05 s), Speicher ab der ersten Minute gleich. Seit dem Zuschnitt mit `copyTo` 435 bis 460 MB statt 910 bis 940.
  Läuft auf dem Rechner viel daneben, fehlt je Minute ein bis zwei Mal ein einzelnes Bild (Lücke rund 200 ms), die Zeiten stimmen weiter.
- Ein Strom ist nach 8 bis 23 ms offen, sein erstes Bild kommt nach 41 bis 98 ms. Zwei Ströme desselben Schirms teilen sich ein Gerät und behalten die alte Bildrate: Bei einem Wechsel darum erst schließen, dann öffnen.
- X11 liefert auch Bilder, wenn sich nichts ändert. Trotzdem blieb in einem von 13 Läufen ein Strom nach dem ersten Bild stehen. Darum wiederholt der Schreiber nach gut einer Sekunde das letzte Bild, und nach zwei Sekunden ohne Bild wird der Strom
  unter Linux neu geöffnet (`strom.ts`, `quiet`). Seither zehn volle Läufe ohne Stillstand; ob das Neuöffnen am echten Strom hilft, ist nur mit erfundenen Bildern geprüft.
- Der Ausschnitt beginnt links und oben auf einem geraden Punkt (die Farben liegen in I420 zu zweit). `onOne` erweitert darum nach außen und begrenzt auf einen Schirm.
- **Standbild** (`desktopCapturer`): 57 bis 154 ms, dazu 7 bis 16 ms fürs Kopieren, Farben genau, ohne Mauszeiger.
- `setContentProtection` wirkt unter X11 nicht: Der Rahmen ist im Bild wie ohne.

### Kodieren
Rollender Text, 10 Bilder/s, 4 s. Güte als PSNR, höher ist besser. H.264 steckt in Electron: Media Foundation (hier NVENC) und OpenH264 (BSD). x264 ist nicht dabei, also nichts mit GPL. Die Patentfrage ist nicht geprüft.

| Größe | heute | neu, Grafikkarte, feste Güte 24 | neu, nur Software |
|---|---|---|---|
| 1280 x 720 | 38 dB, 4,3 MB, 37 % | 39 bis 40 dB, 1,7 MB, 11 bis 13 % | nicht gemessen |
| 1920 x 1080 | 38 dB, 10,8 MB, 74 bis 84 % | 39 bis 40 dB, 6,9 MB, 18 % | 37 bis 38,5 dB, 1,7 MB, 42 bis 44 % |
| 3440 x 1440 | 38 dB, 26,9 MB, 215 % | 38,5 bis 39,6 dB, 18,4 MB, 26 % | nicht gemessen |

- Feste Güte (`bitrateMode: 'quantizer'`), nie feste Bitrate: Mit 8 Mbit/s fiel 3440 x 1440 auf 19 dB. In Software unbedingt `contentHint: 'text'`, sonst 24 dB.
- Grenze ist 4096 x 2304. Größeres wird verkleinert, wie heute. Breite und Höhe müssen gerade sein. Sehr kleine Bereiche lehnt die Karte ab, dann übernimmt die Software.
- **MediaRecorder scheidet aus:** 48 von 120 Zeiten falsch, Bilder verschluckt.

### Zeit, Absturz, volle Platte
- Messlatte aus `test/film.mjs`: **0 falsche Zeiten** in allen Fällen (schwankend, 15 Minuten Pause, ein Bild, schmal, hoch, 3840 x 2160), mit Karte und mit Software, Länge genau.
- Prozess nach 6,0 s beendet: 6,0 s lesbar. Eine Datei über 120 Minuten öffnet unfertig in 66 ms, fertig in 46 ms; das Fertigstellen dauert 88 ms. PyAV (also ffmpeg) liest fertige wie abgebrochene.
- Einzige Falle: Endet die Datei mitten in einem `moof`, öffnet Chromium sie nicht. Darum nach einem Schreibfehler auf das letzte ganze Stück kürzen, und beim nächsten Start jede unfertige Datei ebenso.
  Die volle Platte ist damit nur nachgestellt (abgeschnittene Dateien).

### Ton
- `audio: 'loopback'` allein scheitert auf diesem PC: Der Kopfhörer meldet acht Kanäle, Chromium verlangt zwei. **Mit `restrictOwnAudio` geht es immer**, weil Windows dann je Prozess mischt. Der Preis: Der Ton der
  Werkbank selbst fehlt, auch der ihres Browsers, und ein einzelnes Ausgabegerät lässt sich nicht wählen.
- Testton aus einem anderen Prozess: 3 von 3 gefunden, 47 ms nach dem erwarteten Zeitpunkt. Startet ein anderes Programm seinen Ton, gibt es Lücken von 40 bis 56 ms: Der Schreiber füllt nach Zeitstempel auf.
  Auch bei Stille kommen Blöcke, der heutige stille Abspieler entfällt.
- Versatz über 10 Minuten: gerechnet 0,0 ms (Samples gegen Zeitstempel, zweimal 45 s, 0,0 ppm). Bild und Ton nutzen dieselbe Uhr von Windows. Ein echtes Mikrofon kann abweichen; auch das gleicht das Auffüllen
  nach Zeitstempel aus. Gemessen ist hier nur die Attrappe.
- **Gebauter Weg** (`test/systemton.mjs`, drei Töne aus einem anderen Prozess): in fünf von sechs Läufen alle drei gefunden, 13 ms zu früh bis 25 ms zu spät. Im sechsten kamen neun statt drei an, vermutlich ein fremder Ton; geklärt ist das nicht.
  Das Bild, das `getDisplayMedia` verlangt, ist das der eigenen leeren Seite: Für den Ton wird kein Bildschirm geöffnet.
- **Echo, Rechnung:** Das Filter von Chromium ist so gut wie das heutige: von −20 auf −71 dB, beim Durcheinanderreden −16 dB. Damit auch fremder Ton als Vergleich dient, gibt es `echoCancellation: 'all'`; Chromium öffnet dafür den Systemton.
- **Echo, Versuch mit echtem Mikrofon** (25.12.2026, 20 s, Webcam-Mikrofon, Boxen an der Soundkarte, Ton aus einem anderen Prozess, Standardausgabe war das Headset, Rauschdämpfung und Pegelregelung aus):
  - `'all'` wirkt, auch wenn der Ton nicht aus dem Standardgerät kommt: je 100 ms im Median 24 dB leiser (10 % der Stücke nur 3 dB, 10 % über 39 dB), über die Energie im Sprachband rund 11 dB, je 2 s 9 bis 28 dB. Einzelne laute Stöße kommen durch.
  - `true` wirkt gegen fremde Programme gar nicht, wie erwartet.
  - Boxen und Mikrofon liefen über 13 s nicht auseinander.
  - Ein festes lineares Filter nach dem Ende brächte hier 0,3 dB (Gegenprobe mit künstlichem Echo 15 dB): Die Webcam verändert den Ton vermutlich selbst. Der Ersatzweg „AEC3 nach dem Ende“ entfällt damit vorerst.
  - Nicht geprüft: gleichzeitiges Sprechen, andere Mikrofone, eingeschaltete Rauschdämpfung.

| Format | Größe je Minute (Testton) | Befund |
|---|---|---|
| **Opus in `.m4a`** (32 kbit/s mono, System 96 stereo) | 0,27 / 0,76 MB | vom selben Schreiber wie das Video, spielt in Chromium, ffmpeg liest es |
| Opus in `.ogg` | 0,15 MB | übersteht jeden Schnitt, aber Safari zeigt seit 18.5 falsche Zeiten ([WebKit 293310](https://bugs.webkit.org/show_bug.cgi?id=293310), offen) |
| AAC | | nur stereo, 10 ms Versatz am Anfang, unter Linux ungewiss |
| MP3 | | kein Kodierer in Chromium |

ElevenLabs nennt [m4a, mp4, ogg und opus](https://elevenlabs.io/docs/overview/capabilities/speech-to-text) als Eingabe. Opus **in** m4a ist dort noch nicht hochgeladen, ebenso wenig auf dem iPhone abgespielt.

### Bereich, Rahmen, Tasten
- Ein nie gezeigtes Fenster je Bildschirm liegt auf allen vier Schirmen genau richtig, auch bei negativen Koordinaten; Aufbau 13 bis 65 ms. Mit vorgetäuschter Skalierung 1,5 stimmt es auf einen Bildpunkt. Bildschirme mit
  **verschiedener** Skalierung gibt es hier nicht, das bleibt zu prüfen.
- `globalShortcut.register` gibt `false`, wenn ein anderes Programm die Tasten hat. Das meldet `hotkeysBusy`, wie heute.

## 3. Aufbau

| Prozess | Aufgabe |
|---|---|
| Hauptprozess, `src/main/aufnahme.ts` | Befehle, Zustand, Tastenkürzel, Auswahl- und Rahmenfenster, `session.json`, Zeitachse, Reparatur |
| Recorder-Fenster, versteckt, eigener Prozess | Ton, Pegel, Vorschau; ein Worker je Bereich greift, kodiert und schreibt mit `fs` |
| Auswahlfenster, eines je Bildschirm, erst beim Auswählen erzeugt (0,2 bis 0,5 s für vier) | zeigt das eingefrorene Bild, liefert ein Rechteck. Klick = ganzer Bildschirm, Esc oder rechte Taste = abbrechen, wie heute |
| Bearbeiten eines Screenshots | normales Fenster mit Canvas, dieselben Werkzeuge wie heute |

Regeln:
- Das Recorder-Fenster hat Node-Zugriff und lädt darum **nur die eigene Datei**: eigene Partition, keine Navigation, keine neuen Fenster. Mikrofon und Systemton erlaubt der Hauptprozess nur diesem einen Fenster; Webseiten und die übrigen Fenster der Aufnahme bleiben gesperrt.
- Eine Prüfung hört nie hin: Mit `WERKBANK_TEST` gibt es Ton nur, wenn die App mit der Attrappe von Chromium läuft.
- Es gibt eine Uhr: `process.hrtime`. Die Zeitstempel im Ton laufen unter Windows schon darauf; täten sie es nicht, zählt die Ankunft des ersten Blocks. `t` ist überall Sekunden seit Beginn.
- **Eine Tonspur reißt nicht ab** (`tonzeit.ts`): Sample i liegt immer bei Beginn + i / 48000. Ab 40 ms Abstand wird mit Stille gefüllt oder doppelter Ton verworfen, darunter gleicht ein Sample je Block eine falsch gehende Uhr aus.
  Fällt ein Gerät aus, läuft die Spur still weiter, bis dasselbe oder das Standardmikrofon da ist; die Seite meldet beides.
- Alle zwei Sekunden ein Schlüsselbild, jede Sekunde ein Stück auf die Platte. Am Ende wird aus dem Stückwerk eine gewöhnliche MP4, ohne sie umzukopieren.
- `session.json` entsteht beim Start und wird bei jeder Änderung ersetzt. Stirbt das Recorder-Fenster, schließt der Hauptprozess die Sitzung ab; stirbt die App, holt es der nächste Start nach.
- Farben aus `decoderConfig.colorSpace` in die Datei schreiben, nicht fest BT.709: sonst sind sie sichtbar falsch.
- Unter Windows liegt der Rahmen außerhalb des Bereichs und ist zusätzlich geschützt. Er ist ein Fenster ohne Seite, die Balken sind seine Form (`setShape`): kein eigener Prozess, dazwischen liegt nichts. Beim ganzen Bildschirm liegt er innen.
- Eigene Fenster legt `SetWindowPos` auf echte Bildpunkte. Mit `resizable: false` hält Electron ihre Größe auf ganzen skalierten Punkten fest, dann liegen sie bei 125 und 150 % daneben.
- Der Merker `cache/aufnahme.json` nennt den Ordner einer laufenden Aufnahme. Liegt er beim Start noch da, schließt Werkbank sie ab.
- In einer Fernsitzung bleibt der Schutz aus, wie heute.

Außerhalb von Windows (`src/main/schirm.ts`, `src/aufnahme/strom.ts`, `flaeche.ts`):
- `win32.ts` wird dort nie geladen. Bildschirme, Fensterlage und Mauszeiger kommen von Electrons `screen` und werden in echte Bildpunkte gerechnet.
- **Ein Strom je Bildschirm.** Bereiche und Vorschau teilen ihn sich, die höchste verlangte Bildrate gilt; jeder Worker bekommt nur seinen Ausschnitt. Ohne Bereich ist kein Strom offen.
- Nichts Eigenes darf ins Bild: Der Rahmen liegt außerhalb, und Teile, die in einen anderen Bereich ragten, fallen weg. Der Hinweis „wichtig“ sucht sich einen freien Platz; ist alles belegt, bleibt er weg. Rahmen und Hinweis verschwinden für ein
  Standbild, 120 ms vorher.
- **Solange die Auswahl offen ist, steht der Film:** Er zeigt das letzte Bild davor, der Ton läuft weiter.
- Unter X11 liegen Auswahl, Rahmen und Hinweis außerhalb der Fensterverwaltung (`focusable: false`): Nur so sitzen sie genau und verschwinden ohne Ausblenden. Esc ist dafür ein Tastenkürzel, solange die Auswahl offen ist.

## 4. Dateien

Ordner, Dateinamen, `session.json` (`format_version` 1), `videos/`, `screenshots/`, `attention.json` und `PROTOKOLL.md` bleiben. Neu:
- Ton (Opus) heißt `<Zeit>_mic.m4a` und `<Zeit>_system.m4a`. `readMeeting` und die Regeln fürs Transkript nehmen `mp3`, `wav`, `m4a` und `ogg`; alte Aufnahmen bleiben lesbar.
- `input.jsonl` fällt weg, ebenso die Einstellung dazu.
- `timeline.jsonl`: eine Zeile je Ereignis, nur angehängt, darum nach einem Absturz lesbar. `PROTOKOLL.md` nimmt sie in seine Zeitachse auf.

```jsonl
{"t":12.41,"kind":"click","url":"http://localhost:5173/kasse","selector":"form.kasse > button.primary","role":"button","text":"Bezahlen","rect":[812,540,140,36],"image":"timeline/0001.png"}
{"t":12.58,"kind":"console","level":"error","url":"http://localhost:5173/kasse","text":"TypeError: preis is undefined","source":"/kasse.ts:41"}
{"t":14.10,"kind":"speech","track":"mic","end":17.92,"text":"Hier passiert beim Bezahlen nichts."}
{"t":18.30,"kind":"important","end":25.00}
{"t":21.07,"kind":"screenshot","file":"screenshots/shot_001.png"}
```

- `click` und `console` kommen aus dem eingebauten Browser, nur während der Aufnahme: ein Preload in der abgeschotteten Welt der Seite meldet den Klick, `capturePage` macht das Bild mit einem Rahmen ums Element, die Konsole meldet Electron selbst.
- **Nie dabei:** Werte von Feldern, alles aus Passwortfeldern, der Teil einer Adresse nach `?` und `#`. Getipptes wird auch aus Beschriftungen und Fehlertexten gestrichen (als `…`), im Bild sind Felder grau verdeckt.
- **Was trotzdem durchkommen kann:** was die Seite selbst außerhalb von Feldern zeigt, Teile von Getipptem (nur der Vorname aus „Vorname Nachname“) und, nach einem Seitenwechsel, was vorher getippt wurde.
- **Was fehlt:** Klicks in eingebetteten Seiten (iframes; ihre Fehler sind da), das Bild bei Zoom mit zwei Fingern, bewegten Feldern oder mehr als 500 Feldern. Ein gelöschter Screenshot bleibt als Zeile stehen.
- **Die Seite gilt als feindlich:** höchstens 10 Ereignisse je Sekunde (30 auf einmal), 5000 Zeilen, 600 Bilder; jedes Feld wird gekürzt und geprüft (`ereignis.ts`). Antwortet sie nicht binnen einer Sekunde, steht der Fehler ohne Text da. `PROTOKOLL.md` nimmt höchstens 400 Zeilen auf.
- `speech` entsteht erst beim Transkribieren und wird dann eingeordnet.
- **Handys** schreiben denselben Ordner: H.264 in MP4, Ton als m4a (dort AAC), `timeline.jsonl` mit denselben Feldern. Android kann [Opus selbst nicht in MP4 schreiben](https://developer.android.com/media/platform/supported-formats), AAC schon. Eigener Plan, wenn es so weit ist.

## 5. Schnittstelle

Beide Recorder verstehen dieselben Befehle: `recorderOpen/Close/Start/Cmd/RemoveRegion/EditShot`, Ereignis `preview`. Hauptprozess und Recorder-Fenster reden nach `src/aufnahme/botschaft.ts`. Beim neuen gilt:

- `RecorderState.neu` sagt der Seite „Aufnahme“, was sie weglässt: Ausgabegerät, Format und Tastenprotokoll. `loopbacks`, `defaultLoopback` und `inputs` bleiben leer.
- `RecorderOptions`: `loopback` und `mic` sind mit `-` abgewählt; ein anderes `loopback` heißt „alles“, `mic` ist der Name des Geräts wie beim bisherigen (leer = Standardgerät). `timeline: false` schaltet Klicks und Fehler ab. `format` und `inputLog` gelten nicht.
- Gewechselt wird nie während einer Aufnahme. Der andere Recorder muss erst ganz zu sein, denn er hält noch die Tastenkürzel.

## 6. Arbeitspakete

Größe in Zeilen samt Prüfung; der alte Recorder hat rund 2.900 in Python.

Fertig: 1 bis 8, dazu 11 für X11 ohne den Ton der Gegenseite. 10 ist gebaut, aber nicht geprüft.

| | Paket | Zeilen | fertig, wenn |
|---|---|---|---|
| 1 | MP4-Schreiber für Bild und Ton, Kürzen nach Abbruch (`probe/recorder/mp4.js` ist die Vorlage) | 400 | `test/film.mjs` grün, jede Schnittstelle lesbar, auch in m4a |
| 2 | Recorder-Fenster, GDI, H.264, mehrere Bereiche, Vorschau | 450 | Alter und Last wie oben, drei Bereiche zugleich |
| 3 | Ton: System, Mikrofon, Echo, Auffüllen, Pegel | 350 | Versatz unter 50 ms, Gerät wechseln ohne Abbruch |
| 4 | Sitzung: Start, Ende, Umbenennen, Reparatur | 350 | `test/recorder.mjs` grün, alte Fassung liest neue Ordner |
| 5 | Auswahl, Rahmen, Hinweis „wichtig“, Tastenkürzel | 350 | auch bei verschiedener Skalierung |
| 6 | Screenshot bearbeiten | 400 | alle heutigen Werkzeuge |
| 7 | Zeitachse: Klick, Element, Konsole, Protokoll | 350 | Beispiel oben entsteht aus einer Testseite, Passwortfeld fehlt |
| 8 | Seite „Aufnahme“, Einstellungen, Texte | 200 | Schalter alt/neu |
| 9 | Vergleich alt gegen neu, dann Python und `build/recorder` entfernen | 100 | eine Woche ohne Fehler im Alltag |
| 10 | macOS | 250 | `probe/recorder/mac-recorder.sh` ohne `FEHLT`, dann die Handprobe, die es am Ende nennt; danach `recording()` in `src/shared/env.ts` öffnen |
| 11 | Linux: X11, danach Ton der Gegenseite, danach Wayland | 300 | X11: `test/recorder.mjs --neu`, `bereiche.mjs`, `zeitachse.mjs` und `recorder-x11.mjs` grün |

Reihenfolge 1, 2, 3, 4; dann 5, 6, 7 und 8 nebeneinander; 9 zuletzt.

## 7. macOS und Linux: Quellen und was offen ist

**macOS**
- Systemton geht mit Electron allein über Core Audio Taps, die `Info.plist` braucht `NSAudioCaptureUsageDescription`. Fehlt der Eintrag oder die Erlaubnis, ist die Spur **ohne Fehlermeldung** gleich zu Ende: Das muss die Werkbank erkennen und sagen
  ([Electron](https://www.electronjs.org/docs/latest/api/desktop-capturer), [Änderung in 45](https://releases.electronjs.org/pr/53646)). Die Erlaubnis gehört dem, der startet, im Versuch also dem Terminal.
- Die Bildschirmaufnahme fragt macOS [etwa monatlich](https://tidbits.com/2024/08/19/apple-reduces-excessive-sequoia-permission-requests-shifts-to-monthly) neu ab. Mit der Auswahl des Systems (`useSystemPicker`) entfällt das, dafür wählt man jedes Mal dort.
- `setContentProtection` hilft gegen ScreenCaptureKit nicht verlässlich ([Electron](https://www.electronjs.org/docs/latest/api/browser-window), [Apple](https://developer.apple.com/forums/thread/792152)): Rahmen ganz außerhalb zeichnen.
- **Prüfen:** `node test/fremd.mjs <Ordner>` am PC, den Ordner auf den Mac, dort `bash probe/recorder/mac-recorder.sh`. Es nimmt nur ein eigenes Testfenster und für zweimal 5 s den Hauptbildschirm auf, ohne Mikrofon. Am Mac gelaufen ist es noch nicht.
- Offen dort: alles am echten Gerät, vor allem ob die Auswahl über Menüleiste und Dock liegt, der Rahmen aus vier einzelnen Fenstern, der Ton der Gegenseite und `NSAudioCaptureUsageDescription` im Paket.
- Ein eigenes Hilfsprogramm braucht es erst, wenn Alter oder Bildrate schlecht sind. Dann klein, in Swift, mit ScreenCaptureKit.

**Linux**
- **Prüfen:** derselbe Ordner aus `test/fremd.mjs`, unter `xvfb-run`. `test/recorder-x11.mjs` startet die ganze App in einem eigenen Heimverzeichnis und bedient sie mit echter Maus und echten Tasten (braucht `openbox` und `xdotool`).
  Ohne Ton vom Rechner: `PULSE_SERVER` auf eine Adresse setzen, die es nicht gibt, sonst reicht das WSL das echte Mikrofon durch.
- Offen unter X11: ein echter Rechner mit Grafikkarte und Compositor, mehrere Bildschirme und verschiedene Skalierung (gerechnet in `test/strom.test.ts`, mit 150 % auf einem Schirm geprüft), ein echtes Mikrofon.
- Eigenheiten unter X11: Wird der einzige Bildschirm ganz aufgenommen, ist kein Platz für den Hinweis „wichtig“ und kein Rahmen zu sehen. Hält ein anderes Programm gerade Maus oder Tastatur fest, etwa mit einem offenen Menü, kommt das Tastenkürzel nicht an.
- Wayland: Das Portal liefert [eine einzige Quelle](https://www.electronjs.org/docs/latest/api/desktop-capturer), Fenster lassen sich [nicht selbst platzieren](https://www.electronjs.org/docs/latest/api/browser-window). Darum weder eigene Auswahl noch Rahmen, und darum nimmt Werkbank dort noch nicht auf. Tastenkürzel gehen über das [Portal](https://www.electronjs.org/docs/latest/api/global-shortcut) und brauchen eine gültige `.desktop`-Kennung.
- Systemton: In Chromium ist er für PulseAudio ab Werk aus (`PulseaudioLoopbackForScreenShare`); dass er in Electron geht, ist nirgends belegt. Ersatz ohne eigenes Programm: `parec -d <Ausgabe>.monitor` oder
  [`pw-record`](https://docs.pipewire.org/page_man_pw-cat_1.html) mit `stream.capture.sink=true` liefern PCM über die Standardausgabe. **Nicht gebaut:** Prüfen ließe es sich nur mit einem Tondienst, und im Ubuntu hier ist keiner. Die Seite „Aufnahme“ sagt, dass nur die eigene Stimme aufgenommen wird.

**Probe für den Mac:** `bash probe/recorder/mac-probe.sh` im Repo nach `npm ci`. Unter zwei Minuten, nur Text, keine Aufnahme auf der Platte. Auf dem Mac ist sie noch nicht gelaufen; ihr Inhalt lief unter Windows.

## 8. Risiken

| Risiko | Umgang |
|---|---|
| `echoCancellation: 'all'` wirkt nicht genug | geprüft, wirkt (Abschnitt 2); einzelne laute Stöße bleiben. Im Alltag darauf achten, auch wenn beide zugleich reden |
| Grafiktreiber liefert Fehler oder umsortierte Bilder | Probebild beim Start; bei Fehlern mitten in der Aufnahme Software in einer neuen Datei |
| Chromium ändert `restrictOwnAudio` oder WebCodecs | kleine Prüfung bei jedem Wechsel von Electron |
| geschützte Inhalte und manche Vollbildspiele sind über GDI schwarz | wie heute; Chromium als zweiter Weg |
| Sperrbildschirm, Ruhezustand, Gerätewechsel | Zeitstempel zählen weiter, Lücken werden gefüllt; nachgestellt in `tonzeit.test.ts` und `recorder.mjs --neu`, mit echtem Gerät noch nicht |

## 9. Zu entscheiden

Entschieden am 25.12.2026: Ton als Opus in `.m4a`, Echo ab Werk mit `'all'` entfernen (abschaltbar wie heute), Aufnahme am Handy erst in der übernächsten Version.

1. **Opus in `.m4a` bei ElevenLabs und auf dem iPhone:** Eine kurze Datei hochladen und abspielen steht noch aus.
2. **Wann wird der neue Recorder der übliche?** Nach dem Alltag des Besitzers (Paket 9).
3. **Mac: monatliche Frage oder jedes Mal die Auswahl des Systems?** Erst nach der Probe.
