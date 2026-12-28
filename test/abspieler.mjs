// Spielt fertige Bildschirmvideos im Chromium der App ab, in einem unsichtbaren Fenster, und liest aus, was zu einer Zeit zu sehen ist.
// Die Testbilder tragen oben eine Zahl als zehn Felder in Schwarz und Weiß, das linke Feld zählt am meisten.
import { _electron } from 'playwright-core';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { electron } from './pruefstand.mjs';

export async function player() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-abspieler-'));
  // webSecurity aus: Bilder aus einer Datei ließen sich sonst zeigen, aber nicht auslesen
  fs.writeFileSync(path.join(dir, 'main.js'), `const { app, BrowserWindow } = require('electron'); app.setPath('userData', ${JSON.stringify(path.join(dir, 'daten'))}); app.whenReady().then(() => { const w = new BrowserWindow({ show: false, webPreferences: { webSecurity: false, backgroundThrottling: false } }); w.loadFile('seite.html'); });`);
  fs.writeFileSync(path.join(dir, 'seite.html'), '<!doctype html><meta charset="utf-8"><video muted></video>');
  const app = await _electron.launch({ executablePath: electron, args: [path.join(dir, 'main.js')], cwd: dir }), page = await app.firstWindow();
  return {
    /** Je Zeit (s): die Zahl im Bild und die Farben unter points (Anteile von Breite und Höhe). fill = Anteil des Bildes, den der Inhalt füllt, box = der Ausschnitt in Punkten, wenn die Testkarte nur einen Teil des Bildes einnimmt */
    read: (file, times, { points = [], fill = [1, 1], box } = {}) => page.evaluate(async ({ url, times, points, fill, box }) => {
      const v = document.querySelector('video'), c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
      const wait = (name) => new Promise((ok, no) => { v.addEventListener(name, ok, { once: true }); v.addEventListener('error', () => no(new Error(`Chromium: ${v.error?.message}`)), { once: true }); });
      v.src = url; await wait('loadeddata');
      const w = v.videoWidth, h = v.videoHeight; c.width = w; c.height = h;
      const [bx, by, bw, bh] = box ?? [0, 0, w * fill[0], h * fill[1]], at = (x, y) => [...g.getImageData(Math.floor(bx + x * bw), Math.floor(by + y * bh), 1, 1).data].slice(0, 3), frames = [];
      for (const t of times) {
        const done = wait('seeked'); v.currentTime = t; await done; g.drawImage(v, 0, 0);
        frames.push({ n: Array.from({ length: 10 }, (_, i) => (at((i + 0.5) / 10, 0.25)[0] > 127 ? 1 : 0)).reduce((a, b) => a * 2 + b, 0), colors: points.map(([x, y]) => at(x, y)) });
      }
      return { w, h, duration: v.duration, frames };
    }, { url: pathToFileURL(file).href + '?' + Math.random(), times, points, fill, box }),
    /** Eine Tonspur: Länge (s) und wann ein Ton mit 1 kHz beginnt (ms) */
    listen: (file) => page.evaluate(async (url) => {
      const a = new Audio(), known = new Promise((ok, no) => { a.onloadedmetadata = () => ok(a.duration); a.onerror = () => no(new Error(`Chromium: ${a.error?.message}`)); }); a.src = url;
      const duration = await known, d = (await new OfflineAudioContext(1, 48, 48000).decodeAudioData(await (await fetch(url)).arrayBuffer())).getChannelData(0), tones = []; let on = false;
      for (let i = 0; i + 48 <= d.length; i += 48) { let p = 0; for (let k = i; k < i + 48; k++) p += d[k] ** 2; p = Math.sqrt(p / 48); if (!on && p > 0.07) { on = true; tones.push(i / 48); } else if (on && p < 0.02) on = false; }
      return { duration, tones };
    }, pathToFileURL(file).href + '?' + Math.random()),
    async close() { await app.close(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 }); },
  };
}
