// Prüft die Oberfläche mit unserer Prüfkette für Webseiten, die nicht zu diesem Repo gehört: Gestaltung, WCAG 2.2 AA (axe, IBM), Tastatur, Klickziele, Textabstand, Bewegung.
// Ihren Ordner nennt die Umgebungsvariable WEBPRUEFUNG. Aufruf: npm run pruefen [-- Ansicht …] [-- --schnell] [-- lang=en]. Ausnahmen stehen unten, jede mit Grund.
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { launch, openView, serve, VIEWS } from './vorschau.mjs';

const LIB = process.env.WEBPRUEFUNG;
if (!LIB) { console.error('WEBPRUEFUNG nennt den Ordner der Prüfkette nicht. Ohne sie prüfen npm test und npm run e2e.'); process.exit(2); }
const load = (f) => import(pathToFileURL(`${LIB}/${f}`).href);
const bf = await load('lib/barrierefrei.mjs'), slop = await load('lib/slop.mjs'), R = JSON.parse(fs.readFileSync(`${LIB}/regeln.json`, 'utf8'));
const args = process.argv.slice(2), schnell = args.includes('--schnell'), lang = args.find((a) => a.startsWith('lang='))?.slice(5) ?? 'de', names = args.filter((a) => !/^(--|lang=)/.test(a));

/** Diese Kette ist für Webseiten gemacht. Was in einer Desktop-App anders sein muss, steht hier mit Begründung. */
const EXCEPTIONS = [
  { regel: 'slop/emoji', text: /[✳◐◑]/, grund: 'Ausdrücklich verlangt: links steht genau das Zeichen, das Claude Code in den Terminal-Tab schreibt' },
  { regel: 'tastatur/', text: /Terminal input/, grund: 'Tab gehört im Terminal dem Programm darin; F6 und Strg+Tab führen hinaus' },
  { regel: 'wcag-1.4.12/textabstand', text: /^((strong|span|button)\.[\w-]*(, )?)+$/, grund: 'Einzeilige Namen in Listen und Tabs kürzen mit …; der volle Name steht im Tooltip und nach dem Öffnen' },
  { regel: 'tastatur/sprungmarke', ansicht: /^(neu|aufraeumen|einstellungen|projekt|geben|kontakt|holen|tasten|neuFern|neuVerboten|bearbeitenFern|farbeFern|gebenFern|beitreten|ziffernGast|warten)$/, grund: 'Offener Dialog: Der Fokus bleibt zu Recht darin, die Sprungmarke gehört zur Seite dahinter' },
  { regel: 'aufbau/klickziel', text: /^1 unter 24px: Terminal input \d+×\d+$/, grund: 'Unsichtbares Hilfsfeld von xterm an der Schreibmarke; angeklickt wird die ganze Terminalfläche' },
  { regel: 'ibm/target_spacing_sufficient', text: /<input type="checkbox"/, grund: 'Klickziel ist die ganze Zeile der Projektauswahl (label, 34 px hoch), nicht nur das Kästchen' },
  { regel: 'impeccable/content-hidden-at-rest', grund: 'Gemeint ist der Inhalt der Tabs im Hintergrund; sie sind mit einem Klick da' },
  { regel: 'impeccable/low-contrast', text: /@ (li\.project|div\.side-head|div\.pegs|section)/, ansicht: /^(neu|aufraeumen|einstellungen|projekt|geben|kontakt|holen|tasten|neuFern|neuVerboten|bearbeitenFern|farbeFern|gebenFern|beitreten|ziffernGast|warten)$/, grund: 'Text hinter der Abdunklung eines offenen Dialogs, absichtlich zurückgenommen und nicht bedienbar' },
  { regel: 'impeccable/cramped-padding', text: /row/, grund: 'Die Zeile ist Hintergrund, der Knopf darin füllt sie aus und zentriert seinen Inhalt selbst' },
  { regel: 'impeccable/side-tab', text: /sign/, grund: 'Die untere Kante ist die Stärke des gelben Schildes über seine ganze Breite, wie bei „Braucht dich“, kein farbiger Zierstreifen' },
  { regel: 'impeccable/nested-cards', text: /div\.sides[ .].* div\.wall/, grund: 'Die Lochwand ist die Fläche der Gegenstelle selbst, randlos eingelassen wie auf der Tafel, keine Karte in der Karte' },
];
const KLICKZIEL = 24; // WCAG 2.2 AA (2.5.8); die 40 px der Kette gelten für Finger auf Webseiten, Werkbank wird mit der Maus bedient

