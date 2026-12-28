// Prüft die Oberfläche mit unserer Prüfkette für Webseiten, die nicht zu diesem Repo gehört: Gestaltung, WCAG 2.2 AA (axe, IBM), Tastatur, Klickziele, Textabstand, Bewegung.
// Ihren Ordner nennt die Umgebungsvariable WEBPRUEFUNG. Aufruf: npm run pruefen [-- Ansicht …] [-- --schnell] [-- lang=en] [-- system=darwin|linux]. Ausnahmen stehen unten, jede mit Grund.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { gespraech } from './gespraech.mjs';
import { launch, openView, serve, VIEWS, viewsOf } from './vorschau.mjs';

const LIB = process.env.WEBPRUEFUNG;
if (!LIB) { console.error('WEBPRUEFUNG nennt den Ordner der Prüfkette nicht. Ohne sie prüfen npm test und npm run e2e.'); process.exit(2); }
const load = (f) => import(pathToFileURL(`${LIB}/${f}`).href);
const bf = await load('lib/barrierefrei.mjs'), slop = await load('lib/slop.mjs'), R = JSON.parse(fs.readFileSync(`${LIB}/regeln.json`, 'utf8'));
const args = process.argv.slice(2), schnell = args.includes('--schnell'), lang = args.find((a) => a.startsWith('lang='))?.slice(5) ?? 'de', system = args.find((a) => a.startsWith('system='))?.slice(7) ?? 'win32', names = args.filter((a) => !/^(--|lang=|system=)/.test(a));

/** Diese Kette ist für Webseiten gemacht. Was in einer Desktop-App anders sein muss, steht hier mit Begründung. */
const EXCEPTIONS = [
  { regel: 'slop/emoji', text: /[✳◐◑]/, grund: 'Ausdrücklich verlangt: links steht genau das Zeichen, das Claude Code in den Terminal-Tab schreibt' },
  { regel: 'tastatur/', text: /Terminal input/, grund: 'Tab gehört im Terminal dem Programm darin; F6 und Strg+Tab führen hinaus' },
  { regel: 'wcag-1.4.12/textabstand', text: /^((div\.side-scroll|(strong|span|button)\.[\w-]*)(, )?)+$/, grund: 'Einzeilige Namen in Listen und Tabs kürzen mit …; der volle Name steht im Tooltip und nach dem Öffnen. Die Projektliste rollt senkrecht, sobald sie nicht mehr hineinpasst' },
  { regel: 'tastatur/falle', text: /^input „“$/, ansicht: /^(verbrauchFrei|zeitplanEinmal)$/, grund: 'Datumsfeld des Browsers: Tag, Monat, Jahr und Kalender sind vier Halte im selben Feld, danach geht es weiter (nachgezählt)' },
  { regel: 'tastatur/falle', text: /^audio „/, grund: 'Die Kette nimmt den Fokus nach jedem Halt weg und setzt ihn neu, damit beginnen die Knöpfe im Abspieler des Browsers von vorn. Ohne das führt Tab hinaus, das prüft gespraech.mjs' },
  { regel: 'tastatur/sprungmarke', ansicht: /^(bildWeg|zeitplanNeu|zeitplanEinmal|neu|aufraeumen|einstellungen|projekt|geben|kontakt|holen|tasten|neuFern|neuVerboten|bearbeitenFern|farbeFern|gebenFern|beitreten|ziffernGast|warten)$/, grund: 'Offener Dialog: Der Fokus bleibt zu Recht darin, die Sprungmarke gehört zur Seite dahinter' },
  { regel: 'aufbau/klickziel', text: /^1 unter 24px: Terminal input \d+×\d+$/, grund: 'Unsichtbares Hilfsfeld von xterm an der Schreibmarke; angeklickt wird die ganze Terminalfläche' },
  { regel: 'ibm/target_spacing_sufficient', text: /<input type="checkbox"/, grund: 'Klickziel ist die ganze Zeile der Projektauswahl (label, 34 px hoch), nicht nur das Kästchen' },
  { regel: 'impeccable/content-hidden-at-rest', grund: 'Gemeint ist der Inhalt der Tabs im Hintergrund; sie sind mit einem Klick da' },
  { regel: 'impeccable/low-contrast', text: /@ (li\.project|div\.side-head|div\.pegs|section|span\.line-account)/, ansicht: /^(zeitplanNeu|zeitplanEinmal|neu|aufraeumen|einstellungen|projekt|geben|kontakt|holen|tasten|neuFern|neuVerboten|bearbeitenFern|farbeFern|gebenFern|beitreten|ziffernGast|warten)$/, grund: 'Text hinter der Abdunklung eines offenen Dialogs, absichtlich zurückgenommen und nicht bedienbar' },
  { regel: 'impeccable/cramped-padding', text: /row/, grund: 'Die Zeile ist Hintergrund, der Knopf darin füllt sie aus und zentriert seinen Inhalt selbst' },
  { regel: 'impeccable/text-occlusion', text: /covered by an opaque element \(input\)|on an opaque layer \(search\.find\)/, ansicht: /^finden$/, grund: 'Das Suchfeld liegt über dem rollenden Verlauf, welche Zeile gerade darunter steht, ist Zufall; dass jeder Treffer frei daneben oder darunter steht, prüft treffer() weiter unten' },
  { regel: 'impeccable/side-tab', text: /sign/, grund: 'Die untere Kante ist die Stärke des gelben Schildes über seine ganze Breite, wie bei „Braucht dich“, kein farbiger Zierstreifen' },
  { regel: 'impeccable/nested-cards', text: /div\.sides[ .].* div\.wall/, grund: 'Die Lochwand ist die Fläche der Gegenstelle selbst, randlos eingelassen wie auf der Tafel, keine Karte in der Karte' },
];
const KLICKZIEL = 24; // WCAG 2.2 AA (2.5.8); die 40 px der Kette gelten für Finger auf Webseiten, Werkbank wird mit der Maus bedient

