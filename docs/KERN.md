# Der Kern: Werkbank ohne Fenster

Derselbe Code bedient zwei Programme: die Desktop-App (`src/main`, Electron) und den Dienst ohne Oberfläche (Repo `werkbank-headless`). Beide sind für andere Werkbanken und für die Mobil-Apps nicht zu unterscheiden. Darum liegt alles, was Sitzungen, Terminals, Funde, Dateien und Freigaben betrifft, im Kern, und der Kern kennt kein Electron und kein bestimmtes Betriebssystem.

**Wer 1.1.2 kennt:** Bis dahin lag das alles in `src/main`. `kern.ts` ist der Teil von `main.ts`, der kein Fenster braucht; neu geschrieben sind `system/`, `speicher.ts`, `umgebung.ts` und `node-host.ts`.
In `src/remote` steht das Neue in `share.ts` (wer was sehen darf), `parting.ts` (Trennen mit Unterschrift), `client.ts` und `hub.ts` (kurze Abrisse, nichts geht verspätet hinaus). Was daran gewollt anders ist, sagt die Liste unten; warum, sagt `VERBINDUNGEN.md`.

## Regeln
- `src/kern`, `src/shared` und `src/remote` importieren nie `electron`. Ein Test (`test/kern.test.ts`) baut den Kern mit esbuild und prüft das am Ergebnis.
- Was ein Programm beisteuert, bekommt der Kern beim Anlegen als `Umgebung`. Er fragt nirgends, in welchem Programm er läuft.
- Unterschiede der Betriebssysteme stecken nur in `src/kern/system/` und in den Pfadregeln von `src/shared/projects.ts`. Einzige Ausnahme ist das harte Beenden in `terminal-host.ts`, der für jedes Terminal neu startet und darum nichts Großes laden soll. Unter Windows bleibt jedes Verhalten, wie es in 1.1.2 ist, bis auf die Liste unten.
- Kennungen und Dateiformate ändern sich nicht, und das Protokoll bekommt nur Zusätze, die eine ältere Werkbank überliest (`test/mischung.mjs`). `C:\Users\…\Werkbank` aus 1.1.2 läuft weiter, auch gespeicherte Fenster: Eine verknüpfte Aufnahme heißt dort wie hier `link:<Projekt>//<Ordner>`.

**Was unter Windows gewollt anders ist als in 1.1.2:**
- Trennen gilt nur mit Unterschrift der anderen Seite; ohne sie steht dort „Laut Proxy getrennt“ (`VERBINDUNGEN.md`, „Trennen“).
- Nach einem Abriss: Wer tippt oder zusieht, wartet höchstens zwei Sekunden auf den nächsten Versuch, Getipptes geht nie still verloren, und was der Absender aufgegeben hat, geschieht nicht mehr (`VERBINDUNGEN.md`, Abschnitt 3).
- Speichern: Eine beschädigte Datei kostet nur, was wirklich fehlt, und eine volle Platte fällt sofort auf („Speichern“, unten).
- Terminals: Abfragen aus dem Verlauf beantwortet beim Wiederöffnen niemand mehr, sonst stünde die Antwort als Text in der Shell. xterm erfährt die echte Windows-Version (`src/renderer/xterm.ts`).
- Web-Apps von einem anderen PC: Jede Verbindung des Browsers trägt nur noch eine Anfrage, und die ist geprüft.
- Oberfläche: Der Einladungslink steht auch als QR-Code da, Handys und Tablets haben eine eigene Ansicht, und beim Beenden ist von Terminals die Rede statt von PowerShell.
- `norm()`: Ein Pfad, der mit `/` beginnt, ist einer von Linux oder macOS, auch `//srv/x`. Eine Serverfreigabe beginnt mit `\\`. Funde aus Verläufen, in denen Claude `//srv/daten/x.md` schreibt, übersetzt vorher `filePath()`.
- `safeName()`: Namen enden nach 255 Bytes statt nach 255 Zeichen, damit sie auch unter Linux passen. `CONIN$` und `CONOUT$` gelten als Gerätenamen.
- `cleanEnv()`: Terminals erben keine Spuren des Programms, aus dem Werkbank gestartet wurde (`TERM_PROGRAM`, `TMUX`, …).
- `isRunnable()`: Auch was macOS oder ein Linux-Desktop startet (`.command`, `.desktop`, `.dmg`, …), öffnet Werkbank von einem anderen Rechner kommend nicht.
- Freigabe: Dateien unter `\\rechner\c$` stehen nicht mehr im Stand für eine Gegenstelle, sobald es ein Projekt gibt, das sie nicht sehen darf. Verknüpfungen aus einem Projekt hinaus sind für sie zu (`VERBINDUNGEN.md`, Abschnitt 2). Am eigenen PC bleibt beides, wie es war.

