// Praxistest in der echten App, außerhalb des Bildschirms und mit eigenem Datenordner.
// Aufruf: node test/e2e.mjs [Datenordner] [--claude] oder nur einen Teil: --holen (dreimal aus fremden Terminals), --beenden, --aufnahme, --neuladen, --gespraech (gespieltes Claude in einem eigenen Benutzerordner, berührt nichts Echtes)
// Claude-Daten werden nur gelesen. Mit --claude startet zusätzlich eine echte Sitzung (Haiku) in diesem Projekt; sie bleibt danach im Verlauf stehen.
import { execFileSync, spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import nodePty from 'node-pty';
import { startApp } from './app.mjs';
import { HISTORY, useWork, WORK, WORK_ID } from './probe.mjs';

const args = process.argv.slice(2), withClaude = args.includes('--claude');
if (withClaude || args.includes('--holen') || args.includes('--beenden')) useWork();
const own = args.find((a) => !a.startsWith('--')), data = own ?? fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-e2e-'));
// Ein freier Port je Lauf: Laufen zwei gleichzeitig, antwortete sonst die Web-App des anderen
const PORT = await new Promise((done) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });
const ROOT = path.resolve(import.meta.dirname, '..'), WB = ROOT.toLowerCase(), PW = 'probe-123', URL_ = `http://127.0.0.1:${PORT}/`;
let bad = 0;
const t0 = Date.now(), ok = (name, v, extra = '') => { if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(1).padStart(6)} s  ${name}${extra ? '  ' + extra : ''}`); };

// Das Gespräch läuft mit einem gespielten Claude. Sein Benutzerordner liegt hier und nicht im Temp-Ordner, denn Sitzungen von dort zählt Werkbank nicht
const WIN = process.platform === 'win32', HOME = path.join(ROOT, 'test/ausgabe/gespraech-heim'), played = args.includes('--gespraech') ? stage() : undefined;
if (args.includes('--neuladen')) fs.mkdirSync(HOME, { recursive: true });
let { app, page, log, wb, state } = await startApp(data, (played || args.includes('--neuladen')) && { HOME, USERPROFILE: HOME, WERKBANK_LANG: 'de', ...(!WIN && { XDG_CONFIG_HOME: path.join(HOME, '.config'), XDG_DATA_HOME: path.join(HOME, '.local/share'), XDG_CACHE_HOME: path.join(HOME, '.cache'), PULSE_SERVER: 'unix:/gibt/es/nicht', CFFIXED_USER_HOME: HOME }) });
let wait = (fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
// Kürzel fängt der Hauptprozess ab; diese Tasten nehmen deshalb denselben Weg wie echte
const keys = (keyCode, ...modifiers) => app.evaluate(({ BrowserWindow }, e) => { const w = BrowserWindow.getAllWindows()[0].webContents; w.sendInputEvent({ type: 'keyDown', ...e }); w.sendInputEvent({ type: 'keyUp', ...e }); }, { keyCode, modifiers });
const closeAll = () => page.evaluate(() => { for (const p of [...window.__werkbank.dock().panels]) p.api.close(); });
let server;
const made = [], clear = () => { for (const d of own ? made : [data]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }; // made: Aufnahmen, die der Test selbst gemacht hat
try {
  if (args.includes('--beenden')) { await askBeforeQuit(); await app.close(); await quitWhileWorking(); process.exit(bad ? 1 : 0); }
  if (args.includes('--holen')) { for (let i = 0; i < 3; i++) { await takeOver(); await closeAll(); } await app.close(); process.exit(bad ? 1 : 0); }
  if (played) { await talk(played).catch((e) => ok('Ablauf abgebrochen', false, e.message.split('\n')[0])); await page.evaluate(async () => { for (const x of await window.werkbank.terms()) window.werkbank.closeTerm(x.ptyId ?? x.id); }).catch(() => {}); await page.waitForTimeout(500); await app.close(); clear(); fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); console.log(bad ? `${bad} Fehler` : 'Gespräch: alles in Ordnung'); process.exit(bad ? 1 : 0); }
  if (args.includes('--neuladen')) { if (WIN) console.log('Nur unter macOS und Linux: Die Konsole von Windows malt den Schirm nach jedem Laden selbst neu'); else await reloads(); await app.close(); clear(); fs.rmSync(HOME, { recursive: true, force: true }); process.exit(bad ? 1 : 0); }
  if (args.includes('--aufnahme')) { await page.evaluate((root) => window.werkbank.createProject({ name: '', root }), ROOT); await wait((id) => window.__werkbank.state().projects.some((p) => p.id === id), WB); await record(); await recordNew(); await app.close(); clear(); process.exit(bad ? 1 : 0); }
  ok('Sitzungen und Projekte gelesen', await wait(() => window.__werkbank.state().sessions.length > 0 && window.__werkbank.state().projects.length > 0), await state((s) => `${s.sessions.length} Sitzungen, ${s.projects.length} Projekte`));
  ok('Verläufe ausgewertet', await wait(() => window.__werkbank.state().indexing >= 1, null, 400_000), await state((s) => `${s.assets.length} Assets, ${s.links.length} Links, ${s.sitebin.length} Sitebin-Seiten`));
  // Verbrauch: Der Zähler liest auch die Verläufe der Agents, das dauert länger als der Index
  const usage = () => page.evaluate(() => window.werkbank.usage('', [0, Date.now() + 1])); let used = await usage();
  for (const end = Date.now() + 400_000; used.ready < 1 && Date.now() < end; used = await usage()) await page.waitForTimeout(1000);
  const add = (l) => l.reduce((n, x) => n + x.sum[0], 0); ok('Verbrauch gezählt: Projekte und Modelle ergeben dieselbe Summe', used.ready === 1 && used.bars[0][0] > 0 && add(used.projects) === used.bars[0][0] && add(used.models) === used.bars[0][0], `${Math.round(used.bars[0][0] / 1e6)} Mio.`);
  await page.evaluate(() => window.__werkbank.setUi({ usage: { period: 'gesamt', by: 'projects' } })); await page.locator('.usage-line').click();
  ok('Die Zeile unten öffnet die Seite „Verbrauch“ mit Balken und Projekten', await wait(() => document.querySelectorAll('.usage .col .own').length > 0 && document.querySelectorAll('.usage tbody tr').length > 0, null, 10_000));
  if (!(await state((s, id) => s.projects.some((p) => p.id === id), WB))) await page.evaluate((root) => window.werkbank.createProject({ name: '', root }), ROOT);
  await closeAll();

  // Zwischenablage des Nutzers bleibt unberührt: die App bekommt für den Test eine eigene
  await app.evaluate(({ clipboard }) => {
    const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
    globalThis.copied = '';
    Object.assign(clipboard, { readText: async () => '', has: async (t) => t === 'image/png', read: async () => [{ types: ['image/png'], getType: async () => new Blob([png], { type: 'image/png' }) }], writeText: async (t) => { globalThis.copied = t; } });
  });

  // Suche
  await page.evaluate(() => window.__werkbank.setUi({ palette: true }));
  const title = await state((s) => s.sessions.find((x) => x.title.length > 12 && !/["\\]/.test(x.title)).title);
  await page.locator('.palette input').fill(title.slice(0, 14));
  ok('Sprungsuche findet eine Sitzung nach Namen', await wait((t) => [...document.querySelectorAll('.palette [role=option]')].some((o) => o.textContent.includes(t)), title, 5000));
  await page.keyboard.press('Escape');

  // Browser: App läuft nicht, wird gestartet, Schranke geht auf
  await page.evaluate(([projectId, url, password]) => window.werkbank.saveSite({ projectId, name: 'Probe', url, password }), [WB, URL_, PW]);
  ok('Eingetragene Sitebin-Seite steht sofort da', await wait(() => window.__werkbank.state().sitebin.some((x) => x.name === 'Probe'), null, 5000));
  await page.waitForTimeout(700);
  ok('Passwort liegt verschlüsselt auf der Platte', !fs.readdirSync(data).filter((f) => f.endsWith('.json')).some((f) => fs.readFileSync(path.join(data, f), 'utf8').includes(PW)));
  const siteId = await state((s) => s.sitebin.find((x) => x.name === 'Probe')?.id);
  await wb('openUrl', WB, URL_, 'Probe', { siteId });
  ok('Browser sagt, dass die App nicht läuft', await wait(() => /antwortet nichts/.test(document.querySelector('.web-error')?.textContent ?? ''), null, 30_000));
  server = spawn(process.execPath, [path.join(ROOT, 'test/schranke.mjs'), String(PORT), PW], { cwd: ROOT, stdio: 'ignore', windowsHide: true });
  ok('Web-App erkannt und dem Projekt zugeordnet', await wait(([p, id]) => window.__werkbank.state().apps.some((a) => a.port === p && a.projectId === id), [PORT, WB]));
  ok('Tab lädt von selbst nach und schließt die Schranke auf', await wait(() => /Aufgeschlossen/.test(document.querySelector('.dv-active-tab')?.textContent ?? ''), null, 30_000));
  await page.getByRole('button', { name: 'Passwort', exact: true }).click(); await page.waitForTimeout(300);
  ok('Passwort lässt sich kopieren', (await app.evaluate(() => globalThis.copied)) === PW);
  const seek = async (q) => { await keys('F', 'control', 'shift'); await page.locator('.find input:visible').fill(q, { timeout: 5000 }); return wait(() => /^\d+ von \d+$/.test([...document.querySelectorAll('.find-count')].find((e) => e.checkVisibility())?.textContent ?? ''), null, 8000); };
  ok('Suche auf der Webseite', await seek('inhalt')); await page.keyboard.press('Escape');
  // Tablet und Handy: hoch wie gehabt, quer mit vertauschten Seiten; die Seite selbst muss die echte Größe sehen
  const inner = () => app.evaluate(async ({ webContents }) => { const w = webContents.getAllWebContents().find((x) => x.getType() === 'webview'); return w.executeJavaScript('[innerWidth, innerHeight]'); }), sizes = {};
  const turn = page.locator('.browser .rotate'), dead = await turn.isDisabled();
  for (const [name, w] of [['Handy', 390], ['Tablet', 820]]) { await page.getByRole('button', { name, exact: true }).click(); await page.waitForTimeout(500); sizes[name] = [await inner()]; await turn.click(); await page.waitForTimeout(500); sizes[name].push(await inner()); await turn.click(); if (sizes[name][0][0] !== w) sizes.bad = 1; }
  ok('Tablet und Handy lassen sich drehen', dead && !sizes.bad && String(sizes.Handy[1]) === '844,390' && String(sizes.Tablet[1]) === '1180,820', JSON.stringify(sizes)); await page.getByRole('button', { name: 'Volle Breite', exact: true }).click();

  // Terminal
  await wb('openProject', WB, 'agents'); await page.getByRole('button', { name: 'PowerShell', exact: true }).click();
  await wait(() => window.__werkbank.dock().activePanel?.id.startsWith('t:'));
  const shell = await page.evaluate(() => window.__werkbank.dock().activePanel.params.ptyId), text = () => page.evaluate((id) => window.werkbank.replay(id), shell);
  const out = async (s) => { for (const end = Date.now() + 45_000; Date.now() < end; await page.waitForTimeout(300)) if ((await text()).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').includes(s)) return true; return false; };
  ok('Tastatur ist sofort im neuen Terminal', await wait(() => document.activeElement?.classList.contains('xterm-helper-textarea'), null, 5000));
  ok('PowerShell startet im Projektordner', await out(`PS ${ROOT}>`)); await page.keyboard.type('"erg" + (40+2)'); await page.keyboard.press('Enter');
  ok('Tippen kommt im Terminal an', await out('erg42'));
  ok('Suche im Terminal', await seek('erg42')); await page.keyboard.press('Escape');
  ok('Danach ist die Tastatur wieder im Terminal', await wait(() => document.activeElement?.classList.contains('xterm-helper-textarea'), null, 5000));
  await page.keyboard.press('Control+v');
  const pasted = await wait((id) => window.__werkbank.state().assets.some((a) => a.projectId === id && a.name.startsWith('Einfügung')), WB, 10_000);
  ok('Eingefügtes Bild liegt als Asset im Projekt, Pfad steht im Terminal', pasted && await out('Einfügung'));

  // Mitgeben
  let asset = await state((s, id) => s.assets.find((a) => a.projectId === id && a.name.startsWith('Einfügung')), WB);
  const parked = await state((s, id) => (s.sessions.find((x) => !x.live && x.projectId === id) ?? s.sessions.find((x) => !x.live))?.id, WB), home = await state((s, id) => s.sessions.find((x) => x.id === id)?.projectId, parked);
  // Hat dieses Projekt keine geparkte Sitzung, dient eine fremde. Mitgeben zeigt nur Dateien desselben Projekts, also dort auch eine ablegen (im Testordner)
  if (asset && home && home !== WB) { await page.evaluate(([id, f]) => window.werkbank.addAssets(id, [f]), [home, asset.path]); await wait((id) => window.__werkbank.state().assets.some((a) => a.projectId === id && a.name.startsWith('Einfügung')), home, 15_000); asset = await state((s, id) => s.assets.find((a) => a.projectId === id && a.name.startsWith('Einfügung')), home); }
  if (parked && asset) {
    await wb('openSession', parked); ok('Geparkte Sitzung ist ohne Prozess lesbar', await wait(() => document.querySelectorAll('.reader .turn').length > 0, null, 20_000));
    ok('Auch über jeder Nachricht von Claude steht Datum und Uhrzeit', await wait(() => { const l = [...document.querySelectorAll('.reader .turn.claude')]; return l.length > 0 && l.every((e) => /\d.*\d\d:\d\d/.test(e.querySelector('.when')?.textContent ?? '')); }, null, 5000));
    ok('Tastatur ist sofort in der Eingabe', await wait(() => document.activeElement?.matches('.composer textarea'), null, 5000));
    await page.locator('.dv-render-overlay:visible .pane-head').getByRole('button', { name: 'Mitgeben' }).click(); await page.getByRole('menuitem', { name: asset.name }).click();
    ok('Mitgeben legt den Pfad in die Eingabe', await wait((n) => document.querySelector('.composer textarea')?.value.includes(n), asset.name, 8000));
    await page.locator('.composer textarea').fill('');
    // Ein Wort aus einem Stück Text und, wenn es das gibt, ein Stück Satz, in dem mittendrin etwas fett oder Code ist
    const [word, across] = await page.evaluate(() => {
      const box = [...document.querySelectorAll('.reader .reader-scroll')].find((e) => e.checkVisibility()), walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT); let word, n;
      while (!word && (n = walk.nextNode())) word = n.parentElement.closest('.turn p, .md') && /[A-Za-zäöüß]{6,}/.exec(n.nodeValue)?.[0];
      const e = [...box.querySelectorAll('.md :is(p, li) > :is(code, strong)')].find((x) => x.previousSibling?.nodeType === 3 && x.previousSibling.nodeValue.trim().length > 3 && x.textContent.length > 2);
      return [word, e && e.previousSibling.nodeValue.slice(-6) + e.textContent.slice(0, 3)];
    });
    const seen = () => page.evaluate(() => `Anzeige „${[...document.querySelectorAll('.find-count')].map((e) => e.textContent).join('|')}“, ${document.querySelectorAll('.reader .turn').length} Beiträge`);
    let hit = !!word && await seek(word); ok('Suche im Verlauf', hit, hit ? '' : `${word?.length ?? 0} Buchstaben, Sitzung ${parked}, ${await seen()}`); await page.keyboard.press('Escape');
    if (across) { hit = await seek(across.replace(/\s/g, ' ')); ok('… auch über Fettes und Code hinweg', hit, hit ? '' : await seen()); await page.keyboard.press('Escape'); }
    // Ziehen: aus der Leiste auf den Agent und an den rechten Rand
    await wb('setUi', { sidebarOpen: true, onlyLive: false, open: { [asset.projectId]: true, [asset.projectId + '/assets']: true, [asset.projectId + '/agents']: false } });
    const row = page.locator('.sidebar .item .main', { hasText: asset.name }).first(); await row.scrollIntoViewIfNeeded();
    const pull = async (fx) => { const a = await row.boundingBox(), z = await page.locator('.dv-render-overlay:visible').last().boundingBox(); await page.mouse.move(a.x + 40, a.y + 12); await page.mouse.down(); await page.mouse.move(a.x + 80, a.y + 30, { steps: 4 }); await page.mouse.move(z.x + z.width * fx, z.y + z.height / 2, { steps: 12 }); await page.waitForTimeout(250); const hint = await page.locator('.drop-hint').textContent({ timeout: 1500 }).catch(() => ''); await page.mouse.up(); return hint; };
    const h1 = await pull(0.5);
    ok('Asset auf den Agent gezogen: Pfad steht in der Eingabe', await wait((n) => document.querySelector('.composer textarea')?.value.includes(n), asset.name, 8000), h1);
    await page.locator('.composer textarea').fill('');
    const h2 = await pull(0.96);
    ok('Asset an den Rand gezogen: öffnet daneben', await wait(() => window.__werkbank.dock().groups.length === 2 && window.__werkbank.dock().activePanel.id.startsWith('a:'), null, 8000), h2);
    await keys('W', 'control', 'shift'); ok('Tab geschlossen', await wait(() => !window.__werkbank.dock().panels.some((p) => p.id.startsWith('a:')), null, 5000));
    await keys('T', 'control', 'shift'); ok('Tab wieder geöffnet', await wait(() => window.__werkbank.dock().panels.some((p) => p.id.startsWith('a:')), null, 5000));
    await keys('W', 'control', 'shift'); await wb('openSession', parked);
    ok('Sitzung läuft dabei nicht an', await state((s, id) => !s.sessions.find((x) => x.id === id).live, parked));
  }

  // Rückgängig statt Nachfrage
  await page.evaluate(() => { for (const c of window.__werkbank.state().contacts) if (c.name === 'Probe Person') window.werkbank.removeContact(c.id); }); await wait(() => !window.__werkbank.state().contacts.some((c) => c.name === 'Probe Person'), null, 5000);
  await page.evaluate((projectId) => window.werkbank.saveContact({ id: '', projectId, name: 'Probe Person', role: '', company: '', email: '', phone: '', note: '' }), WB);
  await wb('openProject', WB, 'contacts'); await page.getByRole('button', { name: 'Mehr zu Probe Person' }).click(); await page.getByRole('menuitem', { name: 'Entfernen' }).click();
  const gone = await wait(() => !window.__werkbank.state().contacts.some((c) => c.name === 'Probe Person'), null, 5000); await page.getByRole('button', { name: 'Rückgängig' }).click();
  ok('Entfernt und mit Rückgängig zurückgeholt', gone && await wait(() => window.__werkbank.state().contacts.some((c) => c.name === 'Probe Person'), null, 5000));

  // Zeitplan: angelegt wie von Hand, ausgeschaltet, gelöscht und zurückgeholt. Er liegt am Tag danach, darum läuft hier nichts los
  await wb('openProject', WB, 'plans'); await page.locator('.empty .btn').click(); const form = page.locator('dialog[open]'); await form.locator('button[type=submit]').click();
  ok('Ohne Auftrag sagt der Zeitplan, was fehlt', await wait(() => /tun soll/.test(document.querySelector('dialog[open] .error')?.textContent ?? ''), null, 5000));
  await form.locator('textarea').fill('Sag nur: Probe'); await form.locator('select').selectOption('einmal'); await form.locator('button[type=submit]').click();
  const plan = () => state((x) => { const p = x.plans[0]; return p && { ...p, n: x.plans.length }; });
  const dated = await wait(() => window.__werkbank.state().plans.length === 1 && !document.querySelector('dialog[open]'), null, 5000), first = await plan();
  ok('Zeitplan angelegt, der nächste Lauf ist morgen', dated && first.title === 'Sag nur: Probe' && first.on && first.next > Date.now() && first.next < Date.now() + 2 * 864e5, new Date(first?.next ?? 0).toLocaleString('de-AT'));
  await page.locator('.plan-on').click(); ok('Ausgeschaltet gibt es keinen nächsten Lauf', await wait(() => window.__werkbank.state().plans[0]?.next === 0 && !!document.querySelector('.plans .off'), null, 5000));
  await page.locator('.plans .icon-btn').click(); await page.locator('.menu .danger').click(); const away = await wait(() => !window.__werkbank.state().plans.length, null, 5000);
  await page.getByRole('button', { name: 'Rückgängig' }).last().click(); ok('Gelöscht und zurückgeholt', away && await wait(() => window.__werkbank.state().plans.length === 1, null, 5000)); await page.evaluate((id) => window.werkbank.removePlan(id), first.id);

  // Suche in Claudes Antworten: Der Treffer führt genau zu der Antwort, in der es steht
  ok('Claudes Antworten sind eingelesen', await wait(() => window.__werkbank.state().answersReady >= 1, null, 400_000));
  await page.evaluate(() => window.__werkbank.setUi({ palette: true })); await page.locator('.palette input').fill('werkbank'); const t1 = Date.now(), shown = await wait(() => document.querySelectorAll('.palette .quote').length > 3, null, 10_000);
  ok('Suche in Antworten', shown, `${await page.locator('.palette .quote').count()} Treffer, ${Date.now() - t1} ms`);
  if (shown) {
    await page.locator('.palette .quote').nth(2).click();
    ok('Der Treffer öffnet die Stelle, hervorgehoben und im Bild', await wait(() => !!document.querySelector('.spot-row') && [...(CSS.highlights.get('fund') ?? [])].some((x) => { const y = x.getBoundingClientRect(), b = x.startContainer.parentElement?.closest('.reader-scroll')?.getBoundingClientRect(); return !!b && y.height > 0 && y.top >= b.top && y.bottom <= b.bottom; }), null, 15_000));
    // Hat die Sitzung ein Terminal, führt der Knopf dorthin, sonst ans Ende des Verlaufs
    const place = () => page.evaluate(() => { const p = window.__werkbank.dock().activePanel, e = p?.view?.content?.element?.querySelector('.reader-scroll') ?? [...document.querySelectorAll('.reader-scroll')].find((x) => x.checkVisibility()); return { tab: p?.id.slice(0, 2), stelle: !!document.querySelector('.spot-row'), rest: e ? Math.round(e.scrollHeight - e.scrollTop - e.clientHeight) : null, teile: e?.querySelectorAll('.turn').length ?? 0, terminal: !!document.querySelector('.term .xterm') }; });
    await page.locator('.spot-row .btn').click(); let at; for (let n = 0; n < 100; n++) { at = await place(); if (!at.stelle && at.teile > 0 && Math.abs(at.rest) < 6) break; await page.waitForTimeout(100); }
    ok('… und von dort geht es zurück ans Ende', !at.stelle && at.teile > 0 && Math.abs(at.rest) < 6, JSON.stringify(at));
  }
  await closeAll();
  // Eine Testaufnahme gehört zu einem Projekt und ist in einem anderen verknüpft. Die Verknüpfung lösen darf das Original nicht berühren
  const homes = path.join(data, 'Projekte'), folder = fs.readdirSync(homes).find((n) => { try { return fs.readFileSync(path.join(homes, n, '.projekt'), 'utf8').trim() === WB; } catch { return false; } });
  const round = path.join(homes, folder, 'Meetings', 'Testrunde'), other = await state((s, id) => s.projects.find((p) => p.id !== id).id, WB); fs.mkdirSync(round, { recursive: true }); fs.writeFileSync(path.join(round, 'x_mic.mp3'), 'ton');
  await app.evaluate(({ dialog }, dir) => { globalThis.asked = 0; globalThis.dialogs = [dialog.showOpenDialog, dialog.showMessageBox]; dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [dir] }); dialog.showMessageBox = async () => { globalThis.asked++; return { response: 1 }; }; }, round);
  const linked = await page.evaluate((id) => window.werkbank.linkMeeting(id), other), rounds = () => state((s) => s.meetings.filter((m) => m.name === 'Testrunde').map((m) => `${m.projectId}|${m.linked}`).sort());
  await wait(() => window.__werkbank.state().meetings.filter((m) => m.name === 'Testrunde').length === 2, null, 8000); const both = await rounds();
  await wb('openMeeting', linked); await page.locator('.dv-render-overlay:visible').getByRole('button', { name: 'Mehr zu diesem Meeting' }).last().click(); await page.getByRole('menuitem', { name: /^(Verknüpfung entfernen|In den Papierkorb)/ }).click();
  await wait(() => window.__werkbank.state().meetings.filter((m) => m.name === 'Testrunde').length === 1, null, 8000); await page.waitForTimeout(500);
  const rest = await rounds(), asked = await app.evaluate(({ dialog }) => { [dialog.showOpenDialog, dialog.showMessageBox] = globalThis.dialogs; return globalThis.asked; });
  ok('Verknüpfte Aufnahme gelöst, das Original bleibt', both.length === 2 && String(rest) === `${WB}|false` && asked === 0 && fs.existsSync(path.join(round, 'x_mic.mp3')), `${both.length} → ${rest.length}, ${asked} Rückfragen`);
  // Fertig gemeldet wird eine Aufnahme, bevor sie in der Liste steht. Und eine, die erst später eintrifft, darf der laufenden nicht das Fenster schließen
  const later = path.join(homes, folder, 'Meetings', 'Testrunde spät'), lateId = path.resolve(later).toLowerCase(), say = () => app.evaluate(({ BrowserWindow }, a) => BrowserWindow.getAllWindows()[0].webContents.send('recorded', ...a), [lateId, WB]);
  await say(); await page.waitForTimeout(2500); fs.mkdirSync(later); fs.writeFileSync(path.join(later, 'x_mic.mp3'), 'ton'); await page.evaluate(([id, f]) => window.werkbank.addAssets(id, [f]), [WB, path.join(later, 'x_mic.mp3')]);
  ok('Fertige Aufnahme geht auf, auch wenn sie spät in der Liste steht', await wait((id) => window.__werkbank.dock().activePanel?.id === 'm:' + id, lateId, 8000), await page.evaluate(() => window.__werkbank.dock().activePanel?.id));
  await record(say); await recordNew();
  await keys('F1'); ok('F1 zeigt die Tasten', await wait(() => document.querySelector('dialog[open] .keys'), null, 5000)); await page.keyboard.press('Escape');

  // Teilen und Wiederherstellen
  await wb('openProject', WB, 'assets'); await page.evaluate(() => { const p = window.__werkbank.dock().activePanel; p.api.moveTo({ group: p.group, position: 'right' }); }); await page.waitForTimeout(1200);
  const before = await page.evaluate(() => [window.__werkbank.dock().groups.length, window.__werkbank.dock().panels.filter((p) => !p.id.startsWith('t:')).length]);
  ok('Zwei Bereiche nebeneinander', before[0] === 2);
  await app.close();
  // Als wäre der PC mitten in der Arbeit abgestürzt
  if (parked) fs.writeFileSync(path.join(data, 'cache', 'offen.json'), JSON.stringify({ at: Date.now() - 60_000, clean: false, ids: { [parked]: 'busy' } }));
  ({ app, page, log, wb, state } = await startApp(data)); wait = (fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  const after = await page.evaluate(() => [window.__werkbank.dock().groups.length, window.__werkbank.dock().panels.length]);
  ok('Nach dem Neustart steht alles wieder da', after[0] === before[0] && after[1] >= before[1], `${after[0]} Bereiche, ${after[1]} Tabs`);

  if (parked) { ok('Nach einem Absturz zeigt die Tafel, was offen war', await wait((id) => window.__werkbank.state().sessions.find((x) => x.id === id)?.lost === 'busy' && /Vor dem Neustart offen/.test(document.querySelector('.home')?.textContent ?? ''), parked, 15_000)); await page.getByRole('button', { name: 'Hinweis entfernen' }).click(); ok('Hinweis lässt sich entfernen', await wait(() => !/Vor dem Neustart/.test(document.querySelector('.home')?.textContent ?? ''), null, 5000)); }

  if (withClaude) { await closeAll(); await claude(); await closeAll(); await takeOver(); }
  await askBeforeQuit();
  // Beim Beenden darf kein Prozess übrig bleiben
  await page.evaluate((o) => window.werkbank.openShell(o), { projectId: WB, cwd: ROOT, cols: 100, rows: 30 });
  await page.waitForTimeout(500); const pids = async () => app.evaluate(() => globalThis.termPids()); let mine = []; for (let i = 0; i < 100 && !(mine = await pids()).length; i++) await page.waitForTimeout(300);
  const server2 = await state((s) => s.apps.find((a) => a.port === 8795)?.pid); if (server2) mine.push(server2);
  await app.close(); const left = () => mine.filter((p) => { try { process.kill(p, 0); return true; } catch { return false; } }), since = Date.now();
  while (left().length && Date.now() - since < 15_000) await new Promise((r) => setTimeout(r, 200));
  ok('Nach dem Beenden läuft kein Terminal und kein Server daraus weiter', !!server2 && mine.length > 1 && !left().length, `${mine.length} geprüft, alle weg nach ${((Date.now() - since) / 1000).toFixed(1)} s`);
  if (withClaude) await quitWhileWorking();
  const noise = log.join('').split('\n').filter((l) => l.trim() && !/^push |\(electron\)|safeStorage|--trace-/.test(l));
  ok('Keine Fehler im Protokoll', !noise.some((l) => /SEITE|KONSOLE|Uncaught|Unhandled/.test(l)), noise.slice(0, 3).join(' / ').slice(0, 300));
} finally {
  server?.kill();
  await app.close().catch(() => {});
  clear();
}
console.log(bad ? `${bad} Prüfungen fehlgeschlagen.` : 'Alle Prüfungen bestanden.');
process.exit(bad ? 1 : 0);

/** Dasselbe mit dem Recorder ohne Python, gewählt wie von einem Menschen in den Einstellungen. Danach ist wieder der alte dran */
async function recordNew() {
  const set = (x) => page.evaluate((o) => window.werkbank.saveSettings({ recorder: { ...window.__werkbank.state().settings.recorder, ...o } }), x), rec = (f, ms) => wait(f, null, ms);
  if (!await rec(() => { const r = window.__werkbank.state().recorder; return !r.running && !r.starting; }, 30_000)) { ok('Alter Recorder beendet', false); return; }
  await set({ inputLog: false, fps: 10, loopback: '', mic: '' }); await wb('openRecorder', WB); await rec(() => window.__werkbank.state().recorder.running, 60_000);
  const choose = async (label) => { await page.evaluate(() => window.__werkbank.showDialog({ kind: 'settings' })); await page.locator('dialog[open]').getByLabel('Aufnahme').selectOption({ label }); await page.locator('dialog[open] button[type=submit]').click(); };
  await choose('Neuer Recorder, zum Ausprobieren'); ok('Gewechselt bei offener Seite: Der alte ist zu, die Seite zeigt nur, was der neue kann', await rec(() => { const r = window.__werkbank.state().recorder; return r.neu && r.running; }, 30_000) && await page.evaluate(() => { const x = document.querySelector('.recorder .rec-side').textContent; return !/Format|Tastatur/.test(x) && /Alles, was der PC abspielt/.test(x) && [...document.querySelectorAll('.recorder .rec-side option')].slice(1).every((o) => /^Fake /.test(o.textContent)) && /Klicks und Fehler/.test(x); }));
  ok('Neuer Recorder bereit, ohne Python', await rec(() => { const r = window.__werkbank.state().recorder; return r.running && r.videoReady && !r.error; }, 30_000) && await app.evaluate(() => !process._getActiveHandles().some((h) => /aufnahme\.exe$|python\.exe$/i.test(h.spawnfile ?? ''))), await state((s) => s.recorder.error));
  await app.evaluate(async ({ BrowserWindow, screen }) => {
    const a = screen.getPrimaryDisplay().workArea, w = globalThis.testCard = new BrowserWindow({ x: a.x + 16, y: a.y + a.height - 136, width: 160, height: 120, frame: false, show: false, focusable: false, skipTaskbar: true, thickFrame: false, roundedCorners: false }); w.setAlwaysOnTop(true, 'screen-saver');
    await w.loadURL('data:text/html,<body style="margin:0;background:rgb(31,111,235)">'); w.showInactive(); await new Promise((r) => setTimeout(r, 400));
    const b = screen.dipToScreenRect(w, w.getBounds()); globalThis.recorder().send({ cmd: 'add_region', rect: [b.x, b.y, b.width, b.height] });
  });
  await rec(() => window.__werkbank.state().recorder.regions.length === 1, 10_000); await page.evaluate((id) => window.werkbank.recorderStart(id), WB);
  const films = await rec(() => window.__werkbank.state().recorder.regions[0]?.state === 'rec', 20_000); await page.evaluate(() => window.werkbank.recorderCmd('attention')); await page.waitForTimeout(1500);
  const { dir, attentionSince } = await state((s) => s.recorder); if (dir) made.push(dir); ok('Neuer Recorder nimmt auf und merkt sich Wichtiges', films && attentionSince !== null && await rec(() => document.querySelectorAll('.regions img').length === 1, 5000));
  await clicks(dir);
  await page.evaluate(() => window.werkbank.recorderCmd('stop')); const over = await rec(() => !window.__werkbank.state().recorder.recording && !window.__werkbank.state().recorder.running, 20_000); await app.evaluate(() => globalThis.testCard.destroy());
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')), v = s.videos[0] ?? {}; ok('Neuer Recorder: beendet, gespeichert, Fenster weg', over && s.settings.format === 'opus' && s.ended_wall && v.frame_count > 5 && fs.statSync(path.join(dir, v.video)).size > 1000 && await app.evaluate(({ webContents }) => !webContents.getAllWebContents().some((w) => w.getURL().includes('/aufnahme/'))), `${v.frame_count} Bilder`);
  ok('  Beide Tonspuren, vom Anfang bis zum Ende', s.audio.length === 2 && s.audio.every((a) => /_(mic|system)\.m4a$/.test(a.file) && fs.statSync(path.join(dir, a.file)).size > 1000 && a.start_offset_s < 2.5 && Math.abs(a.start_offset_s + a.duration_s - s.duration_s) < 0.3), s.audio.map((a) => `${a.device} ab ${a.start_offset_s} s, ${a.duration_s} s`).join(', '));
  await set({ loopback: '-', mic: '-' });
  ok('  Der Klick steht auch in PROTOKOLL.md', /`Bezahlen`/.test(fs.readFileSync(path.join(dir, 'PROTOKOLL.md'), 'utf8')));
  ok('Die neue Aufnahme steht im Projekt', await wait((d) => window.__werkbank.state().meetings.some((m) => m.dir === d && m.videos.length === 1), dir, 10_000));
  await wb('openRecorder', WB); await choose('Bisheriger Recorder'); ok('Und zurück', await rec(() => { const r = window.__werkbank.state().recorder; return !r.neu && r.running && !r.error; }, 60_000)); await page.evaluate(() => window.__werkbank.dock().getPanel('recorder')?.api.close()); await rec(() => !window.__werkbank.state().recorder.running, 30_000);
}

/** Zeitachse: ein Klick in einer Seite des eingebauten Browsers. Maus und Tasten gibt es nur in dieser Seite. Was alles nicht hineindarf, prüft zeitachse.mjs */
async function clicks(dir) {
  const site = http.createServer((_q, a) => { a.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); a.end('<!doctype html><title>Kasse</title><input id="name"><button id="zahlen" style="width:160px;height:40px" onclick="console.error(\'Unbekannt: \' + document.querySelector(\'#name\').value)">Bezahlen</button>'); });
  await new Promise((r) => site.listen(0, '127.0.0.1', r)); const url = `http://127.0.0.1:${site.address().port}/kasse`; await wb('openUrl', WB, `${url}?kunde=Geheim-1#Geheim-2`, 'Kasse');
  const done = await app.evaluate(async ({ webContents }, url) => {
    let w; for (let i = 0; i < 300 && !(w = webContents.getAllWebContents().find((x) => x.getType() === 'webview' && x.getURL().startsWith(url) && !x.isLoading())); i++) await new Promise((r) => setTimeout(r, 50));
    if (!w) return false; await new Promise((r) => setTimeout(r, 500)); w.debugger.attach(); await w.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true }); const press = async (q) => { const [x, y] = await w.executeJavaScript(`(() => { const r = document.querySelector('${q}').getBoundingClientRect(); return [r.x + 20, r.y + r.height / 2]; })()`); for (const type of ['mousePressed', 'mouseReleased']) { await w.debugger.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }); await new Promise((r) => setTimeout(r, 80)); } };
    await press('#name'); await w.debugger.sendCommand('Input.insertText', { text: 'Geheim-3' }); await press('#zahlen');
    w.debugger.detach(); return true;
  }, url);
  await page.waitForTimeout(1800); site.close(); site.closeAllConnections();
  const file = path.join(dir, 'timeline.jsonl'), text = fs.existsSync(file) ? fs.readFileSync(file, 'utf8') : '', lines = text.split('\n').filter(Boolean).map((l) => JSON.parse(l)), click = lines.find((l) => l.role === 'button');
  ok('Zeitachse: Klick mit Element und Bild, Konsolenfehler, nichts Getipptes', done && click?.text === 'Bezahlen' && click.url === url && fs.statSync(path.join(dir, click.image ?? 'fehlt'), { throwIfNoEntry: false })?.size > 500 && lines.some((l) => l.kind === 'console' && l.text === 'Unbekannt: …') && !/Geheim/.test(text), text.slice(0, 600));
}