const s = await serve(undefined, system), b = await launch(), funde = new Map(), used = new Set();
const melder = (view) => (stufe, regel, text, wo = '') => {
  const e = EXCEPTIONS.find((x) => regel.startsWith(x.regel) && (!x.text || x.text.test(text)) && (!x.ansicht || x.ansicht.test(view)));
  if (e) used.add(e);
  const k = `${e ? 'ausnahme' : stufe}|${regel}|${text}`, f = funde.get(k) ?? { stufe: e ? 'ausnahme' : stufe, regel, text, wo: new Set() };
  f.wo.add(`${view}${wo ? ' ' + wo : ''}`); funde.set(k, f);
};
/** Wie `verdeckt` der Kette, aber für eine App: berücksichtigt innere Scrollbereiche und prüft bei offenem Dialog nur diesen. */
async function verdeckt(page, melde, wo) {
  const l = await page.evaluate(() => {
    const top = document.querySelector('dialog[open], .palette, .menu') ?? document.body, w = document.createTreeWalker(top, NodeFilter.SHOW_TEXT), out = [];
    // Durch das Schild am Zeiger greift die Maus hindurch, dann stünde hier, was darunter liegt. Dass es selbst kurz etwas verdeckt, ist sein Zweck
    for (const t of document.querySelectorAll('.tip')) t.style.pointerEvents = 'auto';
    while (w.nextNode()) {
      const n = w.currentNode, e = n.parentElement;
      if (n.data.trim().length < 3 || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || e.closest('script,style,svg,option,[aria-hidden=true],.sr,.xterm,.skip')) continue;
      const g = document.createRange(); g.selectNodeContents(n); const r = g.getClientRects()[0]; if (!r || r.width < 6) continue;
      const x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2; let clipped = x < 0 || y < 0 || x > innerWidth || y > innerHeight;
      for (let p = e; p && !clipped; p = p.parentElement) if (getComputedStyle(p).overflow !== 'visible') { const c = p.getBoundingClientRect(); clipped = x < c.left || x > c.right || y < c.top || y > c.bottom - 1; } // genau auf der Kante rundet der Browser zum Nachbarn
      const o = clipped ? null : document.elementFromPoint(x, y);
      // Das Suchfeld liegt über dem rollenden Verlauf, siehe EXCEPTIONS; ob ein Treffer darunter steht, prüft treffer()
      if (o?.closest('.find') && e.closest('.reader-scroll')) continue;
      if (o && o !== e && !e.contains(o) && !o.contains(e) && !o.closest('.tip')) out.push(`„${n.data.trim().slice(0, 40)}“ unter ${o.tagName.toLowerCase()}.${o.className}`);
    }
    for (const t of document.querySelectorAll('.tip')) t.style.pointerEvents = '';
    return out;
  });
  if (l.length) melde('fehler', 'aufbau/verdeckter-text', `${l.length}×: ${l.slice(0, 5).join(' | ')}`, wo);
}