## Aufteilung
| Datei | Inhalt | vorher |
|---|---|---|
| `src/kern/kern.ts` | `createKern(u: Umgebung): Kern` – Zustand, `push`, Sitzungen, Parken, Regelmäßiges, Handler, `HostApi`, Hub | `main.ts` |
| `src/kern/{model,pty,store,meetings,history,indexer,files}.ts` | wie bisher, ohne Electron | `src/main` |
| `src/kern/nachsehen.ts` | sucht im Thread des Indexers Dateien, die eine Antwort nur beim Namen nennt; der Kern sagt ihm, welche Ordner zum Projekt gehören (`where`, `dirs`) | neu |
| `src/kern/{zaehler,limits,verbrauch}.ts` | Tokens zählen (eigener Thread), Limits aus der Statuszeile, Fragen danach beantworten; siehe `VERBRAUCH.md` | neu |
| `src/kern/{antworten,suche}.ts` | in Claudes Antworten suchen: der Thread mit dem Index und wer ihn fragt; siehe `SUCHE.md`. Der Thread steckt im Bündel von `zaehler.ts` | neu |
| `src/kern/{planer,limitstopp}.ts` | Zeitpläne und Weitermachen nach dem Limit; woran ein Halt am Limit zu erkennen ist; siehe `ZEITPLAN.md` | neu |
| `src/kern/agenten.ts` | Subagents zu einem Verlauf: wer, welcher Zustand, wie viele Schritte (unten) | neu |
| `src/kern/terminal-host.ts` | ein Terminal je Prozess; spricht über `process.parentPort` (Electron) oder `process.send` (Node) | `src/main` |
| `src/kern/node-host.ts` | startet diesen Prozess unter Node, für Programme ohne Electron | neu |
| `src/kern/system/index.ts` | `system(): System` wählt nach `process.platform` | – |
| `src/kern/system/windows.ts` | bisher `win.ts`, dazu Laufwerke, Shell, claude.exe | `win.ts`, `store.ts`, `files.ts` |
| `src/kern/system/posix.ts` | Linux (`/proc`) und macOS (`ps`, `lsof`) | neu |
| `src/kern/apps.ts` | laufende Web-Apps und Startskripte | `src/main` |
| `src/main/main.ts` | nur noch Fenster, Menüs, Tray, Dialoge, Zwischenablage, Benachrichtigungen | |
| `src/main/schreibtisch.ts` | was am Schreibtisch des jeweiligen Systems hängt: Titelleiste, Menüleiste am Mac, Autostart, Schlüsseldatei und Vorschaubilder unter Linux; ohne Electron prüfbar, siehe `FENSTER.md` | neu |
| `src/main/{scheme,recorder,preload}.ts` | `wb:`-Protokoll, Recorder, Brücke zur Oberfläche | `files.ts`, – |

Neue Aufrufe der Oberfläche gehören nach `kern.ts`, solange sie kein Fenster brauchen.

## Vertrag (`src/kern/umgebung.ts`, `src/kern/kern.ts`)
Die Dateien sind der Vertrag, hier steht die Übersicht.

**`Umgebung`** – was das Programm beisteuert:

