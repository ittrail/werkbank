# Das Fenster unter macOS und Linux

Seit Fassung 1.3.0 läuft die Desktop-App auf allen drei Systemen. Es ist **ein** Programm: gleiche Oberfläche, gleicher Kern, gleiche Daten. Unterschiede stehen nur dort, wo sich
das System anders verhält oder anders heißt. Am PC unter Windows ändert sich nichts.

## Entscheidungen
| Thema | Windows | macOS | Linux |
|---|---|---|---|
| Titelleiste | eigene, Fensterknöpfe rechts darüber (`titleBarOverlay`) | eigene, Ampel links darüber; im Vollbild rückt der Inhalt nach | wie Windows |
| Tasten | Strg | ⌘; Strg gehört dem Terminal | Strg |
| Menü | keines | Menüleiste mit allen Befehlen, Bearbeiten, Fenster | keines |
| Fenster schließen | fragt und beendet | Fenster geht zu, Agents arbeiten weiter; das Dock-Symbol holt es zurück. ⌘Q fragt und beendet | wie Windows |
| „Erst fertig arbeiten“ | Symbol neben der Uhr | bleibt im Dock | Symbol in der Leiste; wo es keine gibt, holt ein zweiter Start das Fenster zurück |
| Zahl am Symbol | Overlay in der Taskleiste | Zahl am Dock-Symbol | `setBadgeCount`, wo der Desktop das kann |
| Mit dem System starten | Anmeldeobjekt | Anmeldeobjekt | `~/.config/autostart/werkbank-app.desktop` |
| Links `werkbank:` | Argument beim Start | Ereignis `open-url` | `.desktop` mit `x-scheme-handler` |
| Geheimnisse | `safeStorage` (DPAPI) | `safeStorage` (Schlüsselbund) | `safeStorage` mit Schlüsselbund; ohne ihn eine Schlüsseldatei mit Rechten 0600 im Datenordner, nie Electrons fester Schlüssel |
| Vorschaubilder | System, auch PDF, Video, Office | System (Quick Look) | nur Bilder |
| Aufnahmen | ja | **noch nicht**: Der Eintrag fehlt; Aufnahmen von verbundenen PCs sind zu sehen | wie macOS |
| Paket | Setup je Benutzer | `.dmg` für Apple-Chips und Intel, Developer ID, von Apple beglaubigt | `.deb`, `.rpm`, AppImage für x64 und arm64 |

Daten liegen überall in `~/Werkbank`. Der Dienst ohne Fenster hat seinen eigenen Ordner, beide laufen nebeneinander.

## Regeln
- `src/shared/tasten.ts` ist die einzige Liste der Tasten. Der Hauptprozess erkennt daran (`shortcutFor`), Menü und Hinweise schreiben sie daraus hin (`accelerator`, `keysOf`). Kein Text nennt eine Taste selbst.
- Welches System es ist: im Hauptprozess `getSystem()`, in der Oberfläche `api.system()`, beim Start mit `setSystem` gesetzt. Kein `navigator.platform`, kein User-Agent.
- Heißt etwas je System anders, steht im Text statt der Zeichenkette `{ "win32": …, "darwin": …, "linux": … }`. Es gilt das System dessen, der liest. Geht es um den **anderen** PC, darf der Text sein eigenes nicht nennen.
- Der Sandkasten von Chromium bleibt an, auch in AppImage und Containern: Werkbank zeigt fremde Webseiten. Kein `--no-sandbox` in einem Paket.
- Unter Windows bleibt jedes Verhalten, wie es ist. `test/tasten.test.ts` hält die alte Regel daneben.

## Signieren am Mac
Zertifikat und Schlüssel liegen nur am Build-Mac und nie im Repo. electron-builder bekommt sie **nicht** (`CSC_LINK` schreibt das Passwort in die Ausgabe): `scripts/paket-mac.sh` baut ohne Signatur,
signiert mit `codesign` aus einem eigenen, danach gelöschten Schlüsselbund, wie im Dienst (`scripts/paket/signieren-mac.sh`), lässt beglaubigen und heftet die Beglaubigung an.