/**
 * Liest den QR-Code vom Bildschirmfoto, wie es eine Kamera täte: Er muss genau den Link nebenan ergeben, dunkel auf hell sein und mindestens drei Pixel je Modul haben.
 * Der Leser läuft in einer eigenen leeren Seite, und der Inhalt steht in keiner Meldung.
 */
async function qrCode(page, melde, wo) {
  const svg = page.locator('.qr-plate svg');
  if (!await svg.count()) return melde('fehler', 'qr/fehlt', 'kein QR-Code zu sehen', wo);
  await svg.scrollIntoViewIfNeeded();
  const link = await page.locator('.link-field input').inputValue(), px = await svg.evaluate((e) => e.getBoundingClientRect().width / e.viewBox.baseVal.width), shot = (await page.screenshot()).toString('base64'), reader = await page.context().newPage();
  await reader.addScriptTag({ path: createRequire(import.meta.url).resolve('jsqr') });
  const text = await reader.evaluate(async (b64) => {
    const i = new Image(); i.src = `data:image/png;base64,${b64}`; await i.decode();
    const c = Object.assign(document.createElement('canvas'), { width: i.width, height: i.height }).getContext('2d'); c.drawImage(i, 0, 0);
    return window.jsQR(c.getImageData(0, 0, i.width, i.height).data, i.width, i.height, { inversionAttempts: 'dontInvert' })?.data ?? '';
  }, shot);
  await reader.close();
  if (px < 3) melde('fehler', 'qr/zu-klein', `${px.toFixed(2)} px je Modul`, wo);
  if (text !== link) melde('fehler', 'qr/unlesbar', text ? 'anderer Inhalt als der Link' : 'nicht zu lesen', wo);
  const told = await page.evaluate((x) => [...document.querySelectorAll('*')].filter((e) => ['title', 'alt', 'aria-label', 'aria-description'].some((a) => e.getAttribute(a)?.includes(x))).length, link.split('#')[1].slice(0, 12));
  if (told) melde('fehler', 'qr/geheimnis', `${told}× in einer Beschriftung`, wo);
}

/** Springt mit den zwei Knöpfen von einer Nachricht des Nutzers zur nächsten: jede steht danach oben im Feld, erst alle zurück, dann vor bis ans Ende. */
async function spruenge(page, melde, wo) {
  const r = await page.evaluate(async () => {
    const box = document.querySelector('.reader-scroll'), [up, down] = document.querySelectorAll('.hops button'), wait = () => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)));
    // Gezählt vom Ende, denn davor kommen beim Zurückgehen Nachrichten dazu
    const all = () => [...document.querySelectorAll('.turn.you')].reverse(), at = () => all().findIndex((e) => Math.abs(e.getBoundingClientRect().top - box.getBoundingClientRect().top - 14) < 3), seen = [], end = () => box.scrollHeight - box.scrollTop - box.clientHeight < 5;
    if (!end() || !down.disabled) return `beginnt nicht am Ende`;
    for (let i = 0; i < 20 && !up.disabled; i++) { up.click(); await wait(); seen.push(at()); }
    if (all().length < 4 || seen.join() !== all().map((_, i) => i).join()) return `zurück über ${seen.join()} statt über alle ${all().length}`;
    for (let i = 0; i < 20 && !down.disabled; i++) { down.click(); await wait(); }
    return end() ? '' : 'vor führt nicht ans Ende';
  });
  if (r) melde('fehler', 'verlauf/spruenge', r, wo);
}

