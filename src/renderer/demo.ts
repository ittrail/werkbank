/** Erfundene Daten, damit sich die Oberfläche ohne Electron im Browser öffnen und prüfen lässt. Kein echter Kunde, keine echte Sitzung. */
import type { Api, TermInfo } from '../shared/api';
import type { AnswerHit, Asset, Contact, History, Link, Meeting, Pairing, PeerInfo, Plan, Project, RemoteState, RunningApp, Session, ShareRule, SitebinSite, State, Tokens, Turn, Usage } from '../shared/types';
import { peerKey, peerOf, systemOf, withPeer } from '../shared/peer';
import { byNext, nextRun, planProblem } from '../shared/plan';
import { excerpt, fold, MOST, rank, wordsOf } from '../shared/suche';

/** ?lang=en zeigt auch die Beispieldaten englisch, damit Bildschirmfotos aus einem Guss sind. Kennungen bleiben gleich. */
const query = new URLSearchParams(location.search), wish = query.get('lang') as State['settings']['language'] | null;
const english = (wish ?? navigator.language).startsWith('en'), l = (de: string, en: string): string => (english ? en : de);

const now = Date.now(), min = 60_000, h = 60 * min, day = 24 * h;
/** ?system=darwin|linux zeigt die Oberfläche, wie sie dort aussieht, samt Pfaden. Die Kennungen der Projekte bleiben überall dieselben, sonst fände sie die Vorschau nicht. */
const system = systemOf(query.get('system')), unix = system !== 'win32', home = system === 'darwin' ? l('/Users/eva', '/Users/eve') : unix ? l('/home/eva', '/home/eve') : l('C:\\Users\\du', 'C:\\Users\\you');
const slug = (name: string): string => `C:\\Projects\\${name.toLowerCase().replace(/ /g, '-').replace(/ä/g, 'ae').replace(/ü/g, 'ue').replace(/ö/g, 'oe').replace(/ß/g, 'ss')}`;
const rootOf = (dir: string): string => (unix ? dir.replace('C:\\Projects\\', `${home}/${system === 'darwin' ? l('Projekte', 'Projects') : l('projekte', 'projects')}/`) : dir);
const sub = (dir: string, ...names: string[]): string => [dir, ...names].join(dir.startsWith('/') ? '/' : '\\');
const P = (de: string, en: string, hue: number, mark: string, ago: number, extra: Partial<Project> = {}): Project => ({ id: slug(de).toLowerCase(), name: l(de, en), root: rootOf(slug(l(de, en))), dirs: [], hue, mark, pinned: false, hidden: false, lastActivity: now - ago, ...extra });
const projects = [
  P('Seilbahn Leitstand', 'Cable Car Control', 7, l('SL', 'CC'), 2 * min, { pinned: true }), P('Postkorb', 'Mailroom', 0, l('PK', 'MR'), 4 * min), P('Tischlerei Moser', 'Moser Joinery', 1, l('TM', 'MJ'), 26 * min), P('Physio Pläne', 'Physio Plans', 10, 'PP', 70 * min), P('Lagerwaage', 'Warehouse Scale', 5, l('LW', 'WS'), 3 * h),
  P('Wetterstation', 'Weather Station', 6, l('WS', 'WE'), 8 * h), P('Rezeptbuch', 'Recipe Book', 9, 'RB', 20 * h), P('Kassa Terminal', 'Till Terminal', 11, l('KT', 'TT'), 26 * h), P('Vereinsheft', 'Club Magazine', 8, l('VH', 'CM'), 2 * day), P('Brunnenpegel', 'Well Gauge', 4, l('BP', 'WG'), 3 * day), P('Hausbuch', 'House Ledger', 2, l('HB', 'HL'), 6 * day), P('Almkarte', 'Pasture Map', 3, l('AK', 'PM'), 9 * day),
  P('Fahrtenbuch', 'Mileage Log', 7, l('FB', 'ML'), 44 * day), P('Etikettendruck', 'Label Printing', 0, l('ED', 'LP'), 80 * day),
];
/* Gegenstellen: Auf dem Büro-PC darf man arbeiten, bei Nora nur ansehen, Anna ist seit gestern weg, der dritte ist nicht auf demselben Stand. ?remote=leer|link|linkKurz|ziffern|gast|warten|zustaende|handy|server stellt andere Lagen her, ?viele füllt die Projektliste auf. */
const scene = query.get('remote') ?? '';
const peerId = (c: string): string => c.repeat(52);
const OFFICE = peerId('b'), ANNA = peerId('a'), NORA = peerId('n'), HALL = peerId('h'), OLD = peerId('t');
const FAR = (peer: string, p: Project, extra: Partial<Project>): Project => ({ ...p, id: withPeer(peerKey(peer), p.id), root: slug(p.name), peer, ...extra }); // die anderen PCs laufen unter Windows
if (scene !== 'leer') projects.push(
  FAR(OFFICE, P('Fuhrpark', 'Vehicle Fleet', 3, l('FP', 'VF'), 9 * min), { level: 'arbeiten', ...(scene === 'server' ? { root: l('/srv/fuhrpark', '/srv/vehicle-fleet') } : {}) }), // server: ein Dienst unter Linux statt eines PCs
  FAR(ANNA, P('Weinkeller', 'Wine Cellar', 9, l('WK', 'WC'), 31 * h), { level: 'lesen', offline: true }),
  FAR(NORA, P('Filmarchiv', 'Film Archive', 6, l('FA', 'FA'), 6 * min), { level: 'lesen' }));