/** Bereich wählen, dann starten, mit dem Programm, das die App wirklich benutzt. Aufgenommen wird nur ein eigenes kleines Fenster, kein Ton. Das Eingabeprotokoll ist
 *  im Test eine Attrappe (inputlog.py). Ältere Pakete kennen sie nicht und schrieben mit, was hier getippt wird: Dort bleibt es aus. */
async function record(say = async () => {}) {
  const [packed, version] = await app.evaluate(({ app }) => [app.isPackaged, app.getVersion()]), inputLog = !packed || version.localeCompare('1.2.1', 'en', { numeric: true }) >= 0;
  await page.evaluate((o) => window.werkbank.saveSettings({ recorder: o }), { ...(await state((s) => s.settings.recorder)), loopback: '-', mic: '-', inputLog, fps: 10, cursor: false });
  await wb('openRecorder', WB);
  if (!await wait(() => { const s = window.__werkbank.state(); return s.recorder.running && s.recorder.videoReady && s.settings.recorder.mic === '-'; }, null, 180_000)) { ok('Aufnahme bereit', false, await state((s) => s.recorder.error)); return; }
  // Bereiche zieht man sonst mit der Maus auf. Hier geht der Befehl an denselben Prozess, und mitgelesen wird, was er der App sagt
  await app.evaluate(async ({ BrowserWindow }) => {
    const p = process._getActiveHandles().find((h) => h.stdin && /aufnahme\.exe$|python\.exe$/i.test(h.spawnfile ?? '')), said = globalThis.recorderSaid = []; let rest = '';
    p.stdout.on('data', (d) => { const lines = (rest + d).split('\n'); rest = lines.pop(); for (const l of lines) try { const m = JSON.parse(l); if (m.event !== 'state' && m.event !== 'preview') said.push(m); } catch { /* keine Protokollzeile */ } });
    const w = globalThis.testCard = new BrowserWindow({ x: 0, y: 0, width: 160, height: 120, frame: false, show: false, focusable: false, skipTaskbar: true, thickFrame: false }); w.setAlwaysOnTop(true, 'screen-saver');
    await w.loadURL('data:text/html,<body style="margin:0;background:rgb(31,111,235)">'); w.showInactive(); await new Promise((r) => setTimeout(r, 400));
    p.stdin.write(JSON.stringify({ cmd: 'add_region', rect: [0, 0, 160, 120] }) + '\n');
  });
  const chosen = await wait(() => window.__werkbank.state().recorder.regions.length === 1, null, 10_000), said = () => app.evaluate(() => globalThis.recorderSaid);
  await page.evaluate((id) => window.werkbank.recorderStart(id), WB);
  const runs = await wait(() => window.__werkbank.state().recorder.recording, null, 30_000), films = await wait(() => window.__werkbank.state().recorder.regions[0]?.state === 'rec', null, 60_000);
  await say(); await page.waitForTimeout(1500); const events = await said(), dir = await state((s) => s.recorder.dir); if (dir) made.push(dir);
  ok('Vorher gewählter Bereich nimmt auf', chosen && films && events.some((m) => m.event === 'started') && !events.some((m) => m.event === 'error' || m.event === 'warning'), JSON.stringify(events.map((m) => m.message ?? m.key ?? m.event)));
  ok('Laufende Aufnahme behält ihr Fenster', runs && await page.evaluate(() => !!window.__werkbank.dock().getPanel('recorder')), await state((s) => s.recorder.error));
  await page.evaluate(() => window.werkbank.recorderCmd('stop')); ok('Aufnahme ohne Ton beendet, Recorder zu', await wait(() => !window.__werkbank.state().recorder.recording && !window.__werkbank.dock().getPanel('recorder'), null, 30_000));
  await app.evaluate(() => globalThis.testCard.destroy());
  const s = JSON.parse(fs.readFileSync(path.join(dir, 'session.json'), 'utf8')), v = s.videos[0] ?? {};
  ok('Einstellungen, Kürzel und Video stehen in der Aufnahme', s.settings?.video_fps === 10 && s.hotkeys?.region === 'Strg+Alt+V' && v.frame_count > 5 && fs.statSync(path.join(dir, v.video)).size > 1000, `${v.frame_count} Bilder`);
  if (inputLog) { const types = s.input_log ? fs.readFileSync(path.join(dir, s.input_log), 'utf8').trim().split('\n').map((l) => JSON.parse(l).type) : []; ok('Eingabeprotokoll angelegt, nichts Echtes mitgeschrieben', types.join() === 'header,end'); }
  else console.log(`      Eingabeprotokoll nicht geprüft: ${version} kennt die Attrappe nicht`);
}

