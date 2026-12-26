// Eigener Prozess: drei leise Töne zu je 0,25 s bei 19 kHz. Schreibt, wann sie am Gerät hörbar wurden (Uhr des PCs in ms)
const { app, BrowserWindow } = require('electron'), path = require('path'), os = require('os'); app.setPath('userData', path.join(os.tmpdir(), 'wb-probe-ton'));
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
app.whenReady().then(async () => { const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false, nodeIntegration: true, contextIsolation: false } }); await w.loadFile('leer.html');
  console.log('TON' + await w.webContents.executeJavaScript(`(async () => { const sleep = (n) => new Promise((r) => setTimeout(r, n)), ctx = new AudioContext(), o = ctx.createOscillator(), g = ctx.createGain(); g.gain.value = 0; o.frequency.value = 19000; o.connect(g).connect(ctx.destination); o.start(); await sleep(1200); const t = [];
    for (let i = 0; i < 3; i++) { const at = ctx.currentTime + 0.1; g.gain.setValueAtTime(0.01, at); g.gain.setValueAtTime(0, at + 0.25); t.push(at); await sleep(700); }
    const s = ctx.getOutputTimestamp(), off = Number(process.hrtime.bigint()) / 1e6 - performance.now(); await ctx.close(); return JSON.stringify(t.map((at) => s.performanceTime + (at - s.contextTime) * 1000 + off)); })()`)); app.exit(0); });
