// Ton: electron ton-haupt.js loopback | drift <s> | attrappe | format <Ordner>
// loopback öffnet den Systemton nur, wenn gerade nichts zu hören ist (pegel.ps1), rechnet je 10 ms nur den Pegel bei 19 kHz aus und wirft die Töne sofort weg. Nie ein echtes Mikrofon.
const { app, BrowserWindow, desktopCapturer } = require('electron'), path = require('path'), os = require('os'), { spawnSync } = require('child_process');
const [was, arg] = process.argv.slice(2); app.setPath('userData', path.join(os.tmpdir(), 'wb-probe-rec'));
if (!['loopback', 'wege', 'zeiten'].includes(was)) app.commandLine.appendSwitch('use-fake-device-for-media-stream'); // die Attrappe träte sonst auch an die Stelle des Systemtons
 app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
for (const x of (process.env.SCHALTER ?? '').split(' ').filter(Boolean)) app.commandLine.appendSwitch(...x.split('='));
const { ipcMain } = require('electron'); ipcMain.handle('schirm', async () => (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }))[0].id);
app.whenReady().then(async () => {
  if (['loopback', 'zeiten'].includes(was)) { const p = spawnSync('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'pegel.ps1'), '2'], { encoding: 'utf8', windowsHide: true }).stdout.trim(); console.log('Vorher:', p); if (!/, 0 mit Ton/.test(p)) { console.log('Es läuft gerade Ton: abgebrochen'); return app.exit(0); } }
  const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, nodeIntegration: true, contextIsolation: false, webSecurity: false } });
  w.webContents.on('console-message', (e) => { if (!/Security Warning/.test(e.message)) console.log(e.message); });
  w.webContents.session.setDisplayMediaRequestHandler(async (_r, cb) => { const [s] = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }); cb({ video: s, audio: process.env.ART ?? 'loopback' }); });
  await w.loadFile('leer.html');
  await w.webContents.executeJavaScript(`require(${JSON.stringify(path.join(__dirname, 'ton-seite.js'))})[${JSON.stringify(was)}](${JSON.stringify(arg ?? '')}).catch((e) => console.log('FEHLER ' + e.name + ' ' + e.message + ' ' + (e.stack ?? '')))`, true);
  app.exit(0);
});
