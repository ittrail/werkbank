// Praxistest unter Linux mit dem gepackten Programm und einem sichtbaren Fenster: WERKBANK_EXE=…/werkbank-app node test/linux.mjs <Ordner für Bilder>
// Läuft an einem echten Schreibtisch, in WSLg und unter xvfb-run (dort ohne Fensterverwaltung: mit OHNE_WM=1). Eigenes Heimverzeichnis, kein Ton vom Rechner: PULSE_SERVER zeigt ins Leere.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp } from './app.mjs';
import { ordner } from './ordner.mjs';

const pictures = path.resolve(process.argv[2] ?? 'bilder-linux'), real = os.homedir(), home = fs.mkdtempSync(path.join(real, '.wb-linux-')), bare = !!process.env.OHNE_WM; // nicht unter /tmp: Sitzungen in Temp-Ordnern zeigt Werkbank nicht
fs.mkdirSync(pictures, { recursive: true });
let bad = 0;
const t0 = Date.now(), ok = (name, v, extra = '') => { if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}${extra ? '  ' + extra : ''}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const env = { HOME: home, XDG_CONFIG_HOME: path.join(home, '.config'), XDG_DATA_HOME: path.join(home, '.local/share'), XDG_CACHE_HOME: path.join(home, '.cache'), PULSE_SERVER: 'unix:/gibt/es/nicht', WERKBANK_TEST: '', WERKBANK_LANG: 'de' };

const root = path.join(home, 'Projekte/seilbahn-leitstand'), history = path.join(home, '.claude/projects', root.replace(/[^a-zA-Z0-9]/g, '-')), sid = randomUUID();
fs.mkdirSync(root, { recursive: true }); fs.mkdirSync(history, { recursive: true });
fs.writeFileSync(path.join(root, 'package.json'), '{"name":"seilbahn-leitstand","scripts":{"dev":"node server.js"}}');
{
  const at = Date.now() - 3 * 3600_000, lines = [], line = (o, m) => lines.push(JSON.stringify({ parentUuid: null, isSidechain: false, cwd: root, sessionId: sid, entrypoint: 'cli', timestamp: new Date(at + m * 60_000).toISOString(), ...o }));
  for (let i = 0; i < 12; i++) {
    line({ type: 'user', uuid: randomUUID(), message: { role: 'user', content: `Meldung ${i + 1}: gruppier die Störmeldungen nach Stütze ${i + 1}` } }, i * 10);
    line({ type: 'assistant', uuid: randomUUID(), requestId: `req_${i}`, message: { id: `msg_${i}`, model: 'claude-opus-5-6', role: 'assistant', content: [{ type: 'text', text: `Stütze ${i + 1} ist fertig.\n\n1. Zusammengefasst\n2. Sortiert\n\nDie Rohdaten bleiben liegen.\n\n${'Noch ein Absatz, damit der Verlauf lang genug zum Blättern wird. '.repeat(6)}` }], usage: { input_tokens: 10, output_tokens: 200 } } }, i * 10 + 2);
  }
  lines.push(JSON.stringify({ type: 'ai-title', aiTitle: 'Störmeldungen nach Stütze', sessionId: sid }));
  fs.writeFileSync(path.join(history, `${sid}.jsonl`), lines.join('\n') + '\n');
}