/** Geht alle Treffer der Suche durch: Keiner darf unter dem Suchfeld oder außerhalb liegen, auch nicht in einem flachen Feld, wie es in geteilten Ansichten entsteht. */
async function treffer(page, melde, wo) {
  const r = await page.evaluate(async () => {
    const box = document.querySelector('.reader-scroll'), next = document.querySelectorAll('.find button')[document.querySelectorAll('.find button').length - 2], of = CSS.highlights.get('fund')?.size ?? 0; let bad = 0;
    for (let i = 0; i < of; i++) {
      next.click(); await new Promise((f) => requestAnimationFrame(f)); const h = [...CSS.highlights.get('fund-jetzt')][0].getClientRects()[0], bar = document.querySelector('.find').getBoundingClientRect(), b = box.getBoundingClientRect();
      if (h.top < b.top - 1 || h.bottom > b.bottom + 1 || (h.top < bar.bottom && h.bottom > bar.top && h.left < bar.right && h.right > bar.left)) bad++;
    }
    return { of, bad, height: box.clientHeight };
  });
  if (!r.of || r.bad) melde('fehler', 'suche/treffer-verdeckt', `${r.bad} von ${r.of} bei ${r.height} px Höhe`, wo);
}

/** Kopieren und Einfügen im Terminal kommen genau einmal an, und Strg gehört am Mac dem Programm darin. Was ankäme, sammelt demo.ts in __getippt */
async function terminal(page, melde, wo) {
  const mac = system === 'darwin', C = mac ? 'Meta+c' : 'Control+c', box = '.xterm-host .xterm-helper-textarea';
  const got = async (f) => { await page.evaluate(() => { window.__getippt = []; }); await f(); await page.waitForTimeout(80); return page.evaluate(() => window.__getippt); };
  const want = (name, is, ok) => { if (!ok) melde('fehler', `terminal/${name}`, JSON.stringify(is).slice(0, 160), wo); };
  // Im Ereignis steckt absichtlich ein anderer Text als in der Zwischenablage der App: Fügt xterm selbst ein, fällt es auf
  const event = () => page.evaluate((q) => { const d = new DataTransfer(); d.setData('text/plain', 'VON-XTERM'); document.querySelector(q).dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); }, box);
  const select = () => page.locator('.xterm-screen').dblclick({ position: { x: 60, y: 10 } });
  await page.locator(box).focus();
  let r = await got(async () => { await select(); await page.keyboard.press(C); }); want('kopieren-tippt', r, !r.length);
  // Unter Windows und Linux hebt Kopieren die Auswahl auf, am Mac bleibt sie stehen
  r = await got(() => page.keyboard.press('Control+c')); want('abbrechen', r, r.join() === '\x03');
  const paste = async () => { if (mac) { await page.keyboard.press('Meta+v'); await event(); } else await page.keyboard.press('Control+v'); };
  r = await got(paste); want('einfuegen-genau-einmal', r, r.length === 1 && r[0].length > 1 && !r[0].includes('VON-XTERM'));
  if (!mac) return;
  r = await got(event); want('einfuegen-aus-dem-menue', r, r.length === 1 && !r[0].includes('VON-XTERM'));
  r = await got(() => page.keyboard.press('Control+v')); want('strg-v', r, r.join() === '\x16');
  r = await got(() => page.keyboard.press('Meta+a')); want('alles-auswaehlen', r, !r.length);
  // Wahltaste und L ergeben auf deutschen Tastaturen @
  r = await got(() => page.evaluate((q) => { const a = document.querySelector(q), o = { key: '@', code: 'KeyL', altKey: true, bubbles: true, cancelable: true }; if (a.dispatchEvent(new KeyboardEvent('keydown', { ...o, keyCode: 76 }))) a.dispatchEvent(new KeyboardEvent('keypress', { ...o, keyCode: 64, charCode: 64 })); }, box));
  want('wahltaste', r, r.join() === '@');
  r = await got(() => page.locator('.xterm-screen').click({ button: 'right', position: { x: 60, y: 10 } })); want('rechtsklick-fuegt-ein', r, !r.length);
  const items = await page.locator('[role=menuitem]').count(); want('rechtsklick-menue', items, items === 2);
  r = await got(() => page.locator('[role=menuitem]').last().click()); want('menue-einfuegen', r, r.length === 1);
}