const id = (n: number) => projects[n].id;
let sn = 0;
const S = (p: number, title: string, ago: number, lastPrompt: string, o: Partial<Session> = {}): Session => ({ id: projects[p].peer ? withPeer(peerKey(projects[p].peer!), `demo-${++sn}`) : `demo-${++sn}`, projectId: id(p), cwd: projects[p].root, title, icon: '✳', lastPrompt, lastActivity: now - ago, createdAt: now - ago - 5 * h, keep: false, ...o });
const live = (status: 'busy' | 'idle' | 'waiting' | 'shell', memMB: number, where: 'hier' | 'extern' = 'extern', waitingFor?: string) => ({ live: { pid: 4000 + sn, status, where, memMB, waitingFor, startedAt: now - 9 * h, statusAt: now - 4 * min } });
const sessions: Session[] = [
  S(0, l('Störmeldungen nach Stütze gruppieren', 'Group alarms by tower'), 2 * min, l('gruppier die störmeldungen nach stütze und zeig pro stütze nur die letzte', 'group the alarms by tower and only show the latest one per tower'), { ...live('busy', 412, 'hier'), icon: '◐', ptyId: 'demo-pty', cwd: sub(projects[0].root, 'server') }),
  S(0, l('Schichtübergabe als PDF', 'Shift handover as PDF'), 11 * min, l('soll ich die unterschrift digital oder als feld zum ausdrucken machen?', 'should the signature be digital or a box on the printout?'), { ...live('waiting', 388, 'extern', 'permission prompt'), attention: { reason: 'waiting', at: now - 11 * min }, cwd: sub(projects[0].root, 'bericht') }),
  S(0, l('Windmesser anbinden', 'Connect the wind gauge'), 3 * h, l('der sensor liefert m/s, die anzeige braucht km/h', 'the sensor sends m/s, the display needs km/h'), live('idle', 356)),
  S(0, l('Rechte für Betriebsleiter', 'Permissions for the site manager'), 2 * day, l('betriebsleiter dürfen quittieren, maschinisten nur lesen', 'managers may acknowledge, operators can only read')),
  S(0, l('Kartenansicht der Trasse', 'Map view of the line'), 4 * day, l('nimm die gpx von der vermessung als grundlage', 'use the gpx from the survey as a base')),
  S(0, l('Alarmton unterdrücken in der Nacht', 'Mute the alarm sound at night'), 5 * day, l('zwischen 22 und 6 uhr nur blinken', 'only blink between 10 pm and 6 am')),
  S(0, l('Datenbank auf Postgres umstellen', 'Move the database to Postgres'), 12 * day, l('migrationsskript plus rückweg', 'migration script plus a way back')),
  S(1, l('Regeln für Absender', 'Rules for senders'), 4 * min, l('wenn rechnung im betreff steht, in den ordner buchhaltung', 'if the subject says invoice, move it to accounting'), { ...live('idle', 402, 'hier'), attention: { reason: 'done', at: now - 4 * min } }),
  S(1, l('Anhänge aus alten Mails holen', 'Pull attachments from old mail'), 40 * min, l('nur pdf und nur ab 2024', 'pdf only, and only since 2024'), { ...live('shell', 371), icon: '◑' }),
  S(1, l('Suche ist zu langsam', 'Search is too slow'), 28 * h, l('miss zuerst, bevor du etwas umbaust', 'measure first, before you rebuild anything'), live('idle', 344)),
  S(1, l('Unterschrift je Konto', 'Signature per account'), 3 * day, l('pro konto eine eigene signatur mit bild', 'a separate signature with a picture for each account')),
  S(2, l('Konfigurator für Küchenfronten', 'Configurator for kitchen fronts'), 26 * min, l('die eiche schaut zu gelb aus, nimm das foto vom musterbrett', 'the oak looks too yellow, use the photo of the sample board'), { ...live('idle', 390, 'hier') }),
  S(2, l('Angebot aus Aufmaß rechnen', 'Quote from measurements'), 5 * h, l('kantenlänge mal laufmeterpreis plus beschläge', 'edge length times price per metre plus fittings'), live('idle', 333)),
  S(2, l('Impressum und Datenschutz', 'Legal notice and privacy'), 6 * day, l('vorlage liegt im ordner recht', 'the template is in the legal folder')),
  S(3, l('Übungsvideos schneiden', 'Cut the exercise videos'), 70 * min, l('jede übung maximal 20 sekunden, ohne ton', '20 seconds per exercise at most, no sound'), { ...live('busy', 455), icon: '◑' }),
  S(3, l('Plan als Ausdruck A4', 'Plan as an A4 printout'), 27 * h, l('zwei übungen pro zeile, grosse schrift', 'two exercises per row, large type')),
  S(4, l('Waage über serielle Schnittstelle', 'Scale over the serial port'), 3 * h, l('COM3 9600 8N1, sie schickt alle 200 ms', 'COM3 9600 8N1, it sends every 200 ms'), { ...live('idle', 318), keep: true }),
  S(4, l('Etikett mit Strichcode', 'Label with barcode'), 4 * day, l('code 128, 58 mm breite', 'code 128, 58 mm wide')),
  S(5, l('Luftdruckkurve glätten', 'Smooth the pressure curve'), 8 * h, l('gleitender mittelwert über 15 minuten', 'moving average over 15 minutes'), live('idle', 301)),
  S(6, l('Mengen auf Personen umrechnen', 'Scale amounts to servings'), 20 * h, l('eier immer aufrunden', 'always round eggs up')), S(7, l('Tagesabschluss drucken', 'Print the end-of-day report'), 26 * h, l('summe je steuersatz getrennt', 'separate totals per tax rate'), live('idle', 297)),
  S(8, l('Inserate platzieren', 'Place the adverts'), 2 * day, l('halbe seite rechts unten', 'half a page, bottom right')), S(9, l('Pegelwarnung per SMS', 'Water level warning by text'), 3 * day, l('ab 180 cm, höchstens eine pro stunde', 'from 180 cm, one per hour at most')), S(10, l('Belege einscannen', 'Scan receipts'), 6 * day, l('datum und betrag erkennen', 'recognise date and amount')), S(11, l('Höhenlinien einfärben', 'Colour the contour lines'), 9 * day, l('alle 100 meter kräftiger', 'stronger every 100 metres')),
  S(12, l('Export für die Steuer', 'Export for the tax return'), 44 * day, l('kilometer je zweck', 'mileage per purpose')), S(13, l('Druckerprofil 58 mm', 'Printer profile 58 mm'), 80 * day, l('rand links 2 mm', 'left margin 2 mm')),
  ...(scene === 'leer' ? [] : [S(14, l('Fahrer den Touren zuordnen', 'Assign drivers to tours'), 9 * min, l('wer unter 9 stunden ruhezeit hat, darf nicht vorgeschlagen werden', 'never suggest anyone with less than 9 hours of rest'), { ...live('busy', 402, 'hier'), icon: '◑' }),
    S(14, l('Tankbelege zuordnen', 'Match fuel receipts'), 5 * h, l('kennzeichen steht auf dem beleg oben rechts', 'the number plate is at the top right of the receipt')),
    S(15, l('Etikett für den Zweigelt', 'Label for the Zweigelt'), 31 * h, l('jahrgang größer, schrift bleibt', 'bigger vintage, keep the typeface')),
    S(16, l('Vorschaubilder aus 16-mm-Rollen', 'Thumbnails from 16 mm reels'), 6 * min, l('nimm das erste bild nach dem startband', 'take the first frame after the leader'), { ...live('busy', 0, 'hier'), icon: '◐', ptyId: withPeer(peerKey(NORA), 'film-pty') }),
    S(16, l('Titel und Jahr aus dem Karteikasten', 'Titles and years from the card index'), 27 * h, l('handschrift zuerst, dann die getippten karten', 'handwriting first, then the typed cards'))]),
];
/** Kennung, wie sie bei Projekten auf einem anderen PC ankommt */
const at = (p: number, ident: string): string => (projects[p].peer ? withPeer(peerKey(projects[p].peer!), ident) : ident);
const A = (n: number, p: number, name: string, kind: Asset['kind'], by: Asset['by'], ago: number, size = 48_000): Asset => ({ id: at(p, `d${n}`), projectId: id(p), name, path: sub(projects[p].root, name), kind, by, at: now - ago, size });
const assets = [
  A(1, 0, l('Leitstand Entwurf 3.png', 'Control room draft 3.png'), 'image', 'claude', 20 * min, 412_000), A(2, 0, l('Foto Stütze 4.jpg', 'Photo tower 4.jpg'), 'image', 'du', 2 * h, 2_310_000), A(3, 0, l('Trasse mit Höhenprofil.png', 'Line with elevation.png'), 'image', 'claude', 6 * h, 280_000), A(4, 0, l('Schaltschrank innen.jpg', 'Inside the switch cabinet.jpg'), 'image', 'du', 27 * h, 3_100_000),
  A(5, 0, l('Schichtprotokoll Vorlage.pdf', 'Shift log template.pdf'), 'pdf', 'du', 29 * h, 96_000), A(6, 0, l('Anbindung Windmesser.md', 'Connecting the wind gauge.md'), 'markdown', 'claude', 3 * h, 7_400), A(7, 0, l('Störcodes.csv', 'Fault codes.csv'), 'table', 'du', 3 * day, 18_200), A(8, 0, l('Übergabe Betriebsleiter.docx', 'Handover site manager.docx'), 'office', 'claude', 4 * day, 61_000),
  A(9, 2, l('Musterbrett Eiche.jpg', 'Oak sample board.jpg'), 'image', 'du', 30 * min, 1_900_000), A(10, 2, l('Front in drei Hölzern.png', 'Front in three woods.png'), 'image', 'claude', 25 * min, 640_000), A(11, 1, l('Regelwerk Absender.md', 'Sender rules.md'), 'markdown', 'claude', 5 * min, 3_100),
  ...(scene === 'leer' ? [] : [A(12, 16, l('Rolle 12, Startband.jpg', 'Reel 12, leader.jpg'), 'image', 'claude', 8 * min, 910_000), A(13, 16, l('Rolle 31, Hafen.jpg', 'Reel 31, harbour.jpg'), 'image', 'claude', 9 * min, 870_000), A(14, 16, l('Karteikasten.csv', 'Card index.csv'), 'table', 'du', 27 * h, 22_000), A(15, 14, l('Tourenplan.pdf', 'Tour plan.pdf'), 'pdf', 'claude', 5 * h, 120_000)]),
];
const L = (n: number, p: number, title: string, url: string, ago: number, pinned = false, by: Link['by'] = 'claude'): Link => ({ id: at(p, `l${n}`), projectId: id(p), title, url, pinned, manual: pinned, by, at: now - ago });
const links = [L(1, 0, l('Seilbahnverordnung, Fassung 2026', 'Cableway regulation, 2026 edition'), 'https://www.example.org/recht/seilbahnverordnung-2026', 5 * day, true, 'du'), L(2, 0, l('Datenblatt Windmesser W120', 'Data sheet wind gauge W120'), 'https://www.example.com/datenblatt/w120.pdf', 3 * h, true), L(3, 0, l('Modbus-Register für Einsteiger', 'Modbus registers for beginners'), 'https://www.example.org/wiki/modbus-register', 3 * h), L(4, 0, '', 'https://www.example.net/forum/postgres-zeitreihen-partitionieren', 12 * day), L(5, 2, l('Holzarten und Farbtöne', 'Wood species and shades'), 'https://www.example.org/holz/farbtoene', 26 * min), ...(scene === 'leer' ? [] : [L(6, 16, l('Bildraten bei 16 mm', 'Frame rates for 16 mm'), 'https://www.example.org/film/16mm-bildraten', 40 * min, true)])];
const W = (n: number, p: number, name: string, dom: string, ago: number, pw = false): SitebinSite => ({ id: `w${n}`, projectId: id(p), name, url: `https://${dom}.example.org/`, domains: [`${dom}.example.org`], isProtected: pw, hasPassword: pw, editUrl: '', at: now - ago, manual: false });
const sitebin = [W(1, 0, l('Leitstand Klickmuster', 'Control room click dummy'), 'leitstand-muster', 20 * min, true), W(2, 0, l('Schulungsunterlage', 'Training material'), 'leitstand-schulung', 6 * day), W(3, 2, l('Entwurf Tischlerei', 'Draft for the joinery'), 'moser-entwurf', 25 * min, true)];
const contacts: Contact[] = [
  { id: 'c1', projectId: id(0), name: 'Katharina Beispiel', role: l('Betriebsleitung', 'Site manager'), company: l('Bergbahn Musterkogel', 'Samplepeak Cableways'), email: 'k.beispiel@example.org', phone: '+43 1 000 00 10', note: l('Entscheidet über den Funktionsumfang. Am besten vor 9 Uhr anrufen.', 'Decides on the scope. Best to call before 9 am.') },
  { id: 'c2', projectId: id(0), name: 'Jonas Muster', role: l('Elektrotechnik', 'Electrical engineering'), company: l('Bergbahn Musterkogel', 'Samplepeak Cableways'), email: 'j.muster@example.org', phone: '', note: l('Kennt jede Stütze und hat die Störcodes geliefert.', 'Knows every tower and supplied the fault codes.') }];
