const fs = require('fs'), path = require('path'), { Mp4 } = require('./mp4.js'), sleep = (n) => new Promise((r) => setTimeout(r, n));
const hr = () => Number(process.hrtime.bigint()) / 1e6, off = performance.now() - hr(); // Seitenuhr minus Uhr der Zeitstempel
const F = 19000;
/** Pegel nur bei 19 kHz (Goertzel). Mehr erfährt die Probe über den Ton nicht */
const pegel = (x, rate, f = F) => { const k = 2 * Math.cos(2 * Math.PI * f / rate); let a = 0, b = 0; for (const v of x) { const c = v + k * a - b; b = a; a = c; } return Math.sqrt(Math.max(0, a * a + b * b - k * a * b)) * 2 / x.length; };
async function lesen(track, ms, je) { const rd = new MediaStreamTrackProcessor({ track, maxBufferSize: 200 }).readable.getReader(), end = performance.now() + ms; while (performance.now() < end) { const r = await Promise.race([rd.read(), sleep(500).then(() => null)]); if (!r) { je(null); continue; } if (r.done) break; je(r.value); r.value.close(); } rd.cancel().catch(() => {}); }
exports.loopback = async () => {
  const s = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); s.getVideoTracks().forEach((t) => t.stop());
  const t = s.getAudioTracks()[0], got = [], z = []; let info, leer = 0, n = 0; console.log('Spur', t.label, t.getSettings().deviceId);
  await lesen(t, 7000, (a) => { if (!a) { leer++; return; } info ??= { format: a.format, rate: a.sampleRate, kan: a.numberOfChannels, n: a.numberOfFrames }; const now = performance.now(), x = new Float32Array(a.numberOfFrames); a.copyTo(x, { planeIndex: 0, format: 'f32-planar' }); for (let i = 0; i + 48 <= x.length; i += 48) got.push([a.timestamp / 1000 + i / a.sampleRate * 1000, pegel(x.subarray(i, i + 48), a.sampleRate), now]); z.push([a.timestamp / 1000, n, now]); n += a.numberOfFrames; }); t.stop();
  const soll = JSON.parse(/TON(.*)/.exec(fs.readFileSync(process.env.TON, 'utf8'))[1]).map((x) => x + off), da = []; let an = false; for (const [ts, p, arr] of got) { if (!an && p > 5e-5) { an = true; da.push([ts, p, arr]); } else if (an && p < 1e-5) an = false; }
  const d = z.slice(1).map((x, i) => x[0] - z[i][0]), A = z[2], B = z.at(-1);
  console.log('Blöcke', JSON.stringify(info), z.length, 'Aussetzer', leer, 'Abstand', Math.min(...d).toFixed(2), 'bis', Math.max(...d).toFixed(2), 'ms; Zeitstempel minus Samples', ((B[0] - A[0]) - (B[1] - A[1]) / info.rate * 1000).toFixed(2), 'ms über', ((B[0] - A[0]) / 1000).toFixed(1), 's; Seitenzeit minus Zeitstempel', Math.min(...z.map((x) => x[2] - x[0])).toFixed(1), 'bis', Math.max(...z.map((x) => x[2] - x[0])).toFixed(1), 'ms; Grundpegel', Math.max(...got.slice(100, 900).map((x) => x[1])).toExponential(1));
  console.log('Lücken (ms nach Beginn: Länge)', d.flatMap((x, i) => x > 11 ? [`${(z[i][0] - z[0][0]).toFixed(0)}: ${x.toFixed(1)}`] : []).join(', '));
  console.log('Töne', da.length, 'Spitze', Math.max(...got.map((x) => x[1])).toExponential(1), '| Zeitstempel minus hörbar', da.map((x, i) => (x[0] - soll[i]).toFixed(1)).join(' '), 'ms | Pegel', da.map((x) => x[1].toFixed(4)).join(' '));
};
exports.drift = async (s) => {
  const ctx = new AudioContext(), src = ctx.createConstantSource(), g = ctx.createGain(); g.gain.value = 0; src.connect(g).connect(ctx.destination); src.start(); await sleep(2000); // Stille
  const p = []; for (let i = 0; i < s * 2; i++) { const o = ctx.getOutputTimestamp(); p.push([o.performanceTime / 1000, o.contextTime]); await sleep(500); }
  const n = p.length, mx = p.reduce((a, x) => a + x[0], 0) / n, my = p.reduce((a, x) => a + x[1], 0) / n, k = p.reduce((a, x) => a + (x[0] - mx) * (x[1] - my), 0) / p.reduce((a, x) => a + (x[0] - mx) ** 2, 0), res = p.map(([x, y]) => (y - my - k * (x - mx)) * 1000);
  const half = Math.sqrt(res.reduce((a, r) => a + r * r, 0) / n) / 1000 / Math.sqrt(p.reduce((a, x) => a + (x[0] - mx) ** 2, 0)) * 2e6;
  console.log(`Uhr des Ausgabegeräts gegen die des PCs: ${((k - 1) * 1e6).toFixed(1)} ppm (±${half.toFixed(1)}), nach 10 min ${((k - 1) * 600000).toFixed(1)} ms; Streuung ${Math.max(...res.map(Math.abs)).toFixed(2)} ms, ${s} s`); await ctx.close();
};
exports.attrappe = async () => {
  for (const ec of [false, true, 'all', 'remote-only']) { try { const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: ec, noiseSuppression: true, autoGainControl: false } }), t = s.getAudioTracks()[0]; console.log('echoCancellation', ec, '->', JSON.stringify((({ echoCancellation, noiseSuppression, sampleRate, channelCount, latency }) => ({ echoCancellation, noiseSuppression, sampleRate, channelCount, latency }))(t.getSettings())), 'möglich', JSON.stringify(t.getCapabilities().echoCancellation), t.label);
    if (ec === true) { const z = []; let n = 0; await lesen(t, 4000, (a) => { if (a) { z.push([a.timestamp / 1000, n, performance.now(), a.sampleRate]); n += a.numberOfFrames; } }); const [a, b] = [z[5], z.at(-1)], d = z.slice(1).map((x, i) => x[0] - z[i][0]); console.log('  Blöcke', z.length, 'Zeitstempel gegen Samples', ((b[0] - a[0]) - (b[1] - a[1]) / a[3] * 1000).toFixed(2), 'ms, Abstand', Math.min(...d).toFixed(1), 'bis', Math.max(...d).toFixed(1), 'ms, Zeitstempel roh', z[0][0].toFixed(1), 'bei Seitenzeit', z[0][2].toFixed(1), 'hrtime', hr().toFixed(0), 'Seitenzeit minus Zeitstempel', Math.min(...z.map((x) => x[2] - x[0])).toFixed(1), 'bis', Math.max(...z.map((x) => x[2] - x[0])).toFixed(1)); }
    t.stop(); } catch (e) { console.log('echoCancellation', ec, '->', e.name, e.message); } }
};
exports.format = async (dir) => {
  fs.mkdirSync(dir, { recursive: true }); const rate = 48000, secs = 60;
  for (const [codec, kan, br] of [['mp4a.40.2', 1, 64000], ['mp4a.40.2', 2, 128000], ['mp4a.40.2', 2, 96000], ['opus', 1, 32000], ['opus', 1, 64000], ['opus', 2, 96000]]) {
    const cfg = { codec, sampleRate: rate, numberOfChannels: kan, bitrate: br, ...(codec === 'opus' ? { opus: { format: 'opus' } } : { aac: { format: 'aac' } }) }; if (!(await AudioEncoder.isConfigSupported(cfg)).supported) { console.log(codec, kan, br, 'nicht unterstützt'); continue; }
    const f = path.join(dir, `ton-${codec.slice(0, 4)}-${kan}-${br / 1000}.m4a`), fd = fs.openSync(f, 'w'); let mp4, err = '';
    const e = new AudioEncoder({ error: (x) => { err = x.message; }, output: (k, m) => { if (!mp4) { mp4 = new Mp4({ ton: { codec: codec === 'opus' ? 'opus' : 'mp4a', kanaele: kan, rate, bitrate: br, kopf: new Uint8Array(m.decoderConfig.description) }, takt: rate }, (b, at) => fs.writeSync(fd, b, 0, b.length, at ?? null)); } const b = new Uint8Array(k.byteLength); k.copyTo(b); mp4.bild(b, Math.round(k.timestamp * rate / 1e6)); if (mp4.wartend >= 50) mp4.spuelen(); } });
    e.configure(cfg); const t0 = performance.now();
    for (let n = 0; n < secs * 100; n++) { const x = new Float32Array(480 * kan); for (let i = 0; i < 480; i++) { const t = (n * 480 + i) / rate, v = (n % 100 < 10 ? 0.2 * Math.sin(2 * Math.PI * 1000 * t) : 0) + 0.01 * (Math.random() - 0.5); for (let c = 0; c < kan; c++) x[c * 480 + i] = v; } const a = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: 480, numberOfChannels: kan, timestamp: n * 10000, data: x }); e.encode(a); a.close(); if (e.encodeQueueSize > 50) await sleep(1); }
    await e.flush(); const ms = performance.now() - t0; if (err) { console.log(codec, err); continue; } mp4.schluss(secs * rate); fs.closeSync(fd);
    const raw = fs.readFileSync(f), au = new Audio(); const ok = new Promise((r) => { au.onloadedmetadata = () => r('ja, ' + au.duration.toFixed(3) + ' s'); au.onerror = () => r('nein: ' + au.error.message); }); au.src = require('url').pathToFileURL(f).href; const spielt = await ok;
    const dec = await new OfflineAudioContext(1, 48, 48000).decodeAudioData(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)).then((b) => { const d = b.getChannelData(0), an = []; let on = false; for (let i = 0; i + 48 <= d.length; i += 48) { const p = pegel(d.subarray(i, i + 48), 48000, 1000); if (!on && p > 0.08) { on = true; an.push(i / 48 ); } else if (on && p < 0.03) on = false; } return `Töne bei ${an.slice(0, 3).join('/')} … ${an.at(-1)} ms (soll 0/1000/2000 … ${(secs - 1) * 1000})`; }, (x) => 'nicht dekodierbar ' + x.message);
    console.log(`${codec} ${kan} Kanal ${br / 1000} kbit/s: ${(raw.length / 1024 / secs * 60).toFixed(0)} kB/min, ${(ms / secs).toFixed(1)} ms CPU-Zeit je s, spielt ${spielt}, ${dec}`);
  }
};
/** Welche Wege zum Systemton gehen auf? Es wird nur geöffnet und sofort geschlossen, kein Ton gelesen */
exports.wege = async () => {
  const ctx = new AudioContext(); await sleep(300); console.log('Ausgabe', ctx.state, ctx.sampleRate, 'Verzögerung', ctx.outputLatency, 'Kanäle', ctx.destination.maxChannelCount, 'Zeit', ctx.currentTime.toFixed(2)); 
  const auf = async (name, f) => { try { const s = await f(), t = s.getAudioTracks()[0]; console.log(name, 'OK', t.readyState, JSON.stringify(t.getSettings())); s.getTracks().forEach((x) => x.stop()); } catch (e) { console.log(name, e.name, e.message); } await sleep(300); };
  await auf('getDisplayMedia audio:true', () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: true }));
  await auf('  ohne Bearbeitung', () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } }));
  await auf('  ohne eigenen Ton', () => navigator.mediaDevices.getDisplayMedia({ video: true, audio: { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }));
  const { ipcRenderer } = require('electron'), id = await ipcRenderer.invoke('schirm');
  await auf('getUserMedia desktop', async () => navigator.mediaDevices.getUserMedia({ audio: { mandatory: { chromeMediaSource: 'desktop' } }, video: { mandatory: { chromeMediaSource: 'desktop', chromeMediaSourceId: id } } }));
  await ctx.close();
};
/** Echo: ferne Seite spielt in dieser Seite (Ausgabe abgeschaltet, nichts hörbar), das Mikrofon ist eine Datei. Gemessen wird nur der Pegel, in dB, ab Sekunde 6 */
exports.echo = async (dir) => {
  const db = (a) => (10 * Math.log10(a.reduce((x, y) => x + y, 0) / Math.max(1, a.length) + 1e-12)).toFixed(1);
  for (const [ec, ns] of [[false, false], [true, false], [true, true]]) {
    const ctx = new AudioContext({ sampleRate: 48000 }), b = await ctx.decodeAudioData(fs.readFileSync(path.join(dir, 'fern.wav')).buffer.slice(0)), src = ctx.createBufferSource(); src.buffer = b; src.connect(ctx.destination);
    const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: ec, noiseSuppression: ns, autoGainControl: false } }), t0 = performance.now(); src.start(); const nur = [], beide = [];
    await lesen(s.getAudioTracks()[0], 22500, (a) => { if (!a) return; const x = new Float32Array(a.numberOfFrames); a.copyTo(x, { planeIndex: 0, format: 'f32-planar' }); const p = x.reduce((m, v) => m + v * v, 0) / x.length, t = (performance.now() - t0) / 1000; if (t > 6 && t < 13.5) nur.push(p); if (t > 14.5 && t < 18.5) beide.push(p); });
    s.getTracks().forEach((t) => t.stop()); await ctx.close(); console.log(`Echo ${ec ? 'aus gerechnet' : 'roh'}${ns ? ', Rauschen gedämpft' : ''}: nur ferne Seite ${db(nur)} dB, wenn beide reden ${db(beide)} dB`);
  }
};
/** Nur die Zeiten des Systemtons, die Töne selbst werden nie gelesen: Läuft der Strom gleich schnell wie die Uhr des PCs? */
exports.zeiten = async (s) => {
  const st = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { restrictOwnAudio: true, echoCancellation: false, noiseSuppression: false, autoGainControl: false } }); st.getVideoTracks().forEach((t) => t.stop());
  const t = st.getAudioTracks()[0], z = []; let n = 0; await lesen(t, s * 1000, (a) => { if (a) { z.push([a.timestamp / 1000, n / a.sampleRate * 1000]); n += a.numberOfFrames; } }); t.stop();
  let fehlt = 0, luecken = 0; const p = z.slice(5).map(([ts, so], i, a) => { if (i && ts - a[i - 1][0] > 11) { fehlt += ts - a[i - 1][0] - 10; luecken++; } return [ts, so + fehlt]; }), m = p.length, mx = p.reduce((a, x) => a + x[0], 0) / m, my = p.reduce((a, x) => a + x[1], 0) / m, vx = p.reduce((a, x) => a + (x[0] - mx) ** 2, 0), k = p.reduce((a, x) => a + (x[0] - mx) * (x[1] - my), 0) / vx, r = p.map(([x, y]) => y - my - k * (x - mx));
  console.log(`Systemton ${s} s: Samples gegen Zeitstempel ${((k - 1) * 1e6).toFixed(1)} ppm, nach 10 min ${((k - 1) * 6e5).toFixed(1)} ms; Streuung bis ${Math.max(...r.map(Math.abs)).toFixed(2)} ms; ${luecken} Lücken, zusammen ${fehlt.toFixed(0)} ms`);
};
/** Opus in Ogg: Länge, Zeiten, abgeschnittene Datei. Nur erzeugte Töne */
exports.ogg = async (dir) => {
  const { Ogg } = require('./ogg.js'), rate = 48000, secs = 60, teile = []; let ogg;
  const e = new AudioEncoder({ error: (x) => console.log(x.message), output: (k, m) => { ogg ??= new Ogg(new Uint8Array(m.decoderConfig.description), (b) => teile.push(b)); const b = new Uint8Array(k.byteLength); k.copyTo(b); ogg.paket(b, Math.round(k.duration * 48 / 1000)); } }); e.configure({ codec: 'opus', sampleRate: rate, numberOfChannels: 1, bitrate: 32000 });
  for (let n = 0; n < secs * 100; n++) { const x = new Float32Array(480).map((_, i) => n % 100 < 10 ? 0.2 * Math.sin(2 * Math.PI * 1000 * (n * 480 + i) / rate) : 0); const a = new AudioData({ format: 'f32-planar', sampleRate: rate, numberOfFrames: 480, numberOfChannels: 1, timestamp: n * 10000, data: x }); e.encode(a); a.close(); }
  await e.flush(); ogg.spuelen(true); const all = Buffer.concat(teile); fs.writeFileSync(path.join(dir, 'ton.ogg'), all);
  for (const [name, b] of [['ganz', all], ['abgeschnitten bei 50 %', all.subarray(0, all.length >> 1)], ['drei Bytes fehlen', all.subarray(0, all.length - 3)]]) { const f = path.join(dir, 'schnitt.ogg'); fs.writeFileSync(f, b); const au = new Audio(), ok = new Promise((r) => { au.onloadedmetadata = () => r('Länge ' + au.duration.toFixed(3)); au.onerror = () => r('nein: ' + au.error.message); }); au.src = require('url').pathToFileURL(f).href + '?' + Math.random(); const l = await ok, d = (await new OfflineAudioContext(1, 48, 48000).decodeAudioData(b.buffer.slice(b.byteOffset, b.byteOffset + b.length))).getChannelData(0), an = []; let on = false; for (let i = 0; i + 48 <= d.length; i += 48) { const p = pegel(d.subarray(i, i + 48), 48000, 1000); if (!on && p > 0.08) { on = true; an.push(i / 48); } else if (on && p < 0.03) on = false; } console.log(`Ogg ${name}: ${(b.length / 1024).toFixed(0)} kB, ${l} s, dekodiert ${(d.length / 48000).toFixed(2)} s, Töne ab ${an.slice(0, 3)} … ${an.at(-1)} ms`); }
};
