# Werkbank

Ein Windows-Programm für alle, die mit vielen Sitzungen von [Claude Code](https://code.claude.com) zugleich arbeiten.
Es hält deine Projekte an einem Platz, mit Sitzungen, Terminals, Dateien, laufenden Web-Apps und Aufnahmen, und zeigt,
welche Sitzung auf dich wartet. Was gerade nichts tut, lässt sich parken: Der Prozess endet, der Verlauf bleibt lesbar,
und deine nächste Nachricht weckt die Sitzung wieder auf.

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
  <a href="docs/bilder/connections-de.webp"><img src="docs/bilder/connections-de.webp" alt="Die Seite Verbindungen: drei gekoppelte Rechner, je mit dem, was sie hier sehen dürfen und was du dort siehst" width="49%"></a>
  <a href="docs/bilder/recording-de.webp"><img src="docs/bilder/recording-de.webp" alt="Eine aufgenommene Besprechung: Abspielen mit wichtigen Stellen, Screenshots und Mitschrift" width="49%"></a>
</p>

Alle Projekte, Namen und Texte auf den Bildern sind erfunden. Das Programm gibt es auf Deutsch und Englisch.

## Vorweg: Claude fragt nicht nach

Werkbank startet Claude Code mit `--dangerously-skip-permissions`. Claude führt damit Befehle aus und ändert Dateien,
ohne vorher zu fragen, und hat dabei alle Rechte deines Kontos. Willst du gefragt werden, lösch diese Option in den
Einstellungen unter „Startoptionen für Claude“. Jede Frage steht dann auf dem gelben Schild.

## Installieren

Du brauchst Windows 10 oder 11 auf einem x64-Prozessor und Claude Code, installiert und angemeldet. Den Installer gibt es
bei jedem [Release](https://github.com/ittrail/werkbank/releases). Er richtet Werkbank nur für dein Windows-Konto ein und
braucht keine Administratorrechte.

Eine Werkbank mit Fenster für macOS und Linux gibt es noch nicht, sie ist geplant. Auf beiden läuft der
[Dienst ohne Fenster](https://github.com/ittrail/werkbank-headless).

## Was wo ist

| Bereich | Inhalt |
|---|---|
| Braucht dich | Sitzungen, die auf Antwort oder Freigabe warten oder fertig und noch nicht angesehen sind |
| Agents | Alle Claude-Sitzungen des Projekts, auch die in anderen Terminals, mit Zeichen und Namen des Terminal-Tabs |
| Assets | Was du eingefügt oder abgelegt hast und was Claude im Projekt erzeugt hat |
| Laufende Apps | Webserver, die aus dem Projektordner laufen, mit Browseransicht |
| Sitebin | Seiten, die aus dem Projekt auf [Sitebin](https://github.com/ittrail/sitebin.io) veröffentlicht sind, samt View-Passwort (mit deinem Windows-Konto verschlüsselt) |
| Links | Adressen aus den Sitzungen; wichtige mit Stern merken |
| Ansprechpartner | Von Hand gepflegt |
| Meetings | Aufnahmen mit Ton, Bildschirmbereichen, Screenshots und wichtigen Stellen, auch ganz ohne Ton |

Alle Tasten zeigt `F1`. Die wichtigsten: `Strg+Leertaste` springt überallhin, `Strg+Umschalt+Leertaste` zur nächsten
Sitzung, die dich braucht. Aus jeder Liste kannst du ziehen: an den Rand öffnet daneben, auf einen Agent legt den Hinweis
in dessen Eingabe.

## Was man wissen sollte

- **Parken beendet den Prozess.** Zeitgesteuerte Aufgaben (`/loop`) und Text, der im Terminal getippt, aber nicht
  abgeschickt wurde, gehen dabei verloren. Von selbst parkt Werkbank nur, was 30 Minuten ruht, nicht zu sehen ist und
  keinen angefangenen Text enthält. Sitzungen, die eine Web-App betreiben, bleiben offen, denn die App endet mit ihnen.
- **Beenden:** Werkbank zeigt vorher, was damit endet: arbeitende oder wartende Agents, offene Terminals, Web-Apps daraus
  und angefangener Text. „Fertig arbeiten lassen“ hält arbeitende Agents im Hintergrund am Leben und beendet sich danach
  selbst.
- **Nach Absturz oder Neustart des PCs** zeigt die Tafel, welche Sitzungen offen waren und welche mitten in der Arbeit waren.
- **Sitzungen in anderen Terminals** kannst du mitlesen. „Hierher holen“ beendet sie dort und setzt sie hier fort.
- **Bildschirmvideos** schreibt der H.264-Encoder, den Windows mitbringt. Windows N fehlt er, bis du unter „Optionale Features“ das
  „Media Feature Pack“ hinzufügst; bis dahin nimmt Werkbank nur Ton und Screenshots auf und sagt das. Bereiche über 4096 × 2304
  Pixel (etwa zwei 4K-Bildschirme) werden verkleinert, der Maßstab steht in der Datei neben dem Video.
- **Eingabeprotokoll der Aufnahme:** Es ist aus, bis du es in den Einstellungen der Aufnahme einschaltest. Dann schreibt es alles mit, was du tippst, auch Passwörter.
- **Wo die Daten liegen:** in `C:\Users\<du>\Werkbank` Einstellungen, Kontakte, eingefügte Assets, Meetings, Index und
  `protokoll.log`. Die Verläufe gehören Claude Code (`~/.claude`), Werkbank liest sie nur. Sie verlässt sich dabei auf
  Claude Codes eigene Dateien. Eine neue Fassung von Claude Code kann darum etwas stören, bis Werkbank nachzieht.

## Verbindungen zu anderen Rechnern

Verbindungen sind aus, bis du sie einschaltest. Bis dahin schickt Werkbank nichts an einen Server.

Eine Seite lädt mit Link oder QR-Code ein, die andere öffnet ihn, beide vergleichen sechs Ziffern und bestätigen. Danach
stehen die Projekte beider Rechner in einer Liste. Ein kleiner Punkt an der Projektmarke zeigt, dass ein Projekt auf einem
anderen Rechner liegt; seine Farbe legst du je Rechner fest.

- **Freigabe je Verbindung, jederzeit änderbar:** „Alle Projekte, immer“ (auch künftige) oder ausgewählte, dazu „Nur
  ansehen“ oder „Arbeiten“.
- **„Arbeiten“ heißt volle Macht:** Über Agents und Terminals kann die andere Seite alles, was dein Windows-Konto kann,
  auch außerhalb der gewählten Projekte. Nur „Nur ansehen“ ist wirklich auf die Projekte begrenzt.
- **Trennen** geht auf jeder Seite, sofort, auch wenn die andere gerade aus ist.
- **Der Proxy** reicht nur verschlüsselte Daten weiter. Er sieht, welche Geräte wann von welcher IP-Adresse aus da sind, wer
  mit wem verbunden ist und wie viel übertragen wird, aber keine Namen, Projekte oder Inhalte.
- Schlüssel und Verbindungen liegen in `remote.json` im Datenordner, der private Schlüssel mit deinem Windows-Konto
  verschlüsselt.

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
| **werkbank** (dieses) | Das Windows-Programm und der Kern, den der Dienst mitbenutzt |
| [werkbank-headless](https://github.com/ittrail/werkbank-headless) | Der Dienst ohne Fenster für Windows, macOS und Linux |
| [werkbank-proxy](https://github.com/ittrail/werkbank-proxy) | Der Vermittler, über den die Geräte einander finden |
| [werkbank-client-kern](https://github.com/ittrail/werkbank-client-kern) | Der gemeinsame Rust-Kern der beiden Apps |
| [werkbank-ios](https://github.com/ittrail/werkbank-ios) | Die App für iPhone und iPad |
| [werkbank-android](https://github.com/ittrail/werkbank-android) | Die App für Android |

## Aus dem Quelltext bauen

Du brauchst Windows, Node.js ab 22.12 und für die Aufnahme Python 3.13. Tests und Typprüfung lesen den Quelltext des
Proxys, darum gehört er daneben:

```powershell
git clone https://github.com/ittrail/werkbank.git
git clone https://github.com/ittrail/werkbank-proxy.git
cd werkbank-proxy; npm ci
cd ..\werkbank; npm ci
npm start                 # baut und startet; beim ersten Mal lädt es Electron
```

Ohne die Aufnahme geht alles andere. `npm run setup:recorder` legt ihre Python-Umgebung in `recorder\.venv` an (rund 140 MB).

Der Installer:

```powershell
npm run recorder          # packt die Aufnahme nach build\recorder
npm run paket             # schreibt release\Werkbank-Setup-<Version>.exe
```

Er ist unsigniert, solange die Angaben für Azure Artifact Signing nicht in der Umgebung stehen. Welche das sind, steht am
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
| `node test/recorder.mjs <Zielordner>` | Prüft die Aufnahme ohne Ton, das Eingabeprotokoll ist eine Attrappe. Aufgenommen wird nur ein eigenes kleines Fenster, das dafür kurz oben links steht. `AUFNAHME=<Pfad zu aufnahme.exe>` nimmt das gepackte Programm |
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
| `src/remote` | Verbindungen, auch die Sprache mit dem Proxy |
| `src/renderer` | Oberfläche |
| `src/shared` | Typen, Regeln für Pfade, Titel und Funde, alle Texte |
| `recorder` | Aufnahme in Python |

### Weitere Sprachen

Die Texte liegen in `src/shared/i18n/<sprache>/`. Ordner `de` kopieren, übersetzen und in `src/shared/i18n/index.ts` eintragen.
`npm test` meldet fehlende Texte und Platzhalter. Die wenigen Texte der Aufnahmefenster stehen in `recorder/texte.py`.

## Lizenz

[MIT](LICENSE). Der Installer enthält auch Software unter anderen Lizenzen:
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
