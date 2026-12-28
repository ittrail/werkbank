# Verbindungen zwischen Werkbanken und Sprachen: Bauplan

Was die Verbindungen können sollen:

- Werkbank ↔ Proxy ↔ Werkbank. Jede kann sich mit beliebig vielen verbinden, in beide Richtungen, mit voller Funktionalität.
- Projekte mischen sich links in einer Liste. Lokal oder entfernt ist erkennbar. Jeder Gegenstelle lässt sich optional eine
  eigene Farbe geben, **sehr klein** angezeigt.
- Je Verbindung: **alle Projekte, immer** oder **einzelne aus einer Liste**, jederzeit änderbar. Dazu „nur ansehen“ oder „arbeiten“.
  Es geht um eigene Geräte **und** um andere Personen.
- Proxy: schlankes Docker-Image ohne Datenbank, nur Dateien in einem Volume, läuft als Sitebin-Container. Adresse änderbar,
  Vorgabe `werkbank-proxy.ittrail.cloud`.
- Koppeln ganz einfach per Magic Link. Alles verschlüsselt und beidseitig ausgewiesen. Beide Seiten können jederzeit trennen.
- Werkbank auf Deutsch und Englisch, offen für weitere Sprachen.

## 1. Aufbau

```
Oberfläche ── api ── Hauptprozess ─┬─ eigener Stand (model, ptys, apps …)
                                   └─ hub ── je Gegenstelle zwei Leitungen durch den Proxy
                                             client.ts: ich benutze sie     host.ts: sie benutzt mich
```

- Der Hauptprozess mischt eigenen und entfernten Stand zu **einem** `State`. Entfernte Kennungen tragen vorne `@<kurz>~`
  (`src/shared/peer.ts`). Die Oberfläche bleibt dieselbe; der Hauptprozess liest an der Kennung ab, wohin ein Befehl gehört.
- **Je Richtung eine eigene Leitung.** Wer etwas sehen will, wählt an (Client), die andere Seite bedient (Host). So ist die Rolle immer klar.
- **Als weg gilt die andere Seite nur, wenn der Proxy es sagt** (`anwesend` oder `fehler: offline`); dann meldet er auch ihre Rückkehr. Hebt bloß niemand ab (Close 4006), hält er sie weiter für da,
  etwa weil ihre alte Verbindung nach dem Aufwachen tot ist, und meldet nichts. Dann wählt der Client im normalen kurzen Abstand wieder an.
- Darüber läuft TLS 1.3 zwischen den Werkbanken, darin HTTP/2 (`node:http2`). HTTP/2 bringt Mehrfachnutzung und Flusskontrolle:
  Ein großes Video bremst kein Terminal.

| Datei | Aufgabe |
|---|---|
| `src/remote/types.ts` | Nahtstellen, steht fest. Änderung nur, wenn es ohne nicht geht, und dann im Bericht nennen |
| `src/remote/identity.ts` | Schlüssel, selbst ausgestelltes Zertifikat, Kennung |
| `src/remote/tunnel.ts` | TLS über eine beliebige Duplex-Leitung, mit festgenagelter Gegenstelle |
| `src/remote/pairing.ts` | Einladungslink und Kopplung |
| `src/remote/protocol.ts`, `relay-client.ts` | Sprache mit dem Proxy, Wiederverbinden |
| `../werkbank-proxy` | der Proxy selbst, eigenes Repo; `protocol.ts` und `identity.ts` holt er sich von hier |
| `src/remote/routes.ts` | Tabelle aller Api-Methoden: welche Kennungen stecken wo, welches Recht braucht sie, geht sie überhaupt entfernt |
| `src/remote/share.ts` | Freigabe durchsetzen: Stand filtern, jeden Aufruf prüfen |
| `src/remote/sync.ts` | Unterschiede übertragen, säubern, umbenennen, mischen |
| `src/remote/host.ts`, `client.ts`, `hub.ts` | HTTP/2-Seiten und Verwaltung aller Gegenstellen |

## 2. Sicherheit (nicht verhandelbar)

**Annahme:** Der Proxy ist der Gegner. Er darf mitlesen, verändern, erfinden, verzögern. Trotzdem darf er weder Inhalte sehen
noch sich als Gegenstelle ausgeben. Eine gekoppelte Gegenstelle ist nur so weit vertrauenswürdig, wie ihre Freigabe reicht.

- **Ausweis:** P-256-Schlüssel je Installation, Zertifikat selbst ausgestellt. Kennung = SHA-256 des öffentlichen Schlüssels (SPKI),
  Base32 klein. Der private Schlüssel liegt nur mit `safeStorage` verschlüsselt auf der Platte; geht das nicht, gibt es keine Verbindungen.
- **TLS:** nur 1.3, beide Seiten mit Zertifikat, keine Wiederaufnahme von Sitzungen. Kein Anwendungsbyte, bevor die Kennung der Gegenseite
  aus ihrem Zertifikat neu berechnet und mit der erwarteten verglichen ist (zeitkonstant). Nie auf das hören, was der Proxy behauptet.
- **Keine selbst erfundene Kryptografie.** Nur `node:crypto` und `node:tls`. Was aus Bausteinen zusammengesetzt wird (Kopplung), folgt dem Ablauf unten.
- **Freigabe:** alles verboten, was nicht in `routes.ts` erlaubt ist. Geprüft wird auf der Seite, der die Daten gehören, bei **jedem** Aufruf,
  gegen die aktuelle Regel. Eine Änderung der Freigabe wirkt sofort, auch auf offene Terminals, Dateien und Tunnel.
- **Ehrlich bleiben:** „arbeiten“ heißt, über Agents und Terminals alles zu können, was das Windows-Konto kann, auch außerhalb der gewählten
  Projekte. Das steht genau so in der Oberfläche. Nur „ansehen“ ist wirklich auf die Projekte begrenzt.