const { app, page, log, wb, state } = await startApp(path.join(home, 'Werkbank'), env);
const wait = (fn, arg, ms = 20_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false), main = (fn, arg) => app.evaluate(fn, arg);
const until = async (f, ms = 8000) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(100)) if (await f()) return true; return false; };
const keys = (keyCode, ...modifiers) => main(({ BrowserWindow }, e) => { const w = BrowserWindow.getAllWindows()[0].webContents; w.sendInputEvent({ type: 'keyDown', ...e }); w.sendInputEvent({ type: 'keyUp', ...e }); }, { keyCode, modifiers });
const win = (what) => main(({ BrowserWindow }, w) => BrowserWindow.getAllWindows()[0][w](), what);
const shot = async (name) => { await sleep(400); await page.screenshot({ path: path.join(pictures, `${name}.png`) }); if (bare) try { execFileSync('import', ['-window', 'root', path.join(pictures, `${name}-schirm.png`)], { stdio: 'ignore' }); } catch { /* ohne ImageMagick nur die Oberfläche */ } };
const panels = () => page.evaluate(() => window.__werkbank.dock().panels.length);
try {
  console.log('Umgebung:', JSON.stringify(await main(({ app, screen, safeStorage }) => ({ arbeitsflaeche: screen.getAllDisplays().map((d) => JSON.stringify(d.workArea)), version: app.getVersion(), verpackt: app.isPackaged, ozone: app.commandLine.getSwitchValue('ozone-platform') || 'von selbst', sitzung: process.env.XDG_SESSION_TYPE ?? '', schreibtisch: process.env.XDG_CURRENT_DESKTOP ?? '', schirme: screen.getAllDisplays().map((d) => `${d.size.width}x${d.size.height}@${d.scaleFactor}`), schluessel: safeStorage.getSelectedStorageBackend() }))));
  await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setBounds({ x: 60, y: 60, width: 1440, height: 860 }));
  ok('Das Fenster ist zu sehen', await until(() => win('isVisible')));
  ok('Die Sitzung aus dem Verlauf steht in der Liste', await wait((id) => window.__werkbank.state().sessions.some((s) => s.id === id), sid, 60_000));
  const measure = () => page.evaluate(() => { const e = document.createElement('div'); e.style.cssText = 'position:fixed;left:0;top:0;width:env(titlebar-area-width,-1px);height:env(titlebar-area-height,-1px)'; document.body.append(e); const r = e.getBoundingClientRect(); e.remove(); return { w: Math.round(r.width), h: r.height, fenster: innerWidth, knoepfe: [...document.querySelectorAll('header button, .bar button')].map((b) => b.getBoundingClientRect()).filter((b) => b.width && b.top < 43).reduce((m, b) => Math.max(m, Math.round(b.right)), 0) }; });
  /** Wie lange dauert es, bis Chromium den Platz der Fensterknöpfe nennt? 0 = gleich */
  const room = async (what) => { const from = Date.now(); let b; const good = await until(async () => { b = await measure(); return b.w > 0 && b.w < b.fenster && b.fenster - b.w < 260 && b.knoepfe > 0 && b.knoepfe <= b.w; }, 6000); ok(`Titelleiste lässt den Fensterknöpfen Platz (${what})`, good, `nach ${Date.now() - from} ms ${JSON.stringify(b)} außen ${JSON.stringify(await win('getBounds'))}`); };
  await room('Start');
  ok('Schriften sind geladen', await page.evaluate(() => ['700 14px "Werkbank DIN"', '14px "Werkbank Mono"'].every((f) => document.fonts.check(f)) && [...document.fonts].filter((f) => f.status === 'loaded').length >= 3));
  await shot('1-tafel');

  await wb('openSession', sid); ok('Der Verlauf geht auf', await wait(() => document.querySelectorAll('.turn.you').length > 3));
  const top = () => page.evaluate(() => { const b = document.querySelector('.reader-scroll').getBoundingClientRect().top; return [...document.querySelectorAll('.turn.you')].find((e) => Math.abs(e.getBoundingClientRect().top - b - 14) < 3)?.querySelector('p')?.textContent ?? ''; });
  const hop = async (n) => { await page.locator('.hops button').nth(n).click(); await sleep(150); return top(); }, a = await hop(0), b = await hop(0), c = await hop(1);
  ok('Die Sprungknöpfe gehen von Nachricht zu Nachricht', !!a && !!b && a !== b && c === a, [a, b, c].map((x) => x.slice(0, 11)).join(' | ')); await shot('2-verlauf');

  await page.evaluate((r) => window.werkbank.createProject({ name: 'Seilbahn Leitstand', root: r }), root); await wait((r) => window.__werkbank.state().projects.some((p) => p.root === r), root);
  await ordner({ page, state, wait, ok, shot }, root);
  await wb('openShell', await state((x, r) => x.projects.find((p) => p.root === r)?.id, root), root);
  const pty = await page.waitForFunction(() => window.__werkbank.dock().activePanel?.params?.ptyId, null, { timeout: 15_000 }).then((h) => h.jsonValue(), () => ''); ok('Eine Eingabezeile geht auf', !!pty, pty);
  if (pty) {
    await sleep(1500); const text = async () => (await wb('termText', pty)).join('\n'), type = async (x) => { await page.evaluate(([id, d]) => window.werkbank.write(id, d), [pty, x]); await sleep(900); return text(); };
    const said = await type('echo "WO=$(basename "$(pwd)")"; command -v node; echo "ZEICHEN=äöü€"\r');
    ok('Sie steht im Projektordner und kennt die Programme', said.includes('WO=seilbahn-leitstand') && /\/node$/m.test(said)); ok('Umlaute kommen an', said.includes('\nZEICHEN=äöü€'));
    await main(({ clipboard }) => { Object.assign(clipboard, { readText: async () => 'einmal-eingefügt ', has: async () => false, read: async () => [], writeText: async (x) => { globalThis.copied = x; } }); });
    await page.locator('.xterm-helper-textarea').last().focus(); await keys('V', 'control'); await sleep(900);
    const n = (await text()).split('einmal-eingefügt').length - 1; ok('Einfügen kommt genau einmal an', n === 1, `${n}-mal`); await shot('6-terminal'); await type('\x03');
  }

  for (let i = await panels(); i > 0; i--) await page.evaluate(() => window.__werkbank.dock().panels.at(-1)?.api.close());
  ok('Alle Tabs sind zu', await until(async () => (await panels()) === 0));
  await keys('F1'); ok('F1 zeigt die Tasten', await wait(() => !!document.querySelector('dialog[open] kbd'), null, 6000)); await shot('4-tasten'); await page.keyboard.press('Escape');
  await wait(() => !document.querySelector('dialog[open]'));
  if (!bare) {
    await win('maximize'); ok('Maximieren', await until(() => win('isMaximized'))); await sleep(1200); await room('maximiert'); await shot('7-maximiert'); await win('unmaximize'); ok('… und zurück', await until(async () => !(await win('isMaximized')))); await sleep(1200); await room('wieder klein');
    await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(true)); ok('Vollbild', await until(() => win('isFullScreen'))); await sleep(1200); console.log('      Vollbild innen', await page.evaluate(() => `${innerWidth}x${innerHeight}`), 'außen', JSON.stringify(await win('getBounds'))); await main(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].setFullScreen(false)); ok('… und zurück', await until(async () => !(await win('isFullScreen')))); await sleep(1200); await room('nach Vollbild');
  }
  await wb('openSession', sid); await page.evaluate(() => window.werkbank.saveSettings({ theme: 'nacht' })); ok('Nacht', await wait(() => document.documentElement.dataset.theme === 'nacht')); await shot('5-nacht');

  const proc = app.process(), gone = new Promise((r) => proc.once('exit', (code) => r(code ?? 'Signal'))); proc.kill('SIGTERM');
  ok('SIGTERM beendet ohne Rückfrage', (await Promise.race([gone, sleep(15_000).then(() => 'läuft noch')])) !== 'läuft noch');
  const saved = JSON.parse(fs.readFileSync(path.join(home, 'Werkbank/werkbank.json'), 'utf8')); ok('Alles ist gesichert', saved.settings?.theme === 'nacht');
} catch (e) { bad++; console.log('ABBRUCH', e.message.slice(0, 600)); await shot('fehler').catch(() => {}); app.process().kill('SIGTERM'); await sleep(3000); }
const all = log.join('').split('\n'), errors = all.filter((l) => /SEITE|KONSOLE|LADEFEHLER|Unerwartet|Error/.test(l)); ok('Keine Fehler im Protokoll', !errors.length, errors.slice(0, 5).join(' / ').slice(0, 700));
fs.writeFileSync(path.join(pictures, 'protokoll.txt'), all.join('\n'));
fs.rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(bad ? `${bad} Prüfungen fehlgeschlagen.` : 'Alle Prüfungen bestanden.'); process.exit(bad ? 1 : 0);