/** Ein leeres Schreibfeld hat nichts zu rollen */
async function schreibfeld(page, melde, wo) {
  for (const over of await page.locator('.composer textarea:visible').evaluateAll((l) => l.filter((a) => !a.value).map((a) => a.scrollHeight - a.clientHeight))) if (over > 0) melde('fehler', 'schreibfeld/rollbalken', `${over} px zu niedrig`, wo);
}

/** Der Ordner eines Projekts: Tasten im Baum, Änderungen ohne Flackern, Filter, Kopieren über die Grenzen dessen, was gerade gezeichnet ist, große Dateien und ein PC, der weggeht. Was im Ordner liegt, ändert __ordner in demo.ts */
async function ordnerBaum(page, melde, wo) {
  const want = (name, is, ok) => { if (!ok) melde('fehler', `dateien/${name}`, JSON.stringify(is)?.slice(0, 200) ?? 'nichts', wo); };
  const tree = page.locator('.file-tree'), key = async (...k) => { for (const x of k) await page.keyboard.press(x); await page.waitForTimeout(60); await page.evaluate(() => new Promise((f) => requestAnimationFrame(() => requestAnimationFrame(f)))); };
  const at = () => page.evaluate(() => { const t = document.querySelector('.file-tree'), e = document.getElementById(t.getAttribute('aria-activedescendant')), r = e?.getBoundingClientRect(), b = t.getBoundingClientRect(); return { name: e?.querySelector('.name').textContent, open: e?.getAttribute('aria-expanded'), seen: !!r && r.top >= b.top - 1 && r.bottom <= b.bottom + 1, focus: document.activeElement === t }; });
  const step = async (name, keys, is, open = null) => { await key(...keys); const a = await at(); want(name, a, a.name === is && a.open === open && a.seen && a.focus); };
  const names = () => page.locator('.file-row .name').allTextContents(), head = () => page.locator('.file-head strong').textContent(), back = async () => { await page.evaluate(() => dispatchEvent(new Event('focus'))); await page.waitForTimeout(150); };
  const change = (list) => page.evaluate((list) => { window.__ordner = (rel) => list[rel]; }, list), en = lang === 'en';
  await tree.focus();
  await step('pos1', ['Home'], '.git', 'false'); await step('ende', ['End'], en ? 'Shift log.pdf' : 'Schichtprotokoll.pdf');
  await step('buchstaben', ['Home', 'w', 'e'], 'web', 'false'); await page.waitForTimeout(750);
  await step('auf', ['ArrowRight'], 'web', 'true'); await step('hinein', ['ArrowRight'], 'index.html'); await step('hinaus', ['ArrowLeft'], 'web', 'true'); await step('zu', ['ArrowLeft'], 'web', 'false');
  await key('ArrowUp', 'Enter'); want('eingabe', await head(), await head() === 'wind.ts'); want('fokus-bleibt', await at(), (await at()).focus);

  // Eine neue Datei kommt dazu, eine geht: Die übrigen Zeilen bleiben dieselben Elemente, Fokus und Stelle auch
  await page.evaluate(() => { for (const e of document.querySelectorAll('.file-row')) e.__alt = true; document.querySelector('.code').__alt = true; });
  const now = Date.now(); await change({ server: [['routes'], ['index.ts', 940, now], ['neu 2.ts', 10, now], ['neu 10.ts', 10, now], ['wind.ts', 1800, now]] });
  await page.evaluate(() => { window.__text = 'const neu = 1;\n'; }); await back();
  const l = await names(), i = l.indexOf('neu 2.ts'); want('aenderung', l, i > 0 && l[i + 1] === 'neu 10.ts' && !l.includes('store.ts'));
  want('ohne-flackern', l, await page.evaluate(() => [...document.querySelectorAll('.file-row')].filter((e) => !e.__alt).length === 2)); want('stelle-bleibt', await at(), (await at()).name === 'wind.ts' && (await at()).focus);
  want('inhalt-zieht-nach', await page.locator('.code').textContent(), await page.locator('.code').textContent() === 'const neu = 1;\n\n' || await page.locator('.code').textContent() === 'const neu = 1;\n'); want('ansicht-bleibt', null, await page.evaluate(() => document.querySelector('.code').__alt === true));
  await change({ server: [['routes'], ['index.ts', 940, now]] }); await back(); want('verschwunden', await page.locator('.file-note').allTextContents(), await page.locator('.file-note').count() === 1 && await page.locator('.code').count() === 1);
  await change({}); await page.evaluate(() => { delete window.__text; });

  const box = page.locator('.files-side .filter'); await box.fill(en ? 'tower' : 'stütze'); await page.waitForTimeout(60);
  const hits = await names(); want('filter', hits, hits.length === 4 && hits[0] === 'docs' && / 10\.png$/.test(hits[3])); await box.press('ArrowDown'); want('filter-zum-baum', await at(), (await at()).focus);
  await box.fill('gibt es nicht'); await page.waitForTimeout(60); want('filter-leer', null, await page.locator('.files-side .note').count() === 1); await box.fill('');

  // Ein Klick zeigt, ein Doppelklick macht einen Tab und klappt einen Ordner nicht auf und gleich wieder zu
  const row = (n) => page.locator('.file-row', { has: page.locator('.name', { hasText: new RegExp(`^${n}$`) }) });
  await row('web').dblclick(); await page.waitForTimeout(60); want('doppelklick-ordner', await row('web').getAttribute('aria-expanded'), await row('web').getAttribute('aria-expanded') === 'true');

  // Ein SVG ohne eigene Maße und ein großes Foto füllen das Feld, ohne hinauszuragen
  for (const n of ['logo.svg', en ? 'Tower 2.png' : 'Stütze 2.png']) { await row(n).click(); await page.waitForTimeout(250); const r = await page.evaluate(() => { const i = document.querySelector('.stage img').getBoundingClientRect(), s = document.querySelector('.stage').getBoundingClientRect(); return [i.width / s.width, i.height / s.height, i.width / i.height].map((x) => +x.toFixed(2)); }); want('bild', [n, ...r], r[0] <= 1 && r[1] <= 1 && Math.max(r[0], r[1]) > 0.7 && r[2] === 1.6); }

  // Alles kopieren ergibt genau den Text der Datei, auch was noch nie zu sehen war
  await tree.focus(); await key('End'); await row(en ? 'Readings week 51.log' : 'Messung Woche 51.log').click(); await page.waitForSelector('.code-block:nth-child(20)'); await page.locator('.code').focus(); await key(system === 'darwin' ? 'Meta+a' : 'Control+a');
  const copied = await page.evaluate(() => { const l = getSelection().toString().replace(/\n+$/, '').split('\n'); return { n: l.length, first: l[0], last: l.at(-1), empty: l.filter((x) => !x).length }; });
  want('alles-kopieren', copied, copied.n === 20_000 && /^06:00:00  wind=0 km/.test(copied.first) && /^11:33:19  wind=/.test(copied.last) && !copied.empty);
  const jump = await page.evaluate(async () => { const c = document.querySelector('.code'), t = performance.now(); c.scrollTop = c.scrollHeight; await new Promise((f) => requestAnimationFrame(() => setTimeout(f))); return performance.now() - t; }); want('grosse-datei-ruckelt', Math.round(jump), jump < 400);
  // Schmal und niedrig: Der Klick bringt den Inhalt ins Bild, die nächste Pfeiltaste wieder die Zeile
  await page.evaluate(() => window.__werkbank.setUi({ sidebarOpen: false })); await page.setViewportSize({ width: 340, height: 720 }); await page.waitForTimeout(150);
  const seen = (q) => page.evaluate((q) => { const r = document.querySelector(q).getBoundingClientRect(), b = document.querySelector('.page-body').getBoundingClientRect(); return Math.round(Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top)); }, q);
  await tree.focus(); await key('End', 'ArrowUp'); await row('README.md').click(); await page.waitForTimeout(100); want('schmal-zeigt-inhalt', await seen('.file-body'), await seen('.file-body') > 120); await key('ArrowUp'); want('schmal-zeigt-zeile', await seen('.file-row.active'), await seen('.file-row.active') === 28);
  await page.setViewportSize({ width: 1440, height: 900 }); await page.waitForTimeout(150);
  await row('node_modules').click(); await page.waitForTimeout(100); await tree.focus(); await key('End'); const drawn = await page.locator('.file-row').count(); want('grosser-ordner', drawn, drawn < 80 && (await at()).seen);
}
/** Geht der andere PC weg, bleibt stehen, was geladen ist, samt offener Datei. Kommt er wieder, wird nachgesehen */
async function ordnerFern(page, melde, wo) {
  const seen = () => page.evaluate(() => [document.querySelectorAll('.file-row').length, document.querySelectorAll('.files-view .file-body').length, document.querySelectorAll('.file-head .icon-btn').length]);
  const status = async (x) => { const n = await page.evaluate((x) => { const w = window.__werkbank, l = w.state().remote.peers.filter((p) => p.status === (x === 'getrennt' ? 'verbunden' : 'getrennt')); for (const p of l) p.status = x; w.setUi({}); return l.length; }, x); await page.waitForTimeout(150); return n; };
  const before = await seen(), n = await status('getrennt'), gone = await seen();
  // Die Knöpfe daneben, die den anderen PC brauchen, gehen mit ihm
  if (!n || before[0] < 5 || gone[0] !== before[0] || gone[1] !== 1 || gone[2] >= before[2]) melde('fehler', 'dateien/offline-bleibt-stehen', `${n} PCs weg, ${before} wurde ${gone}`, wo);
}