/** Eine eigene Sitzung in einem fremden Terminal starten und hierher holen. Alle anderen Claude-Prozesse müssen unberührt bleiben. */
async function takeOver() {
  const id = randomUUID(), env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(CLAUDECODE|CLAUDE_|ELECTRON_|WERKBANK_)/i.test(k)));
  const exe = await state((s) => s.settings.claudePath);
  const outside = nodePty.spawn(exe, ['--session-id', id, '--dangerously-skip-permissions', '--model', 'haiku', 'Antworte nur mit dem Wort: draussen. Kein Werkzeug benutzen.'], { cols: 100, rows: 30, cwd: WORK, env });
  outside.onData(() => {});
  const others = () => state((s, id) => s.sessions.filter((x) => x.live?.where === 'extern' && x.id !== id && x.live.pid).map((x) => x.live.pid), id);
  const look = () => page.evaluate(async (id) => { const l = window.__werkbank.state().sessions.find((s) => s.id === id)?.live; return { status: l?.status, where: l?.where, answered: (await window.werkbank.history(id)).turns.some((t) => t.role === 'claude' && /drau(ss|ß)en/i.test(t.text)) }; }, id);
  let calm = false, early = false;
  for (const e = Date.now() + 240_000; !calm && Date.now() < e; await page.waitForTimeout(300)) {
    const l = await look(); calm = l.where === 'extern' && l.status === 'idle' && l.answered;
    // Solange sie arbeitet, muss Werkbank das Herholen ablehnen, egal wie knapp der Klick kommt
    if (!early && l.where === 'extern' && l.status === 'busy') { early = true; const r = await page.evaluate((id) => window.werkbank.endExternal([id]), id), still = (await look()).status; ok('Arbeitende fremde Sitzung wird nicht beendet', !r.length || still !== undefined && r.length === 0, `Status danach ${still}`); }
  }
  const pid = (await state((s, id) => s.sessions.find((x) => x.id === id), id))?.live?.pid, before = await others();
  ok('Sitzung aus fremdem Terminal erkannt', calm && !!pid, `PID ${pid}`); if (!pid) { outside.kill(); return; }
  await wb('openSession', id); await wait(() => /Hierher holen/.test(document.querySelector('.extern')?.textContent ?? ''));
  await page.locator('.extern .btn').click(); await page.locator('dialog button[type=submit]').click();
  const gone = async () => { for (let i = 0; i < 150; i++) { try { process.kill(pid, 0); } catch { return true; } await page.waitForTimeout(200); } return false; };
  const said = page.waitForSelector('.toast', { timeout: 8000 }).then((e) => e.textContent(), () => '');
  ok('Hierher holen beendet sie im fremden Terminal', await gone(), await said);
  ok('… und setzt sie hier fort', await wait((id) => { const l = window.__werkbank.state().sessions.find((s) => s.id === id)?.live; return l?.where === 'hier' && l.status === 'idle'; }, id, 240_000));
  ok('Verlauf ist vollständig', await page.evaluate((id) => window.werkbank.history(id).then((h) => h.turns.some((t) => t.role === 'claude' && /draussen|draußen/i.test(t.text))), id));
  const lost = before.filter((p) => { try { process.kill(p, 0); return false; } catch { return true; } });
  ok('Kein anderer Claude-Prozess wurde angefasst', before.length > 0 && !lost.length, `${before.length} geprüft`);
  await page.evaluate((id) => window.werkbank.park([id]), id);
}

