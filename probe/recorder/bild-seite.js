const fs = require('fs'), { Mp4 } = require('./mp4.js');
const date0 = performance.timeOrigin + performance.now(), hr0 = Number(process.hrtime.bigint()) / 1e6; // Zeitstempel der Bilder und hrtime zählen beide ab dem Start des PCs
let o, track, encs = [], run = true, done, st = { n: 0, fremd: 0, off: [], capOff: [], gaps: [], arr: [], meta: null }, zero = null;
/** Kopiert nur den Ausschnitt in den Speicher: stimmt der Rand, und welche Zahl steht oben? drawImage wäre hier teuer, es rechnet jedes Mal den ganzen Schirm um */
let buf = null;
async function look(f, r) {
  const rect = { x: r.x, y: r.y, width: r.width, height: r.height }, n = f.allocationSize({ rect }); if (!buf || buf.length < n) buf = new Uint8Array(n);
  const pl = await f.copyTo(buf, { rect }), W = r.width, H = r.height, near = (v, w) => Math.abs(v - w) < 14;
  const at = (x, y) => f.format === 'I420' ? [buf[pl[0].offset + y * pl[0].stride + x], buf[pl[1].offset + (y >> 1) * pl[1].stride + (x >> 1)], buf[pl[2].offset + (y >> 1) * pl[2].stride + (x >> 1)]]
    : f.format === 'NV12' ? [buf[pl[0].offset + y * pl[0].stride + x], buf[pl[1].offset + (y >> 1) * pl[1].stride + (x >> 1) * 2], buf[pl[1].offset + (y >> 1) * pl[1].stride + (x >> 1) * 2 + 1]]
      : ((o) => { const [B, G, R] = [buf[o], buf[o + 1], buf[o + 2]]; return [16 + 0.257 * R + 0.504 * G + 0.098 * B, 128 - 0.148 * R - 0.291 * G + 0.439 * B, 128 + 0.439 * R - 0.368 * G - 0.071 * B]; })(pl[0].offset + y * pl[0].stride + x * 4);
  const own = [[3, 3], [W - 4, 3], [3, H - 4], [W - 4, H - 4], [W >> 1, 3], [W >> 1, H - 4], [3, H >> 1], [W - 4, H >> 1]].every(([x, y]) => { const p = at(x, y); return near(p[0], 102) && near(p[1], 173) && near(p[2], 191); });
  if (!own && !look.gesagt) { look.gesagt = 1; console.log("LAST Rand gesehen", JSON.stringify([at(3, 3), at(W - 4, H - 4)])); }
  let z = 0; for (let i = 0; i < 10; i++) z = z * 2 + (at(8 + Math.floor((i + 0.5) * (W - 16) / 10), 50)[0] > 127 ? 1 : 0); return { own, n: z };
}
exports.los = async (opt) => {
  o = opt; o.rect.width &= ~1; o.rect.height &= ~1; const R = o.rect;
  if (o.quelle === 'gdi') return gdi(R);
  const stream = o.display ? await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: o.abruf ?? o.fps, cursor: o.cursor ?? 'never' } }) : await navigator.mediaDevices.getUserMedia({ audio: false, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: o.id, maxFrameRate: o.abruf ?? o.fps, minWidth: o.screen.w, minHeight: o.screen.h, maxWidth: o.screen.w, maxHeight: o.screen.h, ...(o.extra ?? {}) } } });
  track = stream.getVideoTracks()[0]; console.log('Spur', JSON.stringify(track.getSettings()));
  kodierer(R);
  const rd = new MediaStreamTrackProcessor({ track, maxBufferSize: 4 }).readable.getReader(); let due = 0;
  done = (async () => { while (run) {
    const { value: f, done: d } = await rd.read(); if (d) break; const at = performance.timeOrigin + performance.now();
      // eigener Takt: von den schneller gelieferten Bildern nur jedes, das an der Reihe ist
    if (o.abruf) { const T = 1e6 / o.fps, half = 5e5 / o.abruf; if (f.timestamp < due - half) { f.close(); continue; } due = Math.max(due + T, f.timestamp + T - half); }
    await bild(f, R, at);
    f.close();
  } })();
};
function kodierer(R) {
  const regions = o.regions ?? [[0, 0, R.width, R.height]];
  for (const [x, y, w, h] of regions) {
    if (o.ohneKodierer) break;
    const q = o.hw !== 'prefer-software', z = { x: R.x + x, y: R.y + y, width: w, height: h, bytes: 0, n: 0, key: -1e9, start: null }; let mp4; z.fd = o.datei ? fs.openSync(o.datei, 'w') : null;
    z.enc = new VideoEncoder({ error: (e) => console.log('Kodierer', e.message), output: (k, m) => { z.bytes += k.byteLength; z.n++; if (!z.fd) return; if (!mp4) z.mp4 = mp4 = new Mp4({ video: { w, h, avcC: new Uint8Array(m.decoderConfig.description), farbe: m.decoderConfig.colorSpace }, takt: 1000 }, (b, at) => fs.writeSync(z.fd, b, 0, b.length, at ?? null)); const b = new Uint8Array(k.byteLength); k.copyTo(b); mp4.bild(b, Math.round(k.timestamp / 1000), k.type === 'key'); if (mp4.wartend >= o.fps) mp4.spuelen(); } });
    z.enc.configure({ codec: 'avc1.640033', width: w, height: h, framerate: o.fps, hardwareAcceleration: q ? 'prefer-hardware' : 'prefer-software', avc: { format: 'avc' }, latencyMode: 'realtime', bitrateMode: q ? 'quantizer' : 'variable', ...(q ? {} : { bitrate: 3e6 }) }); z.q = q; encs.push(z);
  }
}
let prev = null;
async function bild(f, R, at, kasten = R) {
    if (!st.meta) st.meta = { format: f.format, coded: [f.codedWidth, f.codedHeight], vis: [f.visibleRect.width, f.visibleRect.height], cs: f.colorSpace.toJSON?.(), ts: f.timestamp, meta: f.metadata?.() ?? {}, at };
    st.n++; const l = o.pruefen === false && st.n % 10 ? { own: true, n: null } : await look(f, R);
    if (!l.own) { st.fremd++; return; }
    if (zero === null) zero = { ts: f.timestamp, at };
    if (prev !== null) st.gaps.push((f.timestamp - prev) / 1000); prev = f.timestamp;
    if (l.n !== null) { const cap = f.timestamp / 1000 - hr0 + date0, diff = (t) => { let x = (t / 10 - l.n) % 1024; if (x > 512) x -= 1024; return +(x * 10).toFixed(1); }; st.arr.push(diff(at)); if (cap) st.capOff.push(diff(cap)); st.off.push([f.timestamp / 1000, l.n]); }
    for (const z of encs) {
      if (z.start === null) { z.start = f.timestamp; }
      const v = new VideoFrame(f, { visibleRect: { x: z.x, y: z.y, width: z.width, height: z.height }, timestamp: f.timestamp - z.start }), key = v.timestamp - z.key >= 2e6; if (key) z.key = v.timestamp;
      z.enc.encode(v, { keyFrame: key, ...(z.q ? { avc: { quantizer: o.q ?? 26 } } : {}) }); z.last = v.timestamp / 1000; v.close();
    }
}
/** Eigener Takt: greifen, Zeit nach dem Griff nehmen, kodieren */
function gdi(R) {
  const { Gdi } = require('./gdi.js'), q = new Gdi(R.width, R.height), T = 1000 / o.fps, us = () => Number(process.hrtime.bigint() / 1000n); let next = performance.now();
  kodierer({ ...R, x: 0, y: 0 }); track = { stop: () => q.close() }; st.griff = [];
  done = (async () => { while (run) {
    const wait = next - performance.now(); if (wait > 0) { await new Promise((r) => setTimeout(r, wait)); if (!run) break; }
    const a = performance.now(), data = q.grab(R.x, R.y, o.cursor === 'always'), ts = us(); st.griff.push(performance.now() - a);
    const f = new VideoFrame(data, { format: 'BGRX', codedWidth: R.width, codedHeight: R.height, timestamp: ts }); await bild(f, { ...R, x: 0, y: 0 }, performance.timeOrigin + performance.now()); f.close();
    next = Math.max(next + T, performance.now());
  } })();
}
const dist = (a) => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), p = (q) => +s[Math.min(s.length - 1, Math.floor(q * s.length))].toFixed(1); return { min: p(0), med: p(0.5), p95: p(0.95), max: p(1), n: s.length }; };
exports.ende = async () => {
  run = false; await done; track.stop();
  for (const z of encs) { await z.enc.flush(); z.enc.close(); if (z.mp4) { z.mp4.schluss(Math.round(z.last + 1000 / o.fps)); fs.closeSync(z.fd); } }
  return { bilder: st.n, fremd: st.fremd, bildrate: st.gaps.length ? +(1000 * st.gaps.length / st.gaps.reduce((a, b) => a + b, 0)).toFixed(2) : 0, abstand: dist(st.gaps), griff: dist(st.griff ?? []), ankunftNachMalen: dist(st.arr), aufnahmezeitNachMalen: dist(st.capOff), meta: st.meta, kodiert: encs.map((z) => ({ n: z.n, kB: Math.round(z.bytes / 1024), start: z.start === null ? null : z.start / 1000 - hr0 + date0, t: o.datei ? z.mp4?.alle.map((b) => b.t) : undefined })), zeiten: o.zeiten ? st.off : undefined };
};