const apps: RunningApp[] = [{ id: 'a1', projectId: id(0), port: 5173, url: 'http://localhost:5173/', title: l('Leitstand', 'Control room'), process: unix ? 'node' : 'node.exe', pid: 1, sessionId: 'demo-1' }, { id: 'a2', projectId: id(2), port: 4321, url: 'http://localhost:4321/', title: l('Tischlerei Moser', 'Moser Joinery'), process: unix ? 'node' : 'node.exe', pid: 2 }];
const M = (n: number, p: number, name: string, ago: number, o: Partial<Meeting> = {}): Meeting => ({ id: `m${n}`, projectId: id(p), name, dir: '', at: now - ago, durationS: 2534, audio: [{ kind: 'mic', file: 'mic.mp3', offsetS: 0 }, { kind: 'system', file: 'system.mp3', offsetS: 0.2 }], videos: [{ id: 'v1', file: 'v.mp4', startS: 320, stopS: 1480, width: 1920, height: 1080 }], shots: [{ id: 's1', file: 'shot1.png', annotated: '', t: 412, description: l('Die Quittierung gehört links neben die Meldung, nicht darunter', 'The acknowledgement belongs left of the alarm, not below it') }, { id: 's2', file: 'shot2.png', annotated: '', t: 1210, description: l('Stütze 4 fehlt in der Übersicht', 'Tower 4 is missing from the overview') }], attention: [{ start: 700, end: 790 }, { start: 1800, end: 1870 }], transcript: 't.md', linked: false, ...o });
const meetings = [M(1, 0, l('Abnahme Leitstand mit Betriebsleitung', 'Control room sign-off with the site manager'), 28 * h), M(2, 0, l('Fehlerbilder Schichtprotokoll', 'Shift log error pictures'), 5 * day, { audio: [], videos: [], attention: [], transcript: '', durationS: 380, shots: [{ id: 's1', file: 'shot1.png', annotated: '', t: 40, description: l('Datum steht doppelt', 'The date appears twice') }] })];