/** Ohne arbeitenden Agent: Läuft in einer PowerShell ein Server oder steht dort Text, muss Werkbank vor dem Schließen fragen. */
async function askBeforeQuit() {
  const port = 8795, quit = async (n) => { await app.evaluate(({ app }, n) => { globalThis.quitAsked = undefined; globalThis.quitAnswer = n; app.quit(); }, n); for (let i = 0; i < 40; i++) { const t = await app.evaluate(() => globalThis.quitAsked); if (t) return t; await page.waitForTimeout(150); } return ''; };
  const open = (command) => page.evaluate((o) => window.werkbank.openShell(o), { projectId: WB, cwd: ROOT, cols: 100, rows: 30, command });
  await open(`& '${process.execPath}' test/schranke.mjs ${port} x`); const b = await open();
  await wait((p) => window.__werkbank.state().apps.some((a) => a.port === p && a.ptyId), port, 90_000);
  await page.evaluate((id) => window.werkbank.write(id, 'git commit -m noch-nicht-fertig'), b.ptyId);
  const text = await quit(-1);
  ok('Schließen fragt nach und nennt den Server', new RegExp(`betreibt .* auf Port ${port}`).test(text), text.split('\n')[1]);
  ok('… und den angefangenen Text', /enthält angefangenen Text/.test(text)); ok('… mit den richtigen Knöpfen', /\[Beenden \| Offen lassen\]/.test(text));
  await page.waitForTimeout(500); ok('„Offen lassen“ beendet nichts', app.process().exitCode === null && (await page.evaluate(() => window.werkbank.terms())).filter((t) => t.kind === 'shell' && !t.exited).length >= 2);
  await app.evaluate(() => { globalThis.quitAnswer = undefined; });
}