- **Verknüpfungen** (symbolische Links, Junctions) führen eine Gegenstelle nicht aus der Freigabe hinaus, auf jedem System nach denselben Regeln. Der Stand prüft nur Text; auf die Platte sieht
  Werkbank, wenn eine Datei geöffnet, ein Terminal gestartet oder ein Ordner gezeigt wird. Die eigene Ansicht am PC ist davon nicht berührt.
  - Eine Datei des Projekts muss auch auf der Platte in einem freigegebenen Projekt liegen. Ein geklontes Repo bringt seine Verknüpfungen mit, etwa `docs/plan.md` → `~/.ssh/id_ed25519`.
  - Abgelegtes und Aufnahmen müssen auf der Platte in ihrem Ordner der Ablage liegen.
  - Eine Datei außerhalb der Projekte nennt der Verlauf selbst: Ordner auf dem Weg dürfen Verknüpfungen sein, die Datei nicht.
  - Projektordner und Datenordner dürfen selbst Verknüpfungen sein oder auf ein anderes Laufwerk verschoben: Verglichen wird mit dem aufgelösten Ordner.
  - Beim Ansehen eines Projektordners (`listFiles`, `fileText`, `GET /datei/file/…`) gilt die strenge Regel von `folders`, auch mit „alle Projekte“: Der Weg muss im Ordner des genannten Projekts liegen und auf der Platte
    dort bleiben, auch ein anderes freigegebenes Projekt ist kein Ausweg. In der Liste steht eine Verknüpfung nach draußen nur mit ihrem Namen, als Datei ohne Größe und Datum. Ordner nicht freigegebener Projekte darunter fehlen.
  - Laufwerke, die ihren echten Pfad nicht nennen (RAM, Cloud), zählen, wie sie dastehen.
  - Geöffnet wird erst, geprüft wird der offene Griff: Wer eine Datei dazwischen gegen eine Verknüpfung tauscht, bekommt nichts.
  - Führt ein gesperrtes Projekt über ein Laufwerk oder eine Verknüpfung in einen freigegebenen Ordner (etwa `Z:\` auf `C:\Daten\Geheim`), gilt die Sperre auch unter dem anderen Namen. Wohin die
    Projektordner führen, sieht der Host im Hintergrund nach, sobald ein Gerät gekoppelt ist, und danach alle zehn Minuten. Bis er es zum ersten Mal weiß, und bei einem Laufwerk, das seit dem Start
    fehlt, zählt unter Windows nur der Name im Stand.
- **Absagen nennen keinen Pfad, den die Gegenstelle nicht auch im Stand sähe:** Statt des Pfads steht dort „…“. Das gilt für jede Antwort mit einem Fehler (`discreet()` in `share.ts`). In fertigen Sätzen, etwa Fehlertexten von Node, endet der Satz beim ersten Pfad, solange es etwas zu verbergen gibt: Wo ein Name mit Anführungszeichen aufhört, weiß dort niemand.
- **Terminals von drüben** öffnen nur in einem Ordner, den es gibt. Der Ausweg in den Benutzerordner gilt nur am eigenen PC.
- **Daten der Gegenstelle sind fremd:** Typen, Längen und Mengen prüfen, Dateinamen säubern, keine `file:`-Adressen von drüben öffnen.
- **Nie nach außen:** Einstellungen, Recorder-Zustand, andere Gegenstellen, Sitebin-Passwörter bei „ansehen“.
- Nichts Geheimes ins Protokoll: keine Links, Schlüssel, Codes, Inhalte.

### Kopplung

Link: `https://<proxy>/koppeln#<base64url>`; Inhalt: Version (1 Byte), Einladungsnummer (16 Byte Zufall), Geheimnis (32 Byte Zufall),
Kennung des Einladenden (32 Byte). Der Teil nach `#` geht nie an den Server. Gleichwertig ist `werkbank://koppeln/<proxy>#…`.
Gültig 15 Minuten und für genau eine Kopplung.

Beim Einladen steht derselbe Link auch als **QR-Code** da, gleichwertig daneben: für das Handy zum Scannen, für einen PC zum Verschicken. Er entsteht auf dem
PC (`src/renderer/link.ts`, Bibliothek `uqr`), nie bei einem Dienst im Netz: Fehlerkorrektur M, vier Module Rand, in jedem Thema dunkel auf hell.
Ein Modul hat vier CSS-Pixel, in großen Fenstern fünf, bei sehr langen Links je einen weniger. Bemessen ist das für Links mit
Zugangscode: Der öffentliche macht ihn 40 Zeichen länger, ein eigener bis zu 93. Der QR-Code verschwindet, sobald die Einladung geöffnet, abgelaufen oder zurückgezogen ist.
Beschriftungen nennen nie seinen Inhalt.

1. A lädt ein, legt die eigene Freigabe fest und bekommt den Link. B öffnet ihn, legt seine Freigabe fest.
2. B wählt über den Proxy die Einladungsnummer an. TLS: B ist Client und prüft A gegen die Kennung aus dem Link.
3. B → A: Name, `HMAC(Geheimnis, "beitritt" ‖ KennungA ‖ KennungB)`, `SHA-256(ZufallB)`.
4. A prüft den Beweis (falsch → Leitung zu; fünfmal falsch → Einladung weg). Ein gültiger Beweis verbraucht die Einladung sofort.
   A → B: Name, `HMAC(Geheimnis, "einladung" ‖ KennungA ‖ KennungB)`, ZufallA.
5. B prüft, deckt ZufallB auf. A prüft ihn gegen die Prüfsumme aus 3. Beide zeigen dieselben **sechs Ziffern**
   aus `SHA-256("code" ‖ KennungA ‖ KennungB ‖ ZufallA ‖ ZufallB)`.
6. **Beide** Menschen bestätigen, dass die Ziffern gleich sind. Erst dann speichern beide die Gegenstelle samt Zertifikat. Bei „stimmt nicht“ bleibt nichts zurück.
   Bestätigte nur A, könnte jemand, der den Link austauscht, B die Zustimmung von A vorspielen. Reißt die Leitung nach „Speichern“, gilt die
   Kopplung bei A als vorläufig, bis die erste normale Verbindung sie bestätigt oder ablehnt.

**Ergebnis ohne Oberfläche:** `RemoteState.pairing` nennt laufend Link, Ablaufzeit, Schritt und Ziffern. Ist es wieder `null`, sagt `RemoteState.pairingEnd`,
wie es ausging: `peerId` des neuen Geräts oder `error` mit dem Grund, auch nach einem Abbruch von hier. Es bleibt bis zur nächsten Kopplung und steht nur im Speicher.
Eine Einladung, die niemand öffnet, endet nicht von selbst: Sie bleibt im Schritt `wartet`, und `expires` ist vorbei.

Der Zahlenvergleich fängt ab, dass jemand den Link mitliest (Chat, Mail, oder ein bösartiger Proxy über die Seite `/koppeln`).
Felder in HMAC und Prüfsummen haben feste Länge oder eine Längenangabe davor. Vergleiche sind zeitkonstant.

### Trennen

Wer trennt, ist die andere Seite hier sofort los, auch ohne Netz. Die andere Seite erfährt es im Tunnel (ihre Anwahl wird abgelehnt) oder über den Proxy, denn
vielleicht ist sie gerade weg. Glaubte sie dem Proxy aufs Wort, könnte er allein jede Kopplung aufheben. Darum gibt es einen **Beweis** (`src/remote/parting.ts`):

- `beweis = "<Zeitpunkt>.<Kopplung>.<Schlüssel>.<Unterschrift>"`, die letzten beiden als Base64url. Unterschrieben wird mit dem Geräteschlüssel, Zweck `werkbank-getrennt-1`,
  über Kennung des Trennenden, Kennung des Getrennten, Kopplung und Zeitpunkt (Millisekunden). Der Schlüssel ist dabei, weil sich eine Gegenstelle vielleicht nur
  die Kennung merkt, und die ist seine Prüfsumme.
- **Kopplung** ist die Nummer der Einladung, aus der sie entstand. Beide Seiten merken sie sich, und jede gibt es nur einmal. So hebt eine alte Trennung, die der Proxy
  aufgehoben hat, die nächste Kopplung derselben zwei Geräte nicht auf, und falsch gehende Uhren schaden nicht. Hat eine Seite mit einer älteren Version gekoppelt und
  kennt keine Nummer, muss der Zeitpunkt nach dem Beginn der Kopplung liegen.
- Zum Proxy reist er in `erlaubt` (`getrennt: {<Kennung>: <Beweis>}`, höchstens 100), von ihm zur anderen Seite in `getrennt` (`beweis`). Beides sind zusätzliche
  Felder; ältere Apps und Proxys übergehen sie, und das Protokoll bleibt bei Version 1. Der Proxy legt ihn zur Trennung und deutet ihn nicht. Fehlt ihm der Platz, lässt er
  den Beweis weg, nie die Trennung.
- **Gilt der Beweis nicht oder fehlt er,** löscht niemand etwas: Die Verbindung bleibt eingetragen und zeigt „Laut Proxy getrennt“ (`PeerInfo.saidRemoved`). Sie wird alle
  zehn Minuten angewählt und lebt von selbst wieder auf, sobald die andere Seite da ist oder der Proxy es nach einer neuen Anmeldung nicht wiederholt. Der Mensch kann sie
  entfernen oder über einen neuen Link ersetzen. Quittiert wird nichts davon, darum sagt es ein ehrlicher Proxy nach jedem Verbinden wieder, und niemand muss es speichern.

| Wer trennt | Proxy | Die andere Seite | Dort |
|---|---|---|---|
| neu | neu | neu | getrennt |
| neu | alt | neu | „Laut Proxy getrennt“ |
| alt | alt oder neu | neu | „Laut Proxy getrennt“ |
| alt oder neu | alt oder neu | alt | getrennt, wie bisher |

Ist die andere Seite gerade verbunden oder wählt sie noch einmal an, bevor der Proxy es ausrichtet, erfährt sie es im Tunnel und es gilt sofort, in jeder Zeile der Tabelle.
Hat ein alter Proxy eine Trennung angenommen, bleibt sie auch nach seinem Update ohne Beweis. Alle Mischungen prüft `test/mischung.mjs` mit den echten alten Ständen.

### Proxy

- Jedes Gerät hält **eine** Steuerverbindung (WebSocket) und weist sich mit einer Signatur über eine Zufallszahl des Servers aus, gebunden an den Hostnamen.
- Es meldet, welche Geräte es durchlässt (`allow`). Eine Leitung kommt nur zustande, wenn **beide** sich gegenseitig durchlassen, oder über eine offene Einladung.
- Eine Leitung sind zwei WebSockets mit je einem Einmal-Schlüssel, die der Proxy aneinanderhängt, mit Rückstau und ohne Pufferberge.
- Auf der Platte liegt je Gerät eine kleine Datei: wen es durchlässt, offene Einladungen, noch nicht zugestellte Trennungen, zuletzt gesehen. Atomar
  geschrieben, Unbenutztes nach 180 Tagen gelöscht. Keine Namen, keine Inhalte, keine IP-Adressen auf der Platte.
- Trennungen richtet er mit ihrem Beweis aus, ohne ihn zu lesen. Siehe „Trennen“.
- Grenzen gegen Missbrauch: Verbindungen je IP und Gerät, Versuche je Einladung, Datenmenge je Gerät und Tag, Nachrichtengröße. Einstellbar über Umgebungsvariablen.
- **Zugangscode, optional:** Mit `ZUGANGSCODE` nimmt der Proxy nur an, wer ihn kennt. Die App schickt nie den Code, sondern
  `zugang = HMAC-SHA256(Code, "werkbank-zugang-1" ‖ Host ‖ Zufallszahl ‖ Kennung)`; abgelehnt wird mit 4008. Er schützt die Bandbreite, nicht die Inhalte:
  Die sind auch ohne ihn Ende zu Ende verschlüsselt. Gespeichert wird er je Proxy, mit dem Windows-Konto verschlüsselt; die Oberfläche erfährt nur, ob es einen gibt.
  Im Magic Link steht er hinter `~` (Länge, vier Byte Prüfsumme, Code), denn die Gegenstelle braucht den Proxy auch nach dem Koppeln.
- **Öffentlicher Zugangscode:** Voreingestellt ist der öffentliche Proxy, den die IT-Trail GmbH betreibt (`DEFAULT_PROXY`). Er bleibt bis auf Weiteres online, kann aber jederzeit offline gehen. Eine Garantie für den
  Betrieb gibt es nicht. Wer unabhängig sein will, betreibt einen eigenen. Für den öffentlichen ist in jeder Fassung derselbe Code eingebaut (`PUBLIC_CODE` in `src/remote/types.ts`).
  Er gehört zu diesem Proxy und ist kein Geheimnis. Er macht nur möglich, den Proxy später zu schließen: Bekommt der einen neuen, kommt nur noch hinein, wer aktualisiert.
  - Benutzt wird er **nur an genau dieser Adresse** und nur, wenn dort kein eigener Code gespeichert ist (`accessFor`). Kein anderer Proxy bekommt ihn zu sehen, auch nicht als Beweis.
  - Gespeichert wird er **nie**, auch nicht nach dem Eintippen oder aus einem Link; liegt er von einer älteren Fassung da, zählt er wie keiner. Sonst bliebe nach einem Wechsel der alte stehen.
    `proxyCode` meldet darum nur einen eigenen.
  - Lehnt der Proxy ihn ab, heißt es `remote.relayCodeExpired`: aktualisieren oder einen eigenen Code eintragen. `relayCodeWrong` gilt nur dem eigenen, `relayCodeNeeded` nur anderen Proxys.
- **Welcher Code in einer Einladung mitreist:** Am Standardproxy immer der öffentliche, **nie der eigene**: Wer beitritt, behält ihn, und ein Wechsel des öffentlichen sperrte die Eingeladenen dann nicht mehr aus.
  Mitgeschickt wird er, damit auch Geräte beitreten können, die ihn nicht eingebaut haben. An jedem anderen Proxy reist der eigene mit; nur dann steht `pairing.ownCode` im Zustand, und die Oberfläche warnt, wem man den Link gibt.
  Wer den eigenen Code des Standardproxys auf einem weiteren Gerät will, trägt ihn dort unter „Dieser PC“ ein.
- **Beim Beitreten** bleibt der Code aus dem Link unbenutzt, wenn der Proxy hier schon verbunden ist oder am Standardproxy ein eigener gespeichert ist. Sonst gilt er für die Kopplung und wird gespeichert, sobald sie steht,
  auch an Stelle eines alten: An einem anderen Proxy bringt eine neue Einladung so den gewechselten Code mit.
- Seite `/koppeln`: erklärt in Deutsch und Englisch, was der Link tut, und öffnet Werkbank (`werkbank://`). Ohne fremde Server, strenge CSP.
- Sitebin gibt einem Container 512 MB, einen halben Kern, 256 Prozesse, kein Netz nach draußen, Image `alpine-node-22`, Volumes als Ordner der Site.
  Eine Site darf ihre Datenordner **nicht** ausliefern; das ist im Container-Modus so. Davor sitzt Caddy, es kann Verbindungen beim Neuladen kappen.

## 3. Austausch zwischen Host und Client (HTTP/2 im Tunnel)

| Anfrage | Zweck |
|---|---|
| `GET /hallo` | `{protocol, version, name, granted, system, can}`; ungleiches Protokoll → Status `versionen`. Muss auf jeder Leitung zuerst kommen |
| `GET /stand` | Dauerstrom, eine JSON-Zeile je Ereignis: `{t:'stand',…}` erst ganz, dann Unterschiede; `{t:'term'}`, `{t:'ende'}`, `{t:'freigabe'}` |
| `POST /ruf/<methode>` | ein Api-Aufruf, Argumente als JSON-Liste |
| `POST /ruf/submit` | schickt Claude einen Auftrag: einfügen und Enter, aber nie auf eine offene Frage (unten) |
| `POST /ruf/openSession` | weckt eine Sitzung, auf Wunsch mit einer Nachricht (unten) |
| `POST /eingabe` | Dauerstrom aufwärts für `write`, `resize`, `viewing`: Reihenfolge bleibt erhalten. Zurück kommt `{a:n}`, manchmal mit `no` oder `q` (unten) |
| `GET /terminal/<id>` | erst der bisherige Inhalt, dann laufend; Zeilen `{n}` oder `{w}`, `{v}`, dann `{d}`, `{s:[spalten,zeilen]}` oder `{q}`, am Ende `{e}` (unten) |
| `GET /datei/<art>/<id>[/<pfad>]` | Dateien mit `Range`. Arten: `asset`, `thumb`, `meeting` (mit Pfad in der Aufnahme) und `file` (Projekt und voller Pfad, braucht „arbeiten“, unten) |
| `PUT /ablage` | Datei hochladen, Antwort ist der Pfad drüben |
| `POST /tcp/<port>` | Tunnel zu einer Web-App; nur Ports, die im freigegebenen Stand als App stehen |

**Kopf von `/hallo`:** `x-protokoll` ist die Protokollnummer. `x-rolle: client` schickt, wer selbst keine Projekte hat und nie abhebt: die App auf Handy und Tablet.
Das ist eine Ergänzung, die Protokollnummer bleibt 1; eine ältere Werkbank überliest den Kopf.

- Der Host meldet die Rolle einmal je Leitung an den Hub. Der speichert sie (`PeerRecord.role`), zeigt sie der Oberfläche (`PeerInfo.role`) und wählt das Gerät nicht mehr an.
- Nur genau `client` zählt. Fehlt der Kopf oder steht etwas anderes darin, ist das Gerät eine Werkbank, auch wenn es vorher keine war.
- Die Rolle ist eine Behauptung der Gegenstelle. Sie bringt den Hub nur dazu, **weniger** zu tun. Rechte hängen allein an der Freigabe.
- Ob ein solches Gerät da ist, sagt seine Leitung hierher. Reißt sie, gilt es wie sonst auch erst nach sechs Sekunden als offline. Was der Proxy über seine Anwesenheit meldet, zählt nicht.
- Bis zum ersten `/hallo` nach dem Koppeln kennt der Hub die Rolle nicht und wählt an. Die App lehnt solche Anrufe ab.

**Antwort auf `/hallo`:** `system` ist das Betriebssystem des Hosts wie `process.platform`: `win32`, `linux` oder `darwin`. Fehlt es oder steht etwas anderes darin, gilt `win32`:
Vor dieser Ergänzung gab es Werkbank nur für Windows. Der Client merkt es sich (`PeerRecord.system`) und nennt es auch offline (`PeerInfo.system`). Terminals brauchen es:
Hinter ConPTY schickt Windows den Schirm nach einer neuen Größe selbst noch einmal, unter Linux und macOS ordnet ihn das Terminal. Die Protokollnummer bleibt 1.

`can` ist eine Liste von Wörtern für das, was dieser Host über den Anfang hinaus beherrscht. Bisher gibt es `submit`, `verbrauch` (`POST /ruf/usage` und Konten im Stand, siehe `docs/VERBRAUCH.md`), `antworten` (`POST /ruf/searchAnswers`, siehe `docs/SUCHE.md`) und `plan` (`plans` im Stand, `limit` je Sitzung und die Aufrufe dazu, siehe `docs/ZEITPLAN.md`), dazu `agenten` und `dateien` (beide unten). Fehlt sie oder ist es keine Liste, gilt sie als leer; unbekannte Wörter überliest der Client.

**Subagents und Assets im Verlauf:** Mit `agenten` nennt `POST /ruf/history` je Antwort `agents` und `assets` und am Ende `now`, und es gibt `POST /ruf/agentHistory` mit `[<Sitzung>, <Subagent>, <before>]`. Beides braucht „ansehen“.
Die Kennung eines Subagents gilt nur zusammen mit seiner Sitzung. Sie darf nur aus Buchstaben, Ziffern, `_` und `-` bestehen, und die Datei muss auch auf der Platte im Ordner dieser Sitzung liegen. In `assets` stehen nur Kennungen, die die Gegenstelle auch im Stand sieht.
Wer die Zusätze nicht kennt, überliest sie. Ohne das Wort fehlt der Aufruf drüben, und im Verlauf stehen weder Subagents noch Assets.

**Ordner eines Projekts:** Mit `dateien` gibt es `POST /ruf/listFiles` mit `[<Projekt>, <Ordner>]` (`''` = Hauptordner), `POST /ruf/fileText` mit `[<Projekt>, <Pfad>]` (höchstens die ersten 1,5 MB) und `GET /datei/file/<Projekt>/<Pfad>`, Projekt und Pfad je als ein kodiertes Stück.
Alles drei braucht „arbeiten“, denn dort liegt auch, was kein Fund ist, etwa Zugangsdaten in `.env`. Nur zum Ansehen: Umbenennen, Löschen und Schreiben gibt es nicht.
Eine Absage auf `listFiles` ist beim Client eine leere Liste ohne Meldung, denn die Oberfläche fragt im Takt. `fileText` wirft, sonst sähe die Datei leer aus. „Öffnen“ holt eine Kopie wie bei Assets, und nie etwas, das sich ausführen lässt.
HTML und PDF zeigt `localUrl` (`wb://file/<Projekt>/<Pfad>`) im abgeschotteten Rahmen, wie bei Assets. Über `wb://` selbst kommt HTML nur als Text.

**Auftrag abschicken:** `POST /ruf/submit` mit `[<Terminal>, <Text>]`, wenn `can` das Wort `submit` enthält; sonst bleibt es beim Tippen über `write`.
Wer Text und Enter selbst tippt, sieht den Stand des Hosts verzögert. Geht in diesem Augenblick eine Freigabe auf, kann das Enter „1. Ja“ bestätigen, und Claude führt etwas aus, dem niemand zugestimmt hat. Nur der Host kann unmittelbar davor nachsehen.

| Antwort | Bedeutung |
|---|---|
| 200 `{"v":"sent"}` | eingefügt und abgeschickt |
| 200 `{"v":"pasted"}` | Der Text steht im Eingabefeld, das Enter blieb aus. Auch jeder unbekannte Wert gilt als `pasted` |
| 503 `{"e":{"k":"remote.errAsks"}}` | Freigabe oder Rückfrage offen, oder Claude ist noch nicht bereit |
| 403, 404, andere Fehler | wie bei jedem Aufruf; auch für ein Terminal ohne Claude, dort bleibt es bei `write` |

- **Ein Fehler heißt immer: Es ist nichts geschrieben.** Ab dem ersten Zeichen gibt es nur noch `sent` und `pasted`, auch wenn dann die Freigabe endet, das Terminal schließt oder der PC einschläft (mehr als 10 Sekunden seit dem Einfügen: kein Enter mehr).
- Rechte, Freigabe und Höchstlänge sind die von `write`. Der Aufruf zählt wie Tippen, übernimmt also auch die Größe des Terminals.
- Der Text ist der reine Auftrag. Der Host macht aus CRLF und CR ein LF, entfernt danach alle Steuerzeichen außer Tab und LF und setzt die Klammern für das Einfügen selbst. **Leerer Text** heißt: nur prüfen und Enter drücken.
- Zwischen Einfügen und Enter liegen 300 ms, die Antwort dauert also mindestens so lange. Der Aufruf steht in derselben Schlange wie `/eingabe`; was dieselbe Gegenstelle tippt, gerät nicht dazwischen.
- Ist der Strom zu, bevor etwas geschrieben ist, geschieht nichts. Was begonnen hat, läuft ohne die Leitung zu Ende. Reißt sie vor der Antwort, ist der Ausgang unbekannt; wiederholt wird der Aufruf nie.
- Ob eine Frage offen ist, liest der Host jedes Mal frisch aus Claudes eigener Statusdatei. Abgeschickt wird nur bei `idle`, `busy` und `shell`. Alles andere, auch gar keine Angabe, zählt als Frage: So sieht es aus, solange Claude fragt, ob es dem Ordner trauen darf.
- **Der Rest ist klein, aber nicht null.** Gemessen mit Claude 2.1.357 unter Windows, 16 Freigaben: Der Eintrag stand 0 bis 19 ms in der Datei, bevor die Frage auf dem Schirm war. Offen bleibt die Zeit zwischen dem letzten Lesen und dem Enter, das durch die Konsole bei Claude ankommt.
  Der gemeldete Stand hinkte dagegen 112 bis 223 ms nach; er taugt für diese Prüfung nicht. In derselben Version bestätigte ein bloßes Enter die offene Freigabe, ein Enter mit Text im Eingabefeld nicht, und eine eingefügte 1 oder 2 wählte nichts aus. Darauf verlässt sich hier nichts, die nächste Version kann es anders halten.

**Sitzung mit einer Nachricht wecken:** `POST /ruf/openSession` mit `{sessionId, prompt?, cols, rows}`. Schläft die Sitzung, startet Claude mit der Nachricht. Läuft sie schon, etwa weil ein anderes Gerät sie eben geweckt hat,
geht die Nachricht denselben Weg wie bei `submit`, mit derselben Prüfung auf eine offene Frage und derselben Prüfung der Rechte unmittelbar davor. Vorher kam in diesem Fall nur das Terminal zurück, und der Text war verloren.

| Antwort | Bedeutung |
|---|---|
| `{ok:true, ptyId}` | angekommen. Ohne `prompt` heißt es nur: Hier ist das Terminal |
| `{ok:true, ptyId, pasted:true}` | Die Nachricht steht im Eingabefeld, das Enter blieb aus. Den Entwurf nicht zurückgeben, sonst geht er ein zweites Mal hinaus |
| `{ok:false, error}` oder ein Fehler | Niemand hat sie bekommen, der Entwurf gehört zurück ins Feld. `remote.errAsks`: Dort ist eine Frage offen |

- `pasted` ist eine Ergänzung, die Protokollnummer bleibt 1. Wer es nicht kennt, zeigt das Terminal, und dort steht der Text.
- Startet Claude gerade erst, wartet die Nachricht bis zu 20 Sekunden nach dem Start. Zuerst kommt dran, womit die Sitzung gestartet wurde. Gibt es danach noch keine Angabe von Claude, gilt das als offene Frage.
- Getipptes derselben Gegenstelle wartet hier nicht: Fragt Claude beim Start, ob es dem Ordner trauen darf, muss jemand antworten können.

**Eingaben bei kurzen Abrissen** (Zug im Tunnel, schwaches WLAN):

- Eingaben ohne Bestätigung hebt der Client bis zu 15 Sekunden auf und schickt sie nach dem Wiederverbinden der Reihe nach. Der Host übergeht, was er schon hat; nichts kommt doppelt an.
- Nach vergeblichen Versuchen wächst der Abstand bis auf 30 Sekunden, am Proxy bis auf 60. **Solange Eingaben warten oder ein Terminal offen ist, höchstens auf 2 Sekunden**, am Proxy auf 1 bis 3.
  Das gilt bis zwei Minuten nach dem Riss. Der Mindestabstand bleibt, sonst könnte ein boshafter Proxy zum Dauerwählen treiben.
  **Bekannte Grenze der Werkbank:** Ein Aufruf, der auf die Leitung wartet, zählt dabei nicht mit. Reißen mehrere kurze Leitungen hintereinander und ist kein Terminal offen, kann er nach acht Sekunden „nicht erreichbar“ melden,
  obwohl der andere PC da ist. Verloren geht nichts. In `leitung` zählen wartende Aufrufe wie offene Terminals, außer dem, was eine Ansicht von selbst nachlädt; lehnt der Proxy die Anwahl ab, bleibt es dort beim wachsenden Abstand.
- Ist eine Eingabe nach 2 Sekunden nicht bestätigt, müssen Leitung und Proxy zeigen, dass sie noch leben. Ein Funkloch schließt keine Verbindung, es verschluckt nur alles.
- **Was nicht ankam, wird gemeldet, nie still verworfen:** Terminal und Zahl der Zeichen, einmal je Terminal. Den Text zeigt die Meldung nicht, er kann ein Passwort sein.
  Was ein Terminal von selbst schickt, zählt nicht.
- **Angekommen, aber abgelehnt:** Ist das Terminal eben zu Ende gegangen oder nicht mehr freigegeben, nennt die Bestätigung die Nummern dieser `write`: `{a:12, no:[11,12]}`. Auch das wird gemeldet. Nach einem Abriss kommen die letzten
  50 noch einmal; Nummern, auf die der Client nicht mehr wartet, überliest er. Eine Ergänzung: Ein älterer Host schweigt dazu, ein älterer Client überliest es.

**Eine Taste gilt der Frage, die man sieht** (`src/kern/fragen.ts`). Sehen zwei Geräte dieselbe Sitzung, hat eines Frage 1 vielleicht schon beantwortet, während das andere sie noch zeigt.
Dessen „1“ erteilte sonst die nächste Freigabe, die dort noch niemand gesehen hat, oder stünde am Anfang des nächsten Auftrags. Eine Ergänzung, die Protokollnummer bleibt 1:

- Der Host schickt im Strom von `/terminal` eine Marke, sobald eine Frage 300 ms ruhig dasteht (malt Claude ohne Pause weiter, eine Sekunde nach dem ersten Bild; bringt eine Taste kein neues Bild, nach drei Sekunden).
  Vorher ist alles Ausgegebene schon hinaus: Wer die Marke hat, hat auch das Bild. Fragt Claude nichts mehr, kommt `{q:''}`; nach einem Abriss kommt die geltende Marke noch einmal.
- Der Client schickt sie mit jedem `write` zurück, als Viertes in der Zeile: `[12, 'write', [<Terminal>, '1'], {q:'<Marke>'}]`, ohne Frage `q:''`. `once:true` steht bei einer Antwort, die nur dieser Frage gelten soll (Antworttasten der Apps).
- Der Host vergleicht unmittelbar vor dem Schreiben, mit einem frischen Blick in Claudes Statusdatei: dieselbe Frage, und seither kam keine Eingabe von einem anderen Gerät. Sonst ist nichts geschrieben, und die Quittung nennt die Nummer: `{a:12, q:[12]}`.
  Ist gerade nichts offen, darf Getipptes hinein, eine Antwort mit `once` nicht; ebenso wenig eine Taste für eine Frage, die eben jemand anderes beantwortet hat.
- Eigene Tasten entwerten die eigene Marke nicht, sonst käme beim Tippen jedes zweite Zeichen zurück. Eine Antwort mit `once` gilt genau einmal. Was ein Terminal von selbst schickt (Kennung, Blick, Maus), prüft niemand.
- Beim Start gibt es noch keine Angabe von Claude, vielleicht fragt es nach dem Ordner. Vorausgetipptes darf hinein, eine Antwort mit `once` nur mit Marke.
- Am Fenster des Hosts selbst gilt eine kleinere Regel: Hat zuletzt ein anderes Gerät geantwortet und die nächste Frage steht noch keine 300 ms da, verfällt die Taste. Sonst ist es ein Terminal wie jedes andere.
- Ein älterer Host überliest das Vierte, ein älterer Client schickt keines: Dann gilt eine Taste wie bis 1.2.1 dem, was gerade gefragt wird.
- **Gemessen** mit Claude 2.1.358 unter Windows: Die Marke kam 324 und 331 ms, nachdem die Frage in der Datei stand. Nach der Antwort am PC wurde dieselbe Antwort vom zweiten Gerät nach 0, 100, 400 und 900 ms jedes Mal abgelehnt.
  Offen bleibt der Augenblick zwischen der Prüfung und der Taste, die durch die Konsole bei Claude ankommt. Und dass ein Bild auf einem Gerät steht, heißt nicht, dass es jemand gelesen hat; darum behalten die Apps ihre eigene Sperre nach einer Antwort.

**Lebt ein Terminal noch?** Das sagt die Liste aus `terms`, nicht die Leitung zum Terminal. An einem Tab im Hintergrund hängt keine Leitung, und ein Ende während eines Abrisses oder eines Neustarts der Quelle meldet niemand nach.
Die Werkbank fragt die Liste darum auf jeder neuen Leitung ab und immer, wenn sich Freigabe, Projekte oder laufende Sitzungen geändert haben, und vergleicht sie mit allem, was ihre Oberfläche offen hält:

- **In der Liste und läuft:** Es geht weiter. War es zwischendurch weg, kommt sein ganzer Inhalt neu.
- **In der Liste mit `exited`, oder `{t:'ende'}`, oder `{e}`:** zu Ende, endgültig.
- **Nicht in der Liste, oder `/terminal` antwortet mit 403 oder 404:** gerade nicht zu haben. Der Host sagt absichtlich nicht, ob es zu Ende oder nur nicht mehr freigegeben ist: Das verriete, was in einem ausgeblendeten Projekt läuft.
  Der Client hält es nicht für beendet, sondern fragt weiter. Fehlt auch das Projekt, heißt es „nicht mehr freigegeben“; ist das Projekt da, „beendet“.

**Strom von `/terminal`:** eine JSON-Zeile je Ereignis. Wer nach einem Abriss wiederkommt, schickt `x-ab: <id>:<Stelle>`; kennt der Host den Strom noch, geht es genau dort weiter, sonst beginnt er neu.

| Zeile | Bedeutung |
|---|---|
| `{n:id}` | ein neuer Strom, alles Bisherige gilt nicht mehr. Kommt auch mittendrin, wenn der Leser nicht nachkam |
| `{w:id}` | derselbe Strom geht weiter, ab der Stelle aus dem Kopf `x-ab: <id>:<Stelle>` |
| `{v:N}` | folgt genau einmal auf jedes `n` und `w`, vor dem ersten Inhalt: Bis zur Stelle N ist es Verlauf, danach läuft es |
| `{d:text}`, `{s:[spalten,zeilen]}` | Ausgabe und neue Größe |
| `{q:marke}` | die Frage mit dieser Marke ist jetzt zu sehen, `''` = keine mehr (oben). Zählt nicht mit |
| `{e:code}` | das Programm ist beendet |

N zählt wie `x-ab` ab dem Anfang des Stroms: jede Einheit eines Textes in UTF-16 eins, eine Größe eins. Ein `{d}` kann über N hinausreichen. Nach `{w}` ist N mindestens die Stelle aus `x-ab`; sind beide gleich,
gibt es nichts nachzuholen. **Was bis N gefragt wird** (Kennung, Cursor, Farben), **beantwortet der Client nicht:** Es ist längst erledigt, und die Antwort stünde als getippter Text in der Shell.
Wer in ein eben gestartetes Terminal als Erster sieht und tippen darf, bekommt N noch vor dem ersten Text: Dort warten Shell und Claude auf Antworten, und sonst gibt sie niemand. Ein Host ohne diese Zeile sagt nichts dazu; wer sie nicht kennt, überliest sie, wie jede andere Zeile, die er nicht kennt.

**Was der Absender aufgegeben hat, geschieht nicht mehr.** Sonst endete eine Sitzung, nachdem es schon hieß, es ging nicht.

- Ein Aufruf wartet höchstens acht Sekunden auf eine Leitung, einer an mehrere Gegenstellen drei. Danach geht er nicht mehr hinaus, und wiederholt wird er nie.
- Eine Anfrage an eine Web-App endet mit der Verbindung des Browsers, auch wenn sie noch auf die Leitung wartet.
- Der Host führt einen Aufruf nicht aus, dessen Strom schon zu ist. Stand sein PC länger als 16 Sekunden still, etwa im Schlaf, schließt er jede Leitung, bevor er daraus liest: Der Client hat sie
  spätestens nach 20 Sekunden aufgegeben und gemeldet, es sei dabei abgerissen. War die Pause kürzer, kann es noch geschehen; darum rät die Meldung, nachzusehen.
- Nur Aufnahmen warten auf ihre Gegenstelle, so lange es dauert.
- Reißt die Leitung, scheitert alles, was gerade läuft, sofort, auch wenn der Anfang der Antwort schon da ist. Beim Verbinden hat jeder Schritt seine eigene Frist: 15 Sekunden für die Zusage des Proxys, 20 bis die andere Seite abhebt, 15 für den Schlüsseltausch, 25 für jedes Stück bis zum ersten ganzen Stand, denn über ein schwaches Netz dauert ein großer länger. Danach kommt der nächste Versuch.

**Dienst ohne Fenster:** Mit `HubOptions.dials: false` wählt ein Hub niemanden an und leitet den Zustand aller Gegenstellen genauso ab. Zwei solche Dienste
miteinander zu koppeln bringt nichts: Keiner ruft an, beide bleiben offline.

**Grenzen:** Eine Nachricht hat höchstens 64 MB und 1,5 Millionen Werte, `/hallo` 100 000 Bytes. Gezählt werden `{`, `[` und `,` außerhalb von Texten, bevor `JSON.parse` sie sieht: Aus erlaubten
64 MB voller `{},` würden im Speicher über 2 GB. Darüber trennt der Leser, oder der Aufruf scheitert.

Der Stand reist als Unterschied je Eintrag, höchstens alle 400 ms, nie als ganze Liste: 380 Sitzungen ändern sich alle paar Sekunden.

## 4. Was entfernt geht und wie

- **Sitzungen, Terminals, Verlauf, Suche, Parken, Herholen, Links, Sitebin, Ansprechpartner, Meetings, Assets:** wie lokal, der Aufruf reist zur Gegenstelle.
- **Dateien ablegen, Bild einfügen:** wird hochgeladen; der Pfad, der im Terminal landet, gilt auf dem PC des Agents.
- **Öffnen im Explorer:** gibt es nur lokal. Entfernte Dateien öffnet Werkbank als Kopie.
- **Web-Apps:** ein lokaler Port auf `127.0.0.1`, getunnelt. Braucht „arbeiten“. Diesen Port erreicht jede Webseite im Browser, darum prüft Werkbank Host und
  Herkunft jeder Anfrage, und jede Verbindung trägt nur eine: Browser schicken über eine offene auch Anfragen fremder Seiten. In TLS sieht Werkbank nicht hinein:
  Eine https-App ist so offen wie am eigenen PC, sobald jemand ihr Zertifikat im Browser angenommen hat.
  Anmelden mit dem Windows-Konto (NTLM) geht bei Apps von drüben nicht: Das gilt je Verbindung, und die endet hier nach jeder Anfrage.
- **Aufnahme für ein entferntes Projekt:** nimmt auf dem PC auf, an dem man sitzt, und lädt sie danach ins Projekt. Ist die Gegenstelle weg, wartet sie.
- **Neues Projekt:** auf jedem PC möglich, der „alle Projekte“ und „arbeiten“ freigibt; der Ordner wird dort ausgesucht.
- **Farbe, Anheften, Ausblenden** eines entfernten Projekts sind Ansichtssache und bleiben lokal.
- **Terminalgröße:** Wer zuletzt tippt oder hineinklickt, bestimmt sie. Die anderen sehen das Terminal in dieser Größe. Eine Größe, die ohne Leitung oder bei „nur ansehen“ nicht hinausging, schickt der Client einmal nach.
- **Speicheranzeige und Aufräumen** zählen diesen PC; entfernte sind im Aufräumen als eigene Gruppe wählbar.
- **Verbrauch:** Tokens zählt jeder PC selbst und nennt nur Summen seiner freigegebenen Projekte. Limits des Claude-Kontos zeigt er, wenn der eigene Schalter der Verbindung es erlaubt (`ShareRule.limits`,
  ohne Angabe: nur bei „alle Projekte“). Konten, die er selbst nur von einer dritten Gegenstelle kennt, gibt er nicht weiter.
- **Offline:** Projekte bleiben blass in der Liste, Verbindungen kommen von selbst zurück.

## 5. Sprachen

- `src/shared/i18n/<sprache>/<bereich>.json`, Deutsch ist die Vorlage. `t('bereich.schluessel', {…})`, Mehrzahl über `{ "one": …, "other": … }` und `n`,
  eingebettete Elemente über `<T k p/>` (`src/renderer/T.tsx`). `npm test` prüft Vollständigkeit und Platzhalter.
- Schlüssel sind kurz, englisch, in camelCase und sagen, wofür der Text steht (`parkedToast`), nicht was darin steht.
- **Nie Sätze aus Bruchstücken zusammensetzen.** Ein Satz ist ein Schlüssel, Varianten sind eigene Schlüssel.
- `t()` nie beim Laden eines Moduls aufrufen. Listen mit Texten sind Funktionen oder enthalten Schlüssel.
- Meldungen aus dem Hauptprozess reisen als Baustein (`msg('main.folderGone', {dir})`), erst die Oberfläche macht Text daraus (`tx`).
- Interne Werte wie `'hier'`, `'extern'`, `'tag'` sind keine Texte und bleiben.
- Englisch: britische Rechtschreibung, Sätze wie von einem Menschen, der Werkzeuge baut. Kurz, aktiv, Satzschreibung statt Title Case, keine Floskeln.
  Feste Begriffe: Tafel = Board, Braucht dich = Needs you, geparkt = parked, parken = park, wecken = wake, Agent = agent, Asset = asset,
  Ansprechpartner = Contacts, Laufende Apps = Running apps, Aufnahme = recording, Sitzung = session, Gegenstelle = named by its device name,
  Verbindungen = Connections, ansehen = view, arbeiten = work, Freigabe = what you share, Mitgeben = Hand over, Hierher holen = Bring here,
  Aufräumen = Tidy up, Sprungsuche/Springe zu = Jump to. Tasten: Strg = Ctrl, Umschalt = Shift, Leertaste = Space, Alt = Alt.
- Bei neuen Sprachen bleiben die deutschen Texte die Vorlage.