const crashed = /neustart/.test(location.href);
if (crashed) for (const [i, w] of [[3, 'busy'], [5, 'idle'], [6, 'idle']] as const) sessions[i].lost = w;
if (query.has('viele')) for (const [i, [de, en]] of ([['Obstlager', 'Fruit Store'], ['Bootsverleih', 'Boat Hire'], ['Kinoplakate', 'Cinema Posters'], ['Schlüsselbuch', 'Key Register'], ['Bienenstand', 'Apiary'], ['Turnsaal', 'Gym Bookings'], ['Heizraum', 'Boiler Room'], ['Kursplaner', 'Course Planner'], ['Notenarchiv', 'Sheet Music'], ['Radwerkstatt', 'Bike Workshop'], ['Fotobox', 'Photo Booth'], ['Kräutergarten', 'Herb Garden'], ['Stimmzettel', 'Ballot Paper'], ['Werkzeugausgabe', 'Tool Hire'], ['Schneelast', 'Snow Load'], ['Gästebuch', 'Guest Book'], ['Fundbüro', 'Lost Property'], ['Skipass', 'Ski Pass'], ['Ersatzteile', 'Spare Parts'], ['Parkplatz', 'Car Park'], ['Chorprobe', 'Choir Practice'], ['Holzliste', 'Timber List'], ['Probenplan', 'Rehearsal Plan'], ['Kühlkette', 'Cold Chain'], ['Zeitnehmung', 'Race Timing'], ['Speisekarte', 'Menu Card'], ['Wasserzähler', 'Water Meter'], ['Hüttenbuch', 'Hut Register'], ['Leihräder', 'Rental Bikes'], ['Saatgut', 'Seed Bank'], ['Reisekosten', 'Travel Costs'], ['Stundenplan', 'Timetable'], ['Mietvertrag', 'Tenancy'], ['Schaukasten', 'Notice Board'], ['Blutspende', 'Blood Donation'], ['Tierarzt', 'Vet Practice'], ['Kartoffelernte', 'Potato Harvest'], ['Lichtsteuerung', 'Light Control'], ['Regenradar', 'Rain Radar'], ['Tombola', 'Raffle'], ['Zaunbau', 'Fencing'], ['Umzugsliste', 'Moving List'], ['Flohmarkt', 'Flea Market'], ['Sternwarte', 'Observatory'], ['Kletterhalle', 'Climbing Hall'], ['Druckerei', 'Print Shop']] as const).entries())
  projects.push(P(de, en, (i * 5 + 3) % 12, l(de, en).split(' ').map((w) => w[0]).join('').padEnd(2, l(de, en)[1]).slice(0, 2).toUpperCase(), (i + 2) * 31 * h, { hidden: i > 43 }));