/** Beenden, während ein Agent arbeitet: Das Fenster geht zu, der Agent wird fertig, dann endet Werkbank von selbst. */
async function quitWhileWorking() {
  const before = log; ({ app, page, log, wb, state } = await startApp(data)); wait = (fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false); log.unshift(...before);
  const r = await page.evaluate((o) => window.werkbank.newSession(o), { projectId: WORK_ID, cwd: WORK, cols: 100, rows: 30, prompt: 'Führe mit dem PowerShell-Werkzeug „Start-Sleep -Seconds 25“ aus und antworte danach nur mit dem Wort: fertig' });
  const busy = await wait((id) => window.__werkbank.state().sessions.find((s) => s.id === id)?.live?.status === 'busy', r.sessionId, 240_000); await page.waitForTimeout(4000);
  const proc = app.process(), alive = () => proc.exitCode === null, visible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].isVisible());
  await app.evaluate(({ app }) => { globalThis.quitAnswer = -1; app.quit(); }); await page.waitForTimeout(3000);
  ok('„Offen lassen“ lässt alles offen', busy && alive() && await visible());
  await app.evaluate(({ app }) => { globalThis.quitAnswer = 0; app.quit(); }); await page.waitForTimeout(3000);
  ok('„Fertig arbeiten lassen“ schließt nur das Fenster', alive() && !(await visible()));
  const t0 = Date.now(); while (alive() && Date.now() - t0 < 240_000) await new Promise((r) => setTimeout(r, 500));
  const text = fs.readFileSync(path.join(HISTORY, `${r.sessionId}.jsonl`), 'utf8');
  ok('Agent wird fertig, danach beendet sich Werkbank selbst', !alive() && /"text":"fertig\W*"/i.test(text), `nach ${((Date.now() - t0) / 1000).toFixed(0)} s`);
}

