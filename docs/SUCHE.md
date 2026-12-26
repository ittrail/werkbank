# Suche in Claudes Antworten

Bauplan. Die bisherige Suche findet Namen, Projekte und was der Mensch geschrieben hat. Diese hier findet, was Claude ihm geantwortet hat. Beide sind getrennte Aufrufe: Die alte antwortet
sofort aus dem Speicher und wartet nie auf die neue.

## 1. Was gefunden wird

- Text, den Claude an den Menschen schreibt. **Nicht** dabei: Werkzeuge und ihre Ergebnisse, Denken, Verläufe von Unteragenten, Meldungen, die Claude Code selbst unter Claudes Namen schreibt
  („Limit erreicht“). Läufe mit `entrypoint: sdk…` und Verläufe in Ordnern für Vorübergehendes fehlen wie in der Liste der Sitzungen.
- **Alle Wörter müssen vorkommen**, auch als Teil eines längeren. Groß und Klein, Umlautpunkte, Akzente und ß zählen nicht: „störung“, „storung“ und „STÖRUNG“ finden „Störungsmeldung“, „strasse“ findet „Straße“.
- Neueste zuerst, höchstens 3 je Sitzung und 80 insgesamt. Stehen mehrere Wörter genau so hintereinander da wie in der Frage, zählt der Treffer wie einer, der 30 Tage jünger ist (`exact`).

## 2. Der Index

- **Eine Textdatei, `cache/antworten.txt`, eine Zeile je Antwort:** Nummer der Sitzung, Zeitpunkt, Ort und Länge im Verlauf, dann der gefaltete Text. Jede Frage liest sie durch, in Stücken von
  256 KB, das Stück mit der jüngsten Antwort zuerst, und hört auf, sobald nichts Besseres mehr kommen kann. `cache/antworten.json` hält fest, was davon gilt.
- **Warum nicht SQLite:** FTS5 ist in Electron 45 und im Node des Dienstes da, im installierten Node 22, mit dem `npm test` läuft, aber nicht. Der Trigramm-Index braucht für dieselben Texte
  191 MB statt 46, der Aufbau dauert 21 s länger, und Wörter mit ein oder zwei Buchstaben findet er gar nicht.
- **Seltene Wörter:** Zu jedem vollen Stück steht im Speicher, welche Folgen von vier Bytes darin vorkommen (32 KB je Stück). Kommt eine Folge des Worts nicht vor, wird das Stück nicht gelesen.
- Ein eigener Thread (`src/kern/antworten.ts`, im selben Bündel wie `zaehler.ts`) liest nur, was dazukam, die jüngsten Verläufe zuerst. Welche es gibt, sagt ihm der Kern: dieselben, die in der Liste stehen.
- **Den Ausschnitt holt er aus dem Verlauf selbst**, dort steht er mit Umlauten und Groß und Klein. Hat Claude Code den Verlauf gelöscht, gibt es darum auch keinen Treffer mehr.
- Absturz: Erst wird der Text geschrieben, dann der Stand, der sagt, wie viel davon gilt. Was dahinter steht, fällt beim Start weg und wird noch einmal gelesen. Passt etwas nicht zusammen, beginnt er von vorn;
  ebenso, wenn mehr als ein Drittel zu gelöschten Verläufen gehört.

Gemessen am 25.12.2026 mit den echten Verläufen (390 Verläufe, 25,6 GB, 114.000 Antworten), Electron 45, während der PC anderes zu tun hatte:

| | |
|---|---|
| erster Aufbau | 48 s im Hintergrund, Spitze 390 MB |
| danach | 175 MB für den ganzen Prozess, davon 6 MB für den Index; Start 0,3 s |
| Platte | 46 MB Text, 0,1 MB Stand |
| Antwort | seltene Wörter unter 1 ms, übliche 10 bis 40 ms, die langsamste („Fehler Electron“) 67 ms |

## 3. Schnittstelle

```ts
interface AnswerHit { sessionId: string; text: string; at: number; before: number; exact?: true }

Api.searchAnswers(q: string): Promise<AnswerHit[]>
State.answersReady: number   // 0 bis 1, so weit ist der Index; nur vom eigenen Rechner
```

- `text` ist ein Ausschnitt von gut 220 Zeichen, der höchstens 60 Zeichen vor der Fundstelle beginnt, geschrieben wie im Original.
- **Zur Stelle springen:** `history(sessionId, before)` liefert den Abschnitt, der mit dieser Antwort endet, oder mit dem Austausch, in dem sie steht. Darin ist es die Zeile mit `role: 'claude'` und demselben `at`.
  `before` ist der Anfang der nächsten Nachricht des Menschen. Käme die erst nach mehr als 20 MB, ist es das Ende der Antwort, denn weiter liest `history` nicht zurück.
- **Weitertippen bricht ab:** Je Fragendem gilt nur die neueste Frage. Die ältere endet mit `[]`; wer sie noch abwartet, verwirft das Ergebnis wie bisher.

## 4. Verbindungen

- `POST /ruf/searchAnswers`, Recht „lesen“, an alle verbundenen. Gesucht wird nur in Sitzungen, die diese Gegenstelle sieht, und `share.ts` prüft die Treffer noch einmal, bevor sie hinausgehen.
  Hinaus gehen Ausschnitte, nie der Index.
- Eine ältere Werkbank antwortet mit 404. Ihre Treffer fehlen dann, ohne Meldung. Das Protokoll bleibt 1.

**Worauf die Prüfungen besonders achten:** halbe Zeile am Ende; Absturz zwischen Text und Stand; Verlauf neu geschrieben, umgezogen oder weg; Zahlen vor der Zeile sind kein Text; der Anker trifft auch in großen
Verläufen; Gegenstelle mit „auswahl“ und ausgeblendetes Projekt.
