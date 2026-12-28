# Werkbank

Ein Programm für Windows, macOS und Linux für alle, die mit vielen Sitzungen von [Claude Code](https://code.claude.com) zugleich arbeiten.
Es hält deine Projekte an einem Platz, mit Sitzungen, Terminals, Dateien, laufenden Web-Apps und Aufnahmen, und zeigt,
welche Sitzung auf dich wartet. Was gerade nichts tut, lässt sich parken: Der Prozess endet, der Verlauf bleibt lesbar,
und deine nächste Nachricht weckt die Sitzung wieder auf. Dazu siehst du, wie viel von deinem Claude-Abo verbraucht ist und
wofür.

Auf Wunsch verbinden sich mehrere Rechner miteinander, von Gerät zu Gerät verschlüsselt. Dann bedienst du auch die
Sitzungen auf einem anderen PC, auf einem Server ohne Bildschirm oder vom Handy aus.

Das ist ein unabhängiges Projekt. Es gehört nicht zu Anthropic und wird von Anthropic nicht unterstützt. Claude und
Claude Code sind Produkte von Anthropic, und du brauchst dafür deinen eigenen Zugang.

**Website:** <https://werkbank.ittrail.at> · **English:** [README.md](README.md) · [Sicherheit](SECURITY.md) ·
[Mitarbeiten](CONTRIBUTING.md) · [Änderungen](CHANGELOG.md)

## So sieht es aus

<p>
  <a href="docs/bilder/board-de.webp"><img src="docs/bilder/board-de.webp" alt="Die Tafel: links ein gelbes Schild mit zwei Sitzungen, die dich brauchen, und die Liste der Projekte, rechts alle Projekte als Marken und die Sitzungen, die gerade arbeiten" width="49%"></a>
  <a href="docs/bilder/side-by-side-de.webp"><img src="docs/bilder/side-by-side-de.webp" alt="Zwei Sitzungen nebeneinander: links das Terminal einer arbeitenden, rechts der Verlauf einer geparkten mit dem Feld zum Aufwecken" width="49%"></a>
</p>
<p>
  <a href="docs/bilder/usage-de.webp"><img src="docs/bilder/usage-de.webp" alt="Die Seite Verbrauch: die Limits zweier Claude-Konten, darunter die Tokens der letzten sieben Tage als Balken und nach Projekten aufgeteilt" width="49%"></a>
  <a href="docs/bilder/schedules-de.webp"><img src="docs/bilder/schedules-de.webp" alt="Die Zeitpläne eines Projekts: ein Auftrag, der von Montag bis Freitag um 06:30 startet" width="49%"></a>
</p>
<p>
  <a href="docs/bilder/connections-de.webp"><img src="docs/bilder/connections-de.webp" alt="Die Seite Verbindungen: drei gekoppelte Rechner, je mit dem, was sie hier sehen dürfen und was du dort siehst" width="49%"></a>
  <a href="docs/bilder/recording-de.webp"><img src="docs/bilder/recording-de.webp" alt="Eine aufgenommene Besprechung: Abspielen mit wichtigen Stellen, Screenshots und Mitschrift" width="49%"></a>
</p>

Alle Projekte, Namen und Texte auf den Bildern sind erfunden. Das Programm gibt es auf Deutsch und Englisch.

## Vorweg: ob Claude nachfragt

Claude Code fragt, bevor es Befehle ausführt oder Dateien ändert. Jede Frage steht dann auf dem gelben Schild, und du kannst
sie auch von einem anderen Rechner oder vom Handy aus beantworten.

Soll Claude ohne Rückfrage arbeiten, trag in den Einstellungen unter „Startoptionen für Claude“
`--dangerously-skip-permissions` ein. Claude führt dann Befehle aus und ändert Dateien mit allen Rechten deines Kontos. **Bis
Version 1.2.1 war das die Voreinstellung.** Aktualisierst du von dort, bleiben deine Startoptionen, wie sie sind.

## Installieren

Du brauchst Claude Code, installiert und angemeldet. Die Dateien gibt es bei jedem
[Release](https://github.com/ittrail/werkbank/releases).

| System | Datei | So geht es |
|---|---|---|
| Windows 10 und 11, x64 | `Werkbank-Setup-<Version>.exe` | Starten. Sie richtet Werkbank nur für dein Windows-Konto ein und braucht keine Administratorrechte |
| macOS ab 13 | `Werkbank-<Version>-arm64.dmg` für Apple-Chips, `-x64.dmg` für Intel | Öffnen und Werkbank auf „Programme“ ziehen |
| Debian 12, Ubuntu ab 22.04, x64 und arm64 | `werkbank_<Version>_<amd64\|arm64>.deb` | `sudo apt install ./werkbank_<Version>_amd64.deb` |
| Fedora und andere Systeme mit RPM | `werkbank-<Version>.<x86_64\|aarch64>.rpm` | `sudo dnf install ./werkbank-<Version>.x86_64.rpm` |
| Anderes Linux mit glibc ab 2.28 | `Werkbank-<Version>-<x86_64\|arm64>.AppImage` | Ausführbar machen und starten. Unter Ubuntu ab 24.04 nimm das `.deb`: Dort sperrt das System den Sandkasten von AppImages |

Die Programme für Windows und macOS sind von der IT-Trail GmbH signiert, die für macOS außerdem von Apple beglaubigt. Die Pakete
für Linux sind nicht signiert, vergleich sie darum mit den Prüfsummen beim Release.

**Die Fassungen für macOS und Linux sind neu.** Die für Intel-Chips haben wir nur auf einem Mac mit Apple-Chip geprüft,
über Rosetta, noch nicht auf einem echten Intel-Mac. Unter Linux haben wir Werkbank mit Fenster in Ubuntu 24.04
unter Windows (WSL) geprüft, noch nicht auf einem echten Desktop wie GNOME oder KDE. Geht dort etwas nicht, [sag es uns](https://github.com/ittrail/werkbank/issues) bitte.
Besprechungen aufnehmen geht unter Windows. Unter Linux geht es nur mit X11 und ohne den Ton der Gegenseite, am Mac noch nicht.

Für einen Rechner ohne Bildschirm nimm den [Dienst ohne Fenster](https://github.com/ittrail/werkbank-headless).

## Was wo ist

| Bereich | Inhalt |
|---|---|
| Braucht dich | Sitzungen, die auf Antwort oder Freigabe warten oder fertig und noch nicht angesehen sind |
| Agents | Alle Claude-Sitzungen des Projekts, auch die in anderen Terminals, mit Zeichen und Namen des Terminal-Tabs |
| Assets | Was du eingefügt oder abgelegt hast und was Claude und seine Subagents im Projekt erzeugt haben. Auch 3D-Modelle (STL, 3MF, GLB, OBJ) gehen hier auf |
| Dateien | Der Ordner des Projekts, nur zum Ansehen |
| Laufende Apps | Webserver, die aus dem Projektordner laufen, mit Browseransicht |
| Zeitpläne | Aufträge, die von selbst starten: einmal, täglich oder an bestimmten Tagen |
| Sitebin | Seiten, die aus dem Projekt auf [Sitebin](https://github.com/ittrail/sitebin.io) veröffentlicht sind, samt View-Passwort (mit deinem Konto am Rechner verschlüsselt) |
| Links | Adressen aus den Sitzungen; wichtige mit Stern merken |
| Ansprechpartner | Von Hand gepflegt |
| Meetings | Aufnahmen mit Ton, Bildschirmbereichen, Screenshots und wichtigen Stellen, auch ganz ohne Ton. Aufnehmen geht unter Windows und unter Linux mit X11 |

Alle Tasten zeigt `F1`. Die wichtigsten: `Strg+Leertaste` springt überallhin, auch über einen Satz, den du oder Claude einmal
geschrieben hat, `Strg+Umschalt+Leertaste` zur nächsten Sitzung, die dich braucht. Am Mac sind es `⌘K` und `⇧⌘K`. Aus jeder
Liste kannst du ziehen: an den Rand öffnet daneben, auf einen Agent legt den Hinweis in dessen Eingabe.

## Terminal oder Verlauf

Eine laufende Sitzung beginnt mit ihrem Terminal, genau so, wie Claude Code es zeichnet. Oben in der Sitzung oder mit
`Strg+Umschalt+L` (am Mac `⌘L`) wechselst du zum Verlauf und führst das Gespräch dort weiter:

- Deine Nachrichten, Claudes Antworten und die Dateien dazu stehen untereinander. Bilder, 3D-Modelle, Ton und Video sind
  gleich zu sehen.
- Subagents sind zugeklappte Zeilen. Aufgeklappt zeigen sie, was sie getan haben.
- Arbeitet Claude gerade, wartet deine Nachricht, bis sie dran ist. Fragen von Claude beantwortest du im Terminal, dein
  Entwurf bleibt stehen.

## Limits, Verbrauch und Zeitpläne

- **Limits:** Die Zeile unten im Fenster zeigt, wie viel von deinem Claude-Abo verbraucht ist und wann die Limits neu beginnen.
  Claude Code meldet das den Sitzungen, die Werkbank startet. Dafür gibt Werkbank ihnen eine stumme Statuszeile mit; hast du
  eine eigene, läuft sie weiter.
- **Verbrauch:** Ein Klick auf die Zeile öffnet die Seite mit den Tokens je Stunde, Tag, Woche oder Monat, aufgeteilt nach
  Projekt, Sitzung, Modell und Agents. Werkbank zählt sie in den Verläufen auf deinem Rechner und fragt keinen Server.
- **Bleibt eine Sitzung am Limit stehen,** sagt sie, wann es endet. Schaltest du das ein, schickt Werkbank ihr danach „Mach bitte
  weiter.“
- **Zeitpläne** starten eine gewöhnliche Sitzung mit deinem Auftrag. Werkbank muss zu der Zeit laufen; war sie aus, holt sie den
  Start bis zu eine Stunde lang nach. Fragt Claude etwas, wartet die Sitzung auf dich.

## Was man wissen sollte

- **Parken beendet den Prozess.** Zeitgesteuerte Aufgaben (`/loop`) und Text, der im Terminal getippt, aber nicht
  abgeschickt wurde, gehen dabei verloren. Von selbst parkt Werkbank nur, was 30 Minuten ruht, nicht zu sehen ist und
  keinen angefangenen Text enthält. Sitzungen, die eine Web-App betreiben, bleiben offen, denn die App endet mit ihnen.
- **Beenden:** Werkbank zeigt vorher, was damit endet: arbeitende oder wartende Agents, offene Terminals, Web-Apps daraus
  und angefangener Text. „Fertig arbeiten lassen“ hält arbeitende Agents im Hintergrund am Leben und beendet sich danach
  selbst.
- **Am Mac** arbeiten Agents weiter, wenn du das Fenster schließt. Das Dock-Symbol holt es zurück, `⌘Q` beendet Werkbank.
- **Nach Absturz oder Neustart des PCs** zeigt die Tafel, welche Sitzungen offen waren und welche mitten in der Arbeit waren.
- **Sitzungen in anderen Terminals** kannst du mitlesen. „Hierher holen“ beendet sie dort und setzt sie hier fort.
- **Zwei Recorder:** Unter Windows kannst du in den Einstellungen einen neuen wählen, unter Linux gibt es nur diesen. Er speichert den Ton als M4A und schreibt auf Wunsch eine
  Zeitachse mit Klicks und Fehlern aus dem Browser der Werkbank. Weil ihn noch kaum jemand benutzt hat, bleibt der bisherige
  unter Windows voreingestellt.
- **Bildschirmvideos** des bisherigen Recorders schreibt der H.264-Encoder, den Windows mitbringt. Windows N fehlt er, bis du unter „Optionale Features“ das
  „Media Feature Pack“ hinzufügst; bis dahin nimmt Werkbank nur Ton und Screenshots auf und sagt das. Bereiche über 4096 × 2304
  Pixel (etwa zwei 4K-Bildschirme) werden verkleinert, der Maßstab steht in der Datei neben dem Video.
- **Eingabeprotokoll der Aufnahme:** Es ist aus, bis du es in den Einstellungen der Aufnahme einschaltest. Dann schreibt es alles mit, was du tippst, auch Passwörter.
- **Wo die Daten liegen:** im Ordner `Werkbank` in deinem Benutzerordner Einstellungen, Kontakte, eingefügte Assets, Meetings, Index und
  `protokoll.log`. Die Verläufe gehören Claude Code (`~/.claude`), Werkbank liest sie nur. Sie verlässt sich dabei auf
  Claude Codes eigene Dateien. Eine neue Fassung von Claude Code kann darum etwas stören, bis Werkbank nachzieht.

## Verbindungen zu anderen Rechnern

Verbindungen sind aus, bis du sie einschaltest. Bis dahin schickt Werkbank nichts an einen Server.

Eine Seite lädt mit Link oder QR-Code ein, die andere öffnet ihn, beide vergleichen sechs Ziffern und bestätigen. Danach
stehen die Projekte beider Rechner in einer Liste. Ein kleiner Punkt an der Projektmarke zeigt, dass ein Projekt auf einem
anderen Rechner liegt; seine Farbe legst du je Rechner fest.

- **Freigabe je Verbindung, jederzeit änderbar:** „Alle Projekte, immer“ (auch künftige) oder ausgewählte, dazu „Nur
  ansehen“ oder „Arbeiten“ und ob die andere Seite die Limits deines Claude-Kontos sieht.
- **„Arbeiten“ heißt volle Macht:** Über Agents und Terminals kann die andere Seite alles, was dein Konto am Rechner kann,
  auch außerhalb der gewählten Projekte. Nur „Nur ansehen“ ist wirklich auf die Projekte begrenzt.
- **Eine Antwort gilt der Frage, die du siehst:** Antworten zwei Geräte fast gleichzeitig, erteilt die zweite Antwort nicht aus
  Versehen die nächste Freigabe. Dafür braucht es auf beiden Seiten Version 1.3.
- **Trennen** geht auf jeder Seite, sofort, auch wenn die andere gerade aus ist.
- **Der Proxy** reicht nur verschlüsselte Daten weiter. Er sieht, welche Geräte wann von welcher IP-Adresse aus da sind, wer
  mit wem verbunden ist und wie viel übertragen wird, aber keine Namen, Projekte oder Inhalte.
- Schlüssel und Verbindungen liegen in `remote.json` im Datenordner. Den privaten Schlüssel verschlüsselt unter Windows dein
  Windows-Konto, am Mac der Schlüsselbund und unter Linux der Schlüsselbund des Desktops. Gibt es dort keinen, liegt er in
  einer Datei, die nur dein Konto lesen kann.

**Der öffentliche Proxy.** Voreingestellt ist der öffentliche Proxy, den die IT-Trail GmbH betreibt
(`werkbank-proxy.ittrail.cloud`). Er bleibt bis auf Weiteres online, kann aber jederzeit offline gehen. Eine Garantie für
den Betrieb gibt es nicht. Wer unabhängig sein will, betreibt einen eigenen mit
[werkbank-proxy](https://github.com/ittrail/werkbank-proxy). Verlangt der einen Zugangscode, trägst du ihn unter
„Dieser PC“ ein; im Einladungslink reist er mit.

Den Zugangscode des öffentlichen Proxys bringt Werkbank mit (`PUBLIC_CODE` in `src/remote/types.ts`). Er gehört zu diesem
Proxy und ist kein Geheimnis. Wird er einmal gewechselt, kommen nur noch aktuelle Fassungen hinein.

Bauplan und Sicherheitsüberlegungen: [docs/VERBINDUNGEN.md](docs/VERBINDUNGEN.md).

## Die Repos

| Repo | Inhalt |
|---|---|
| **werkbank** (dieses) | Das Programm mit Fenster und der Kern, den der Dienst mitbenutzt |
| [werkbank-headless](https://github.com/ittrail/werkbank-headless) | Der Dienst ohne Fenster für Windows, macOS und Linux |
| [werkbank-proxy](https://github.com/ittrail/werkbank-proxy) | Der Vermittler, über den die Geräte einander finden |
| [werkbank-client-kern](https://github.com/ittrail/werkbank-client-kern) | Der gemeinsame Rust-Kern der beiden Apps |
| [werkbank-ios](https://github.com/ittrail/werkbank-ios) | Die App für iPhone und iPad |
| [werkbank-android](https://github.com/ittrail/werkbank-android) | Die App für Android |

## Aus dem Quelltext bauen

Du brauchst Node.js ab 22.12 und für den bisherigen Recorder unter Windows Python 3.13. Tests und Typprüfung lesen den
Quelltext des Proxys, darum gehört er daneben:

```sh
git clone https://github.com/ittrail/werkbank.git
git clone https://github.com/ittrail/werkbank-proxy.git
cd werkbank-proxy
npm ci
cd ../werkbank
npm ci
npm start                 # baut und startet; beim ersten Mal lädt es Electron
```

Unter Windows legt `npm run setup:recorder` die Python-Umgebung des bisherigen Recorders in `recorder\.venv` an (rund 140 MB). Der
neue braucht nichts weiter.

Die Pakete:

| Befehl | Läuft unter | Was er nach `release` schreibt |
|---|---|---|
| `npm run recorder`, dann `npm run paket` | Windows | `Werkbank-Setup-<Version>.exe` |
| `npm run paket:mac -- --ohne-signatur` | macOS | Beide Abbilder, unsigniert. Ohne die Option signiert und beglaubigt er sie, siehe Anfang von [`scripts/paket-mac.sh`](scripts/paket-mac.sh) |
| `npm run paket:linux` | macOS mit Docker | `.deb`, `.rpm` und AppImage für x64 und arm64 |

Der Installer für Windows ist unsigniert, solange die Angaben für Azure Artifact Signing nicht in der Umgebung stehen. Welche das sind, steht am
Anfang von [`scripts/signieren.cjs`](scripts/signieren.cjs). Bevor du einen selbst gebauten Installer weitergibst, lies
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md): Die gepackte Aufnahme enthält Bibliotheken unter der LGPL.
Gerät ein Encoder unter der GPL hinein (x264, x265), bricht der Bau ab.

| Befehl | Zweck |
|---|---|
| `npm start` | Baut und startet |
| `npm run typecheck`, `npm test` | Typen und Logik; `kern.test.ts` startet den Kern ohne Fenster mit echten Terminals. Läuft auch auf Mac und Linux |
| `npm run test:app [-- <Datei …>]` | Dieselben Tests mit der Laufzeit der App (Electron als Node). Unter Windows vor jeder Auslieferung: Löschen und Dateinummern sind dort anders als im installierten Node |
| `npm run e2e -- [Datenordner] [--claude]` | Praxistest in der echten App, außerhalb des Bildschirms. `--claude` startet eine echte Sitzung und verbraucht von deinem Zugang. `--aufnahme` prüft nur die Aufnahme: Bereich wählen, dann starten. Dafür steht kurz ein kleines Testfenster oben links |
| `node test/zwei.mjs [Ordner] [--claude] [--aufnahme] [--proxy=<Adresse>]` | Koppelt zwei echte Werkbanken (deutsch und englisch) und prüft alles, was zwischen ihnen geht. Mit `--aufnahme` nur das Koppeln und eine Aufnahme für den anderen PC. Der Ordner muss leer sein |
| `node test/mischung.mjs <Ordner>` | Alte und neue Werkbank an altem und neuem Proxy, alle acht Mischungen. Im Ordner liegen `werkbank` und `werkbank-proxy` im alten Stand, beide mit `node_modules` |
| `node test/proxywechsel.mjs <Ordner> --alt=<Ordner> --neu=<Ordner>` | Vor jeder Auslieferung des Proxys: Der neue übernimmt die Daten des alten, gekoppelte PCs bleiben verbunden, Trennen geht, der Rückweg auch. `--buero` und `--notebook` mischen zwei Versionen der App |
| `node test/film.mjs <Zielordner>` | Prüft das Bildschirmvideo mit erfundenen Bildern: Jedes steht im Chromium der App genau zu seiner Zeit da, auch nach einem Absturz, einem Schreibfehler und einer Viertelstunde Standby. Fasst den Bildschirm nicht an |
| `node test/recorder.mjs [--neu] <Zielordner>` | Prüft die Aufnahme ohne Ton, mit `--neu` den neuen Recorder, das Eingabeprotokoll ist eine Attrappe. Aufgenommen wird nur ein eigenes kleines Fenster, das dafür kurz oben links steht. `AUFNAHME=<Pfad zu aufnahme.exe>` nimmt das gepackte Programm |
| `node test/vorschau.mjs <Zielordner> [Ansicht …] [lang=en]` | Fotografiert die Oberfläche mit erfundenen Daten |

Die Tests nehmen den Quelltext des Proxys, gebaut werden muss er dafür nicht. Tests, die `electron.exe` selbst starten
(`zwei.mjs`, `proxywechsel.mjs`), brauchen einmal `npx install-electron`. `WERKBANK_EXE=<Pfad zu Werkbank.exe>` richtet den
Praxistest auf das gepackte Programm.

### Aufbau

| Ordner | Inhalt |
|---|---|
| `src/kern` | Der Kern: Sitzungen, Terminals, Funde, Dateien, Freigaben. Er kennt kein Electron und läuft auch unter Linux und macOS. Der Dienst ohne Fenster benutzt denselben. Vertrag: [docs/KERN.md](docs/KERN.md) |
| `src/kern/system` | Alles, was je Betriebssystem anders geht: Prozesse, Ports, Shell, Ordnerauswahl |
| `src/kern/terminal-host.ts`, `indexer.ts` | Ein eigener Prozess je Terminal; ein Thread, der die Verläufe liest |
| `src/main` | Die Desktop-App um den Kern herum: Fenster, Menüs, Dialoge, Zwischenablage, Meldungen, `wb:`-Protokoll, Recorder |
| `src/aufnahme` | Der neue Recorder. Bauplan: [docs/RECORDER.md](docs/RECORDER.md) |
| `src/remote` | Verbindungen, auch die Sprache mit dem Proxy |
| `src/renderer` | Oberfläche |
| `src/shared` | Typen, Regeln für Pfade, Titel und Funde, alle Texte |
| `recorder` | Der bisherige Recorder, in Python |

### Weitere Sprachen

Die Texte liegen in `src/shared/i18n/<sprache>/`. Ordner `de` kopieren, übersetzen und in `src/shared/i18n/index.ts` eintragen.
`npm test` meldet fehlende Texte und Platzhalter. Die wenigen Texte der Fenster des bisherigen Recorders stehen in `recorder/texte.py`.

## Lizenz

[MIT](LICENSE). Die Pakete enthalten auch Software unter anderen Lizenzen:
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