const s = await serve(), b = await launch(), funde = new Map(), used = new Set();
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
    while (w.nextNode()) {
      const n = w.currentNode, e = n.parentElement;
      if (n.data.trim().length < 3 || !e.checkVisibility({ visibilityProperty: true, opacityProperty: true }) || e.closest('script,style,svg,option,[aria-hidden=true],.sr,.xterm,.skip')) continue;
      const g = document.createRange(); g.selectNodeContents(n); const r = g.getClientRects()[0]; if (!r || r.width < 6) continue;
      const x = r.left + Math.min(r.width / 2, 40), y = r.top + r.height / 2; let clipped = x < 0 || y < 0 || x > innerWidth || y > innerHeight;
      for (let p = e; p && !clipped; p = p.parentElement) if (getComputedStyle(p).overflow !== 'visible') { const c = p.getBoundingClientRect(); clipped = x < c.left || x > c.right || y < c.top || y > c.bottom - 1; } // genau auf der Kante rundet der Browser zum Nachbarn
      const o = clipped ? null : document.elementFromPoint(x, y);
      if (o && o !== e && !e.contains(o) && !o.contains(e)) out.push(`„${n.data.trim().slice(0, 40)}“ unter ${o.tagName.toLowerCase()}.${o.className}`);
    }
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

/** Ein leeres Schreibfeld hat nichts zu rollen */
async function schreibfeld(page, melde, wo) {
  for (const over of await page.locator('.composer textarea:visible').evaluateAll((l) => l.filter((a) => !a.value).map((a) => a.scrollHeight - a.clientHeight))) if (over > 0) melde('fehler', 'schreibfeld/rollbalken', `${over} px zu niedrig`, wo);
}

/** Setzt den Startpunkt der Tab-Taste an den Seitenanfang, egal wohin die App den Fokus gelegt hat. Offene Dialoge behalten ihn. */
const vonVorn = (page) => page.evaluate(() => { if (document.querySelector('dialog[open]')) return; const i = document.createElement('input'); document.body.prepend(i); i.focus(); i.remove(); });

const QR = new Set(['link', 'linkKurz']);
const list = names.length ? names : Object.keys(VIEWS);
async function check(view) {
  const melde = melder(view), safe = async (n, f) => { try { await f(); } catch (e) { melde('fehler', 'pruefung/' + n, e.message.split('\n')[0]); } };
  for (const [theme, width, height] of schnell ? [['tag', 1440, 900]] : [['tag', 1440, 900], ['nacht', 1440, 900], ['tag', 1100, 700]]) {
    const wo = `${theme} ${width}`, opened = await openView(b, s.url, view, { theme, width, height, lang, reduce: true }).catch((e) => { melde('fehler', 'pruefung/ansicht', e.message.split('\n')[0], wo); });
    if (!opened) continue; // eine Ansicht, die sich nicht öffnen lässt, ist ein Fund und kein Abbruch
    const { page, errors } = opened;
    for (const e of errors) melde('fehler', 'konsole', e.slice(0, 200), wo);
    await safe('aufbau', () => bf.aufbau(page, melde, wo, KLICKZIEL));
    await safe('axe', () => bf.axe(page, melde, wo));
    if (theme === 'tag') {
      if (width === 1440) { await safe('ibm', () => bf.ibm(page, melde, wo)); await safe('ruhe', () => bf.ruhe(page, melde)); await safe('slop', () => slop.eigeneRegeln(page, R, melde)); }
      await safe('verdeckt', () => verdeckt(page, melde, wo));
      if (!['sprung', 'suche', 'menue', 'menueServer'].includes(view)) await safe('tastatur', async () => { await vonVorn(page); await bf.tastatur(page, melde, wo); });
      await safe('textabstand', () => bf.textAbstand(page, melde, wo));
    }
    await safe('schreibfeld', () => schreibfeld(page, melde, wo));
    if (QR.has(view)) await safe('qr', () => qrCode(page, melde, wo));
    await page.context().close();
  }
  // Schmalstes und großes Fenster, Windows-Kontrastfarben: Dort ginge ein Code am ehesten verloren
  if (QR.has(view)) for (const [wo, o] of [['tag 760', { width: 760, height: 700 }], ['tag 1920', { width: 1920, height: 1040 }], ['kontrast', { forced: true }], ['kontrast nacht', { forced: true, theme: 'nacht' }]]) await safe('qr', async () => { const { page } = await openView(b, s.url, view, { lang, reduce: true, ...o }); await qrCode(page, melde, wo); await page.context().close(); });
  if (view === 'finden') for (const [width, height] of [[1440, 900], [760, 480], [1440, 345], [1440, 325]]) await safe('treffer', async () => { const { page } = await openView(b, s.url, view, { lang, width, height, reduce: true }); await treffer(page, melde, `${width}x${height}`); await page.context().close(); });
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
