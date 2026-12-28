/** Lässt das Recorder-Fenster eigene Testkarten aufnehmen. Gestartet von bereiche.mjs */
import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import type { FromRec, Rect } from '../src/aufnahme/botschaft';
import { now } from '../src/aufnahme/video';
import { RecorderWindow } from '../src/main/recorder-fenster';
import { rectOf } from '../src/aufnahme/flaeche';
import { screenOf, screens, WINDOWS } from '../src/main/schirm';
import { cards } from './karte';

const [dir, dist] = process.argv.slice(-2), said: FromRec[] = [], sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
app.setPath('userData', path.join(dir, 'daten')); app.on('window-all-closed', () => {});
const until = async (f: () => unknown, what: string): Promise<void> => { for (let i = 0; !f(); i++) { if (i > 1500) throw new Error('Nicht eingetreten: ' + what); await sleep(20); } };
/** Rechenzeit aller Prozesse und davon die des Recorder-Fensters. Der Rest ist das Testfenster, und wie viel das braucht, schwankt */
const load = (own: number): [number, number] => app.getAppMetrics().reduce(([a, b], m) => [a + m.cpu.cumulativeCPUUsage!, b + (m.pid === own ? m.cpu.cumulativeCPUUsage! : 0)], [0, 0]);

void app.whenReady().then(async () => {
  try {
    const sizes: Rect[] = [[0, 0, 420, 200], [0, 200, 210, 120], [210, 200, 209, 119]], c = await cards(sizes, 10, false, !WINDOWS);
    const rec = new RecorderWindow((m) => said.push(m), (why) => { throw new Error('Recorder-Fenster weg: ' + why); }, dist);
    await until(() => said.some((m) => m.ev === 'video' && m.ready), 'bereit');
    const own = (rec as any).win.webContents.getOSProcessId(), cpu = async (ms: number): Promise<number[]> => { const a = load(own), t = now(); await sleep(ms); return load(own).map((v, i) => (v - a[i]) / (now() - t) * 1e5); };
    let covered = false; const guard = setInterval(() => { if (!c.alone()) covered = true; }, 50);
    if (!c.alone()) throw new Error('Das Testfenster ist verdeckt');
    const from = (i: number) => (WINDOWS ? {} : { screen: screenOf(rects[i]) }), runs = [], [idle] = await cpu(3000);
    // Nur wo die Bilder aus einem Strom kommen: auch der ganze Bildschirm, mit der Karte irgendwo darin, und ein Streifen, der niedriger ist, als ein Video sein darf
    const rects = [...c.rects], all = WINDOWS ? undefined : rectOf(screens()[0]); if (all) rects.push(all, [c.rects[0][0], c.rects[0][1] + 80, 420, 40]);
    // Ohne Vorschau, wie wenn die Seite „Aufnahme“ nicht zu sehen ist, dann mit
    for (const [name, fps, use, watch] of [['still', 10, [0], false], ['zehn', 10, [0], true], ['dreißig', 30, [0], true], ['drei', 30, [0, 1, 2], true], ...(all ? [['ganz', 10, [3], true], ['ganz schnell', 30, [3], true], ['schmal', 10, [4], true]] : [])] as [string, number, number[], boolean][]) {
      const to = path.join(dir, name), t0 = now(), before = said.length, news = () => said.slice(before); fs.mkdirSync(path.join(to, 'videos'), { recursive: true });
      rec.send({ cmd: 'watch', areas: watch ? use.map((i) => ({ uid: i, rect: rects[i], ...from(i) })) : [] });
      rec.send({ cmd: 'start', dir: to, stamp: name, t0, fps, cursor: false, system: false, mic: '', aec: false, noise: false });
      for (const i of use) rec.send({ cmd: 'film', uid: i, id: `video_0${i + 1}`, rect: rects[i], ...from(i) });
      await until(() => news().filter((m) => m.ev === 'started').length === use.length, 'Bereiche nehmen auf');
      const last = await cpu(5000);
      // Der zweite Bereich hört früher auf, die anderen laufen weiter
      if (use.length > 1) { rec.send({ cmd: 'cut', uid: 1 }); await until(() => news().some((m) => m.ev === 'ended'), 'Ein Bereich endet'); await sleep(1000); }
      const asked = now(); rec.send({ cmd: 'stop' }); await until(() => news().some((m) => m.ev === 'stopped'), 'Ende');
      runs.push({ name, fps, watch, dir: to, t0, load: last[0] - idle, own: last[1], stopMs: now() - asked, areas: use.map((i) => ({ id: `video_0${i + 1}`, size: [rects[i][2], rects[i][3]], ...(i === 3 && { card: [c.rects[0][0] - all![0], c.rects[0][1] - all![1], c.rects[0][2], c.rects[0][3]] }), ...(i === 4 && { size: [420, 48], card: [0, 0, 420, 40] }) })), said: news().map((m) => (m.ev === 'preview' ? { ...m, jpg: m.jpg.length } : m)) });
      if (covered) throw new Error('Während der Aufnahme lag ein anderes Fenster über dem Testfenster');
    }
    clearInterval(guard); rec.close(); c.win.destroy();
    fs.writeFileSync(path.join(dir, 'ergebnis.json'), JSON.stringify({ idle, runs })); app.exit(0);
  } catch (e) { console.error(e, JSON.stringify(said.filter((m) => m.ev !== 'preview'))); app.exit(1); }
});
