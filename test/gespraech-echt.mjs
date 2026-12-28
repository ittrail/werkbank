// Das Gespräch im Verlauf mit einem echten Claude (Haiku, wenige kurze Aufträge): WERKBANK_EXE=<Werkbank.exe> node test/gespraech-echt.mjs [Bilderordner]
// Eigener Datenordner, unsichtbares Fenster, eigener Arbeitsordner (probe.mjs). Den Ordner und den Verlauf dazu löscht der Test am Ende.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp } from './app.mjs';
import { useWork, WORK, WORK_ID } from './probe.mjs';

const pics = process.argv[2], data = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-gespraech-')), t0 = Date.now(); let bad = 0, n = 0;
const ok = (name, v, extra = '') => { if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s  ${name}${extra ? '  ' + extra : ''}`); return v; };
useWork(); fs.writeFileSync(path.join(WORK, 'schrauben.txt'), Array.from({ length: 17 }, (_, i) => `Schraube ${i + 1}`).join('\n') + '\n');
const { app, page, log, wb, state } = await startApp(data, { WERKBANK_LANG: 'de' });
const wait = (fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 200 }).then(() => true, () => false);
const shot = async (name) => { if (pics) { fs.mkdirSync(pics, { recursive: true }); await page.screenshot({ path: path.join(pics, `${++n}-${name}.png`) }).catch((e) => console.log('      kein Bild', e.message.split('\n')[0])); } };
const pids = [];
try {
  await page.evaluate(() => window.werkbank.saveSettings({ claudeArgs: '--model haiku --permission-mode acceptEdits' }));
  await page.evaluate((root) => window.werkbank.createProject({ name: 'Probe', root }), WORK);
  if (!await wait((id) => window.__werkbank.state().projects.some((p) => p.id === id), WORK_ID, 20_000)) throw new Error('Projekt fehlt');
  const made = await page.evaluate(([projectId, cwd]) => window.werkbank.newSession({ projectId, cwd, prompt: 'Antworte nur mit dem Wort: bereit', cols: 120, rows: 40 }), [WORK_ID, WORK]);
  if (!made.ok) throw new Error(JSON.stringify(made)); const { sessionId: id, ptyId } = made.value ?? made.data ?? made;
  const is = (st, ms = 120_000) => wait(([id, st]) => window.__werkbank.state().sessions.find((s) => s.id === id)?.live?.status === st, [id, st], ms);
  const turns = () => page.evaluate((i) => window.werkbank.history(i).then((h) => h.turns), id), you = async (x) => (await turns()).filter((t) => t.role === 'du' && t.text.includes(x));
  const last = (re, ms = 120_000) => wait((re) => { const x = [...document.querySelectorAll('.reader-col > .turn.claude')].at(-1); return new RegExp(re, 'i').test(x?.textContent ?? ''); }, re, ms);
  const box = page.locator('.composer textarea'), send = async (x) => { await box.fill(x); await page.keyboard.press('Enter'); }, gone = (ms = 60_000) => wait(() => !document.querySelector('.waits'), null, ms);

  ok('Neue Sitzung läuft und ist fertig', await is('idle')); pids.push(await state((s, i) => s.sessions.find((x) => x.id === i)?.live?.pid, id));
  await wb('openSession', id); ok('Zuerst das Terminal', await wait(() => !!document.querySelector('.session-pane .term .xterm') && !document.querySelector('.reader'), null, 10_000)); await page.waitForTimeout(800); await shot('terminal');
  await page.locator('.view-seg button').last().click(); ok('Im Verlauf steht die Antwort', await last('bereit', 15_000)); 

  const odd = 'Antworte nur mit dem Wort: angekommen\nZweite Zeile mit „Grüßen“, \'Zeichen\' & $HOME `x` 🙂';
  await send(odd); ok('Die Nachricht ist sofort zu sehen, das Feld leer', await page.locator('.waits').count() === 1 && await box.inputValue() === ''); ok('Claude antwortet darauf', await last('angekommen')); await is('idle'); await gone();
  const got = await you('Zweite Zeile'); ok('Sie kam einmal und Zeichen für Zeichen an', got.length === 1 && got[0].text.trim() === odd, JSON.stringify(got.map((t) => t.text)));

  await send('Starte mit dem Werkzeug Agent genau einen Subagent vom Typ general-purpose im Vordergrund, Beschreibung „Zählt die Schrauben“. Sein Auftrag: schrauben.txt mit Read lesen, dann in einem Satz die Zahl der Zeilen melden. Du selbst liest die Datei nicht. Nenne danach nur die Zahl.');
  ok('Der Subagent erscheint zugeklappt, während er arbeitet', await wait(() => document.querySelector('.now .agent-row')?.getAttribute('aria-expanded') === 'false', null, 90_000), await page.locator('.agent-row').allTextContents().then((l) => l.join(' | '))); await shot('subagent-laeuft');
  await page.locator('.agent-row').first().click({ timeout: 5000 }).catch(() => {});
  await send('Antworte danach nur mit dem Wort: nachgereicht'); ok('Während er arbeitet, geht die nächste Nachricht hinaus', await box.inputValue() === '');
  ok('Der Subagent ist fertig und steht an der Antwort', await wait(() => [...document.querySelectorAll('.reader-col > .turn.claude .agent-row')].some((e) => /fertig/.test(e.textContent)), null, 150_000), await page.locator('.agent-row').allTextContents().then((l) => l.join(' | ')));
  ok('Aufgeklappt zeigt er Auftrag und Antwort', await wait(() => { const x = document.querySelector('.reader-col > .turn.claude .agent-thread'); return !!x?.querySelector('.brief') && /17|siebzehn/i.test(x.textContent); }, null, 15_000), await page.locator('.agent-thread').first().textContent({ timeout: 1000 }).then((x) => x.slice(0, 200), () => 'fehlt')); await shot('subagent-fertig');
  ok('Die nachgereichte Nachricht wird beantwortet', await wait(() => /nachgereicht/i.test([...document.querySelectorAll('.reader-col > .turn.claude')].map((e) => e.textContent).join(' ')), null, 120_000)); await is('idle'); await gone();
  ok('… und steht genau einmal da', (await you('Antworte danach nur')).length === 1, `${(await you('Antworte danach nur')).length}-mal`);

  await send('Schreibe mit dem Werkzeug Write zwei Dateien in diesen Ordner, ohne Rückfrage: 1. pyramide.stl, ein STL-Modell im ASCII-Format, eine Pyramide mit Grundfläche 30 × 30 und Höhe 20, sechs Dreiecke, Koordinaten in Millimetern. 2. skizze.svg, ein rotes Quadrat 120 × 120 mit viewBox. Antworte danach nur mit: erzeugt');
  ok('Claude erzeugt die Dateien', await last('erzeugt', 180_000) && ['pyramide.stl', 'skizze.svg'].every((f) => fs.existsSync(path.join(WORK, f)))); await is('idle');
  const sheet = page.locator('.reader-col > .turn.claude').last(); ok('Beide stehen unter der Antwort', await wait(() => { const x = [...document.querySelectorAll('.reader-col > .turn.claude')].at(-1)?.querySelector('.turn-sheet'); return !!x && /pyramide/.test(x.innerHTML) && /skizze/.test(x.innerHTML); }, null, 60_000), await sheet.locator('.turn-sheet').textContent({ timeout: 1000 }).catch(() => 'fehlt')); await sheet.scrollIntoViewIfNeeded(); await page.waitForTimeout(1200); await shot('dateien');
  ok('Beide stehen auch in den Assets', await wait((p) => ['pyramide.stl', 'skizze.svg'].every((f) => window.__werkbank.state().assets.some((a) => a.projectId === p && a.name === f)), WORK_ID, 30_000));
  const stl = await state((s, p) => s.assets.find((a) => a.projectId === p && a.name === 'pyramide.stl')?.id, WORK_ID);
  await sheet.locator('.turn-sheet button').filter({ hasText: 'pyramide' }).first().click({ timeout: 5000 }).catch(() => sheet.locator('.turn-sheet button').first().click()); ok('Das 3D-Modell öffnet sich daneben mit seinen Maßen', await wait(() => /30\D+30\D+20 mm/.test(document.querySelector('.model')?.textContent ?? ''), null, 20_000), stl ? '' : 'nicht in den Assets'); await page.waitForTimeout(1000); await shot('modell');

  await send('Stelle mir mit dem Werkzeug AskUserQuestion genau eine Frage mit zwei Antworten: Kaffee oder Tee?');
  ok('Claudes Frage zeigt sich über dem Eingabefeld', await wait(() => !!document.querySelector('.asks'), null, 120_000)); await shot('frage');
  await box.fill('Das bleibt ein Entwurf'); await page.keyboard.press('Enter'); await page.waitForTimeout(1000); ok('Solange sie offen ist, geht nichts hinaus', await box.inputValue() === 'Das bleibt ein Entwurf' && !(await you('Das bleibt ein Entwurf')).length);
  await page.locator('.asks .btn').first().click(); ok('Der Hinweis führt ins Terminal', await wait(() => !!document.querySelector('.session-pane .term .xterm'), null, 8000)); await page.waitForTimeout(800); await page.keyboard.press('Enter'); ok('Dort beantwortet, Claude macht weiter', await is('idle')); await shot('nach-der-frage');
  await page.locator('.view-seg button').last().click(); await wait(() => !!document.querySelector('.composer textarea'), null, 5000); ok('Der Entwurf ist noch da', await box.inputValue() === 'Das bleibt ein Entwurf'); await box.fill('');
  await page.evaluate((p) => window.werkbank.closeTerm(p), ptyId); ok('Beendet', await wait((i) => !window.__werkbank.state().sessions.find((s) => s.id === i)?.live, id, 20_000));
} catch (e) { bad++; console.log('ABBRUCH', e.message.slice(0, 500)); await shot('abbruch'); }
await page.evaluate(async () => { for (const x of await window.werkbank.terms()) window.werkbank.closeTerm(x.ptyId ?? x.id); }).catch(() => {}); await page.waitForTimeout(2500).catch(() => {}); await app.close().catch(() => {});
for (const p of pids.filter(Boolean)) { let there = true; for (let i = 0; i < 50 && there; i++) try { process.kill(p, 0); await new Promise((r) => setTimeout(r, 100)); } catch { there = false; } ok('Kein Prozess bleibt übrig', !there, there ? `PID ${p}` : ''); }
const errors = log.join('').split('\n').filter((l) => /SEITE|KONSOLE|LADEFEHLER|Unerwartet/.test(l)); ok('Keine Fehler im Protokoll', !errors.length, errors.slice(0, 5).join(' / ').slice(0, 600));
fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(bad ? `${bad} Prüfungen fehlgeschlagen.` : 'Alle Prüfungen bestanden.'); process.exit(bad ? 1 : 0);