async function claude() {
  const sess = (id) => state((s, id) => s.sessions.find((x) => x.id === id), id);
  const status = (id, st, ms = 120_000) => wait(([id, st]) => (window.__werkbank.state().sessions.find((s) => s.id === id)?.live?.status ?? 'aus') === st, [id, st], ms);
  await page.evaluate(() => window.werkbank.saveSettings({ claudeArgs: '--dangerously-skip-permissions --model haiku' }));
  await page.evaluate((root) => window.werkbank.createProject({ name: '', root }), WORK); await wb('setUi', { open: { [WORK_ID]: true } }); await wb('showDialog', { kind: 'newAgent', projectId: WORK_ID });
  await page.locator('dialog textarea').fill('Antworte nur mit dem Wort: ok. Kein Werkzeug benutzen.'); await page.keyboard.press('Control+Enter');
  await wait(() => window.__werkbank.state().sessions.some((s) => s.live?.where === 'hier'), null, 240_000);
  const id = await state((s) => s.sessions.find((x) => x.live?.where === 'hier')?.id); if (!id) { ok('Neue Claude-Sitzung', false); return; }
  ok('Neue Claude-Sitzung arbeitet', await status(id, 'busy', 240_000));
  const same = () => page.evaluate(() => { const row = document.querySelector('.sidebar .session.current'), tab = document.querySelector('.dv-active-tab'); return [row?.querySelector('.status')?.textContent, tab?.querySelector('.status')?.textContent, row?.querySelector('.name')?.textContent, tab?.querySelector('.tab-title')?.textContent]; });
  let r = await same(); ok('Zeichen und Name links wie im Tab, während sie arbeitet', r[0] === r[1] && r[2] === r[3], r.join(' | '));
  await status(id, 'idle'); await page.waitForTimeout(2500); r = await same(); ok('… und wenn sie fertig ist', r[0] === r[1] && r[2] === r[3] && /✳/.test(r[0]), r.join(' | '));
  const pid = (await sess(id)).live.pid, gone = async (ms) => { for (const e = Date.now() + ms; Date.now() < e; await page.waitForTimeout(200)) { try { process.kill(pid, 0); } catch { return true; } } return false; };
  const t0 = Date.now(); await page.evaluate((id) => window.werkbank.park([id]), id); ok('Parken wirkt sofort', await status(id, 'aus', 2_000), `${Date.now() - t0} ms`); ok('Geparkt: Prozess beendet', await gone(30_000), `PID ${pid}, ${((Date.now() - t0) / 1000).toFixed(1)} s`); ok('Verlauf bleibt lesbar', await wait(() => document.querySelectorAll('.reader .turn').length >= 2, null, 3_000));
  await page.locator('.composer textarea').fill('Antworte nur mit dem Wort: wieder da'); await page.keyboard.press('Enter');
  ok('Nachricht steht sofort im Verlauf', await wait(() => /wieder da/.test(document.querySelector('.reader .turn.you:last-child')?.textContent ?? '') && !!document.querySelector('.waking'), null, 1_000));
  ok('Mit einer Nachricht geweckt', await status(id, 'busy', 240_000)); await status(id, 'idle'); await page.waitForTimeout(1500);
  ok('Antwort kam in derselben Sitzung', await page.evaluate((id) => window.werkbank.history(id).then((h) => h.turns.some((t) => t.role === 'claude' && /wieder da/i.test(t.text))), id));
  await wb('openHome'); const ptyId = (await sess(id)).ptyId;
  await page.evaluate((p) => window.werkbank.write(p, 'Stelle mir mit dem Werkzeug AskUserQuestion genau eine Frage mit zwei Antworten: Kaffee oder Tee?'), ptyId); await page.waitForTimeout(500); await page.evaluate((p) => window.werkbank.write(p, '\r'), ptyId);
  ok('Rückfrage erscheint unter „Braucht dich“', await wait((id) => window.__werkbank.state().sessions.find((s) => s.id === id)?.attention?.reason === 'waiting' && !!document.querySelector('.sidebar .needs'), id, 180_000));
  await page.evaluate((id) => window.werkbank.park([id]), id); await status(id, 'aus', 15_000);
}

