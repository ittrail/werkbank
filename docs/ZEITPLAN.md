# Zeitpläne und Weitermachen nach dem Limit

Bauplan. Zwei Dinge, die Werkbank zu einer bestimmten Zeit selbst tut, und beide nur, weil ein Mensch sie eingeschaltet hat. **Eine Frage im Terminal beantwortet dabei niemand außer dem Menschen.**
Beides läuft in `src/kern/planer.ts`, auf dem Rechner, dem das Projekt gehört, mit Fenster wie als Dienst. Uhr, Zufall und alles Wirken kommen dort von außen, darum wartet kein Test.

## 1. Zeitpläne

- Ein Plan hat Projekt, Auftrag, Titel, Uhrzeit und Wiederholung: einmal, täglich, werktags (Montag bis Freitag, Feiertage zählen nicht extra) oder an gewählten Wochentagen. Höchstens 100, ein Auftrag bis 1 Mio. Zeichen,
  alle zusammen 2 Mio., denn sie reisen im Stand.
- Zur Zeit startet eine gewöhnliche Sitzung im Hauptordner des Projekts mit dem Auftrag als erster Nachricht, wie bei `newSession`. Nicht `claude -p`: Solche Läufe blendet Werkbank aus.
- **Ortszeit** des Rechners, auf dem der Plan liegt, gerechnet je Kalendertag. Was in die Stunde fällt, die im Frühjahr fehlt, läuft eine Stunde später; die doppelte im Herbst zählt beim ersten Mal. Der nächste Zeitpunkt wird
  alle zehn Sekunden neu gerechnet, darum schadet auch eine andere Zeitzone nicht.
- **Nachholen:** Lief Werkbank nicht oder schlief der Rechner, startet der letzte Zeitpunkt noch, solange er keine Stunde her ist. Sonst steht „verpasst“ da. Es ist immer höchstens einer.
- **Ausgelassen** wird, wenn die Sitzung des vorigen Laufs noch arbeitet oder auf den Menschen wartet, und wenn das Projekt ausgeblendet ist: Dort sähe niemand, was geschieht. Fertig und nur noch offen zählt nicht als laufend.
- **Fehlgeschlagen** ist ein Start mit Grund, etwa weil der Ordner fehlt. Meldet sich Claude nach einer Minute nicht, steht dort eine Frage, meist „Vertraust du diesem Ordner?“. Die Sitzung meldet sich dann als „braucht dich“.
  Antwortet der Mensch, beginnt der Auftrag, und aus dem Eintrag wird „gestartet“.
- Gemeldet wird nur ein fehlgeschlagener Start. Alles andere steht beim Plan: die letzten fünf Läufe mit Sitzung und Ergebnis und der nächste Zeitpunkt.

## 2. Weitermachen nach dem Limit

- **Erkennen:** Am Limit schreibt Claude Code eine Antwort mit `isApiErrorMessage`, `error: "rate_limit"` und `quotaLimits` (`status: "rejected"`, `resetsAt`, `rateLimitType`) in den Verlauf. Die Sitzung steht, bis danach eine Antwort,
  ein Werkzeugergebnis oder eine Nachricht des Menschen kommt. Meldungen aus dem Hintergrund, `/login` und Buchhaltung zählen nicht (`limitstopp.ts`). Ohne `resetsAt` gibt es nichts zu planen. Gesehen an 48 echten Halten: Bei
  47 stand der Zeitpunkt dabei. Der Index liest das mit, darum steht `limit` bis zu 15 Sekunden später im Stand.
- **Einschalten** kann es nur der Mensch, je Sitzung und nur für diesen einen Halt.
- **Schicken:** 150 bis 240 Sekunden nach dem Neubeginn geht „Mach bitte weiter.“ hinaus, in der Sprache des Rechners, auf dem die Sitzung liegt; ist sie geparkt, wird sie geöffnet. Mehrere kommen mit 20 bis 40 Sekunden Abstand.
  Claude Code kann auch selbst weitermachen, wenn man das im Terminal wählt, und tat es 58 bis 93 Sekunden danach. Wer später nachsieht, schickt nicht doppelt. Lief Werkbank zu der Zeit nicht, geschieht es beim nächsten Start.
- **Unmittelbar davor** liest Werkbank den Verlauf und Claudes Zustand frisch:

