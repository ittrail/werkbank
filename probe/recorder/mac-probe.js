// Läuft auf jedem System: electron mac-probe.js bild | ton. Gedacht für macOS (mac-probe.sh) und Linux, geprüft unter Windows.
// Vom Bildschirm wird nur der Ausschnitt mit dem eigenen Testfenster gelesen, und nur, wenn dessen Rand stimmt. Vom Ton nur der Pegel bei 19 kHz. Nichts wird gespeichert.
const { app, BrowserWindow, desktopCapturer, globalShortcut, screen, systemPreferences } = require('electron'), path = require('path'), os = require('os'), was = process.argv.find((a) => a === 'bild' || a === 'ton') ?? 'bild';
app.setPath('userData', path.join(os.tmpdir(), 'wb-probe-' + was)); app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
if (process.env.FAKTOR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.FAKTOR);
const say = (...a) => console.log(...a), sleep = (n) => new Promise((r) => setTimeout(r, n)), limit = (p, ms, text) => Promise.race([p, sleep(ms).then(() => { throw new Error('nach ' + ms / 1000 + ' s keine Antwort: ' + text); })]);
const cpu = () => app.getAppMetrics().reduce((a, m) => a + m.cpu.cumulativeCPUUsage, 0);
app.on('window-all-closed', () => {});
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, nodeIntegration: true, contextIsolation: false } }), ses = w.webContents.session;
  w.webContents.on('console-message', (e) => { if (!/Security Warning/.test(e.message)) say(e.message); });
  await w.loadFile('leer.html'); const page = (js) => w.webContents.executeJavaScript(`globalThis.P ??= require(${JSON.stringify(path.join(__dirname, 'mac-probe-seite.js'))}); Promise.resolve(${js}).catch((e) => { throw new Error((e?.name ?? '') + ' ' + (e?.message ?? e)); })`, true);
  const step = async (name, f) => { try { await f(); } catch (e) { say(`FEHLER ${name}: ${e.message}`); } };
  say('Electron', process.versions.electron, 'Chromium', process.versions.chrome, process.platform, process.arch, os.release());
  const quelle = async () => (await limit(desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }), 8000, 'desktopCapturer (Erlaubnis fehlt?)'));
  if (was === 'bild') {
    for (const d of screen.getAllDisplays()) say('Schirm', d.id, 'Skalierung', d.scaleFactor, `${d.bounds.width} x ${d.bounds.height} Punkte bei ${d.bounds.x},${d.bounds.y}`, d.displayFrequency + ' Hz');
    if (process.platform === 'darwin') say('Erlaubnis Bildschirm:', systemPreferences.getMediaAccessStatus('screen'), '| Mikrofon (nur Stand, wird nicht geöffnet):', systemPreferences.getMediaAccessStatus('microphone'));
    await step('Kodierer', () => page('P.kodierer()')); await step('Schreiben', () => page('P.schreiben()'));
    await step('Tasten', () => { say('Tastenkürzel belegen:', globalShortcut.register('CommandOrControl+Alt+Shift+F13', () => {})); globalShortcut.unregisterAll(); });
    let t; await step('Testfenster', async () => { t = new BrowserWindow({ x: 0, y: 60, width: 300, height: 200, useContentSize: true, show: false, frame: false, roundedCorners: false, focusable: false, skipTaskbar: true, resizable: false, hasShadow: false, webPreferences: { backgroundThrottling: false } }); t.setAlwaysOnTop(true, 'screen-saver'); t.setIgnoreMouseEvents(true); await t.loadFile('testfenster.html'); t.showInactive(); await sleep(700); });
    let src; await step('Quellen', async () => { src = await quelle(); say('Quellen:', src.map((s) => `${s.id} für Schirm ${s.display_id}`).join(', ')); });
    if (src?.length) {
      const d = screen.getDisplayMatching(t.getBounds()), s = src.find((x) => x.display_id === String(d.id)) ?? src[0], k = d.scaleFactor, b = t.getContentBounds(), R = { x: (b.x - d.bounds.x) * k, y: (b.y - d.bounds.y) * k, width: Math.floor(b.width * k / 2) * 2, height: Math.floor(b.height * k / 2) * 2 };
      ses.setDisplayMediaRequestHandler((_r, cb) => cb({ video: s })); const S = { w: d.bounds.width * k, h: d.bounds.height * k };
      const vor = cpu(); await sleep(3000); const leer = (cpu() - vor) / 3 * 100; say(`Last des Testfensters allein: ${leer.toFixed(0)} % eines Kerns`);
      for (const [abruf, cursor] of [[10, 'never'], [30, 'never'], [60, 'never']]) await step(`Bild ${abruf}`, async () => { const a = cpu(), t0 = Date.now(); await limit(page(`P.bild(${JSON.stringify({ R, S, abruf, cursor, secs: 4, k })})`), 12000, 'getDisplayMedia'); say(`   Last der Aufnahme dazu: ${((cpu() - a) / (Date.now() - t0) * 1e5 - leer).toFixed(0)} % eines Kerns`); });
      await step('Rahmen', async () => { const r = new BrowserWindow({ x: b.x + 100, y: b.y + 90, width: 120, height: 40, show: false, frame: false, transparent: true, focusable: false, skipTaskbar: true, hasShadow: false }); r.setAlwaysOnTop(true, 'screen-saver', 1); r.setIgnoreMouseEvents(true); await r.loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;background:rgb(0,160,0)">'));
        const F = { x: R.x + 110 * k, y: R.y + 100 * k, width: 2 * Math.floor(90 * k / 2), height: 2 * Math.floor(20 * k / 2) }; r.showInactive(); for (const an of [false, true]) { r.setContentProtection(an); await sleep(600); await limit(page(`P.farbe(${JSON.stringify({ F, S, name: `Fenster darüber, setContentProtection ${an}` })})`), 8000, 'getDisplayMedia'); } r.destroy(); });
    }
  } else {
    const [s] = await quelle().catch((e) => { say('Bildquelle:', e.message); return [undefined]; });
    ses.setDisplayMediaRequestHandler((_r, cb) => cb({ ...(s ? { video: s } : { video: w.webContents.mainFrame }), audio: 'loopback' }));
    for (const eigen of [true, false]) await step(eigen ? 'Systemton' : 'Systemton ohne den eigenen', () => limit(page(`P.ton(${eigen})`), 15000, 'getDisplayMedia'));
    await step('Uhr', () => page('P.formate()'));
  }
  say('fertig'); app.exit(0);
});
setTimeout(() => { say('abgebrochen: zu lang'); app.exit(1); }, 58000);
