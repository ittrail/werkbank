// Praxistest am Mac mit dem gepackten Programm und einem sichtbaren Fenster: WERKBANK_EXE=…/Werkbank.app/Contents/MacOS/Werkbank node test/mac.mjs <Ordner für Bilder>
// Eigenes Heimverzeichnis und eigener Schlüsselbund, damit weder die Verläufe noch die Schlüssel des Nutzers berührt werden. Seine Zwischenablage bleibt, die App bekommt für den Test eine eigene.
// Was nur echte Tasten zeigen (feuert die Menüleiste zusätzlich zur Taste?), steht nicht hier, sondern in docs/FENSTER.md.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp } from './app.mjs';
import { ordner } from './ordner.mjs';

const pictures = path.resolve(process.argv[2] ?? 'bilder-mac'), real = os.homedir(), home = fs.mkdtempSync(path.join(real, '.wb-mac-')); // nicht unter /var/folders: Sitzungen in Temp-Ordnern zeigt Werkbank nicht
fs.mkdirSync(pictures, { recursive: true });
let bad = 0;
const t0 = Date.now(), ok = (name, v, extra = '') => { if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}${extra ? '  ' + extra : ''}`); };
const env = { HOME: home, CFFIXED_USER_HOME: home, WERKBANK_TEST: '', WERKBANK_LANG: 'de' }, sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Heimverzeichnis: ein Projekt, zwei Sitzungen mit langem Verlauf, die Shell findet dieselben Programme wie sonst
const root = path.join(home, 'Projekte/seilbahn-leitstand'), history = path.join(home, '.claude/projects', root.replace(/[^a-zA-Z0-9]/g, '-')), sid = randomUUID();
fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(history, { recursive: true }); fs.mkdirSync(path.join(home, 'Library/Preferences'), { recursive: true });
fs.writeFileSync(path.join(root, 'package.json'), '{"name":"seilbahn-leitstand","scripts":{"dev":"node server.js"}}');
if (fs.existsSync(path.join(real, '.zshenv'))) fs.copyFileSync(path.join(real, '.zshenv'), path.join(home, '.zshenv'));
{
  const at = Date.now() - 3 * 3600_000, lines = [], line = (o, m) => lines.push(JSON.stringify({ parentUuid: null, isSidechain: false, cwd: root, sessionId: sid, entrypoint: 'cli', timestamp: new Date(at + m * 60_000).toISOString(), ...o }));
  for (let i = 0; i < 12; i++) {
    line({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: `Meldung ${i + 1}: gruppier die Störmeldungen nach Stütze ${i + 1}` } }, i * 10);
    line({ type: 'assistant', uuid: randomUUID(), requestId: `req_${i}`, message: { id: `msg_${i}`, model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text: `Stütze ${i + 1} ist fertig.\n\n1. Zusammengefasst\n2. Sortiert\n\nDie Rohdaten bleiben erhalten.` }], usage: { input_tokens: 40, output_tokens: 900 } } }, i * 10 + 4);
  }
  // Ohne Titel und ohne Eintrag in der Liste der Prompts gälte sie als nie benutzt
  lines.push(JSON.stringify({ type: 'ai-title', aiTitle: 'Störmeldungen nach Stütze', sessionId: sid }));
  fs.writeFileSync(path.join(history, `${sid}.jsonl`), lines.join('\n') + '\n');
}
const bund = path.join(home, 'bau.keychain-db'), security = (...a) => execFileSync('security', a, { env: { ...process.env, ...env }, stdio: 'pipe' });
security('create-keychain', '-p', 'probe', bund); security('set-keychain-settings', bund); security('unlock-keychain', '-p', 'probe', bund); security('list-keychains', '-d', 'user', '-s', bund); security('default-keychain', '-d', 'user', '-s', bund);

const { app, page, log, wb, state } = await startApp(path.join(home, 'Werkbank'), env);
const wait = (fn, arg, ms = 20_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false), main = (fn, arg) => app.evaluate(fn, arg);
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await f()) return true; return false; };
const keys = (keyCode, ...modifiers) => main(({ BrowserWindow }, e) => { const w = BrowserWindow.getAllWindows()[0].webContents; w.sendInputEvent({ type: 'keyDown', ...e }); w.sendInputEvent({ type: 'keyUp', ...e }); }, { keyCode, modifiers });
const seen = () => main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
/** Nur unser Fenster, samt Ampel, nichts sonst vom Bildschirm */
const shot = async (name) => { const id = await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].getMediaSourceId().split(':')[1]); await sleep(500); try { execFileSync('screencapture', ['-x', '-o', `-l${id}`, path.join(pictures, `${name}.png`)]); } catch (e) { console.log(`Bild ${name}: ${e.message}`); } };
const menu = (label) => main(({ Menu }, l) => { const find = (m) => { for (const i of m.items) { if (i.label === l) return i; const s = i.submenu && find(i.submenu); if (s) return s; } }; const i = find(Menu.getApplicationMenu()); i?.click(); return !!i; }, label);
const panels = () => page.evaluate(() => window.__werkbank.dock().panels.length);
try {
  await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 60, y: 60, width: 1440, height: 900 }));
  ok('Das Fenster ist zu sehen', await until(seen));
  ok('Die Sitzung aus dem Verlauf steht in der Liste', await wait((id) => window.__werkbank.state().sessions.some((s) => s.id === id), sid, 60_000));
  const bar = await page.evaluate(() => { const e = document.createElement('div'); e.style.cssText = 'position:fixed;left:env(titlebar-area-x,-1px);height:env(titlebar-area-height,-1px);width:1px'; document.body.append(e); const r = e.getBoundingClientRect(); e.remove(); const first = document.querySelector('.titlebar button').getBoundingClientRect(); return { x: r.x, h: r.height, first: first.x }; });
  ok('Titelleiste lässt der Ampel Platz', bar.x > 50 && bar.h === 43 && bar.first >= bar.x, JSON.stringify(bar));
  ok('Schriften sind geladen', await page.evaluate(() => ['700 14px "Werkbank DIN"', '14px "Werkbank Mono"'].every((f) => document.fonts.check(f)) && [...document.fonts].filter((f) => f.status === 'loaded').length >= 3));
  await shot('1-tafel');
  const labels = await main(({ Menu }) => Menu.getApplicationMenu().items.map((i) => i.label));
  ok('Menüleiste auf Deutsch', labels[0] === 'Werkbank' && labels.length === 6 && labels.includes('Bearbeiten'), labels.join(', '));

  await wb('openSession', sid);
  ok('Der Verlauf geht auf', await wait(() => document.querySelectorAll('.turn.you').length > 3));
  const top = () => page.evaluate(() => { const b = document.querySelector('.reader-scroll').getBoundingClientRect().top; return [...document.querySelectorAll('.turn.you')].find((e) => Math.abs(e.getBoundingClientRect().top - b - 14) < 3)?.querySelector('p')?.textContent ?? ''; });
  const hop = async (n) => { await page.locator('.hops button').nth(n).click(); await sleep(150); return top(); }, a = await hop(0), b = await hop(0), c = await hop(1);
  ok('Die Sprungknöpfe gehen von Nachricht zu Nachricht', !!a && !!b && a !== b && c === a, [a, b, c].map((x) => x.slice(0, 11)).join(' | '));
  await shot('2-verlauf');

  await page.evaluate((r) => window.werkbank.createProject({ name: 'Seilbahn Leitstand', root: r }), root); await wait((r) => window.__werkbank.state().projects.some((p) => p.root === r), root);
  await ordner({ page, state, wait, ok, shot }, root);
  await wb('openShell', await state((x, r) => x.projects.find((p) => p.root === r)?.id, root), root);
  const pty = await page.waitForFunction(() => window.__werkbank.dock().activePanel?.params?.ptyId, null, { timeout: 15_000 }).then((h) => h.jsonValue(), () => ''); ok('Eine Eingabezeile geht auf', !!pty, pty);
  if (pty) {
    await sleep(1500); const text = async () => (await wb('termText', pty)).join('\n'), type = async (x) => { await page.evaluate(([id, d]) => window.werkbank.write(id, d), [pty, x]); await sleep(900); return text(); };
    // Beim ersten Start übersetzt Rosetta die Shell, da dauert es länger als die Pause in type
    let said = await type('echo "WO=$(basename $(pwd))"; which node claude; echo "ZEICHEN=äöü€"\r'); for (let i = 0; i < 40 && !said.includes('\nZEICHEN='); i++) { await sleep(250); said = await text(); }
    ok('Sie steht im Projektordner und kennt die Programme', said.includes('WO=seilbahn-leitstand') && /\/node$/m.test(said) && /\/claude$/m.test(said)); ok('Umlaute kommen an', said.includes('\nZEICHEN=äöü€'));
    // Einfügen kommt am Mac als Ereignis von ⌘V und aus der Menüleiste. Genau einmal, und nie aus der Zwischenablage des Nutzers
    await main(({ clipboard }) => { Object.assign(clipboard, { readText: async () => 'einmal-eingefügt ', has: async () => false, read: async () => [], writeText: async (x) => { globalThis.copied = x; } }); });
    await page.locator('.xterm-helper-textarea').last().focus(); await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.paste()); await sleep(900);
    const n = (await text()).split('einmal-eingefügt').length - 1; ok('Einfügen kommt genau einmal an', n === 1, `${n}-mal`); await shot('6-terminal'); await type('\x03');
  }

  // Der rote Knopf und ⌘W ohne Tab: Das Fenster geht, die App bleibt, das Dock holt es zurück
  await page.evaluate(() => { for (const p of [...window.__werkbank.dock().panels]) p.api.close(); });
  await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); ok('Der rote Knopf schließt nur das Fenster', await until(async () => !(await seen())) && app.process().exitCode === null);
  await main(({ app }) => app.emit('activate')); ok('Ein Klick aufs Dock holt es zurück', await until(seen));
  for (let i = await panels(); i > 0; i--) { await keys('W', 'meta'); await sleep(250); }
  ok('⌘W schließt erst die Tabs', (await panels()) === 0 && (await seen())); await keys('W', 'meta'); ok('… und ohne Tab das Fenster', await until(async () => !(await seen())));
  ok('Die Menüleiste holt es zurück und öffnet die Einstellungen', (await menu('Einstellungen …') || await menu('Einstellungen')) && await until(seen) && await wait(() => !!document.querySelector('dialog[open]'))); await shot('3-einstellungen');
  await page.keyboard.press('Escape'); await wait(() => !document.querySelector('dialog[open]'));
  await keys('/', 'meta'); ok('⌘/ zeigt die Tasten', await wait(() => !!document.querySelector('dialog[open] kbd'))); await shot('4-tasten'); await page.keyboard.press('Escape');

  // Vollbild und zurück: Der Platz für die Ampel verschwindet und kommt wieder
  await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true)); ok('Vollbild', await until(() => main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isFullScreen()))); await sleep(1500);
  await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close()); ok('Schließen im Vollbild geht auch', await until(async () => !(await seen()), 12_000)); await main(({ app }) => app.emit('activate')); await until(seen);
  await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 60, y: 60, width: 1440, height: 900 })); await wb('openSession', sid); await page.evaluate(() => window.werkbank.saveSettings({ theme: 'nacht' })); await wait(() => document.documentElement.dataset.theme === 'nacht'); await sleep(600); await shot('5-nacht');

  // SIGTERM fragt nicht nach und räumt auf
  const proc = app.process(), gone = new Promise((r) => proc.once('exit', (code) => r(code ?? 'Signal'))); proc.kill('SIGTERM');
  ok('SIGTERM beendet ohne Rückfrage', (await Promise.race([gone, sleep(15_000).then(() => 'läuft noch')])) !== 'läuft noch');
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'Werkbank/werkbank.json'), 'utf8')); ok('Alles ist gesichert', saved.settings?.theme === 'nacht');
} catch (e) { bad++; console.log('ABBRUCH', e.message.slice(0, 600)); await shot('fehler').catch(() => {}); app.process().kill('SIGTERM'); await sleep(3000); }
const errors = log.join('').split('\n').filter((l) => /SEITE|KONSOLE|LADEFEHLER|Unerwartet|Error/.test(l)); ok('Keine Fehler im Protokoll', !errors.length, errors.slice(0, 5).join(' / ').slice(0, 700));
try { security('delete-keychain', bund); } catch { /* schon weg */ }
fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(bad ? `${bad} Prüfungen fehlgeschlagen.` : 'Alle Prüfungen bestanden.'); process.exit(bad ? 1 : 0);
