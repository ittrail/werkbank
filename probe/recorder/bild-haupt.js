// Nimmt nur das eigene Testfenster auf: Der Schirm kommt als Bild in den Speicher, wird sofort auf das Fenster zugeschnitten und nur gezählt oder kodiert, wenn der Rand stimmt.
const { app, BrowserWindow, desktopCapturer, screen } = require('electron'), path = require('path'), os = require('os');
const o = { w: 640, h: 360, secs: 6, fps: 10, ...JSON.parse(process.argv[2] ?? '{}') };
if (o.schalter) for (const [k, v] of Object.entries(o.schalter)) app.commandLine.appendSwitch(k, v);
app.setPath('userData', path.join(os.tmpdir(), 'wb-probe-rec'));
const cpu = () => Object.fromEntries(app.getAppMetrics().map((m) => [m.pid, [m.type + (m.serviceName ? ':' + m.serviceName : ''), m.cpu.cumulativeCPUUsage ?? 0]]));
const sleep = (n) => new Promise((r) => setTimeout(r, n));
app.whenReady().then(async () => {
  setTimeout(() => { console.log('ZU LANG'); app.exit(1); }, (o.secs + 40) * 1000);
  const t = new BrowserWindow({ x: 0, y: 0, width: o.w, height: o.h, useContentSize: true, show: false, frame: false, roundedCorners: false, focusable: false, skipTaskbar: true, resizable: false, hasShadow: false, webPreferences: { backgroundThrottling: false } });
  t.setAlwaysOnTop(true, 'screen-saver'); t.setIgnoreMouseEvents(true); await t.loadFile('testfenster.html', { hash: o.art ?? '' }); t.showInactive();
  const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, nodeIntegration: true, contextIsolation: false } });
  w.webContents.on('console-message', (e) => { if (!/Security Warning/.test(e.message)) console.log(e.message); });
  await w.loadFile('leer.html'); await sleep(700);
  const src = (await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: { width: 0, height: 0 } }));
  const d = screen.getPrimaryDisplay(), s = src.find((x) => x.display_id === String(d.id)) ?? src[0];
  const load = async (what, ms) => { const a = cpu(), t0 = Date.now(); await (typeof ms === 'number' ? sleep(ms) : ms); const b = cpu(), dt = (Date.now() - t0) / 1000, sum = {}; for (const [p, [n, v]] of Object.entries(b)) sum[n + '/' + p] = +((v - (a[p]?.[1] ?? 0)) / dt * 100).toFixed(1); const alle = Object.values(sum).reduce((x, y) => x + y, 0); console.log('LAST', what.padEnd(15), alle.toFixed(1).padStart(6), '% eines Kerns ', Object.entries(sum).filter(([, v]) => v > 0.3).map(([k, v]) => k.replace(/\/\d+/, '').replace(/.*:/, '') + ' ' + v).join(', ')); return alle; };
  if (o.last) await load('nur Testfenster', o.secs * 1000);
  w.webContents.session.setDisplayMediaRequestHandler((_r, cb) => cb({ video: s }));
  const page = (js) => w.webContents.executeJavaScript(js, true);
  await page(`globalThis.B = require(${JSON.stringify(path.join(__dirname, 'bild-seite.js'))}); 0`);
  const b = t.getContentBounds(), p = screen.dipToScreenRect(t, b); console.log('Fenster', JSON.stringify(b), 'echt', JSON.stringify(p), 'Quelle', s.id, s.display_id, 'fokussiert', t.isFocused());
  await page(`B.los(${JSON.stringify({ ...o, id: s.id, rect: p, screen: { w: Math.round(d.bounds.width * d.scaleFactor), h: Math.round(d.bounds.height * d.scaleFactor) } })})`);
  if (o.last) { await sleep(1000); await load('mit Aufnahme', o.secs * 1000); } else await sleep(o.secs * 1000);
  console.log('ERGEBNIS' + JSON.stringify(await page('B.ende()')));
  if (o.hist) { await w.loadURL('chrome://histograms/#WebRTC.DesktopCapture').catch((e) => console.log('rror hist', e.message)); await sleep(800); const x = await page("[...document.querySelectorAll('.histogram-header-text, .histogram-header')].map((e) => e.textContent).filter((x) => /Desktop|Capture/.test(x)).join('|') || document.body.innerText.slice(0, 1500)"); for (const l of x.split('|')) if (/WebRTC.DesktopCapture/.test(l)) console.log('LAST hist', l.slice(0, 200)); }
  app.exit(0);
});
