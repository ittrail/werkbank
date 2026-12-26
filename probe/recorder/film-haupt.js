// Schreibt erfundene Bilder (dieselben wie test/film.py) mit WebCodecs in MP4-Dateien. Nimmt nichts vom Bildschirm auf. Aufruf über film.mjs
const { app, BrowserWindow } = require('electron'), path = require('path'), os = require('os');
app.setPath('userData', path.join(os.tmpdir(), 'wb-probe-rec'));
app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, webSecurity: false, nodeIntegration: true, contextIsolation: false } });
  w.webContents.on('console-message', (e) => console.error(e.message));
  await w.loadFile('leer.html');
  w.webContents.on('render-process-gone', () => app.exit(0));
  await w.webContents.executeJavaScript(`globalThis.DIR = ${JSON.stringify(process.argv[2])}; require(${JSON.stringify(path.join(__dirname, 'film-seite.js'))})(${process.argv[3]}).then((r) => { console.log('ERGEBNIS' + JSON.stringify(r)); }, (e) => console.log('FEHLER ' + e.stack))`);
  app.exit(0);
});
