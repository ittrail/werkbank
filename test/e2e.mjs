// Praxistest in der echten App, außerhalb des Bildschirms und mit eigenem Datenordner.
// Aufruf: node test/e2e.mjs [Datenordner] [--claude] oder nur einen Teil: --holen (dreimal aus fremden Terminals), --beenden, --aufnahme
// Claude-Daten werden nur gelesen. Mit --claude startet zusätzlich eine echte Sitzung (Haiku) in diesem Projekt; sie bleibt danach im Verlauf stehen.
import { spawn } from 'node:child_process';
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

let { app, page, log, wb, state } = await startApp(data);
let wait = (fn, arg, ms = 60_000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
// Kürzel fängt der Hauptprozess ab; diese Tasten nehmen deshalb denselben Weg wie echte
const keys = (keyCode, ...modifiers) => app.evaluate(({ BrowserWindow }, e) => { const w = BrowserWindow.getAllWindows()[0].webContents; w.sendInputEvent({ type: 'keyDown', ...e }); w.sendInputEvent({ type: 'keyUp', ...e }); }, { keyCode, modifiers });
const closeAll = () => page.evaluate(() => { for (const p of [...window.__werkbank.dock().panels]) p.api.close(); });
let server;
const made = [], clear = () => { for (const d of own ? made : [data]) fs.rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }; // made: Aufnahmen, die der Test selbst gemacht hat
try {
  if (args.includes('--beenden')) { await askBeforeQuit(); await app.close(); await quitWhileWorking(); process.exit(bad ? 1 : 0); }
  if (args.includes('--holen')) { for (let i = 0; i < 3; i++) { await takeOver(); await closeAll(); } await app.close(); process.exit(bad ? 1 : 0); }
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
    ok('Der Treffer öffnet die Stelle, hervorgehoben und im Bild', await wait(() => { const b = document.querySelector('.reader-scroll')?.getBoundingClientRect(), r = [...(CSS.highlights.get('fund') ?? [])]; return !!document.querySelector('.spot-row') && r.some((x) => { const y = x.getBoundingClientRect(); return y.top >= b.top && y.bottom <= b.bottom; }); }, null, 15_000));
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
