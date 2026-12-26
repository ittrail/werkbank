// Rahmen, Auswahl, Tastenkürzel, Mauszeiger, Kosten eines ganzen Schirms: electron fenster-haupt.js schutz | auswahl | tasten | zeiger | kosten | worker
const { app, BrowserWindow, globalShortcut, screen } = require('electron'), path = require('path'), os = require('os'), koffi = require('../../node_modules/koffi'); const was = process.argv[2]; app.setPath('userData', path.join(os.tmpdir(), 'wb-probe-rec'));
if (process.env.FAKTOR) app.commandLine.appendSwitch('force-device-scale-factor', process.env.FAKTOR);
const sleep = (n) => new Promise((r) => setTimeout(r, n)), { Gdi } = require('./gdi.js');
const u = koffi.load('user32.dll'), GetWindowRect = u.func('int __stdcall GetWindowRect(void*, _Out_ int32_t*)'), GetForegroundWindow = u.func('void* __stdcall GetForegroundWindow()'), GetWindowDisplayAffinity = u.func('int __stdcall GetWindowDisplayAffinity(void*, _Out_ uint32_t*)');
const hwnd = (w) => koffi.decode(w.getNativeWindowHandle(), 'void*'), rect = (w) => { const r = [0, 0, 0, 0], b = new Int32Array(4); GetWindowRect(hwnd(w), b); return [b[0], b[1], b[2] - b[0], b[3] - b[1]]; }, vorne = () => koffi.address(GetForegroundWindow() ?? 0);
const fenster = async (o, html) => { const w = new BrowserWindow({ show: false, frame: false, roundedCorners: false, focusable: false, skipTaskbar: true, hasShadow: false, resizable: false, webPreferences: { backgroundThrottling: false }, ...o }); w.setIgnoreMouseEvents(true); w.setAlwaysOnTop(true, 'screen-saver'); await w.loadURL('data:text/html,' + encodeURIComponent(html)); return w; };
/** Anteil einer Farbe im eigenen Ausschnitt */
const anteil = (d, w, [x0, y0, x1, y1], [r, g, b]) => { let n = 0, a = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const o = (y * w + x) * 4; a++; if (Math.abs(d[o] - b) < 20 && Math.abs(d[o + 1] - g) < 20 && Math.abs(d[o + 2] - r) < 20) n++; } return (n / a * 100).toFixed(0) + ' %'; };
const T = {
  async schutz() {
    const a = vorne(), t = await fenster({ x: 40, y: 40, width: 240, height: 140 }, '<body style="margin:0;background:rgb(31,111,235)">'); t.showInactive();
    const r = await fenster({ x: 100, y: 70, width: 100, height: 60, transparent: true }, '<body style="margin:0"><div style="position:fixed;inset:0;border:6px solid rgb(230,81,0);box-sizing:border-box">'); r.showInactive(); await sleep(500);
    const q = new Gdi(240, 140), kante = [62, 32, 158, 35]; // oberer Balken des Rahmens im Ausschnitt
    for (const an of [false, true]) { r.setContentProtection(an); await sleep(400); const b = new Uint32Array(1); GetWindowDisplayAffinity(hwnd(r), b); const d = q.grab(40, 40); console.log(`Schutz ${an} (Affinität ${b[0]}): Rahmen in der Aufnahme ${anteil(d, 240, kante, [230, 81, 0])}, darunter liegendes Fenster ${anteil(d, 240, kante, [31, 111, 235])}`); }
    console.log('Rahmen selbst gezeichnet:', anteil((await r.webContents.capturePage()).toBitmap(), 100, [2, 2, 98, 5], [230, 81, 0]), '| Vordergrund unverändert', vorne() === a, '| Fernsitzung', !!u.func('int __stdcall GetSystemMetrics(int)')(0x1000)); q.close();
  },
  async auswahl() {
    for (const d of screen.getAllDisplays()) { const t = performance.now(), w = new BrowserWindow({ ...d.bounds, show: false, frame: false, transparent: true, thickFrame: false, skipTaskbar: true, resizable: false, hasShadow: false, enableLargerThanScreen: true }); w.setBounds(d.bounds); const p = screen.dipToScreenRect(null, d.bounds); console.log(d.label, 'Skalierung', d.scaleFactor, 'DIP', JSON.stringify(d.bounds), 'echt', JSON.stringify(p), 'Fenster (nie gezeigt) liegt auf', JSON.stringify(rect(w)), (performance.now() - t).toFixed(0) + ' ms'); w.destroy(); }
  },
  async tasten() { // nur belegen und freigeben, nichts auslösen. F13 bis F15 hat keine übliche Tastatur
    for (const k of ['CommandOrControl+Alt+Shift+F13', 'CommandOrControl+Alt+Shift+F14']) console.log(k, 'belegt', globalShortcut.register(k, () => {}), 'zweites Mal', globalShortcut.register(k, () => {}), 'gemeldet', globalShortcut.isRegistered(k));
    const RegisterHotKey = u.func('int __stdcall RegisterHotKey(void*, int, uint32, uint32)'), UnregisterHotKey = u.func('int __stdcall UnregisterHotKey(void*, int)'); console.log('F15 von anderer Stelle belegt', RegisterHotKey(null, 7, 7, 0x7e), '-> Electron bekommt es:', globalShortcut.register('CommandOrControl+Alt+Shift+F15', () => {})); UnregisterHotKey(null, 7); globalShortcut.unregisterAll();
  },
  async zeiger() { // das Testfenster legt sich für eine Sekunde unter den Zeiger, der Zeiger wird nicht bewegt
    const c = screen.dipToScreenPoint(screen.getCursorScreenPoint()), x = c.x - 60, y = c.y - 60, t = await fenster({ width: 120, height: 120 }, '<body style="margin:0;background:rgb(31,111,235)">'); t.setBounds(screen.screenToDipRect(null, { x, y, width: 120, height: 120 })); t.showInactive(); await sleep(500); const q = new Gdi(120, 120);
    const fremd = (d) => { let n = 0; for (let o = 0; o < d.length; o += 4) if (Math.abs(d[o] - 235) > 20) n++; return n; }, ohne = fremd(q.grab(x, y, false)), mit = fremd(q.grab(x, y, true)); q.close(); console.log(`Bildpunkte, die nicht zum Testfenster gehören: ohne Zeiger ${ohne}, mit Zeiger ${mit}`);
  },
  async kosten() { // ganze Schirme nur in den Speicher von Windows, kein Byte davon wird gelesen, kodiert oder geschrieben
    for (const d of screen.getAllDisplays()) { const p = screen.dipToScreenRect(null, d.bounds), q = new Gdi(p.width, p.height), a = [], c0 = process.cpuUsage(), t0 = performance.now(); for (let i = 0; i < 40; i++) { const t = performance.now(); q.blit(p.x, p.y); a.push(performance.now() - t); await sleep(Math.max(0, 100 - (performance.now() - t))); } const c = process.cpuUsage(c0); q.close(); a.sort((x, y) => x - y); console.log(`${p.width} x ${p.height}: Griff ${a[2].toFixed(1)} / ${a[20].toFixed(1)} / ${a[37].toFixed(1)} ms (5 %/Mitte/95 %), Last ${((c.user + c.system) / 10 / (performance.now() - t0)).toFixed(1)} % eines Kerns bei 10 Bildern/s`); }
  },
  async worker() { // Greifen und Kodieren in einem Worker je Bereich, auf dem eigenen Testfenster
    const t = await fenster({ x: 20, y: 20, width: 420, height: 260 }, ''); await t.loadFile('testfenster.html'); t.showInactive(); await sleep(500);
    const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, nodeIntegration: true, nodeIntegrationInWorker: true, contextIsolation: false } }); w.webContents.on('console-message', (e) => { if (!/Security Warning/.test(e.message)) console.log(e.message); }); await w.loadFile('leer.html');
    const vor = app.getAppMetrics().reduce((a, m) => a + m.cpu.cumulativeCPUUsage, 0), t0 = performance.now();
    await w.webContents.executeJavaScript(`Promise.all([[20, 20, 420, 260], [30, 130, 300, 100], [28, 28, 200, 100]].map((r, i) => new Promise((ok) => { const k = new Worker('worker.js'); k.onmessage = (e) => { console.log('Bereich ' + (i + 1) + ': ' + e.data); ok(); }; k.onerror = (e) => { console.log('Worker ' + e.message); ok(); }; k.postMessage({ r, fps: 30, secs: 5 }); })))`);
    console.log('Last zusammen', ((app.getAppMetrics().reduce((a, m) => a + m.cpu.cumulativeCPUUsage, 0) - vor) / (performance.now() - t0) * 1e5).toFixed(1), '% eines Kerns, samt Testfenster');
    if (process.env.MODULE) { const gpu = app.getAppMetrics().find((m) => m.type === 'GPU').pid; console.log(require('child_process').execFileSync('powershell', ['-NoProfile', '-Command', `(Get-Process -Id ${gpu}).Modules.ModuleName -match 'enc|mfh264|amf|mfx|vpl' -join ', '`], { encoding: 'utf8', windowsHide: true }).trim()); }
  },
};
app.whenReady().then(async () => { app.on('window-all-closed', () => {}); await T[was]().catch((e) => console.log('FEHLER', e.stack)); app.exit(0); });