/** Setzt den Startpunkt der Tab-Taste an den Seitenanfang, egal wohin die App den Fokus gelegt hat. Offene Dialoge behalten ihn. */
const vonVorn = (page) => page.evaluate(() => { if (document.querySelector('dialog[open]')) return; const i = document.createElement('input'); document.body.prepend(i); i.focus(); i.remove(); });

const QR = new Set(['link', 'linkKurz']);
const list = names.length ? names : viewsOf(system);
async function check(view) {
  const melde = melder(view), safe = async (n, f) => { try { await f(); } catch (e) { melde('fehler', 'pruefung/' + n, e.message.split('\n')[0]); } };
  for (const [theme, width, height] of schnell ? [['tag', 1440, 900]] : [['tag', 1440, 900], ['nacht', 1440, 900], ['tag', 1100, 700]]) {
    const wo = `${theme} ${width}`, opened = await openView(b, s.url, view, { theme, width, height, lang, system, reduce: true }).catch((e) => { melde('fehler', 'pruefung/ansicht', e.message.split('\n')[0], wo); });
    if (!opened) continue; // eine Ansicht, die sich nicht öffnen lässt, ist ein Fund und kein Abbruch
    const { page, errors } = opened;
    for (const e of errors) melde('fehler', 'konsole', e.slice(0, 200), wo);
    await safe('aufbau', () => bf.aufbau(page, melde, wo, KLICKZIEL));
    await safe('axe', () => bf.axe(page, melde, wo));
    if (theme === 'tag') {
      if (width === 1440) { await safe('ibm', () => bf.ibm(page, melde, wo)); await safe('ruhe', () => bf.ruhe(page, melde)); await safe('slop', () => slop.eigeneRegeln(page, R, melde)); }
      await safe('verdeckt', () => verdeckt(page, melde, wo));
      if (!['sprung', 'suche', 'antworten', 'antwortenLiest', 'menue', 'menueServer', 'dateienMenue'].includes(view)) await safe('tastatur', async () => { await vonVorn(page); await bf.tastatur(page, melde, wo); });
      await safe('textabstand', () => bf.textAbstand(page, melde, wo));
    }
    await safe('schreibfeld', () => schreibfeld(page, melde, wo));
    if (QR.has(view)) await safe('qr', () => qrCode(page, melde, wo));
    await page.context().close();
  }
  // Schmalstes und großes Fenster, Windows-Kontrastfarben: Dort ginge ein Code am ehesten verloren
  if (QR.has(view)) for (const [wo, o] of [['tag 760', { width: 760, height: 700 }], ['tag 1920', { width: 1920, height: 1040 }], ['kontrast', { forced: true }], ['kontrast nacht', { forced: true, theme: 'nacht' }]]) await safe('qr', async () => { const { page } = await openView(b, s.url, view, { lang, system, reduce: true, ...o }); await qrCode(page, melde, wo); await page.context().close(); });
  if (view === 'terminal') await safe('terminal', async () => { const { page } = await openView(b, s.url, view, { lang, system, reduce: true }); await terminal(page, melde, 'tag 1440'); await page.context().close(); });
  if (view === 'verlauf' && system === 'win32') await safe('gespraech', () => gespraech(b, s.url, (stufe, regel, text) => melde(stufe, regel, text)));
  if (view === 'dateien') for (const [width, height] of [[1440, 900], [1000, 620]]) await safe('dateien', async () => { const { page, errors } = await openView(b, s.url, view, { lang, system, width, height, reduce: true }); await ordnerBaum(page, melde, `${width}x${height}`); for (const e of errors) melde('fehler', 'konsole', e.slice(0, 200), 'Ordner'); await page.context().close(); });
  if (view === 'dateienFern') await safe('dateien', async () => { const { page } = await openView(b, s.url, view, { lang, system, reduce: true }); await ordnerFern(page, melde, 'tag 1440'); await page.context().close(); });
  if (view === 'extern') for (const [width, height] of [[1440, 500], [760, 480]]) await safe('spruenge', async () => { const { page } = await openView(b, s.url, view, { lang, system, width, height, reduce: true }); await spruenge(page, melde, `${width}x${height}`); await page.context().close(); });
  if (view === 'finden') for (const [width, height] of [[1440, 900], [760, 480], [1440, 370], [1440, 350]]) await safe('treffer', async () => { const { page } = await openView(b, s.url, view, { lang, system, width, height, reduce: true }); await treffer(page, melde, `${width}x${height}`); await page.context().close(); });
  if (!schnell && Array.isArray(VIEWS[view])) await safe('impeccable', () => slop.impeccable(`${s.url}ansicht/${view}/`, melde));
  process.stdout.write(`${view} `);
}
// Mehrere Ansichten gleichzeitig, sonst dauert der volle Lauf eine Stunde
const queue = [...list];
await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await check(queue.shift()); }));
await b.close(); s.close();
const all = [...funde.values()], of = (x) => all.filter((f) => f.stufe === x);
console.log('\n');
for (const f of [...of('fehler'), ...of('hinweis')]) console.log(`${f.stufe === 'fehler' ? 'FEHLER ' : 'hinweis'} ${f.regel}  ${f.text}\n        in ${[...f.wo].slice(0, 6).join(', ')}${f.wo.size > 6 ? ` und ${f.wo.size - 6} weiteren` : ''}`);
for (const e of EXCEPTIONS) if (!used.has(e) && !names.length && !schnell) console.log(`hinweis Ausnahme greift nicht mehr: ${e.regel}`);
console.log(`\n${list.length} Ansichten, ${of('fehler').length} Fehler, ${of('hinweis').length} Hinweise, ${of('ausnahme').length} begründete Ausnahmen.`);
process.exit(of('fehler').length ? 1 : 0);