// ?remote=limit: Das Limit ist ausgeschöpft, zwei Sitzungen stehen, und eine davon macht von selbst weiter
if (scene === 'limit') [11, 12].forEach((n, i) => { const limit = { kind: 'five_hour' as const, at: now - 20 * min, resets: now + 2 * h + 14 * min }; sessions[n] = { ...sessions[n], lastActivity: now - 20 * min, limit: i ? limit : { ...limit, again: limit.resets + 3 * min } }; });
const Z = (n: number, p: number, title: string, prompt: string, time: string, o: Partial<Plan> = {}): Plan => { const x: Plan = { id: at(p, `z${n}`), projectId: id(p), title, prompt, time, repeat: 'taeglich', days: [], date: '', on: true, next: 0, runs: [], ...o }; return { ...x, next: x.on ? nextRun(x, now) : 0 }; };
const plans: Plan[] = scene === 'leer' ? [] : [
  Z(1, 0, l('Störmeldungen der Nacht', 'Last night’s alarms'), l('Fass die Störmeldungen seit gestern 18 Uhr zusammen, je Stütze ein Absatz, und leg das Ergebnis als Markdown in berichte ab.', 'Summarise the alarms since 6 pm yesterday, one paragraph per tower, and save the result as Markdown in reports.'), '06:30', { repeat: 'werktags', runs: [{ at: now - 26 * h, result: 'gestartet', sessionId: 'demo-1' }, { at: now - 50 * h, result: 'ausgelassen', why: { k: 'plan.stillRunning' } }] }),
  Z(2, 1, l('Abhängigkeiten prüfen', 'Check dependencies'), l('Sieh nach veralteten Paketen, aktualisiere nur Fehlerbehebungen und lass die Tests laufen.', 'Look for outdated packages, update bug fixes only and run the tests.'), '07:00', { repeat: 'woechentlich', days: [1, 4], runs: [{ at: now - 3 * day, result: 'verpasst' }] }),
  Z(3, 4, l('Waage gegen Prüfgewicht', 'Check the scale against the test weight'), l('Vergleiche die Messwerte der Woche mit dem Prüfgewicht.', 'Compare this week’s readings with the test weight.'), '18:15', { on: false, runs: [{ at: now - 5 * day, result: 'fehlgeschlagen', sessionId: 'demo-17', why: { k: 'plan.trust' } }] }),
  Z(4, 14, l('Tourenplan für morgen', 'Tours for tomorrow'), l('Schlag die Touren für morgen vor und achte auf die Ruhezeiten.', 'Suggest tomorrow’s tours and respect the rest periods.'), '16:00', { runs: [{ at: now - 21 * h, result: 'gestartet' }] }),
].sort(byNext);
const all = (level: ShareRule['level']): ShareRule => ({ projects: 'alle', ids: [], level }), some = (level: ShareRule['level'], ...n: number[]): ShareRule => ({ projects: 'auswahl', ids: n.map(id), level });
const peers: PeerInfo[] = [
  { id: OFFICE, name: scene === 'server' ? l('Büro-Server', 'Office server') : l('Büro-PC', 'Office PC'), color: '#6DB8F2', status: scene === 'zustaende' ? 'verbindet' : 'verbunden', since: now - 20 * day, lastSeen: now, proxy: 'https://werkbank-proxy.ittrail.cloud', share: all('arbeiten'), granted: { projects: 'alle', level: 'arbeiten', limits: true }, watching: 1, can: ['submit', 'verbrauch', 'antworten', 'plan'] },
  { id: ANNA, name: l('Laptop Anna', "Anna's laptop"), color: '#F59AC0', status: 'offline', since: now - 6 * day, lastSeen: now - 26 * h, proxy: 'https://werkbank-proxy.ittrail.cloud', share: some('lesen', 0, 2, 5), granted: { projects: 'auswahl', level: 'lesen' }, watching: 0 },
  { id: NORA, name: l('Atelier Nora', "Nora's studio"), color: '#C3A5F5', status: 'verbunden', since: now - 3 * day, lastSeen: now, proxy: 'https://werkbank-proxy.ittrail.cloud', share: { projects: 'keine', ids: [], level: 'lesen' }, granted: { projects: 'auswahl', level: 'lesen', limits: true }, watching: 0 },
  ...(scene === 'zustaende' ? [
    { id: peerId('z'), name: l('Werkstatt-PC', 'Workshop PC'), color: '', status: 'offline', saidRemoved: true, since: now - 60 * day, lastSeen: now - 5 * h, proxy: 'https://werkbank-proxy.ittrail.cloud', share: all('lesen'), granted: null, watching: 0 },
    { id: HALL, name: l('Halle 2', 'Workshop 2'), color: '', status: 'versionen', since: now - 40 * day, lastSeen: now - 2 * h, proxy: 'https://proxy.example.org', share: some('arbeiten', 4), granted: null, watching: 0 },
    { id: OLD, name: l('Altes Notebook', 'Old notebook'), color: '', status: 'getrennt', since: now - 90 * day, lastSeen: now - 3 * day, proxy: 'https://werkbank-proxy.ittrail.cloud', share: { projects: 'keine', ids: [], level: 'lesen' }, granted: null, watching: 0 }] as PeerInfo[] : []),
];
// Mit der App auf Handy und Tablet: eines bedient gerade etwas, eines liegt in der Tasche, eines ist nicht auf demselben Stand
const app = (c: string, name: string, o: Partial<PeerInfo>): PeerInfo => ({ id: peerId(c), name, color: '', role: 'client', status: 'verbunden', since: now - 5 * day, lastSeen: now, proxy: 'https://werkbank-proxy.ittrail.cloud', share: all('arbeiten'), granted: null, watching: 0, ...o });
if (scene === 'handy') peers.unshift(app('i', l('Evas Handy', "Eva's phone"), { watching: 2 }), app('d', l('Tablet Werkstatt', 'Workshop tablet'), { status: 'offline', lastSeen: now - 3 * h, share: some('lesen', 0, 2, 5) }), app('m', l('Altes Handy', 'Old phone'), { status: 'versionen', lastSeen: now - 2 * day, share: some('arbeiten', 0) }));
const demoLink = 'https://werkbank-proxy.ittrail.cloud/koppeln#AXpTyGJMuHbEL31IeL2HPcHyGcFRl1SPnXNYvMIHa_2o76umfXfKm_r5kJP1VrT-1FJors_6ILi8IHn5kxsC7tVO_HbkQfyy_KV5zjR3j1tw';
const pairing: Record<string, Pairing> = {
  // So lang wie möglich: ein eigener Proxy mit einem Zugangscode von 64 Zeichen. Üblich ist linkKurz, der Standardproxy mit dem öffentlichen
  link: { role: 'eingeladen', step: 'wartet', link: `${demoLink.replace(/\/\/[^/]+/, '//proxy.example.org')}~QH4x2p${'uV9sWk3TzR'.repeat(9).slice(0, 86)}`, ownCode: true, expires: now + 14 * min + 32_000, share: all('arbeiten') },
  linkKurz: { role: 'eingeladen', step: 'wartet', link: `${demoLink}~GH4x2p${'uV9sWk3TzR'.repeat(4).slice(0, 33)}`, expires: now + 14 * min + 32_000, share: some('lesen', 0, 2, 5) },
  ziffern: { role: 'eingeladen', step: 'bestaetigen', link: demoLink, expires: now + 13 * min, peerName: l('Werkstatt Lena', "Lena's workshop"), code: '318402', share: some('lesen', 0, 2, 5) },
  gast: { role: 'beigetreten', step: 'bestaetigen', peerName: l('Werkstatt Lena', "Lena's workshop"), code: '318402', share: some('arbeiten', 0, 1) },
  warten: { role: 'beigetreten', step: 'warteAufAndere', peerName: l('Werkstatt Lena', "Lena's workshop"), code: '318402', share: some('arbeiten', 0, 1) },
};
const remote: RemoteState = {
  enabled: scene !== 'leer', deviceName: system === 'darwin' ? l('Evas Mac', "Eva's Mac") : l('Evas PC', "Eva's PC"), deviceId: peerId('e'), proxy: scene === 'link' ? 'https://proxy.example.org' : 'https://werkbank-proxy.ittrail.cloud', proxyCode: scene === 'link' || scene === 'zustaende', proxyStatus: scene === 'leer' ? 'aus' : scene === 'zustaende' ? 'offline' : 'verbunden',
  ...(scene === 'zustaende' ? { proxyError: l('Dieser PC hat gerade kein Internet.', 'This PC is offline at the moment.') } : {}), peers: scene === 'leer' ? [] : peers, pairing: pairing[scene] ?? null,
};
const settings: State['settings'] = { claudePath: sub(home, '.local', 'bin', unix ? 'claude' : 'claude.exe'), claudeArgs: '', parkAfterMinutes: 30, roots: [rootOf('C:\\Projects\\').replace(/.$/, '')], theme: (query.get('theme') as 'auto') ?? 'auto', fontSize: 14, notify: 'symbol', autostart: false, language: wish ?? 'auto', dataDir: sub(home, 'Werkbank'), recorder: { loopback: '', mic: '', format: 'mp3', aec: true, noise: true, inputLog: false, cursor: true, fps: 10, neu: query.has('neu') } };
const accounts: State['accounts'] = scene === 'leer' ? [] : [
  { id: 'a1'.repeat(8), name: '', plan: 'Max', on: ['', OFFICE], limits: [{ kind: 'five_hour', used: scene === 'limit' ? 100 : 42, resets: now + 2 * h + 14 * min, at: now - min }, { kind: 'seven_day', used: 61, resets: now + 3 * day, at: now - min }] },
  { id: 'b2'.repeat(8), name: l('Atelier Nora', "Nora's studio"), plan: 'Team', on: [NORA], limits: [{ kind: 'five_hour', used: 86, resets: now + 50 * min, at: now - 4 * min }, { kind: 'seven_day', used: 30, resets: now + 5 * day, at: now - 4 * min }] },
];
/** Erfunden, aber jedes Mal gleich: tagsüber viel, nachts nichts, am Wochenende wenig */
const demoUsage = (peer: string, edges: number[]): Usage => {
  const first = now - 160 * day, share = peer ? 0.3 : 1, mine = st.projects.filter((p) => (peer ? !!p.peer && peerKey(p.peer) === peerKey(peer) : !p.peer)), sum = (n: number): Tokens => [n, Math.round(n * 0.7), Math.round(n * 0.02), Math.round(n * 150), Math.round(n * 7)];
  const at = (t: number): number => { const d = new Date(t), x = d.getHours(); return t < first || t > now || x < 7 || x > 21 ? 0 : (d.getDay() % 6 ? 1 : 0.2) * (1 + Math.sin(t / 7e6)) * 210_000 * share; };
  const bars = edges.slice(1).map((to, i) => { let n = 0; for (let t = edges[i]; t < to; t += h) n += at(t); return Math.round(n); }), all = bars.reduce((a, b) => a + b, 0), part = (i: number, of: number): number => Math.round((all * (of - i) * 2) / (of * (of + 1)));
  const sess = st.sessions.filter((s) => mine.some((p) => p.id === s.projectId)).slice(0, 20);
  return { since: first, ready: scene === 'liest' ? 0.4 : 1, bars: bars.map(sum), projects: mine.map((p, i) => ({ id: p.id, name: p.name, sum: sum(part(i, mine.length)) })), sessions: sess.map((s, i) => ({ id: s.id, projectId: s.projectId, title: s.title, sum: sum(Math.round(part(i, sess.length) * 0.8)) })),
    models: [['claude-opus-5-6', 0.86], ['claude-sonnet-5-6', 0.12], ['claude-haiku-5-5', 0.02]].map(([model, x]) => ({ model: model as string, sum: sum(Math.round(all * (x as number))) })) };
};
let st: State = {
  lostAt: crashed ? now - 14 * h : 0, troubles: [], accounts,
  projects, sessions: [...sessions].sort((a, b) => b.lastActivity - a.lastActivity), assets, links, sitebin, contacts, apps, scripts: [{ projectId: id(0), dir: sub(projects[0].root, 'web'), name: 'dev', command: 'npm run dev' }], meetings, plans, settings, remote, indexing: 1, answersReady: scene === 'liest' ? 0.4 : 1,
  recorder: { neu: query.has('neu'), videoReady: true, running: true, recording: false, starting: false, projectId: '', error: '', loopbacks: [l('Lautsprecher (USB) [Loopback]', 'Speakers (USB) [Loopback]'), 'Monitor [Loopback]'], mics: [l('Mikrofon (USB)', 'Microphone (USB)'), l('Kamera', 'Camera')], defaultLoopback: l('Lautsprecher (USB) [Loopback]', 'Speakers (USB) [Loopback]'), defaultMic: l('Mikrofon (USB)', 'Microphone (USB)'), hotkeysBusy: [], dir: '', t: 0, levelSystem: 0, levelMic: 0, attentionSince: null, inputs: { mouse: 0, keyboard: 0, touch: 0 }, regions: [], shots: [], attention: [] },
};
const turns = (s: Session): Turn[] => [
  { role: 'du', text: l('wir brauchen bei den störmeldungen eine übersicht, die maschinisten verlieren sonst den faden wenn fünf gleichzeitig kommen', 'we need an overview for the alarms, the operators lose track when five come in at once'), at: s.lastActivity - 50 * min },
  { role: 'claude', tools: 14, at: s.lastActivity - 44 * min, text: l('Die Meldungen kommen derzeit ungefiltert aus `alarm_log`. Bei der Auslösung am 14. waren das 63 Zeilen in vier Minuten, davon 51 Wiederholungen derselben Stütze.\n\nIch schlage zwei Stufen vor:\n\n1. **Zusammenfassen:** gleiche Stütze und gleicher Code innerhalb von 60 Sekunden zählen als eine Meldung.\n2. **Reihen:** offene Meldungen oben, quittierte darunter, jeweils die neueste zuerst.\n\nDie Rohdaten bleiben erhalten, damit die Auswertung stimmt.', 'The alarms currently come unfiltered from `alarm_log`. On the 14th that meant 63 rows in four minutes, 51 of them repeats of the same tower.\n\nI suggest two steps:\n\n1. **Merge:** the same tower and code within 60 seconds count as one alarm.\n2. **Order:** open alarms on top, acknowledged ones below, newest first in each.\n\nThe raw data stays, so the analysis remains correct.') },
  { role: 'du', text: s.lastPrompt, at: s.lastActivity - 9 * min, images: 1 },
  { role: 'claude', tools: 31, at: s.lastActivity, text: l('Erledigt. Pro Stütze steht jetzt nur die letzte Meldung, ein Klick klappt die früheren auf.\n\n| Fall | Vorher | Jetzt |\n|---|---|---|\n| Auslösung am 14. | 63 Zeilen | 5 Zeilen |\n| Normaler Betrieb | 12 Zeilen | 4 Zeilen |\n\nDie Tests laufen durch (`48 bestanden`). Offen ist, ob quittierte Meldungen nach der Schicht verschwinden sollen. Das hängt davon ab, wie ihr die Übergabe macht.', 'Done. Each tower now shows only its latest alarm, and a click unfolds the earlier ones.\n\n| Case | Before | Now |\n|---|---|---|\n| Trip on the 14th | 63 rows | 5 rows |\n| Normal operation | 12 rows | 4 rows |\n\nThe tests pass (`48 passed`). One question is open: should acknowledged alarms disappear after the shift? That depends on how you do the handover.') },
];
const G = '\x1b[38;2;140;203;155m', D = '\x1b[38;2;126;140;131m', B = '\x1b[1m', R = '\x1b[0m', Y = '\x1b[38;2;233;196;106m';
const screen = [`${D}> ${R}${sessions[0].lastPrompt}`, '', `${G}●${R} ${l('Ich schaue mir zuerst an, wie die Meldungen gespeichert werden.', 'Let me first look at how the alarms are stored.')}`, '', `${G}●${R} ${B}Read${R}(server/alarm/store.ts)`, `  ${D}⎿  ${l('214 Zeilen gelesen', 'Read 214 lines')}${R}`, '', `${G}●${R} ${B}Update${R}(server/alarm/group.ts)`, `  ${D}⎿  ${l('38 Zeilen dazu, 4 entfernt', 'Added 38 lines, removed 4')}${R}`, `      ${D}12${R}  export function latestByTower(rows: Alarm[]) {`, `      ${G}13 +  const byTower = new Map<string, Alarm>();${R}`, `      ${G}14 +  for (const r of rows) {${R}`, `      ${G}15 +    const seen = byTower.get(r.tower);${R}`, `      ${G}16 +    if (!seen || r.at > seen.at) byTower.set(r.tower, r);${R}`, `      ${G}17 +  }${R}`, '', `${G}●${R} ${B}Bash${R}(npm test -- alarm)`, `  ${D}⎿  ${l('48 bestanden, 0 fehlgeschlagen', '48 passed, 0 failed')}${R}`, '', `${Y}✻ ${l('Prüfe die Anzeige im Browser', 'Checking the display in the browser')} … (1m 12s)${R}`, '', `${D}${'─'.repeat(92)}${R}`, '> ', `${D}${'─'.repeat(92)}${R}`].join('\r\n');

