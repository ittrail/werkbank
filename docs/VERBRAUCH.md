# Verbrauch: Limits des Abos und Tokens

Bauplan. Zwei Dinge, die nichts miteinander verrechnen: **Limits gehören zum Claude-Konto, Tokens zum Rechner.** Wie viele Tokens ein Prozent sind, sagt Anthropic nicht, darum
rechnet die Werkbank nichts um.

## 1. Was man sieht

- **Unten im Fenster**, immer: das Konto dieses PCs, je Limit Prozent und wann es neu beginnt, rechts die Ausgabe von heute. Ab 80 % gelb. Andere Konten erscheinen dort erst ab 80 %. Ein Klick öffnet die Seite „Verbrauch“.
- **Seite „Verbrauch“:** oben alle Konten, darunter Tokens. Zeitraum: Stunde, Tag, Woche, 7 Tage, Monat, 30 Tage, gesamt, von–bis. Rechner: alle oder einer. Balken über die Zeit, darunter
  Projekte, Sitzungen, Modelle und der Anteil der Agents. Ausgabe steht vorne; Eingabe und Zwischenspeicher stehen extra, sonst verdecken sie alles.
- Gezeigt wird nur, was da ist. Jedes Limit kann fehlen (gesehen am 24.12.2026: Ultra lieferte nur die Woche). Ein Wert, dessen `resets` vorbei ist, gilt nicht mehr.

## 2. Limits

- Quelle ist die Statuszeile von Claude Code (`rate_limits`, offiziell dokumentiert). Die Werkbank gibt jeder Sitzung, die sie startet, `--settings` mit einer Statuszeile mit, die das JSON in
  `cache/limits/<Prozess>.json` schreibt und nichts ausgibt. `--settings` nennt eine Datei in `cache/limits-statuszeile/`, nicht den Text selbst: Mit npm installiert ist Claude eine `claude.cmd`,
  und an den Anführungszeichen scheitert dort cmd.exe. Geprüft mit Claude 2.1.358: Die Meldung kommt nach 0,8 s, und die Sitzung sieht genauso aus wie ohne.
- **Die Einstellungen des Menschen bleiben, wie sie sind.** Hat er selbst eine Statuszeile (Projekt oder Benutzer), läuft sie weiter und bekommt dasselbe JSON. Steht in `claudeArgs` schon
  `--settings`, hängt sich die Werkbank nicht ein.
- Unter Windows führt Claude den Befehl mit Git Bash aus, sonst mit PowerShell. Es gibt beide Fassungen. Geht der Befehl schief, fehlen nur die Limits.
- **Konto:** Prüfsumme aus Konto- und Organisationskennung in `~/.claude.json`. Name ist die Organisation, außer es steckt eine Mailadresse darin; dann nur der Tarif. Die Mailadresse verlässt
  den PC nie. Fehlt die Datei, zählt der Rechner als eigenes Konto.
- Dasselbe Konto auf mehreren Rechnern ist **eine** Zeile; je Limit gilt der jüngste Wert. Wie das eigene Konto heißt, sagt nur der eigene PC.
- Liegt der Datenordner in einem Pfad mit `& ^ % ! | < >`, wird nicht eingehängt: `claude.cmd` läuft über cmd.exe, und das zerlegt dort auch einen Pfad.

## 3. Tokens

- Quelle ist `usage` in jeder Antwort der Verläufe, auch in `<Sitzung>/subagents/**`. Ein eigener Thread liest sie (`src/kern/zaehler.ts`), getrennt vom Index, damit keiner den anderen neu aufbaut.
- **Jede Antwort zählt einmal.** Claude schreibt sie in mehreren Zeilen mit wachsender Zahl: Es gilt die größte. Eine fortgesetzte Sitzung kann alte Antworten mitkopieren: Dafür gibt es
  `cache/verbrauch-ids.bin`, 8 Byte je Antwort. `verbrauch.json` hält fest, wie viele davon gelten; nach einem Absturz fällt der Rest weg.
  Gefragt wird bei jeder Antwort, auch bei angehängten: Die Kopie kann beim ersten Lesen erst halb da sein. Beide Dateien werden mit fsync geschrieben, denn die Summen gelöschter Verläufe gibt es sonst nirgends.
  Steht dieselbe Antwort in zwei Dateien mit verschiedenem Stand, gilt die zuerst gelesene. Verglichen mit einer unabhängigen Rechnung (7 GB, 103.005 Antworten, 135 Tage): 134 Tage gleich, einer 0,1 % darunter.