| Mitglied | Desktop-App | Dienst |
|---|---|---|
| `dir`, `version`, `indexer` | `~/Werkbank`, Version, Datei des Hintergrund-Threads | eigener Datenordner |
| `counter?` | Datei der Threads, die Tokens zählen und in Antworten suchen; fehlt sie, gibt es beides nicht | ebenso |
| `terminalHost()` | `utilityProcess.fork` | `nodeHost(datei)` aus `src/kern/node-host.ts` |
| `encrypt`, `decrypt` | `safeStorage`, unter Linux ohne Schlüsselbund die Datei `schluessel` im Datenordner; `''` = geht nicht | Tresor |
| `trash(path)` | Papierkorb von Windows | Papierkorb oder Ordner „Papierkorb“ im Datenordner |
| `thumbs?(ext)` | fehlt: Bilder, PDF, Video und Office; unter Linux nur PNG und JPEG | was er wirklich kann. Nur solche Dateien kopiert der Kern für ein Vorschaubild, das eine Gegenstelle haben will |
| `thumb(source, size)` | `nativeImage`; source ist ein Pfad oder der Inhalt eines Bildes aus dem Chat | JPEG oder PNG, `undefined` = keines |
| `languages()`, `region()` | aus `app` | aus dem System |
| `attended()` | Fenster vorne | `false` |
| `visible()` | Fenster zu sehen und nicht verkleinert | `false` |
| `resting()` | Fenster verkleinert: Nach Apps und Speicher wird dann nur gesehen, solange eine Gegenstelle verbunden ist | `true` |
| `terminalEnv?` | fehlt | `{ WERKBANK_SERVICE_PID: <eigene Prozessnummer> }`. Steht in jedem Terminal dieses Kerns, auch in Claude-Sitzungen; geerbte `WERKBANK_*` fallen vorher weg. So lehnt `werkbank service stop` ab, wenn es im eigenen Terminal des Dienstes läuft |
| `dials?` | fehlt: wählt seine Gegenstellen an | `false`: bedient andere, wählt selbst niemanden an (`VERBINDUNGEN.md`, Abschnitt 3) |
| `recorder?` | der Recorder | fehlt |
| `trace?` | Messung in Tests | fehlt |
| `on` | alles, was die Oberfläche erfährt | nur `remote` und `toast`; jedes Ereignis ist freiwillig |

**`Kern`** – was er dafür kann:

| Mitglied | Zweck |
|---|---|
| `start(shown?)` | Sprache, Sitzungen, erster Stand; dann `shown` (dort geht das Fenster auf), Zeitgeber, Verbindungen |
| `local()`, `mixed()` | eigener Stand; eigener Stand samt Gegenstellen |
| `call(method, args)`, `methods` | die Api ohne alles, was ein Fenster braucht (Dialoge, Zwischenablage, Explorer, Recorder). `methods` sagt, was es gibt |
| `file(kind, id, rel?)` | eigene Datei zu einer wb-Adresse. `kind` ist `asset`, `thumb`, `meeting` oder `file`: `id` ist dann das Projekt, `rel` der volle Pfad |
| `projectFile(projectId, path)` | voller Pfad, wenn er im Ordner dieses eigenen Projekts liegt, sonst `''`. Damit öffnet das Programm Dateien (`openFile`) |
| `addImage`, `linkMeeting`, `recordTo` | das Ende von Wegen, die in einem Dialog oder in der Zwischenablage beginnen |
| `hub`, `store`, `model`, `ptys`, `refresh(part)` | direkter Zugriff |
| `attend()` | Der Mensch schaut wieder ins Fenster: Offenes gilt als gesehen |
| `troubles()` | was mit den gespeicherten Dateien nicht stimmt, auch als `State.troubles` (unten) |
| `working()`, `ending()` | arbeitende Agents; was mit dem Beenden endet, als lesbare Zeilen |
| `wakeUp()` | nach dem Ruhezustand |
| `stop()` | beendet Terminals und Verbindungen, schreibt alles, hält danach nichts mehr am Leben |

**Speichern** (`src/kern/speicher.ts`): `werkbank.json` und `remote.json` halten alles, was ein Mensch angelegt hat.
- **Es geht nicht** (Platte voll, Datei gesperrt): Wer etwas ändert, erfährt es sofort. `call()` lehnt ab, `hub.update`, `remove` und `enable` werfen, `hub.setup`, `invite` und `join` antworten mit `ok: false`.
  Der Fehler ist `Unsaved` mit `msg` und `value`, dem Ergebnis, das der Aufruf sonst geliefert hätte: Die Änderung **gilt** und steht nur noch nicht auf der Platte. Der Kern versucht es weiter, höchstens
  alle 30 Sekunden, und meldet, wenn es geklappt hat. Bis dahin nennt `troubles()` die Datei mit `kind: 'unsaved'`. Eine Gegenstelle bekommt eine eigene Meldung, denn voll ist nicht ihre Platte.
