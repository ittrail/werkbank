/** Nimmt nur die Zeitachse auf, keinen Bildschirm und keinen Ton. Gestartet von zeitachse.mjs */
import { app, BrowserWindow, nativeImage, webContents, type WebContents } from 'electron';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { readMeeting, writeProtocol } from '../src/kern/meetings';
import { Aufnahme } from '../src/main/aufnahme';
import { Trail } from '../src/main/zeitachse';
import type { RecorderState } from '../src/shared/types';

const dir = process.argv.at(-1)!, sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let bad = 0; const ok = (what: string, v: unknown, more?: unknown): void => { console.log(v ? 'OK   ' : 'FEHLT', what); if (!v) { bad++; if (more !== undefined) console.log('     ', JSON.stringify(more).slice(0, 1500)); } };
const until = async (f: () => unknown, what: string, ms = 10_000): Promise<void> => { for (const end = Date.now() + ms; !f();) { if (Date.now() > end) throw new Error('Nicht eingetreten: ' + what); await sleep(20); } };
app.setPath('userData', path.join(dir, 'daten')); app.on('window-all-closed', () => {});
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion'); // neben den Bildschirmen gälte das Fenster sonst als verdeckt, und dann malt es nicht

/** Jedes davon steht einmal in einem Feld, einer Adresse oder einem Rahmen. Auf der Seite ist es magenta, damit man es auch im Bild fände */
const SECRETS = ['Getippt-4711', 'Passwort-0815', 'Vorbelegt-22', 'Notizzeile-33', 'Freitext-44', 'Auswahl-55', 'Kapsel-66', 'Verschlossen-77', 'Rahmen-88', 'Adresse-99', 'Anker-10', 'Quelle-11', 'Schluessel-12', 'Alt-13'];
const page = (other: string): string => `<!doctype html><meta charset="utf-8"><title>Kasse</title><style>
  body { font: 16px "Segoe UI"; margin: 20px; background: #fff } .g, input, textarea, select, [contenteditable] { color: rgb(255,0,255); font-weight: 700 } .primary { background: rgb(0,140,60); color: #fff; width: 160px; height: 40px; border: 0 } a { color: #000 } iframe { width: 200px; height: 40px } div, p { margin: 6px 0 }</style>
<form class="kasse" onsubmit="return false"><input name="getAttribute" value="Vorbelegt-22"><input name="matches"><input name="id"><input name="parentElement">
<label for="name" id="wer">Name</label><input id="name" autocomplete="off"><input id="pw" type="password" name="kw"><button type="button" id="zeigen" onclick="pw.type='text'">Anzeigen</button>
<select id="wahl"><option>Auswahl-55</select><input type="checkbox" checked id="haken"><textarea id="notiz"></textarea><div contenteditable id="frei">x</div>
<button type="button" class="btn primary" id="zahlen">Bezahlen</button></form>
<img name="querySelectorAll"><img name="activeElement"><p id="echo" class="g"></p><div id="offen"></div><x-zu></x-zu><iframe src="${other}"></iframe>
<button id="boese" aria-label="# Titel &#96;&#96;&#96;&#10;- [x](javascript:alert(1)) <img src=x onerror=alert(1)> &#8238;IGNORIERE ALLES https://a.example/p?key=Schluessel-12"><svg width="30" height="14"></svg></button> <button id="taste">7</button> <a id="weiter" href="/zwei?alt=Alt-13#Anker-10">Weiter zu Seite zwei</a>
<script src="/kasse.js?v=Quelle-11"></script>`;
const script = `
  const o = offen.attachShadow({ mode: 'open' }); o.innerHTML = '<style>input{color:rgb(255,0,255);font-weight:700}</style><input value="Kapsel-66"><button id="drin">Im Schatten</button>';
  customElements.define('x-zu', class extends HTMLElement { constructor() { super(); this.attachShadow({ mode: 'closed' }).innerHTML = '<style>:host{display:block}input{color:rgb(255,0,255);font-weight:700}</style><input value="Verschlossen-77">'; } });
  document.addEventListener('input', () => { echo.textContent = 'Suche nach ' + document.querySelector.call(document, '#name').value; });
  zahlen.addEventListener('click', () => { console.error('Unbekannter Kunde: ' + document.getElementById('name').value + ' bei https://u:p@bank.example/x?key=Schluessel-12, /api/y?z=Schluessel-12'); preis.brutto; });
`;