let patch: (p: Partial<State>) => void = () => {};
const set = (p: Partial<State>): void => { st = { ...st, ...p }; patch(p); };
const update = <K extends 'sessions' | 'projects' | 'links' | 'contacts' | 'sitebin' | 'assets'>(k: K, ident: string, p: object): void => set({ [k]: (st[k] as { id: string }[]).map((x) => (x.id === ident ? { ...x, ...p } : x)) } as Partial<State>);
const drop = (k: 'sessions' | 'plans' | 'links' | 'contacts' | 'sitebin' | 'assets', ident: string): void => set({ [k]: (st[k] as { id: string }[]).filter((x) => x.id !== ident) } as Partial<State>);
const net = (p: Partial<RemoteState>): void => set({ remote: { ...st.remote, ...p } });
let acts: ReturnType<typeof setTimeout>[] = [];
const stop = (): void => { acts.forEach(clearTimeout); acts = []; };
const meet = (): void => {
  const p = st.remote.pairing; if (!p?.peerName) return;
  // In der Ansicht der Zustände kommt die von drüben getrennte Gegenstelle mit derselben Kennung zurück
  const peer = scene === 'zustaende' ? OLD : peerId('l');
  net({ peers: [{ id: peer, name: p.peerName, color: '', status: 'verbunden', since: Date.now(), lastSeen: Date.now(), proxy: st.remote.proxy, share: p.share, granted: { projects: 'auswahl', level: 'arbeiten' }, watching: 0 }, ...st.remote.peers.filter((x) => x.id !== peer)] });
  set({ projects: [...st.projects, FAR(peer, P('Kettensäge', 'Chainsaw', 5, l('KS', 'CS'), 3 * min), { level: 'arbeiten' })] });
};
const play = (ms: number, next: Pairing | null): void => { acts.push(setTimeout(() => { if (!st.remote.pairing) return; if (!next) meet(); net({ pairing: next }); }, ms)); };
const none = async () => '';
/** Eigene Zwischenablage; was im Terminal ankäme, sammelt __getippt für test/ui-pruefung.mjs */
let board = '';
let sized: Parameters<Api['onTermSize']>[0] = () => {}, named: Parameters<Api['onTermInfo']>[0] = () => {};
const shell: TermInfo = { id: withPeer(peerKey(OFFICE), 'demo-shell'), kind: 'shell', sessionId: '', projectId: '', name: 'zsh', icon: '', exited: false };
const known: Partial<Api> = {
  state: async () => st, onPatch: (f) => { patch = f; },
  terms: async (): Promise<TermInfo[]> => [{ id: 'demo-pty', kind: 'claude', sessionId: 'demo-1', projectId: id(0), name: '', icon: '◐', exited: false }], onTermSize: (f) => { sized = f; }, onTermInfo: (f) => { named = f; },
  // Auf dem anderen PC sitzt jemand davor und bestimmt die Größe
  replay: async (x) => { if (x === shell.id) return 'eva@buero fuhrpark % '; if (peerOf(x)) setTimeout(() => sized({ ptyId: x, cols: 96, rows: 34, mine: false, by: l('Atelier Nora', "Nora's studio") }), 60); return screen; },
  firstLook: async () => false, windowsBuild: () => 0, system: () => system,
  history: async (sid, before): Promise<History> => ({ turns: turns(st.sessions.find((s) => s.id === sid)!), before: before ? 0 : 1 }), // eine frühere Seite, dann ist Schluss
  usage: async (peer, edges) => demoUsage(peer, edges),
  search: async (q) => st.sessions.filter((s) => q.toLowerCase().split(' ').every((w) => s.lastPrompt.toLowerCase().includes(w))).map((s) => ({ sessionId: s.id, text: s.lastPrompt, at: s.lastActivity })),
  // before zeigt hier immer auf denselben Verlauf: Die Vorschau hat je Sitzung nur einen
  searchAnswers: async (q) => st.sessions.flatMap((s): AnswerHit[] => turns(s).flatMap((x) => { const text = x.role === 'claude' ? excerpt(x.text, q) : undefined; return text === undefined ? [] : [{ sessionId: s.id, text, at: x.at, before: 1, ...(fold(x.text).includes(fold(q)) && wordsOf(q).length > 1 ? { exact: true as const } : {}) }]; })).sort((a, b) => rank(b) - rank(a)).slice(0, MOST),
  openSession: async () => ({ ok: false, error: l('In der Vorschau startet keine Sitzung.', 'The preview does not start sessions.') }), newSession: async () => ({ ok: false, error: l('In der Vorschau startet keine Sitzung.', 'The preview does not start sessions.') }), openShell: async ({ projectId }) => { if (scene !== 'server' || !peerOf(projectId)) return { ok: false, error: l('In der Vorschau startet kein Terminal.', 'The preview does not start terminals.') }; setTimeout(() => named({ ...shell, projectId }), 60); return { ok: true, ptyId: shell.id }; },
  park: async (l) => { for (const x of l) update('sessions', x, { live: undefined, attention: undefined, icon: '✳' }); return l.length; },
  endExternal: async (l) => { for (const x of l) update('sessions', x, { live: undefined, attention: undefined, icon: '✳' }); return l; },
  seen: (x) => update('sessions', x, { attention: undefined }), setKeep: (x, keep) => update('sessions', x, { keep }), moveSession: (x, projectId) => update('sessions', x, { projectId }), hideSession: (x) => drop('sessions', x),
  setGoOn: async (x, on) => { const s = st.sessions.find((v) => v.id === x); if (!s?.limit) return { ok: false, error: { k: 'plan.notStopped' } }; const { again: _a, ...limit } = s.limit; update('sessions', x, { limit: on ? { ...limit, again: Math.max(Date.now(), limit.resets) + 3 * min } : limit }); return { ok: true }; },
  savePlan: async (p) => {
    const error = planProblem(p), old = st.plans.find((x) => x.id === p.id), x: Plan = { ...p, id: p.id ?? 'z' + Date.now(), title: p.title.trim() || p.prompt.trim().split('\n')[0].slice(0, 100), days: p.days ?? [], date: p.date ?? '', runs: old?.runs ?? [], next: 0 };
    if (error) return { ok: false, error };
    set({ plans: [...st.plans.filter((v) => v.id !== x.id), { ...x, next: x.on ? nextRun(x, Date.now()) : 0 }].sort(byNext) }); return { ok: true, id: x.id };
  },
  setPlan: async (x, on) => { const p = st.plans.find((v) => v.id === x), next = p && on ? nextRun(p, Date.now()) : 0; if (!p || (on && !next)) return { ok: false, error: { k: p ? 'plan.past' : 'plan.gone' } }; set({ plans: st.plans.map((v) => (v === p ? { ...p, on, next } : v)).sort(byNext) }); return { ok: true }; },
  removePlan: (x) => drop('plans', x),
  updateProject: (x, p) => update('projects', x, p), createProject: async () => id(0), cwds: async (x) => { const r = st.projects.find((p) => p.id === x)!.root; return [r, sub(r, 'server'), sub(r, 'web'), sub(r, 'bericht')]; },
  pickAssets: async () => 0, addAssets: async () => [], assetText: async () => turns(sessions[0])[1].text, assetFile: async (x, to) => { const a = st.assets.find((v) => v.id === x); if (!a) return ''; if (to === undefined || peerOf(to) === peerOf(x)) return a.path; await new Promise((ok) => setTimeout(ok, 1600)); return `C:\\Users\\buero\\Werkbank\\Assets\\${a.name}`; }, hideAsset: (x) => drop('assets', x),
  pinLink: (x, pinned) => update('links', x, { pinned }), removeLink: (x) => drop('links', x), removeSite: (x) => drop('sitebin', x), sitePassword: async () => 'nur-ein-beispiel', copySitePassword: async () => true, unlockSite: async () => false, removeContact: (x) => drop('contacts', x),
  saveContact: (c) => set({ contacts: [...st.contacts.filter((x) => x.id !== c.id), { ...c, id: c.id || 'c' + Date.now() }] }),
  removeMeeting: async () => false, renameMeeting: async (x) => ({ ok: true, id: x }), meetingText: async () => l('**Du, 00:06:52:** Schau, da steht die Quittierung unter der Meldung.\n\n**Gegenseite, 00:06:58:** Genau, und das übersehen sie. Die muss links daneben.\n\n**Du, 00:07:05:** Gut, dann rücken wir sie nach vorne.', '**You, 00:06:52:** Look, the acknowledgement sits below the alarm.\n\n**Other side, 00:06:58:** Exactly, and they miss it. It has to go to the left.\n\n**You, 00:07:05:** Fine, then we move it to the front.'),
  /* Verbindungen: Das Gegenüber ist gespielt, damit sich der ganze Ablauf durchklicken lässt. */
  remoteEnable: (on) => net({ enabled: on, proxyStatus: on ? 'verbunden' : 'aus' }), remoteSetup: async ({ code, ...p }) => { net({ ...p, ...(code === undefined ? {} : { proxyCode: !!code }) }); return { ok: true }; },
  remoteInvite: async (share) => { net({ pairing: { ...pairing.link, share, expires: Date.now() + 15 * min } }); play(6000, { ...pairing.ziffern, share }); return { ok: true, link: demoLink }; },
  remoteJoin: async (_link, share) => { net({ pairing: { role: 'beigetreten', step: 'verbindet', share } }); play(900, { ...pairing.gast, share }); return { ok: true }; },
  remoteConfirm: (same) => { const p = st.remote.pairing; if (!p) return; net({ pairing: same ? { ...p, step: 'warteAufAndere' } : null }); if (same) play(2500, null); }, remoteCancelPairing: () => { stop(); net({ pairing: null }); },
  remoteUpdate: (x, p) => net({ peers: st.remote.peers.map((v) => (v.id === x ? { ...v, ...p } : v)) }),
  remoteRemove: (x) => { net({ peers: st.remote.peers.filter((v) => v.id !== x) }); set({ projects: st.projects.filter((p) => p.peer !== x) }); },
  localUrl: async (_p, url) => url, folders: async (to, dir) => { const at = dir || (to.projectId ? st.projects.find((p) => p.id === to.projectId)?.root ?? '' : ''), sub = !at ? ['C:\\', 'D:\\'] : at === 'C:\\' ? ['Daten', 'Projects', 'Users'] : at.endsWith('Projects') ? ['drehbank', 'fuhrpark', 'lohnzettel', 'pausenplan'] : !!to.projectId && st.projects.find((p) => p.id === to.projectId)?.root === at ? ['belege', 'karten', 'server', 'web'] : [], up = at.replace(/\\[^\\]+$/, ''); return { dir: at, parent: at.length < 4 ? '' : up.length < 3 ? up + '\\' : up, dirs: sub.map((x) => (at ? `${at.replace(/\\$/, '')}\\${x}` : x)) }; },
  recorderStart: (projectId) => set({ recorder: { ...st.recorder, recording: true, projectId, t: 754, levelMic: 0.4, levelSystem: 0.62, attentionSince: 731, regions: [{ uid: 1, rect: [0, 0, 1280, 720], state: 'rec', startS: 60 }], shots: [{ id: 's1', t: 412, description: l('Quittierung gehört nach links', 'Acknowledgement belongs on the left'), marks: 2 }], attention: [{ start: 300, end: 340 }, { start: 731, end: null }] } }),
  recorderCmd: (c) => { if (c === 'stop') set({ recorder: { ...st.recorder, recording: false, regions: [], shots: [], attention: [], attentionSince: null } }); },
  saveSettings: (p) => set({ settings: { ...st.settings, ...p } }), loadLayout: async () => null, copy: (text) => { board = text; }, clipboardText: async () => board, write: (_id, data) => { ((window as any).__getippt ??= []).push(data); }, pasteImage: none, pickFolder: none, linkMeeting: none, revealPath: (x) => { if (peerOf(x)) throw new Error('Pfad von drüben'); }, meetingProtocol: async () => (unix ? sub(home, 'Werkbank', 'PROTOKOLL.md') : 'C:\\Users\\du\\Werkbank\\PROTOKOLL.md'), pathOf: () => '',
};
/** Was hier fehlt, tut in der Vorschau einfach nichts. */
export const demoApi = new Proxy(known, { get: (o, k) => (o as Record<string | symbol, unknown>)[k] ?? (() => undefined) }) as Api;

/** Gezeichnete Platzhalter statt Fotos, damit die Vorschau ohne Dateien auskommt. */
export function demoPicture(key: string): string {
  const n = [...key].reduce((a, c) => a + c.charCodeAt(0), 0), sky = ['#C9D6DC', '#DAD3C4', '#C4D3C8', '#D5CAD0'][n % 4], hill = ['#5E7466', '#7A6A55', '#4F6675', '#6F5D6B'][n % 4];
  return 'data:image/svg+xml,' + encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 200"><rect width="320" height="200" fill="${sky}"/><path d="M0 ${150 - (n % 30)} 80 ${80 + (n % 25)} 150 130 220 ${60 + (n % 30)} 320 140V200H0Z" fill="${hill}"/><path d="M20 ${50 + (n % 20)} 300 ${90 - (n % 20)}" stroke="#22302A" stroke-width="2"/><rect x="${90 + (n % 90)}" y="${74}" width="34" height="24" rx="4" fill="#B23A2E"/><path d="M150 200V${84 - (n % 10)}M142 ${84 - (n % 10)}h16" stroke="#22302A" stroke-width="5"/></svg>`);
}