/** Baut Benutzerordner, Verlauf und das gespielte Claude: Es reiht Aufträge ein, schreibt sie mit verändertem Leerraum in den Verlauf, antwortet, und was bei ihm ankam, steht in gelesen.jsonl */
function stage() {
  const id = '12121212-3434-4565-8787-909090909090', claude = path.join(HOME, '.claude'), work = path.join(HOME, 'Projekte', 'Leitstand'), at = Date.now() - 3_600_000, js = path.join(HOME, 'claude.mjs'), exe = path.join(HOME, WIN ? 'claude.cmd' : 'claude'), read = path.join(HOME, 'gelesen.jsonl');
  fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); delete process.env.CLAUDE_CONFIG_DIR;
  for (const d of [work, path.join(claude, 'sessions'), path.join(claude, 'projects', 'gespielt')]) fs.mkdirSync(d, { recursive: true });
  const line = (type, text) => JSON.stringify({ parentUuid: null, cwd: work, sessionId: id, type, message: { role: type, content: [{ type: 'text', text }] }, timestamp: new Date(at).toISOString() }) + '\n';
  fs.writeFileSync(path.join(claude, 'projects', 'gespielt', `${id}.jsonl`), line('user', 'Leg die Liste an') + line('assistant', 'Die Liste liegt bereit.'));
  fs.writeFileSync(path.join(claude, 'history.jsonl'), JSON.stringify({ sessionId: id, display: 'Leg die Liste an', timestamp: at, project: work }) + '\n');
  fs.writeFileSync(js, `import fs from 'node:fs';
const a = process.argv.slice(2), id = a[1], live = ${JSON.stringify(path.join(claude, 'sessions'))} + '/' + process.pid + '.json', file = ${JSON.stringify(path.join(claude, 'projects', 'gespielt'))} + '/' + id + '.jsonl', startedAt = Date.now(), queue = [];
let status = '', field = '', works = false;
const says = (s) => { status = s; fs.writeFileSync(live, JSON.stringify({ pid: process.pid, sessionId: id, cwd: process.cwd(), status: s, startedAt, statusUpdatedAt: Date.now() })); };
const row = (o, to = file) => fs.appendFileSync(to, JSON.stringify({ parentUuid: null, cwd: process.cwd(), sessionId: id, ...o, timestamp: new Date().toISOString() }) + '\\n'), wait = (ms) => new Promise((r) => setTimeout(r, ms));
const said = (content, end = null) => ({ type: 'assistant', message: { role: 'assistant', model: 'claude-sonnet-5-6', content: [content], stop_reason: end } }), gave = (id, toolUseResult) => ({ type: 'user', message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: 'x' }] }, toolUseResult });
const line = (type, text) => row(type === 'user' ? { type, message: { role: type, content: [{ type: 'text', text }] } } : said({ type: 'text', text }, 'end_turn'));
/** Ein Subagent, der eine Weile arbeitet, und danach ein Bild */
async function crew() {
  const dir = file.replace(/\\.jsonl$/, '/subagents'), its = dir + '/agent-z1.jsonl', side = { isSidechain: true, agentId: 'z1' }, image = process.cwd() + '/Skizze.png'; fs.mkdirSync(dir, { recursive: true });
  row(said({ type: 'tool_use', id: 't1', name: 'Agent', input: { description: 'Zählt die Schrauben', subagent_type: 'Explore', prompt: 'Zähl alle Schrauben' } })); fs.writeFileSync(dir + '/agent-z1.meta.json', JSON.stringify({ toolUseId: 't1', agentType: 'Explore', description: 'Zählt die Schrauben' }));
  row({ type: 'user', message: { role: 'user', content: 'Zähl alle Schrauben' }, ...side }, its); row({ ...said({ type: 'tool_use', id: 'w1', name: 'Read', input: {} }), ...side }, its); await wait(5000);
  row({ ...said({ type: 'text', text: 'Zwölf Schrauben' }, 'end_turn'), ...side }, its); await wait(4000); row(gave('t1', { agentId: 'z1', status: 'completed', totalToolUseCount: 1 }));
  row(said({ type: 'tool_use', id: 't2', name: 'Write', input: { file_path: image, content: 'x' } })); fs.copyFileSync(${JSON.stringify(path.join(ROOT, 'assets/werkbank.png'))}, image); row(gave('t2', { type: 'create', filePath: image }));
}
const take = (x) => { fs.appendFileSync(${JSON.stringify(read)}, JSON.stringify(x) + '\\n'); queue.push(x); void work(); };
async function work() {
  if (works) return; works = true;
  for (let x; (x = queue.shift()); ) { says('busy'); await new Promise((r) => setTimeout(r, 700)); line('user', x.replace(/[ ]+/g, ' ') + ' '); if (x.startsWith('Schick')) await crew(); await new Promise((r) => setTimeout(r, 1200)); line('assistant', 'Erledigt: ' + x); if (x.startsWith('Frag')) return says('waiting'); }
  works = false; says('idle');
}
process.stdin.setRawMode(true); process.stdout.write('\\x1b[?2004hGespieltes Claude\\r\\n> ');
process.stdin.on('data', (d) => {
  if (status === 'waiting') { if (String(d).includes('1')) { works = false; field = ''; void work(); } return; }
  field = (field + d).replace(/\\x1b\\[20[01]~/g, ''); const l = field.split('\\r'); field = l.pop(); for (const x of l) if (x.trim()) take(x);
  if (field.includes('Dialog')) says('waiting');
});
const first = a.indexOf('--resume') === 0 && a.length > 2 && !a.at(-1).startsWith('-') && a.at(-2) !== '--settings' ? a.at(-1) : ''; if (first) take(first); else says('idle');`);
  if (WIN) fs.writeFileSync(exe, `@"${process.execPath}" "${js}" %*\r\n`); else fs.writeFileSync(exe, `#!/bin/sh\nexec "${process.execPath}" "${js}" "$@"\n`, { mode: 0o755 });
  // Ohne Schlüsselbund im gespielten Benutzerordner fragte macOS mit einem Fenster danach
  if (process.platform === 'darwin') { const bund = path.join(HOME, 'bau.keychain-db'), security = (...a) => execFileSync('security', a, { env: { ...process.env, HOME, CFFIXED_USER_HOME: HOME }, stdio: 'pipe' }); fs.mkdirSync(path.join(HOME, 'Library/Preferences'), { recursive: true }); security('create-keychain', '-p', 'probe', bund); security('set-keychain-settings', bund); security('unlock-keychain', '-p', 'probe', bund); security('list-keychains', '-d', 'user', '-s', bund); security('default-keychain', '-d', 'user', '-s', bund); }
  return { id, exe, read: () => { try { return fs.readFileSync(read, 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } } };
}