- **Beim Start beschädigt:** Der Kern behält jedes ganze Feld und jeden ganzen Eintrag, auch den eigenen Ausweis, und legt das Original als `<Datei>.defekt-<Zeit>` daneben. `troubles()` nennt die Datei mit
  `kind: 'damaged'` und `copy`, über Neustarts hinweg, bis jemand `dismissTrouble(file)` ruft. Fehlen Ausweis, Gegenstellen oder Proxy, bleiben die Verbindungen aus, bis ein Mensch sie einschaltet: Mit
  einer kürzeren Liste hörten die fehlenden Geräte vom Proxy, sie seien getrennt.
- **Da, aber nicht lesbar** (Rechte, Laufwerk, Virenschutz): `createKern` wirft nach etwa einer Sekunde `Unreadable` mit `main.unreadable`, dazu `file`, `code` und `passing`. `passing` heißt, ein späterer Versuch kann helfen: Der Dienst endet dann so, dass ihn sein Aufseher wieder startet. Mit leerem Bestand weiterzumachen schriebe über eine Datei, die wohl ganz ist.

Regeln dazu:
- Vor `start()` darf der Dienst nur lesen und `hub.setup()` rufen. `hub.enable()` kommt danach.
- Das Programm fängt `uncaughtException` und `unhandledRejection` ab und schreibt sie mit `console.error` ins Protokoll, wie der Kern seine eigenen Fehler. Eine kaputte Datei in einem Verlauf beendet nicht alle Terminals.
- Die Meldungen des Kerns sind Bausteine (`Msg`). Text macht daraus, wer sie anzeigt.
- `nodeHost` startet den Terminalprozess mit `process.execPath`. Verliert er den Kern, beendet er sein Terminal und sich selbst.
- `node-pty` 1.1.0 liefert `prebuilds/darwin-*/spawn-helper` ohne Ausführungsrecht. Wer es verpackt oder installiert, setzt es (hier `scripts/rechte.mjs` nach `npm ci`); sonst startet auf dem Mac kein Terminal.

## `System` (`src/kern/system/index.ts`)
Die Signaturen stehen dort, `windows.ts` und `posix.ts` erfüllen sie. So benutzt sie der Kern:

| Aufruf | wofür |
|---|---|
| `look()`, `describe()`, `docker()` | `apps.ts`: Welche Web-App läuft, zu welchem Projekt gehört sie und welche Sitzung hat sie gestartet? |
| `running(s)` | zählt eine Statusdatei noch? Unter Linux und macOS gehört zur Nummer auch die Startzeit, denn dort bleiben Statusdateien nach einem Absturz liegen |
| `claudeMemory()`, `endClaude()` | Arbeitsspeicher je Sitzung; eine Sitzung in einem fremden Terminal beenden, nur wenn die Startzeit zu `procStart` passt |
| `shell()`, `env()` | Terminals. `env()` ergänzt, was einem Dienst fehlt, vor allem `PATH`. Bevor ein Terminal startet, wartet der Kern auf `ready`: Eine Sitzung aus den ersten Sekunden behielte ein karges `PATH` sonst für immer |
| `findClaude()`, `defaultRoots()` | Vorgaben der Einstellungen, ein paar Sekunden lang gemerkt |
| `spelling(dir)` | jeder Ordner, den ein Mensch nennt, bevor daraus eine Projektkennung wird |
| `real(path)`, `where(dir)` | Rechteprüfung in `share.ts`; `where` löst im Hintergrund auf, wohin die Projektordner führen (`Project.ways`) |
| `folders()`, `quarantine()` | Ordnerauswahl auf einem anderen Rechner; geholte Dateien als fremd kennzeichnen |

## Zwei Laufzeiten
Derselbe Code läuft in Electron (die App, 45.8.2 mit Node 24.24) und in Node (der Dienst, die Tests mit dem installierten). `npm test` nimmt Node, `npm run test:app` Electron als Node. Unter Windows zählt beides, denn dort sind sie verschieden:

