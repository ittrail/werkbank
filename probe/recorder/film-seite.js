const fs = require('fs'), path = require('path'), { Mp4 } = require('./mp4.js');
const COLORS = [[255, 0, 0], [0, 160, 0], [0, 0, 255], [128, 128, 128], [31, 111, 235]];
const paint = (c, n) => { const g = c.getContext('2d', { alpha: false }), { width: w, height: h } = c; for (let i = 0; i < 10; i++) { const x = Math.floor(i * w / 10); g.fillStyle = n >> (9 - i) & 1 ? '#fff' : '#000'; g.fillRect(x, 0, Math.floor((i + 1) * w / 10) - x, h >> 1); } COLORS.forEach((k, i) => { const x = Math.floor(i * w / 5); g.fillStyle = `rgb(${k})`; g.fillRect(x, h >> 1, Math.floor((i + 1) * w / 5) - x, h - (h >> 1)); }); };
const file = (f) => { const fd = fs.openSync(f, 'w'); return { raus: (b, at) => fs.writeSync(fd, b, 0, b.length, at ?? null), zu: () => fs.closeSync(fd) }; };
const evenUp = (v, min) => Math.max(min, v + v % 2);
async function clip(name, w, h, fps, times, { hw = 'prefer-hardware', q = 26, ende = true, sterben = 0 } = {}) {
  const c = new OffscreenCanvas(w, h), f = path.join(DIR, name + '.mp4'), out = file(f); let mp4, fehler = '', reorder = 0, last = -1, most = 0;
  const e = new VideoEncoder({ error: (x) => { fehler = x.message; }, output: (k, m) => {
    const t = Math.round(k.timestamp / 1000); if (t < last) reorder++; last = t;
    if (!mp4) mp4 = new Mp4({ video: { w, h, avcC: new Uint8Array(m.decoderConfig.description), farbe: m.decoderConfig.colorSpace }, takt: 1000 }, out.raus);
    const b = new Uint8Array(k.byteLength); k.copyTo(b); mp4.bild(b, t, k.type === 'key'); if (mp4.wartend >= fps) mp4.spuelen();
  } });
  const quant = hw === 'prefer-hardware', cfg = { codec: w * h > 2228224 ? 'avc1.640034' : 'avc1.640028', width: w, height: h, framerate: fps, hardwareAcceleration: hw, avc: { format: 'avc' }, latencyMode: 'realtime', bitrateMode: quant ? 'quantizer' : 'variable', ...(quant ? {} : { bitrate: 4e6 }) };
  const s = await VideoEncoder.isConfigSupported(cfg).catch((x) => ({ supported: x.message }));
  if (s.supported !== true) { out.zu(); return { name, w, h, error: `nicht unterstützt ${s.supported}` }; }
  e.configure(cfg); let key = -1e9; const t0 = performance.now();
  for (const [n, ms] of times.entries()) {
    paint(c, n); const v = new VideoFrame(c, { timestamp: ms * 1000 }); const k = ms - key >= 2000; if (k) key = ms;
    e.encode(v, { keyFrame: k, ...(quant ? { avc: { quantizer: q } } : {}) }); v.close(); most = Math.max(most, e.encodeQueueSize);
    while (e.encodeQueueSize > 4) await new Promise((r) => setTimeout(r, 1));
    if (sterben) { await new Promise((r) => setTimeout(r, 1000 / fps)); if (n === sterben) process.kill(process.pid, 'SIGKILL'); }
    if (fehler) break;
  }
  await e.flush().catch((x) => { fehler ||= x.message; }); const ms = performance.now() - t0; if (e.state !== 'closed') e.close();
  if (mp4 && ende) mp4.schluss(times.at(-1) + Math.round(1000 / fps)); else mp4?.spuelen(); out.zu();
  return { name, file: f, w, h, fps, times, error: fehler, reorder, ms: Math.round(ms), most, size: fs.statSync(f).size };
}
/** Lange Aufnahme ohne zu warten: dieselben zwei Sekunden immer wieder, mit weiterlaufender Zeit */
async function lang(name, minuten, ende) {
  const w = 1280, h = 720, c = new OffscreenCanvas(w, h), gop = []; let conf;
  const e = new VideoEncoder({ error: (x) => console.log(x.message), output: (k, m) => { conf ??= m.decoderConfig; const b = new Uint8Array(k.byteLength); k.copyTo(b); gop.push(b); } });
  e.configure({ codec: 'avc1.640028', width: w, height: h, framerate: 10, hardwareAcceleration: 'prefer-hardware', avc: { format: 'avc' }, latencyMode: 'realtime', bitrateMode: 'quantizer' });
  for (let n = 0; n < 20; n++) { paint(c, n * 50); const v = new VideoFrame(c, { timestamp: n * 1e5 }); e.encode(v, { keyFrame: n === 0, avc: { quantizer: 24 } }); v.close(); } await e.flush(); e.close();
  const f = path.join(DIR, name + '.mp4'), out = file(f), mp4 = new Mp4({ video: { w, h, avcC: new Uint8Array(conf.description), farbe: conf.colorSpace }, takt: 1000 }, out.raus), N = minuten * 600, t0 = performance.now();
  for (let n = 0; n < N; n++) { mp4.bild(gop[n % 20], n * 100, n % 20 === 0); if (mp4.wartend >= 10) mp4.spuelen(); }
  const vor = performance.now(); if (ende) mp4.schluss(N * 100); else mp4.spuelen(); out.zu();
  const v = document.createElement('video'); v.muted = true; const wait = (n) => new Promise((ok) => v.addEventListener(n, ok, { once: true })); const a = performance.now(); v.src = require('url').pathToFileURL(f).href; await wait('loadeddata'); const auf = performance.now() - a, sp = [];
  for (const q of [0.9, 0.1, 0.6]) { const b = performance.now(); v.currentTime = v.duration * q; await wait('seeked'); sp.push(Math.round(performance.now() - b)); }
  console.log('LANG', name, minuten + ' min', (fs.statSync(f).size / 1048576).toFixed(1) + ' MB', 'Abschluss', Math.round(performance.now() - t0 - (vor - t0)) + ' ms', 'öffnen', Math.round(auf) + ' ms', 'springen', sp.join('/') + ' ms', 'Länge', v.duration); return { name, error: 'nur gemessen' };
}
/** Zum Vergleich: dieselben Bilder in Echtzeit durch MediaRecorder */
async function recorder(name, mimeType) {
  const c = new OffscreenCanvas(640, 360), gen = new MediaStreamTrackGenerator({ kind: 'video' }), wr = gen.writable.getWriter(), rec = new MediaRecorder(new MediaStream([gen]), { mimeType, videoBitsPerSecond: 4e6, videoKeyFrameIntervalDuration: 2000 }), f = path.join(DIR, name + '.mp4'), out = file(f), parts = [];
  rec.ondataavailable = (e) => parts.push(e.data.arrayBuffer().then((b) => b.byteLength && out.raus(new Uint8Array(b)))); rec.start(1000); const t0 = performance.now();
  for (const [n, ms] of uneven.entries()) { const d = t0 + ms - performance.now(); if (d > 0) await new Promise((r) => setTimeout(r, d)); paint(c, n); await wr.write(new VideoFrame(c, { timestamp: ms * 1000 })); }
  await new Promise((r) => setTimeout(r, 100)); const e = new Promise((r) => { rec.onstop = r; }); rec.stop(); await e; await Promise.all(parts); out.zu(); fs.copyFileSync(f, path.join(DIR, 'stuecke-offen.mp4'));
  return { name, file: f, w: 640, h: 360, fps: 10, times: uneven, error: '', reorder: 0, ms: 0, size: fs.statSync(f).size };
}
const uneven = [0]; { let x = 1; const rnd = () => (x = x * 16807 % 2147483647) / 2147483647; for (let i = 0; i < 59; i++) uneven.push(uneven.at(-1) + (i === 30 ? 1700 : i === 12 ? 12 : 100 + Math.floor(rnd() * 40) - 9)); }
const steady = Array.from({ length: 6 }, (_, i) => i * 100), pause = Array.from({ length: 90 }, (_, i) => i * 100 + (i >= 60 ? 900000 : 0)), fast = Array.from({ length: 70 }, (_, i) => Math.round(i * 1000 / 30));
module.exports = async (o) => {
  const r = { colors: COLORS, clips: [] };
  if (o.abbruch) { await clip('abbruch', 640, 360, 10, Array.from({ length: 100 }, (_, i) => i * 100), { sterben: 60 }); return r; }
  if (o.mr) { r.clips.push(await recorder('mr', 'video/mp4;codecs=avc1.640028')); return r; }
  if (o.lang) { r.clips.push(await lang('lang-offen', o.lang, false), await lang('lang-fertig', o.lang, true)); return r; }
  for (const [n, w, h, fps, t] of [['schwankend', 640, 360, 10, uneven], ['schnell', 1366, 768, 30, fast], ['standby', 640, 360, 10, pause], ['ein-bild', 640, 360, 10, [0]], ['schmal', 200, 20, 10, steady], ['schmal48', 200, 64, 10, steady], ['hoch', 40, 400, 10, steady], ['hoch48', 160, 400, 10, steady], ['uhd', 3840, 2160, 10, steady], ['5k', 5120, 2880, 10, steady], ['breit', 7680, 2160, 10, steady]])
    for (const hw of ['prefer-hardware', 'prefer-software']) r.clips.push(await clip(`${n}-${hw.slice(7, 9)}`, w, h, fps, t, { hw }).catch((e) => ({ name: n + hw, w, h, error: e.message })));
  r.clips.push(await clip('stuecke-offen', 640, 360, 10, uneven, { ende: false }));
  return r;
};
