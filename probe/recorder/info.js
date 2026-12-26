const { app, screen, BrowserWindow } = require('electron');
const os = require('os'), path = require('path');
app.setPath('userData', path.join(os.tmpdir(), 'wb-probe-rec'));
app.whenReady().then(async () => {
  console.log(process.versions.electron, process.versions.chrome, process.versions.node, 'SESSIONNAME', process.env.SESSIONNAME);
  for (const d of screen.getAllDisplays()) console.log(JSON.stringify({ id: d.id, label: d.label, b: d.bounds, native: d.nativeOrigin, wa: d.workArea, s: d.scaleFactor, hz: d.displayFrequency, rot: d.rotation, primary: d.id === screen.getPrimaryDisplay().id }));
  console.log(JSON.stringify(app.getGPUFeatureStatus()));
  const g = await app.getGPUInfo('basic'); console.log(JSON.stringify(g.gpuDevice));
  const w = new BrowserWindow({ show: false, webPreferences: { backgroundThrottling: false } });
  await w.loadURL('data:text/html,x');
  await w.loadFile(path.join(__dirname, 'leer.html'));
  const r = await w.webContents.executeJavaScript(`(async () => {
    const out = {};
    const V = ['avc1.640028','avc1.640033','avc1.42E01F','avc1.4D0033','hvc1.1.6.L120.90','av01.0.08M.08','vp09.00.40.08'];
    for (const c of V) for (const hw of ['no-preference','prefer-hardware','prefer-software']) for (const [w,h] of [[640,360],[1920,1080],[3840,2160]]) {
      try { const s = await VideoEncoder.isConfigSupported({ codec: c, width: w, height: h, framerate: 30, bitrate: 4e6, hardwareAcceleration: hw, avc: c.startsWith('avc') ? { format: 'avc' } : undefined }); out[[c,hw,w].join(' ')] = s.supported; } catch (e) { out[[c,hw,w].join(' ')] = String(e.message); }
    }
    for (const m of ['quantizer','variable','constant']) for (const hw of ['prefer-hardware','prefer-software']) { const s = await VideoEncoder.isConfigSupported({ codec: 'avc1.640028', width: 1280, height: 720, framerate: 30, bitrate: 4e6, bitrateMode: m, hardwareAcceleration: hw }).catch((e) => ({ supported: e.message })); out['modus ' + m + ' ' + hw] = s.supported; }
    for (const [c, n] of [['mp4a.40.2',2],['mp4a.40.2',1],['opus',2],['opus',1],['mp3',2],['flac',2]]) { const s = await AudioEncoder.isConfigSupported({ codec: c, sampleRate: 48000, numberOfChannels: n, bitrate: n * 64000 }).catch((e) => ({ supported: e.message })); out['ton ' + c + ' ' + n] = s.supported; }
    for (const t of ['video/mp4;codecs=avc1.640028','video/mp4;codecs=avc1','video/mp4;codecs=avc3.640028','video/webm;codecs=h264','video/mp4;codecs=avc1.640028,mp4a.40.2','video/mp4;codecs=avc1.640028,opus','audio/mp4;codecs=mp4a.40.2','audio/mp4;codecs=opus','audio/webm;codecs=opus','audio/mpeg','audio/ogg;codecs=opus']) out['MediaRecorder ' + t] = MediaRecorder.isTypeSupported(t);
    out.api = ['MediaStreamTrackProcessor','MediaStreamTrackGenerator','VideoEncoder','AudioEncoder','CropTarget','RestrictionTarget'].filter((x) => x in globalThis).join();
    return out; })()`);
  for (const [k, v] of Object.entries(r)) console.log(k.padEnd(52), v);
  app.quit();
});
