// Startet die echte App unsichtbar und mit eigenem Datenordner, damit Tests weder Fenster noch Daten des Nutzers berühren.
import { _electron } from 'playwright-core';
import path from 'node:path';

export async function startApp(data, env = {}, exe = process.env.WERKBANK_EXE) {
  const root = path.resolve(import.meta.dirname, '..');
  // WERKBANK_EXE=<Pfad zu Werkbank.exe> prüft das installierte Programm statt des Quellstands; exe = '' nimmt ihn trotzdem
  // Die Attrappe von Chromium statt der Mikrofone und des Systemtons: Ohne sie nimmt der neue Recorder in einer Prüfung gar keinen Ton auf
  const app = await _electron.launch({ executablePath: exe || path.join(root, 'node_modules/electron/dist/electron.exe'), args: ['--use-fake-device-for-media-stream', ...(process.env.WERKBANK_SCHALTER?.split(' ') ?? []), ...(exe && !process.env.WERKBANK_GEBAUT ? [] : [root])], cwd: root, env: { ...process.env, WERKBANK_TEST: '1', WERKBANK_DATA: data, ...env } });
  const log = [];
  app.process().stderr.on('data', (d) => log.push(String(d))); app.process().stdout.on('data', (d) => log.push(String(d)));
  const page = await app.firstWindow();
  page.on('pageerror', (e) => log.push(`SEITE ${e.message}\n`)); 
  // Mit Adresse: „Failed to load resource“ allein sagt nicht, was fehlte
  page.on('console', (m) => { if (m.type() === 'error') log.push(`KONSOLE ${m.text()} ${m.location().url}\n`); });
  page.on('requestfailed', (r) => log.push(`LADEFEHLER ${r.url()} ${r.failure()?.errorText}\n`));
  await page.waitForFunction(() => window.__werkbank?.dock()?.panels.length, null, { timeout: 60_000 });
  return { app, page, log, wb: (f, ...a) => page.evaluate(([f, a]) => window.__werkbank[f](...a), [f, a]), state: (fn, arg) => page.evaluate(`(${fn})(window.__werkbank.state(), ${JSON.stringify(arg ?? null)})`) };
}