| Lage | Folge |
|---|---|
| weitergelaufen, ausgeblendet oder weg | nichts, ausgeschaltet |
| neuer Halt mit späterem Zeitpunkt, oder das Konto ist laut Claude noch bei 100 % | verschoben auf den neuen Zeitpunkt |
| sie arbeitet, oder jemand hat in der letzten Minute getippt | eine Minute später noch einmal |
| Claude wartet auf eine Antwort oder nennt keinen Zustand, eine Auswahl ist offen, im Eingabefeld steht ein Entwurf, sie läuft in einem fremden Terminal | nichts geschickt, „braucht dich“, ausgeschaltet |

- Geschickt wird mit `submit` (`VERBINDUNGEN.md`, Abschnitt 3), das vor dem Einfügen und vor dem Enter noch einmal nachsieht. Zwei Minuten danach muss die Nachricht im Verlauf stehen, sonst „braucht dich“: So fällt auch die Frage auf, ob Claude
  eine lange Sitzung zusammenfassen soll. Galt das Limit immer noch, folgen noch höchstens zwei Versuche zum neuen Zeitpunkt.
- **Wie sicher „dort ist eine Frage offen“ ist:** Es gilt Claudes eigene Angabe in `~/.claude/sessions/<Prozess>.json`, und nur `idle` oder `shell` lässt etwas durch. Ob Claude beim Auswahlmenü am Limit `waiting` meldet, ließ sich ohne echte
  Sitzung nicht nachsehen. Darum sieht Werkbank auch auf den Bildschirm: Steht der zuletzt gezeichnete Pfeil `❯` vor einer Nummer, ist eine Auswahl offen. Das kann nur verhindern, nie auslösen.

## 3. Schnittstelle

```ts
interface PlanInput { id?: string; projectId: string; title: string; prompt: string; time: string /* HH:MM */; repeat: 'einmal' | 'taeglich' | 'werktags' | 'woechentlich';
  days?: number[] /* 1 = Montag bis 7 = Sonntag */; date?: string /* JJJJ-MM-TT, bei einmal */; on: boolean }
interface PlanRun { at: number; result: 'gestartet' | 'ausgelassen' | 'verpasst' | 'fehlgeschlagen'; sessionId?: string; why?: Msg }
interface Plan extends Required<PlanInput> { next: number /* 0 = keiner */; runs: PlanRun[] /* neueste zuerst, höchstens fünf */ }

Api.savePlan(p: PlanInput): Promise<Result<{ id: string }>>      // ohne id neu; leerer Titel = Anfang des Auftrags
Api.setPlan(id: string, on: boolean): Promise<Result>
Api.removePlan(id: string): void                                 // undo(id) holt ihn zurück
Api.setGoOn(sessionId: string, on: boolean): Promise<Result>
State.plans: Plan[]                                              // der nächste zuerst
Session.limit?: { kind: 'five_hour' | 'seven_day'; resets: number; at: number; again?: number /* eingeschaltet, dann geht es weiter */ }
```

`planProblem(p)` aus `src/shared/plan.ts` sagt vor dem Speichern, was fehlt; der Kern fragt dasselbe noch einmal. Mit `nextRun(p, Date.now())` lässt sich der nächste Zeitpunkt schon beim Ausfüllen zeigen, aber nur für Pläne auf dem eigenen Rechner.

## 4. Verbindungen

- Ansehen mit „lesen“, ändern mit „arbeiten“, beides nur in freigegebenen Projekten. Ein Lauf nennt drüben keine Sitzung und keinen Ordner, die dort niemand sieht (`share.ts`).
- `can: 'plan'` in `/hallo`, in der Oberfläche `PeerInfo.can`. Fehlt es, kennt die Gegenstelle weder Pläne noch `setGoOn`. Das Protokoll bleibt 1; ältere überlesen `plans` und `limit`.
- Ein Plan liegt immer auf dem Rechner seines Projekts. Ist der nicht erreichbar, steht er mit dem letzten bekannten Stand da.

**Worauf die Prüfungen besonders achten:** kein Schicken ohne Einschalten; jede Art von offener Frage; Neustart zwischen Vermerk und Nachweis; beide Zeitumstellungen; tagelang aus; voriger Lauf noch offen; Freigabe mit „auswahl“, nur ansehen und
ausgeblendetes Projekt.