- Gespeichert werden Summen je Stunde (UTC), Sitzung, Modell und Agent. Sie bleiben, auch wenn Claude Code den Verlauf löscht.
- Nebenbei hält derselbe Thread unter `written` fest, welche Ergebnisdateien Agents mit Write oder Edit geschrieben haben. Das Feld ist ein Zusatz: Was vor 1.4 gezählt wurde, liest dafür niemand noch einmal.
- Zu welchem Projekt eine Sitzung gehört, entscheidet der Kern bei der Abfrage. Was zu keinem gehört, steht unter „Ohne Projekt“; die Gesamtsumme enthält immer alles.

## 4. Schnittstelle

```ts
/** Ausgabe, davon Agents, neue Eingabe, aus dem Zwischenspeicher gelesen, dorthin geschrieben */
type Tokens = [out: number, agents: number, input: number, read: number, write: number];
interface Usage { since: number; ready: number; bars: Tokens[]; projects: { id: string; name: string; sum: Tokens }[];
  sessions: { id: string; projectId: string; title: string; sum: Tokens }[]; models: { model: string; sum: Tokens }[] }
interface Account { id: string; name: string; plan: string; limits: { kind: 'five_hour' | 'seven_day'; used: number; resets: number; at: number }[]; on: string[] }

Api.usage(peerId: string, edges: number[]): Promise<Usage>   // '' = dieser PC; edges aufsteigend, 2 bis 400
State.accounts: Account[]
```

Die Grenzen (`edges`) rechnet, wer fragt, in seiner Zeitzone. Der andere Rechner schickt je Abschnitt eine Summe und höchstens 100 Sitzungen, nie Verläufe.

## 5. Verbindungen

- Tokens: nur freigegebene Projekte, geprüft in `share.ts`. Bei „auswahl“ steht dort „Summe der freigegebenen Projekte“. Ausgeblendete Projekte fehlen wie überall sonst, ohne Hinweis.
- Limits: eigener Schalter je Verbindung, `ShareRule.limits`. Fehlt er, gilt: an bei „alle“, sonst aus. `granted.limits` sagt der anderen Seite, ob sie welche erwarten darf.
- `can: 'verbrauch'` in `/hallo`, und `granted.limits` steht immer da. Fehlt es, kennt die Gegenstelle das alles noch nicht, und es heißt „braucht ein Update“. Protokoll bleibt 1.
- `on` sagt, wo ein Konto benutzt wird, und reist nicht mit. Weitergereicht wird nur, was auf dem PC selbst benutzt wird.
- Offline: Limits bleiben mit ihrer Uhrzeit stehen, bis sie ablaufen. Tokens fehlen in der Summe, und die Seite sagt, von wem.

## 6. Reihenfolge

1. Zählen: `src/kern/zaehler.ts` und Test gegen die unabhängige Rechnung in Python (Summen je Tag gleich)
2. Limits: `src/kern/limits.ts`, Einklinken in `startClaude`, fremde Statuszeile, beide Shells
3. `usage` und `accounts` im Kern, `routes`, `share`, `sync`, Schalter
4. Oberfläche: Zeile unten, Seite „Verbrauch“, Schalter in der Freigabe, Deutsch und Englisch
5. Dienst ohne Fenster: derselbe Kern, eigener Durchlauf
6. App-Kern, dann iOS und Android

**Worauf die Prüfungen besonders achten:** Lauf endet mitten in einer Antwort; Absturz zwischen den beiden Dateien; fortgesetzte Sitzung mit kopiertem Verlauf; Verlauf kürzer als beim letzten Mal
oder weg; Zeitumstellung an einer Tagesgrenze; Gegenstelle mit „auswahl“ fragt nach allem; Konto gewechselt, während Sitzungen laufen; Benutzerordner mit Leerzeichen und Umlaut.