- **Rekursiv gelöscht wird nur mit `fs.promises.rm`.** `fs.rmSync` folgt in Electron einer Verknüpfung im Ordner (Junction) und leert, was dahinter liegt; eine ins Leere lässt es stehen. Ein Test verbietet es in `src`.
  Eine Verknüpfung selbst löscht `fs.unlinkSync`; `fs.rmSync` hält sie dort für einen Ordner und wirft.
- **Ob eine Datei noch dieselbe ist, sagt nur ein zweiter Griff** (`sameFile` in `src/remote/files.ts`). `lstat` und `stat` nennen in Node 22.14 als Platte 0.
- **HTTP/2-Ströme enden mit `cut()`, nie mit `destroy()` ohne Grund.** Sonst hält Node 22 sie auf der anderen Seite offen, solange dort Antwort wartet.
- **Wer nach einem `await` an einem Strom zu lauschen beginnt, fragt zuerst `over()` aus `wire.ts`.** Endet er im selben Durchgang, in dem das Promise aufgeht, ist `close` schon vorbei und kommt nie mehr. `pipeline` meldet bei einem abgerissenen HTTP/2-Strom dann auch nichts. `destroyed` allein genügt nicht: Eine leere Antwort ist in diesem Augenblick auch schon zu, aber ganz.
- **`koffi` lädt nur der Hauptthread.** Endet der Prozess, während ein anderer es noch lädt, bricht Node mit 134 ab.

**Ende eines Terminals unter Windows:** Beim geordneten Ende schließt `terminal-host.ts` die Konsole und beendet nach vier Sekunden hart, was dann noch läuft. Wird der Kern dagegen abgeschossen, stirbt der Terminalprozess im selben Augenblick mit.
Damit schließt sich die Konsole, und eine Shell, die schon antwortet, endet mit ihr. Eine, die in diesem Augenblick erst startet, bekommt das oft nicht mit und bleibt samt Konsole übrig, unsichtbar und untätig.

## Verlauf und Subagents

`history` liest einen Verlauf rückwärts in Blöcken und hört nach sechs Nachrichten oder etwa 24 MB auf. Hört es der Menge wegen auf, dann gleich nach einer Antwort: Schritte und Subagents stehen immer bei der Antwort, zu der sie gehören.

- **Wo sie liegen:** `<Sitzung>/subagents/agent-<id>.jsonl` mit `.meta.json`, auch die von Subagents gestarteten. Die eines Workflows liegen in `workflows/wf_<id>/`; wer dort in welcher Reihenfolge startete, sagt `journal.jsonl`.
- **Zustand:** Erst zählt, was im Verlauf steht (Ergebnis oder Meldung), dann `finished` aus der `meta.json`. Sonst läuft einer nur, wenn der Prozess der Sitzung lebt und er seit dessen Start etwas getan hat. Ältere Fassungen von Claude vermerken das Ende nirgends: Dort zählt eine abgeschlossene Antwort in der letzten Zeile.
  Tat einer nach seiner Meldung noch etwas, bekam er einen neuen Auftrag.
- **Kosten:** Einzelne Verläufe haben Hunderte MB. Gelesen werden nur die ersten und letzten 128 KB. Die Schritte zählt ein Lauf, der sich je Datei merkt, wie weit er war: höchstens 60 ms während des Aufrufs, den Rest danach und nur, solange niemand einen Verlauf liest. Bis dahin gilt die Zahl aus der Meldung.
- **Fork:** Sein Verlauf beginnt mit einer Kopie des Gesprächs, aus dem er kam. Für Schritte und `agentHistory` zählt erst, was nach seinem Auftrag steht.
- **Assets einer Antwort:** was sie mit vollem Pfad nennt, dann was sie nur beim Namen nennt (`findNames` und `readings`, wie im Indexer), dann was seit der vorigen geschrieben wurde. Nur beim Namen genannt, zählen Assets dieser Sitzung und solche, deren letzte Nennung nicht vor der Antwort liegt; bleiben mehrere, keines. Es müssen Assets sein, die der Stand schon kennt: Eine eben geschriebene Datei steht darum erst nach der nächsten Runde des Indexers da.