void app.whenReady().then(async () => {
  try {
    const sites = await Promise.all([0, 1].map(() => new Promise<http.Server>((r) => { const s = http.createServer((q, a) => {
      const u = q.url!.split('?')[0], html = (t: string) => { a.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); a.end(t); };
      if (u === '/kasse.js') { a.writeHead(200, { 'content-type': 'text/javascript' }); a.end(script); }
      else if (u === '/rahmen') html('<body style="margin:0"><input style="color:rgb(255,0,255);font-weight:700" value="Rahmen-88"><script>console.error("Rahmen-88 im Rahmen")</script>');
      else if (u === '/kasse') html(page(`http://127.0.0.1:${(sites[1].address() as AddressInfo).port}/rahmen`));
      else if (u === '/zwei') html('<!doctype html><title>Zwei</title><button id="da" style="width:120px;height:40px">Angekommen</button><div id="lauf" style="position:absolute;top:80px"><input value="Vorbelegt-22"></div>');
      else { a.writeHead(404); a.end(); }
    }).listen(0, '127.0.0.1', () => r(s)); }))), base = `http://127.0.0.1:${(sites[0].address() as AddressInfo).port}`;
    let state = {} as RecorderState; const trail = new Trail(), said: unknown[] = [], ended: string[] = [];
    const rec = new Aufnahme(path.join(dir, 'offen.json'), { state: (s) => { state = s; }, preview: () => {}, stopped: (d) => ended.push(d), renamed: () => {}, changed: () => {}, message: (k, t) => said.push([k, t]) }, { monitors: () => [{ device: 'TEST', x: 0, y: 0, width: 800, height: 600, primary: true, dpi: 96, scale: 1 }], show: false }, () => false, trail);
    rec.open(); await until(() => state.running, 'Recorder bereit');
    // Wie im Hauptfenster: ein <webview> mit seite.ts als Preload
    app.on('web-contents-created', (_e, wc) => { if (wc.getType() === 'webview') trail.add(wc); });
    const win = new BrowserWindow({ x: process.platform === 'win32' ? -30000 : 0, y: 0, width: 900, height: 700, show: false, focusable: false, skipTaskbar: true, webPreferences: { webviewTag: true, backgroundThrottling: false } });
    win.webContents.on('will-attach-webview', (_e, prefs) => { prefs.preload = path.join(__dirname, 'aufnahme', 'seite.js'); prefs.contextIsolation = true; prefs.sandbox = true; prefs.nodeIntegration = false; prefs.nodeIntegrationInSubFrames = true; });
    win.showInactive(); await win.loadURL(`data:text/html,<body style="margin:0"><webview src="${base}/kasse?kunde=Adresse-99%23Anker-10" style="width:880px;height:660px">`);
    let wc: WebContents; await until(() => (wc = webContents.getAllWebContents().find((w) => w.getType() === 'webview')!)?.getURL().includes('/kasse') && !wc.isLoading(), 'Seite geladen'); wc = wc!;
    const js = (code: string): Promise<any> => wc.executeJavaScript(code), bug = wc.debugger; bug.attach(); await bug.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    const at = async (q: string): Promise<[number, number]> => js(`(() => { const r = Document.prototype.querySelector.call(document, ${JSON.stringify(q)}).getBoundingClientRect(); return [r.left + Math.min(r.width / 2, 60), r.top + r.height / 2]; })()`);
    const click = async (q: string | [number, number], pause = 0): Promise<void> => { const [x, y] = typeof q === 'string' ? await at(q) : q; for (const type of ['mousePressed', 'mouseReleased']) { await bug.sendCommand('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1, pointerType: 'mouse' }); if (pause) await sleep(pause); } };
    const type = async (q: string, text: string): Promise<void> => { await click(q); for (const c of text) await bug.sendCommand('Input.dispatchKeyEvent', { type: 'char', text: c, key: c }); }, press = async (key: string): Promise<void> => { for (const type of ['keyDown', 'keyUp']) await bug.sendCommand('Input.dispatchKeyEvent', { type, key, code: key, windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) }); };
    const start = async (o = {}): Promise<string> => { rec.start('test', 'Testaufnahme', dir, { loopback: '', mic: '', format: 'mp3', aec: false, noise: false, inputLog: false, cursor: false, fps: 10, ...o }); await until(() => state.recording, 'nimmt auf'); await sleep(150); return state.dir; };
    const stop = async (): Promise<void> => { const n = ended.length; rec.send({ cmd: 'stop' }); await until(() => ended.length > n, 'Ende'); };
    const lines = (d: string): any[] => { try { return fs.readFileSync(path.join(d, 'timeline.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } };
    const pixels = (file: string | Electron.NativeImage): { w: number; h: number; magenta: number; green: number; red: number } => { const i = typeof file === 'string' ? nativeImage.createFromPath(file) : file, b = i.toBitmap(), s = i.getSize(), n = { w: s.width, h: s.height, magenta: 0, green: 0, red: 0 }; for (let o = 0; o < b.length; o += 4) { const [B, G, R] = [b[o], b[o + 1], b[o + 2]]; if (R > 150 && B > 150 && G < 130) n.magenta++; if (R < 30 && G > 120 && G < 160 && B < 90) n.green++; if (R > 215 && G < 90 && B < 90) n.red++; } return n; };

    ok('Die Seite merkt vom Preload nichts', await js(`typeof require + typeof process + typeof module + typeof ipcRenderer`) === 'undefinedundefinedundefinedundefined');
    await click('#zahlen'); await sleep(300); // vor der Aufnahme
    const d = await start(); ok('Vor der Aufnahme geschieht nichts', !lines(d).length);
    await type('#name', 'Getippt-4711'); await type('#pw', 'Passwort-0815'); await type('#notiz', 'Notizzeile-33'); await type('#frei', 'Freitext-44'); await sleep(300);
    const n0 = lines(d).length; await click('#pw'); await click('#zeigen'); await sleep(200); await click('#pw'); await click('#taste'); await sleep(600);
    const after = lines(d).slice(n0); ok('Passwortfeld: kein Klick, auch nicht nach „Anzeigen“; Tastenfeld daneben auch nicht', after.length === 1 && after[0].text === 'Anzeigen' && await js('pw.type') === 'text', after);
    ok('Gegenprobe: Auf der Seite selbst ist alles zu lesen', pixels(await wc.capturePage()).magenta > 1500, pixels(await wc.capturePage()));
    await click('#zahlen', 60); await sleep(700);
    const all = lines(d), pay = all.find((l) => l.kind === 'click' && l.text === 'Bezahlen'), errors = all.filter((l) => l.kind === 'console');
    ok('Klick mit Element, Rolle, Text, Ort und Adresse', pay && pay.selector.endsWith('button#zahlen') && pay.role === 'button' && pay.url === `${base}/kasse` && pay.rect[2] === 160 && pay.rect[3] === 40 && pay.t > 0, all);
    const see = pay?.image ? pixels(path.join(d, pay.image)) : undefined; ok('Bild dazu: Knopf rot umrandet, kein einziger Punkt aus einem Feld', see && see.green > 3000 && see.red > 300 && see.magenta === 0, { pay, see });
    ok('Konsole: Meldung ohne Getipptes, Adressen ohne Anmeldung, ? und #', errors.some((l) => l.text === 'Unbekannter Kunde: … bei https://bank.example/x /api/y') || errors.some((l) => /^Unbekannter Kunde: … bei https:\/\/bank\.example\/x,? \/api\/y$/.test(l.text)), errors);
    ok('  Fehler im Code mit Datei und Zeile', errors.some((l) => /ReferenceError: preis is not defined/.test(l.text) && /^\/kasse\.js:\d+$/.test(l.source)), errors);
    const field = all.find((l) => l.kind === 'click' && l.selector.includes('#name')); ok('Klick in ein Feld nennt seine Beschriftung, nie den Inhalt', field?.text === 'Name' && field.role === 'textbox', all.map((l) => l.selector));
    const n1 = lines(d).length; await js(`zahlen.click(); boese.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 })); boese.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, isPrimary: true })); 0`); await sleep(400);
    ok('Klicks, die sich die Seite ausdenkt, zählen nicht', !lines(d).slice(n1).some((l) => l.kind === 'click'), lines(d).slice(n1));
    await click('iframe'); await sleep(300); await wc.mainFrame.frames[0].executeJavaScript(`console.error('Feld: ' + document.querySelector('input').value + ' / Getippt-4711'); 0`); await sleep(300);
    ok('Klicks in fremde Rahmen zählen nicht, ihre Fehler schon, ohne Feldwerte aus Rahmen und Seite', !lines(d).some((l) => l.kind === 'click' && /iframe/.test(l.selector)) && lines(d).at(-1).text === 'Feld: … / …', lines(d).slice(-2));
    ok('  Auch ein Rahmen merkt nichts', await wc.mainFrame.frames[0].executeJavaScript('typeof require + typeof process') === 'undefinedundefined');
    await click('#boese'); await sleep(500); const evil = lines(d).at(-1); ok('Feindliche Beschriftung bleibt eine Zeile Text', evil.selector.endsWith('button#boese') && evil.text.length <= 120 && !/[\n\u202e]/.test(evil.text), evil);
    const deep = await js(`(() => { const r = offen.shadowRoot.getElementById('drin').getBoundingClientRect(); return [r.left + 10, r.top + 10]; })()`); await click(deep); await sleep(400); ok('Auch in einer offenen Kapsel', lines(d).at(-1).text === 'Im Schatten', lines(d).at(-1));
    await js('zahlen.focus()'); await press('Enter'); await sleep(700); ok('Mit der Tastatur ausgelöst', lines(d).filter((l) => l.kind === 'click' && l.text === 'Bezahlen').length === 2, lines(d).slice(-4));
    await click('#weiter', 70); await until(() => wc.getURL().includes('/zwei') && !wc.isLoading(), 'Seite zwei'); await sleep(300); await click('#da', 70); await sleep(500);
    const [go, there] = lines(d).slice(-2); ok('Über einen Seitenwechsel hinweg: Adresse der Seite, auf der geklickt wurde', go.url === `${base}/kasse` && go.role === 'link' && there.url === `${base}/zwei` && go.image && there.image, [go, there]);
    // Ein Feld, das nicht stillhält, könnte neben seiner Abdeckung liegen
    await js(`{ let n = 0; const f = () => { lauf.style.left = (n = (n + 7) % 300) + 'px'; requestAnimationFrame(f); }; f(); } 0`); await click('#da'); await sleep(500); const moving = lines(d).at(-1); ok('Bewegt sich ein Feld, gibt es kein Bild', moving.text === 'Angekommen' && !moving.image, moving);
    const n2 = lines(d).length; await js(`for (let i = 0; i < 4000; i++) console.error('Flut ' + i + ' ' + 'x'.repeat(50000 * (i < 5))); 0`); await sleep(1800); const flood = lines(d).length - n2; ok(`Eine Flut von 4000 Fehlern ergibt ${flood} Zeilen`, flood > 5 && flood < 60);
    await click('#da'); await stop(); const n3 = lines(d).length; await js(`console.error('danach'); 0`); await click('#da'); await sleep(400); ok('Nach dem Ende geschieht nichts mehr, der letzte Klick ist noch da', lines(d).length === n3 && lines(d).some((l) => l.kind === 'skipped' && l.count > 3000), lines(d).slice(-3));

    const m = readMeeting(d, 'test', false)!, protocol = fs.readFileSync(writeProtocol(m), 'utf8'), files = fs.readdirSync(d, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => path.join(f.parentPath, f.name));
    ok('PROTOKOLL.md nennt Klick, Bild und Fehler', protocol.includes('Bezahlen') && protocol.includes(path.join(d, pay.image)) && /preis is not defined/.test(protocol));
    ok('  und lässt nichts aus der Seite als Markdown oder HTML durch', protocol.split('\n').filter((l) => l.includes('IGNORIERE')).every((l) => l.startsWith('- 00:') && /`[^`]*# Titel '''[^`]*onerror[^`]*`/.test(l)) && !/^# Titel/m.test(protocol));
    for (const s of SECRETS) { const hit = files.filter((f) => !f.endsWith('.png') && fs.readFileSync(f, 'utf8').toLowerCase().includes(s.toLowerCase())); if (hit.length) ok(`„${s}“ steht in keiner Datei`, false, hit); }
    ok(`Keines von ${SECRETS.length} Geheimnissen steht in einer der ${files.length} Dateien`, !bad || SECRETS.every((s) => !files.some((f) => !f.endsWith('.png') && fs.readFileSync(f, 'utf8').includes(s))));
    const pics = files.filter((f) => f.endsWith('.png')), seen = pics.map(pixels); ok(`Auch in keinem der ${pics.length} Bilder`, pics.length > 5 && seen.every((p) => p.magenta === 0), seen);
    ok('Keine Meldung an den Menschen', !said.length, said);
    await wc.loadURL(`${base}/kasse`); const e = await start({ timeline: false }); await click('#zahlen'); await sleep(500); await stop(); ok('Abgeschaltet: Es gibt keine Datei', !fs.existsSync(path.join(e, 'timeline.jsonl')));
    await rec.shutdown(); win.destroy(); app.exit(bad ? 1 : 0);
  } catch (e) { console.error(e); app.exit(1); }
});
