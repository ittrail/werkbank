// Fotografiert die Oberfläche mit erfundenen Daten im Browser (dist/ui muss gebaut sein). Aufruf: node test/vorschau.mjs <Zielordner> [Name …] [theme=nacht] [lang=en] [system=darwin|linux] [w=1100 h=700] [forced=1 für Windows-Kontrastfarben]
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.map': 'application/json' };
export function serve(dir = path.resolve(process.env.UI ?? path.join(import.meta.dirname, '../dist/ui')), system = 'win32') {
  return new Promise((ok) => {
    const s = http.createServer((q, a) => {
      const u = new URL(q.url, 'http://x');
      // Für Prüfer, die nur eine Adresse bekommen: /ansicht/<Name>/ öffnet die Ansicht von selbst
      const v = /^\/ansicht\/(\w+)\/(.*)$/.exec(u.pathname);
      if (v && !v[2]) { a.writeHead(200, { 'content-type': TYPES['.html'] }); a.end(fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace('<head>', '<head><script src="lage.js"></script>').replace('</body>', '<script src="ansicht.js"></script></body>')); return; }
      if (v && v[2] === 'lage.js') { a.writeHead(200, { 'content-type': 'text/javascript' }); const q = [SCENE[v[1]], system !== 'win32' && `system=${system}`].filter(Boolean).join('&'); a.end(q && `history.replaceState(null,'','?${q}')`); return; } // vor der App, denn die erfundenen Daten entstehen beim Laden
      if (v && v[2] === 'ansicht.js') { a.writeHead(200, { 'content-type': 'text/javascript' }); a.end(`const t=setInterval(()=>{if(!window.__werkbank?.dock()?.panels.length)return;clearInterval(t);window.__werkbank.setUi({introDone:${v[1] !== 'start'}});for(const [f,...a] of ${JSON.stringify(VIEWS[v[1]])})window.__werkbank[f](...a);${v[1] === 'finden' ? `(${search})(${JSON.stringify(SEARCH)}[document.documentElement.lang.slice(0,2)])` : ''}},30)`); return; }
      if (v) u.pathname = '/' + v[2];
      const f = path.join(dir, decodeURIComponent(u.pathname).replace(/\/$/, '/index.html'));
      if (!f.startsWith(dir) || !fs.existsSync(f)) { a.writeHead(404); a.end(); return; }
      a.writeHead(200, { 'content-type': TYPES[path.extname(f)] ?? 'application/octet-stream' }); fs.createReadStream(f).pipe(a);
    }).listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}/`, close: () => s.close() }));
  });
}
const FERN = '@bbbbbbbbbb~c:\\projects\\fuhrpark', FILM = '@nnnnnnnnnn~c:\\projects\\filmarchiv', WEIN = '@aaaaaaaaaa~c:\\projects\\weinkeller';
const SL = 'c:\\projects\\seilbahn-leitstand', baum = ['setUi', { open: { [SL]: true, [SL + '/assets']: true, [SL + '/sitebin']: true } }];
/** Tippt ins Suchfeld, sobald der Verlauf da ist. Läuft in der Seite. Ohne Suchwort bliebe die Blätterposition Zufall: Sie hinge daran, wie schnell der Verlauf lädt */
const SEARCH = { de: 'meldung', en: 'alarm' }, search = (word) => { const t = setInterval(() => {
  const f = document.querySelector('.find input'); if (!f || !document.querySelector('.reader .turn')) return;
  clearInterval(t); Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(f, word); f.dispatchEvent(new Event('input', { bubbles: true }));
}, 30); };
/** Springen geht am Mac mit ⌘K: Strg+Leertaste wechselt dort die Tastatur */
const jump = (p) => p.evaluate(() => document.documentElement.dataset.system).then((s) => p.keyboard.press(s === 'darwin' ? 'Meta+k' : 'Control+Space'));
/** Eine Nachricht, die noch nicht im Verlauf steht, siehe src/renderer/gespraech.ts */
let mails = 0; const mail = (text, state) => ({ id: ++mails, text, at: Date.now(), after: { at: 9e15, n: 1 }, state });
const fernVerlauf = async (p) => { await p.evaluate((id) => { const w = window.__werkbank, s = w.state().sessions.find((x) => x.projectId === id && x.ptyId); w.setUi({ reading: { [s.id]: true } }); w.openSession(s.id); }, FERN); await p.waitForSelector('.turn.claude'); };
/** Jede Ansicht der App: Aufrufe an die Oberfläche oder eine Funktion mit echter Bedienung. */
export const VIEWS = {
  tafel: [], start: [], neustart: [], terminal: [baum, ['openSession', 'demo-1']], lesen: [baum, ['openSession', 'demo-4']], extern: [['openSession', 'demo-3']],
  geteilt: [baum, ['openSession', 'demo-1'], ['openSession', 'demo-4', { side: true }]],
  agents: [['openProject', SL, 'agents']], assets: [['openProject', SL, 'assets']], apps: [['openProject', SL, 'apps']], sitebin: [['openProject', SL, 'sitebin']], links: [['openProject', SL, 'links']], kontakte: [['openProject', SL, 'contacts']], meetings: [['openProject', SL, 'meetings']],
  leer: [['openProject', 'c:\\projects\\hausbuch', 'assets']], meetingsLeer: [['openProject', 'c:\\projects\\hausbuch', 'meetings']], meetingsWayland: [['openProject', SL, 'meetings']], meetingsLeerWayland: [['openProject', 'c:\\projects\\hausbuch', 'meetings']], meetingsFern: [['openProject', FERN, 'meetings']], meeting: [['openMeeting', 'm1']], rekorder: [['openRecorder', SL]],
  aufnahme: async (p) => { await run(p, [['openRecorder', SL]]); await p.locator('.recorder .btn.main').click(); },
  rekorderNeu: [['openRecorder', SL]], aufnahmeNeu: async (p) => { await VIEWS.aufnahme(p); },
  browser: [['openUrl', SL, 'https://leitstand-muster.example.org/', 'Leitstand Klickmuster', { siteId: 'w1' }]],
  quer: async (p) => { await run(p, VIEWS.browser); await p.locator('.browser .seg button').nth(2).click(); await p.locator('.browser .rotate').click(); },
  tabletQuer: async (p) => { await run(p, VIEWS.browser); await p.locator('.browser .seg button').nth(1).click(); await p.locator('.browser .rotate').click(); },
  sprung: async (p) => { await jump(p); await p.waitForTimeout(400); },
  suche: async (p) => { await jump(p); await p.keyboard.type('stütze'); await p.waitForTimeout(500); },
  // Der Ordner des Projekts: nichts gewählt, Code, Tabelle, große Datei neben einem riesigen Ordner, STEP mit STL daneben, mehrere Ordner, nur ansehen, eigener Tab
  dateienWahl: [['openProject', SL, 'files']], dateienNurAnsehen: [['openProject', FILM, 'files']],
  dateien: (p) => ordner(p, SL, ['server', 'docs'], ['server', 'store.ts']), dateienTabelle: (p) => ordner(p, SL, ['docs'], ['docs', { de: 'Störcodes.csv', en: 'Fault codes.csv' }]), dateienGross: (p) => ordner(p, SL, ['node_modules'], [{ de: 'Messung Woche 51.log', en: 'Readings week 51.log' }]),
  dateienStep: (p) => ordner(p, SL, ['docs'], ['docs', { de: 'Halterung.step', en: 'Bracket.step' }]), dateienMehrere: (p) => ordner(p, 'c:\\projects\\tischlerei-moser', undefined, ['README.md']), dateienFern: (p) => ordner(p, FERN, ['web'], ['web', 'index.html']),
  datei: async (p) => { await ordner(p, SL, ['docs'], undefined); await p.evaluate((id) => { const w = window.__werkbank, r = w.state().projects.find((x) => x.id === id).root; w.openFile(id, r + (r[0] === '/' ? '/' : '\\') + 'README.md', { side: true }); }, SL); await p.waitForSelector('.md'); },
  dateienMenue: async (p) => { await ordner(p, SL, ['server'], ['server', 'store.ts']); await p.locator('.file-tree').focus(); await p.keyboard.press('Shift+F10'); await p.waitForSelector('.menu'); },
  modell: [['openAsset', 'd16']], modellGross: [['openAsset', 'd18']], modellSchmal: [['setUi', { sidebarOpen: false }], ['openAsset', 'd16']],
  wecken: [baum, ['openSession', 'demo-4'], ['setUi', { starting: { 'demo-4': true }, pending: { 'demo-4': [mail('Weiter mit der Störungsliste, bitte nach Stütze sortieren.', 'wartet')] } }]],
  // Das Gespräch im Verlauf einer laufenden Sitzung
  verlauf: [baum, ['openSession', 'demo-1'], ['setUi', { reading: { 'demo-1': true } }]],
  verlaufAgent: async (p) => { await run(p, VIEWS.verlauf); await p.locator('.agent-row').first().click(); await p.locator('.agent-thread .agent-row').first().click(); await p.locator('.brief button').first().click(); await p.locator('.agent-thread .turn').nth(1).waitFor(); await p.locator('.agent-row').first().evaluate((e) => e.scrollIntoView({ block: 'start' })); },
  verlaufWartet: async (p) => { await run(p, [...VIEWS.verlauf, ['setUi', { pending: { 'demo-1': [mail('Quittierte bitte nach der Schicht ausblenden.', 'eingefuegt'), mail('Und druck die Liste im Querformat.', 'fehlt')] } }]]); await p.locator('.composer textarea').fill('Danach bitte die Tests'); await p.keyboard.press('Enter'); await p.waitForSelector('.waits:not(.stuck)'); },
  verlaufFrage: async (p) => { await run(p, VIEWS.verlauf); await p.locator('.composer textarea').fill('Nimm das zweite, bitte'); },
  verlaufFern: async (p) => { await run(p, [['setUi', { open: { [FERN]: true } }]]); await fernVerlauf(p); },
  verlaufAlt: async (p) => { await fernVerlauf(p); await p.locator('.composer textarea').fill('Nur Fahrer mit Führerschein C'); },
  verlaufAbriss: async (p) => { await fernVerlauf(p); await p.locator('.composer textarea').fill('Nur Fahrer mit Führerschein C'); await p.keyboard.press('Enter'); await p.waitForSelector('.waits.stuck'); },
  verlaufSchmal: async (p) => { await run(p, [['setUi', { sidebarOpen: false }]]); await VIEWS.verlaufWartet(p); },
  verlaufAgentSchmal: async (p) => { await run(p, [['setUi', { sidebarOpen: false }]]); await VIEWS.verlaufAgent(p); },
  verlaufAnsehen: async (p) => { await p.evaluate((id) => { const w = window.__werkbank, s = w.state().sessions.find((x) => x.projectId === id && x.ptyId); w.setUi({ reading: { [s.id]: true } }); w.openSession(s.id); }, FILM); },
  finden: [['openSession', 'demo-4'], ['setUi', { find: { panel: 's:demo-4', n: 1 } }]], tasten: [['showDialog', { kind: 'keys' }]],
  rueckgaengig: async (p) => { await run(p, [['openProject', SL, 'contacts']]); await p.locator('.people .icon-btn').first().click(); await p.locator('.menu .danger').click(); },
  neu: [['showDialog', { kind: 'newAgent', projectId: SL }]], aufraeumen: [['showDialog', { kind: 'tidy' }]], einstellungen: [['showDialog', { kind: 'settings' }]], projekt: [['showDialog', { kind: 'project', projectId: SL }]],
  geben: [['showDialog', { kind: 'give', projectId: SL, text: 'x', what: 'Störcodes.csv' }]], kontakt: [['showDialog', { kind: 'contact', projectId: SL }]], holen: [['showDialog', { kind: 'takeOver', sessionId: 'demo-3' }]],
  verbindungenLeer: [['openRemote']], gegenstellen: [['openRemote']], zustaende: [['openRemote']], link: [['openRemote']], linkKurz: [['openRemote']], ziffern: [['openRemote']], handy: [['openRemote']],
  einladen: async (p) => { await run(p, [['openRemote']]); await p.locator('.conn .page-head .btn.main').click(); for (const i of [0, 3, 6]) await p.locator('.picker label').nth(i).click(); await p.locator('.choice').last().click(); },
  beitreten: async (p) => { await run(p, [['showDialog', { kind: 'join', link: 'https://werkbank-proxy.ittrail.cloud/koppeln#' + 'AX'.repeat(54) }]]); await p.locator('.dialog .choice').first().click(); },
  ziffernGast: [['showDialog', { kind: 'join' }]], warten: [['showDialog', { kind: 'join' }]],
  freigabe: async (p) => { await run(p, [['openRemote']]); await p.locator('.side-foot .btn').nth(1).click(); await p.locator('.picker input').first().focus(); },
  trennen: async (p) => { await run(p, [['openRemote']]); await p.locator('.peer .cut').first().click(); },
  handyTrennen: async (p) => { await run(p, [['openRemote']]); await p.locator('.peer .cut').first().click(); },
  // Projekte auf anderen PCs: nur ansehen, gerade weg, dort arbeiten
  nurAnsehen: async (p) => { await run(p, [['setUi', { open: { [FILM]: true, [FILM + '/assets']: true, [FILM + '/links']: true } }], ['openProject', FILM, 'assets']]); await sitzung(p, FILM, 0); },
  offline: async (p) => { await run(p, [['setUi', { open: { [WEIN]: true } }], ['openProject', WEIN, 'assets']]); await sitzung(p, WEIN, 0); },
  fern: async (p) => { await run(p, [['setUi', { open: { [FERN]: true } }], ['openProject', FERN, 'agents']]); await sitzung(p, FERN, 1); },
  // Der Tab eines Projekts, das der andere PC nicht mehr zeigt
  entzogen: [['openProject', '@bbbbbbbbbb~c:\\projects\\entzogen', 'agents']],
  // Dasselbe auf einem Dienst unter Linux: Dort gibt es keine PowerShell
  fernServer: [['openProject', FERN, 'agents']],
  menueServer: async (p) => { await run(p, VIEWS.fernServer); await p.locator('.page-head .icon-btn').last().click(); },
  fernShell: async (p) => { await run(p, VIEWS.fernServer); await p.locator('.page-head .btn').nth(1).click(); await p.waitForFunction(() => window.__werkbank.dock().activePanel?.title === 'zsh', null, { timeout: 5000 }); },
  neuFern: async (p) => { await run(p, [['showDialog', { kind: 'newAgent', projectId: FERN }]]); await p.waitForTimeout(150); await p.locator('.dialog .folders .btn').click(); },
  neuVerboten: [['showDialog', { kind: 'newAgent', projectId: FILM }]], bearbeitenFern: [['showDialog', { kind: 'project', projectId: FERN }]], farbeFern: [['showDialog', { kind: 'project', projectId: FILM }]],
  gebenFern: async (p) => { await run(p, [['showDialog', { kind: 'give', projectId: SL, text: '', what: 'Störcodes.csv', asset: 'd7' }]]); await p.locator('.pick-list ul').nth(1).locator('button').nth(1).click(); },
  verbrauch: [['setUi', { usage: { period: 'tage7', by: 'projects' } }], ['openUsage']], verbrauchLeer: [['openUsage']], verbrauchLiest: [['openUsage']],
  verbrauchGesamt: async (p) => { await run(p, [['setUi', { usage: { period: 'gesamt', by: 'models' } }], ['openUsage']]); await p.locator('.plot').focus(); await p.keyboard.press('ArrowLeft'); await p.keyboard.press('ArrowLeft'); },
  verbrauchFrei: [['setUi', { usage: { period: 'frei', step: 'tag', by: 'bars', peer: '', free: [Date.now() - 12 * 864e5, Date.now() - 2 * 864e5] } }], ['openUsage']],
  menue: async (p) => { await p.locator('.project .main').first().click({ button: 'right' }); },
  zeitplan: [['openProject', SL, 'plans']], zeitplanLeer: [['openProject', 'c:\\projects\\hausbuch', 'plans']], zeitplanFern: [['openProject', FERN, 'plans']],
  zeitplanNeu: async (p) => { await run(p, [['openProject', SL, 'plans'], ['showDialog', { kind: 'plan', projectId: SL }]]); await p.locator('dialog select').selectOption('woechentlich'); await p.locator('dialog button[type=submit]').click(); },
  zeitplanEinmal: async (p) => { await run(p, [['showDialog', { kind: 'plan', projectId: FERN }]]); await p.locator('dialog select').selectOption('einmal'); await p.locator('dialog textarea').fill('Bitte'); },
  // Das Limit ist erreicht: eine Sitzung steht nur, die andere macht von selbst weiter
  limit: async (p) => { await p.evaluate(() => { const w = window.__werkbank; w.state().sessions.filter((s) => s.limit).forEach((s, i) => w.openSession(s.id, { side: !!i })); }); },
  antworten: async (p) => { await jump(p); await p.locator('.palette input').fill(SEARCH[await p.evaluate(() => document.documentElement.lang)]); await p.waitForSelector('.quote'); await p.locator('.palette-list li[role=option].quote').first().hover(); await p.waitForSelector('.peek .md'); },
  antwortenLiest: async (p) => { await VIEWS.antworten(p); },
  stelle: async (p) => { await VIEWS.antworten(p); await p.locator('.palette-list li.quote').first().click(); await p.waitForSelector('.spot-row'); },
};
/** Das Fenster „Screenshot bearbeiten“ ist eine eigene Seite. Hier steht statt des Hauptprozesses eine erfundene Gegenstelle, mit einem gemalten Bild */
const SHOT = { bild: async () => {}, bildText: async (p) => { await p.locator('label:has([value=text])').click(); await p.locator('#bild').click({ position: { x: 90, y: 60 } }); await p.keyboard.type('Hier fehlt die Einheit'); }, bildFehler: async (p) => { await p.locator('#beschreibung').fill('Die Einheit fehlt.'); await p.locator('#fertig').click(); await p.waitForSelector('#fehler:not([hidden])'); }, bildWeg: async (p) => { await p.locator('#weg').click(); } };
const shotBridge = ({ lang, dark, marked }) => {
  const of = (c) => c.convertToBlob().then((b) => b.arrayBuffer()).then((b) => new Uint8Array(b)), en = lang === 'en';
  window.screenshot = {
    async load() {
      const c = new OffscreenCanvas(1180, 620), g = c.getContext('2d'), box = (x, y, w, h, f) => { g.fillStyle = f; g.fillRect(x, y, w, h); }, say = (t, x, y, s, f = '#22302a') => { g.fillStyle = f; g.font = `${s}px "Segoe UI", sans-serif`; g.fillText(t, x, y); };
      box(0, 0, 1180, 620, '#eef2ee'); box(0, 0, 1180, 62, '#1f4d3f'); say(en ? 'Ropeway control' : 'Seilbahn-Leitstand', 24, 40, 24, '#fff');
      (en ? ['Support 3', 'Support 4', 'Support 5', 'Valley station'] : ['Stütze 3', 'Stütze 4', 'Stütze 5', 'Talstation']).forEach((t, i) => { box(24, 90 + i * 104, 700, 88, '#fff'); say(t, 48, 142 + i * 104, 22); say(['14,2', '31,7', '12,9', '9,8'][i] + (i === 1 ? '' : ' km/h'), 560, 142 + i * 104, 22, i === 1 ? '#a3261c' : '#22302a'); });
      box(752, 90, 404, 400, '#fff'); say(en ? 'Alarms' : 'Störungen', 776, 132, 22); say(en ? 'Wind at support 4' : 'Wind an Stütze 4', 776, 176, 18); box(776, 420, 180, 46, '#1f4d3f'); say(en ? 'Acknowledge' : 'Quittieren', 800, 450, 18, '#fff');
      const w = 3, size = 24;
      return { lang, region: [en ? 'en-GB' : 'de-AT'], dark, png: await of(c), t: 83, description: marked ? (en ? 'The unit is missing at support 4. The button stays active although the alarm is acknowledged.' : 'Bei Stütze 4 fehlt die Einheit. Der Knopf bleibt aktiv, obwohl quittiert ist.') : '', marks: marked ? [{ type: 'rect', box: [540, 206, 716, 270], color: '#e53935', width: w }, { type: 'number', x: 520, y: 238, n: 1, size, color: '#e53935', width: w }, { type: 'text', x: 500, y: 282, text: en ? 'Unit missing' : 'Einheit fehlt', size, color: '#e53935', width: w }, { type: 'arrow', line: [1080, 360, 968, 436], color: '#1e88e5', width: w }, { type: 'number', x: 1096, y: 346, n: 2, size, color: '#fdd835', width: w }, { type: 'pen', points: Array.from({ length: 40 }, (_, i) => [776 + i * 4, 188 + Math.round(4 * Math.sin(i / 2))]), color: '#43a047', width: w }] : [] };
    },
    save: async (e) => { window.__saved = e && { ...e, png: e.png?.length }; return window.__fail ?? (en ? 'the disk is full' : 'der Datenträger ist voll'); }, remove: async () => '', onClose() {}, onLook(f) { window.__look = f; },
  };
};
/** Aufnehmen geht am Mac noch nicht, diese Ansichten gibt es dort nicht. Unter Linux gibt es nur den neuen Recorder, dafür den Hinweis auf Wayland */
export const viewsOf = (system = 'win32') => [...Object.keys(VIEWS).filter((n) => (/Wayland$/.test(n) ? system === 'linux' : !{ darwin: /^(rekorder|aufnahme)/, linux: /^(rekorder|aufnahme)Neu$/ }[system]?.test(n))), ...system === 'darwin' ? [] : Object.keys(SHOT)];
/** Lage der erfundenen Gegenstellen je Ansicht, siehe demo.ts */
const SCENE = { verlaufWartet: 'chat=wartet', verlaufSchmal: 'chat=wartet', verlaufFrage: 'chat=frage', verlaufAlt: 'chat=alt', verlaufRennen: 'chat=rennen', verlaufPasted: 'chat=eingefuegt', verlaufAbriss: 'chat=abriss', meetingsWayland: 'wayland', meetingsLeerWayland: 'wayland', rekorderNeu: 'neu', aufnahmeNeu: 'neu', limit: 'remote=limit', antwortenLiest: 'remote=liest', verbindungenLeer: 'remote=leer', verbrauchLeer: 'remote=leer', verbrauchLiest: 'remote=liest', link: 'remote=link', linkKurz: 'remote=linkKurz', handy: 'remote=handy', handyTrennen: 'remote=handy', fernServer: 'remote=server', menueServer: 'remote=server', fernShell: 'remote=server', ziffern: 'remote=ziffern', ziffernGast: 'remote=gast', warten: 'remote=warten', zustaende: 'remote=zustaende', freigabe: 'viele', neustart: 'neustart' };
/** Öffnet die n-te Sitzung eines Projekts daneben */
const sitzung = (page, projectId, n) => page.evaluate(([id, i]) => { const w = window.__werkbank; w.openSession(w.state().sessions.filter((s) => s.projectId === id)[i].id, { side: true }); }, [projectId, n]);
/** Zeigt den Abschnitt „Dateien“ mit diesen Ordnern offen (undefined = wie beim ersten Mal) und dieser Datei. Pfade gelten ab dem Ordner des Projekts; wo ein Name übersetzt ist, stehen beide da */
export const ordner = async (page, id, open, shown) => {
  await page.evaluate(([id, open, shown]) => { const w = window.__werkbank, p = w.state().projects.find((x) => x.id === id), lang = document.documentElement.lang.slice(0, 2), path = (l) => [p.root, ...l.map((x) => x[lang] ?? x)].join(p.root[0] === '/' ? '/' : '\\'); w.setUi({ files: { [id]: { open: open?.map((x) => path(x.split('/'))) ?? [p.root, ...p.dirs], shown: shown && path(shown) } } }); w.openProject(id, 'files'); }, [id, open, shown]);
  await page.waitForSelector('.file-row:not(.is-note)');
};
const run = (page, steps) => page.evaluate((l) => { for (const [f, ...a] of l) window.__werkbank[f](...a); }, steps);
export async function openView(browser, url, name, { width = 1440, height = 900, theme = 'tag', reduce = false, lang = 'de', forced = false, system = 'win32' } = {}) {
  const context = await browser.newContext({ locale: lang === 'en' ? 'en-GB' : 'de-AT', viewport: { width, height }, reducedMotion: reduce ? 'reduce' : 'no-preference', forcedColors: forced ? 'active' : 'none' }), page = await context.newPage();
  if (name !== 'start') await page.addInitScript(() => localStorage.setItem('werkbank-ui', JSON.stringify({ introDone: true, ...JSON.parse(localStorage.getItem('werkbank-ui') ?? '{}') })));
  // xterm.js fragt den Browser und nicht die App, ob es auf einem Mac läuft
  if (system === 'darwin') await page.addInitScript(() => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'MacIntel' }));
  const errors = []; page.on('pageerror', (e) => errors.push(e.message)); page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  if (SHOT[name]) { await page.addInitScript(shotBridge, { lang, dark: theme === 'nacht', marked: name !== 'bildText' }); await page.goto(`${url}bild.html`); await page.waitForSelector('[data-ready]'); await SHOT[name](page); await page.waitForTimeout(250); return { page, errors }; }
  await page.goto(`${url}?theme=${theme}${lang === 'de' ? '' : `&lang=${lang}`}${system === 'win32' ? '' : `&system=${system}`}${SCENE[name] ? '&' + SCENE[name] : ''}`); await page.waitForSelector('.dv-tab'); const v = VIEWS[name]; if (typeof v === 'function') await v(page); else await run(page, v); if (name === 'finden') { await page.evaluate(search, SEARCH[lang]); await page.waitForFunction(() => /\d/.test(document.querySelector('.find-count')?.textContent ?? '')); }
  await page.waitForTimeout(450);
  return { page, errors };
}
/** Das installierte Chrome; wo es keines gibt, etwa auf dem Mac, das Chromium von Playwright (npx playwright-core install chromium) */
export const launch = () => chromium.launch({ channel: 'chrome', headless: true }).catch((e) => { if (!fs.existsSync(chromium.executablePath())) throw e; return chromium.launch(); });

if (process.argv[1] === import.meta.filename) {
  const [out, ...rest] = process.argv.slice(2), opt = Object.fromEntries(rest.filter((r) => r.includes('=')).map((r) => r.split('='))), names = rest.filter((r) => !r.includes('='));
  fs.mkdirSync(out, { recursive: true });
  const s = await serve(), b = await launch(), theme = opt.theme ?? 'tag', width = Number(opt.w ?? 1440), height = Number(opt.h ?? 900), lang = opt.lang ?? 'de', forced = !!opt.forced, system = opt.system ?? 'win32';
  for (const n of names.length ? names : viewsOf(system)) { const { page, errors } = await openView(b, s.url, n, { theme, width, height, lang, forced, system }); await page.screenshot({ path: path.join(out, `${n}-${forced ? 'kontrast' : theme}-${width}${lang === 'de' ? '' : '-' + lang}${system === 'win32' ? '' : '-' + system}.png`) }); if (errors.length) console.log(n, errors.slice(0, 4)); await page.close(); }
  await b.close(); s.close();
}