## Pfade auf drei Systemen
- Die Schreibweise sagt, woher ein Pfad stammt: `C:\…` und `\\server\…` sind Windows, `/…` ist Linux oder macOS. Entschieden wird am Pfad, nicht an `process.platform`: Ein Windows-PC zeigt Projekte eines Linux-Rechners und umgekehrt.
- `norm()` unter Windows wie bisher (klein, Backslash). Ein `/`-Pfad bleibt groß und klein geschrieben, wie er ist, nur doppelte Schrägstriche, `.` und ein Schrägstrich am Ende fallen weg. macOS unterscheidet Groß und Klein meist nicht: Claude meldet seinen Ordner schon in der echten Schreibweise; was ein Mensch eintippt oder auswählt, holt sich der Kern mit `System.spelling`, bevor er eine Kennung bildet.
- `..` wird vor jedem Vergleich aufgelöst. `inside('/a/b', '/a/bc')` ist falsch. Eine Mischung aus beiden Schreibweisen liegt nie ineinander.
- `share.ts` prüft Ordner nach denselben Regeln **und** gegen `realpath`, damit eine Verknüpfung nicht aus dem freigegebenen Projekt hinausführt. Backslash ist in Linux-Namen ein gewöhnliches Zeichen und trennt dort nichts.
- Zwischen Prüfen und Öffnen kann eine Datei zur Verknüpfung nach draußen werden. Für Gegenstellen gilt das Urteil darum der **offenen** Datei: `HostApi.file` bekommt `check` mit, und `openFile` und `readText` fragen es über `pin()` nach dem Pfad, den der Griff wirklich hat.
  `Umgebung.thumb` will einen Pfad. Für Gegenstellen ist das eine Kopie, die der Kern aus dem geprüften Griff schreibt (`cache/vorschau/kopie-…`, höchstens vier zugleich, bis 500 MB, mit Zeitlimit) und danach löscht. Woraus nie ein Bild wird, sagt `Umgebung.thumbs`, bevor etwas kopiert ist; woraus einmal keines wurde, merkt sich der Kern, bis sich die Datei ändert. `HostFile.close()` ruft, wer die Datei bekommen hat, in jedem Fall.
- Geschrieben wird nie durch eine Verknüpfung, die im Zielordner schon liegt: nicht beim Annehmen, nicht beim Kopieren in die Ablage, nicht beim Protokoll.
- Die Kennung einer Aufnahme ist ihr Ordner (`meetingId`): unter Windows klein geschrieben wie bisher, sonst so, wie er heißt. Bei einer Verknüpfung steht das Projekt davor, das auf sie zeigt.
- Verglichen wird nach zwei Regeln: `under` ist genau und erlaubt, `inside` ist nachsichtig (Groß und Klein, Umlautformen) und verbietet. `place()` kennt zusätzlich die zwei Namen von WSL, `\\wsl$` und `\\wsl.localhost`; es dient nur dem Vergleich, nie als Kennung.
- Claude legt Verläufe unter `~/.claude/projects/<Pfad mit Bindestrichen>` ab. Den Ordner eines Projekts nimmt der Kern aus dem Verlauf (`cwd`), nie aus diesem Namen.

## Sitzungen auf Linux und macOS
`~/.claude/sessions/<pid>.json` nennt die Startzeit überall im Feld `procStart`, aber je System anders. Nachgesehen an Claude Code 2.1.340 bis 2.1.353:

| System | `procStart` | `pidDomain` | woher |
|---|---|---|---|
| Windows | `"134413029312302958"` (FILETIME als Text) | `"win32:<rechner>"` | Systemaufruf |
| macOS | `"Tue Dec 22 23:48:53 2026"`, englisch und in **Weltzeit** | `"darwin"` | `TZ=UTC ps -o lstart=` |
| Linux | `"85135"` (Ticks seit dem Start) | `"linux:…:pid:[4026532408]"` | `/proc/<pid>/stat`, Feld 22; am Ende der Namensraum der Nummern |

`endClaude` vergleicht immer, und ohne Startzeit beendet es nichts. Eine Datei aus einem anderen Namensraum (Container mit geteiltem `~/.claude`) meint eine andere Zählung und gilt hier als nicht laufend.
