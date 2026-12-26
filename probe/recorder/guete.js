// Schärfe, Größe und Last der Kodierer mit erfundenen Bildern (Text, der rollt und dann getippt wird): electron guete.js <Ordner> <b> <h> <fps> [python]. Nichts vom Bildschirm.
const { app, BrowserWindow, ipcMain } = require('electron'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
app.setPath('userData', path.join(os.tmpdir(), 'wb-probe-rec')); const [dir, w, h, fps, py] = process.argv.slice(2);
const cpu = () => Object.fromEntries(app.getAppMetrics().map((m) => [m.type, 0])) && app.getAppMetrics().reduce((a, m) => { a[m.type] = (a[m.type] ?? 0) + m.cpu.cumulativeCPUUsage; return a; }, {});
ipcMain.handle('cpu', () => cpu());
ipcMain.handle('alt', (_e, roh, ziel) => { const p = spawnSync(py, ['-B', path.join(__dirname, 'alt.py'), 'roh', roh, w, h, fps, ziel], { encoding: 'utf8', windowsHide: true }); return p.stdout || p.stderr; });
app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, nodeIntegration: true, contextIsolation: false, webSecurity: false } });
  win.webContents.on('console-message', (e) => { if (!/Security Warning/.test(e.message)) console.log(e.message); });
  await win.loadFile('leer.html');
  await win.webContents.executeJavaScript(`require(${JSON.stringify(path.join(__dirname, 'guete-seite.js'))})(${JSON.stringify({ dir, w: +w, h: +h, fps: +fps })}).catch((e) => console.log('FEHLER ' + e.stack))`);
  app.exit(0);
});