/** Umschalten, an eine laufende Sitzung schicken, zwei gleiche, die offene Frage und der nur eingefügte Text, durch alle Schichten bis in das Terminal */
async function talk({ id, exe, read }) {
  const view = () => process.platform === 'darwin' ? keys('L', 'meta') : keys('L', 'control', 'shift');
  await page.evaluate((claudePath) => window.werkbank.saveSettings({ claudePath, claudeArgs: '' }), exe);
  if (!await wait((exe) => window.__werkbank.state().settings.claudePath === exe, exe, 5000)) { ok('Gespieltes Claude eingestellt', false); return; } // sonst startete das echte
  ok('Nur die gespielte Sitzung ist da', await wait((id) => window.__werkbank.state().sessions.some((s) => s.id === id), id, 30_000) && await state((s) => s.sessions.length === 1));
  const box = page.locator('.composer textarea'), live = () => state((s, id) => { const x = s.sessions.find((x) => x.id === id); return { status: x?.live?.status, pid: x?.live?.pid, ptyId: x?.ptyId }; }, id), is = (st, ms = 15_000) => wait(([id, st]) => window.__werkbank.state().sessions.find((s) => s.id === id)?.live?.status === st, [id, st], ms);
  const waits = () => page.locator('.waits').count(), gone = () => wait(() => !document.querySelector('.waits'), null, 20_000), yours = (x) => page.locator('.reader-col > .turn.you').evaluateAll((l, x) => l.filter((e) => e.textContent.replace(/\s/g, '').includes(x)).length, x);
  const reading = () => wait(() => !!document.querySelector('.composer textarea') && !document.querySelector('.session-pane .term'), null, 5000), term = () => wait(() => !!document.querySelector('.session-pane .term .xterm') && !document.querySelector('.reader'), null, 8000);
  await wb('openSession', id); await box.fill('Guten Morgen'); await page.keyboard.press('Enter');
  ok('Geweckt mit einer Nachricht, sie kommt einmal an', await is('idle', 40_000) && read().join('|') === 'Guten Morgen', JSON.stringify(read()));
  ok('Zuerst das Terminal', await term());
  await view(); ok('Die Taste zeigt den Verlauf', await reading()); await view(); ok('… und wieder das Terminal', await term());
  await page.locator('.view-seg button').last().click(); ok('Der Knopf im Kopf ebenso', await reading());
  ok('Nichts wartet mehr, die Antwort steht da', await gone() && await wait(() => /Erledigt: Guten Morgen/.test(document.querySelector('.reader')?.textContent ?? ''), null, 10_000) && await yours('GutenMorgen') === 1);

  const same = 'Zähl  die Schrauben\nund die Muttern'; for (let i = 0; i < 2; i++) { await box.fill(same); await page.keyboard.press('Enter'); }
  ok('Zwei gleiche warten, das Feld ist leer', await waits() === 2 && await box.inputValue() === ''); ok('Claude arbeitet daran', await is('busy'));
  ok('Beide stehen im Verlauf, keine wartet mehr', await gone() && await yours('ZähldieSchraubenunddieMuttern') === 2, `${await yours('ZähldieSchraubenunddieMuttern')} im Verlauf`);
  ok('Angekommen sind genau zwei', read().length === 3 && read().slice(1).every((x) => x.replace(/\s+/g, ' ') === same.replace(/\s+/g, ' ')), JSON.stringify(read())); await is('idle');

  await box.fill('Frag mich etwas'); await page.keyboard.press('Enter'); ok('Eine offene Frage zeigt sich über dem Eingabefeld', await is('waiting') && await wait(() => !!document.querySelector('.asks'), null, 5000)); await gone();
  await box.fill('Nimm das zweite'); await page.keyboard.press('Enter'); await page.waitForTimeout(800); ok('Dann geht nichts hinaus, der Entwurf bleibt', read().length === 4 && await box.inputValue() === 'Nimm das zweite' && await waits() === 0);
  const { ptyId } = await live(), no = await page.evaluate((id) => window.werkbank.submit(id, 'x').then(() => '', (e) => e.message), ptyId); ok('Auch der Kern lehnt ab', /remote\.errAsks/.test(no), no);
  await page.locator('.asks .btn').click(); ok('Der Hinweis führt ins Terminal', await term()); await page.waitForTimeout(300); await page.keyboard.type('1'); ok('Dort beantwortet', await is('idle'));
  await view(); await reading(); ok('Der Entwurf wartet noch', await box.inputValue() === 'Nimm das zweite'); await page.keyboard.press('Enter'); ok('… und geht jetzt hinaus', await wait(() => /Erledigt: Nimm das zweite/.test(document.querySelector('.reader')?.textContent ?? ''), null, 15_000) && read().length === 5); await is('idle');

  // Ein Subagent und ein Bild, das der Index erst findet, wenn die Antwort schon dasteht
  {
    const agent = page.locator('.agent-row'), thread = () => page.locator('.agent-thread').textContent().catch(() => ''); await box.fill('Schick jemanden los'); await page.keyboard.press('Enter');
    ok('Ein Subagent arbeitet: zugeklappte Zeile mit Titel', await wait(() => /Zählt die Schrauben.*läuft/.test(document.querySelector('.now .agent-row')?.textContent ?? ''), null, 15_000) && await agent.getAttribute('aria-expanded') === 'false', await agent.allTextContents().then((l) => l.join(' | ')));
    await agent.click(); ok('Aufgeklappt: sein Auftrag, zugeklappt', await wait(() => !!document.querySelector('.agent-thread .brief button[aria-expanded=false]'), null, 5000));
    ok('Seine Antwort kommt nach, während er offen ist', await wait(() => /Zwölf Schrauben/.test(document.querySelector('.now .agent-thread')?.textContent ?? ''), null, 12_000), await thread());
    ok('Danach steht er an der Antwort, fertig und noch offen', await wait(() => { const x = [...document.querySelectorAll('.reader-col > .turn.claude')].at(-1); return /Erledigt: Schick/.test(x?.textContent ?? '') && /fertig/.test(x.querySelector('.agent-row')?.textContent ?? '') && /Zwölf Schrauben/.test(x.querySelector('.agent-thread')?.textContent ?? '') && x.querySelectorAll('.brief').length === 1; }, null, 20_000), await page.locator('.reader-col > .turn.claude').last().textContent());
    const sheet = page.locator('.reader-col > .turn.claude').last().locator('.turn-sheet'); ok('Das Bild kommt nach, sobald der Index es kennt', await sheet.waitFor({ timeout: 30_000 }).then(() => true, () => false), await sheet.textContent({ timeout: 1000 }).catch(() => ''));
    // Es lädt erst, wenn es zu sehen ist: Wer etwas aufgeklappt hat, bleibt dort stehen
    await sheet.scrollIntoViewIfNeeded({ timeout: 1000 }).catch(() => {}); ok('… und ist zu sehen', await wait(() => { const i = [...document.querySelectorAll('.reader-col > .turn.claude')].at(-1).querySelector('.turn-sheet img'); return i?.complete && i.naturalWidth > 0; }, null, 10_000), await sheet.innerHTML({ timeout: 1000 }).then((h) => h.slice(0, 300), () => ''));
    await page.locator('.reader-col > .turn.claude').last().locator('.turn-sheet button').click(); ok('Ein Klick öffnet es daneben, der Verlauf bleibt', await wait(() => window.__werkbank.dock().groups.length === 2 && document.querySelector('.reader')?.checkVisibility(), null, 5000)); await is('idle');
  }

  const had = read().length; await box.fill('Dialog, bitte'); await page.keyboard.press('Enter'); ok('Nur eingefügt: Er steht da und sagt es', await wait(() => /nicht\s+abgeschickt/.test(document.querySelector('.waits.stuck')?.textContent ?? ''), null, 8000) && await box.inputValue() === '', await page.locator('.waits').allTextContents().then((l) => l.join(' | ')));
  await page.waitForTimeout(1500); ok('… und geht nicht noch einmal hinaus', read().length === had && await waits() === 1);
  const { pid } = await live(); await page.evaluate((id) => window.werkbank.closeTerm(id), ptyId); ok('Beendet', await wait((id) => !window.__werkbank.state().sessions.find((s) => s.id === id)?.live, id, 20_000));
  for (let i = 0; i < 50; i++) try { process.kill(pid, 0); await page.waitForTimeout(100); } catch { ok('Kein Prozess bleibt übrig', true); return; }
  ok('Kein Prozess bleibt übrig', false, `PID ${pid}`);
}

/** Lädt die Oberfläche neu, während ein Terminal schreibt und das Fenster kaum nachkommt. Danach muss dasselbe dastehen wie in Ruhe geladen: Was die Konsole selbst wiederholt, steht in beiden */
async function reloads() {
  await page.evaluate((root) => window.werkbank.createProject({ name: 'Neu laden', root }), ROOT); const mine = (s, r) => s.projects.find((p) => p.root.toLowerCase() === r.toLowerCase())?.id; await page.waitForTimeout(500);
  const file = path.join(data, 'zaehlen.cjs'); fs.writeFileSync(file, "let i = 0; const n = process.argv[2], t = setInterval(() => { for (let k = 0; k < 4; k++) console.log(`zeile ${n}.${++i}`); if (i >= 600) { clearInterval(t); console.log(`Ende ${n}.`); } }, 8);");
  await wb('openShell', await state(mine, ROOT), ROOT);
  const pty = await page.waitForFunction(() => window.__werkbank.dock().activePanel?.params?.ptyId, null, { timeout: 30_000 }).then((h) => h.jsonValue()), all = () => page.evaluate((x) => window.__werkbank.termText(x, true).join('\n').trimEnd(), pty);
  await page.waitForTimeout(3000);
  await page.addInitScript(() => { if (!sessionStorage.voll) return; const end = Date.now() + 2500, t = setInterval(() => { if (Date.now() > end) return clearInterval(t); const e = performance.now() + 60; while (performance.now() < e); }, 5); });
  const load = async (busy, last) => { await page.evaluate((x) => { sessionStorage.voll = x; }, busy ? '1' : ''); await page.reload(); await wait(([x, l]) => window.__werkbank?.termText(x, true).includes(l), [pty, last], 30_000); await page.waitForTimeout(700); return all(); };
  let bad = 0, first = ''; const rounds = 8;
  for (let n = 1; n <= rounds; n++) {
    await page.evaluate(([x, f, k]) => window.werkbank.write(x, `node "${f}" ${k}\r`), [pty, file, n]); await page.waitForTimeout(250);
    const rush = await load(true, `Ende ${n}.`), calm = await load(false, `Ende ${n}.`);
    if (rush !== calm) { bad++; const a = rush.split('\n'), b = calm.split('\n'), i = b.findIndex((l, k) => l !== a[k]); first ||= `Zeile ${i} von ${b.length}/${a.length}: ${JSON.stringify(a.slice(i - 1, i + 2))} statt ${JSON.stringify(b.slice(i - 1, i + 2))}`; }
  }
  ok('Neu geladen, während ein Terminal schreibt: nichts steht doppelt da, nichts fehlt', !bad, `${bad} von ${rounds} anders ${first}`);
  await page.evaluate((x) => window.werkbank.closeTerm(x), pty); await page.waitForTimeout(500);
}
