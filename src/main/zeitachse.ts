/** Hört während einer Aufnahme auf den eingebauten Browser: Klicks mit Element und Bild, Fehler in der Konsole. Was davon festgehalten werden darf, steht in aufnahme/ereignis.ts. */
import type { NativeImage, WebContents, WebFrameMain } from 'electron';
import type { Rect } from '../aufnahme/botschaft';
import { cleanClick, cleanMessage, cleanShape, cleanSource, cleanUrl, type Click, type Line, type ToPage } from '../aufnahme/ereignis';
import { trueUrl } from '../shared/tunnel';

/** Ein Bild aus einer Seite. Rechtecke in Punkten der Seite, die size groß ist */
export interface PagePicture { image: NativeImage; size: [number, number]; hide: Rect[]; frame?: Rect }
/** Die laufende Aufnahme */
export interface Sink { t(): number; line(l: Line): void; /** done bekommt den Namen der Datei; '' = es ging nicht */ picture(p: PagePicture, done: (file: string) => void): void }

/** So viel hält eine Aufnahme aus, und so viel eine Seite je Sekunde. Danach wird nur noch gezählt */
const LINES = 5000, PICTURES = 600, BURST = 30, PER_S = 10;
/** Dieselbe Meldung kommt so schnell nicht noch einmal, sonst füllt ein Fehler je Bild die Datei */
const SAME_MS = 5000, ANSWER_MS = 1000, FRAMES = 20;
interface Page { left: number; at: number; busy: boolean; waits: Map<string, (m: any) => void>; downs: Map<number, { t: number; url: string; picture: Promise<Omit<PagePicture, 'frame'> | undefined> }> }

export class Trail {
  private pages = new Map<WebContents, Page>();
  private sink?: Sink;
  /** Was noch auf ein Bild oder eine Antwort wartet: schreibt sich ohne sie */
  private open = new Set<() => void>();
  private lines = 0;
  private pictures = 0;
  private skipped = 0;
  private said = new Map<string, number>();
  private n = 0;

  /** Jede Seite im eingebauten Browser, mit seite.ts als Preload auch in ihren Rahmen */
  add(wc: WebContents): void {
    const p: Page = { left: BURST, at: 0, busy: false, waits: new Map(), downs: new Map() };
    this.pages.set(wc, p); wc.once('destroyed', () => this.pages.delete(wc));
    const wake = (): void => { if (this.sink) this.all(wc, { cmd: 'on' }); };
    wc.on('did-navigate', () => { for (const f of [...p.waits.values()]) f(undefined); }); wc.on('did-frame-navigate', wake); wc.on('dom-ready', wake);
    wc.ipc.on('zeitachse', (e, m) => { if (this.sink && e.senderFrame && m && Number.isSafeInteger(m.n)) this.on(wc, p, e.senderFrame, m); });
    wc.on('console-message', (e) => { if (this.sink && e.level === 'error' && this.allowed(p)) this.error(wc, p, e.message, e.sourceId, e.lineNumber); });
    wake();
  }
  start(sink: Sink): void { this.sink = sink; this.lines = this.pictures = this.skipped = 0; this.said.clear(); for (const wc of this.pages.keys()) this.all(wc, { cmd: 'on' }); }
  stop(): void {
    const s = this.sink;
    if (!s) return;
    for (const f of [...this.open]) f();
    if (this.skipped) s.line({ t: s.t(), kind: 'skipped', count: this.skipped });
    this.sink = undefined;
    for (const [wc, p] of this.pages) { p.downs.clear(); p.waits.clear(); this.all(wc, { cmd: 'off' }); }
  }

  private tell(f: WebFrameMain, m: ToPage): void { try { f.send('zeitachse', m); } catch { /* der Rahmen ist schon weg */ } }
  private frames(wc: WebContents): WebFrameMain[] { return wc.isDestroyed() ? [] : wc.mainFrame.framesInSubtree; }
  private all(wc: WebContents, m: ToPage): void { for (const f of this.frames(wc)) this.tell(f, m); }
  private allowed(p: Page): boolean {
    const now = Date.now(); p.left = Math.min(BURST, p.left + (now - p.at) / 1000 * PER_S); p.at = now;
    if (p.left < 1 || this.lines >= LINES) { this.skipped++; return false; }
    p.left--; return true;
  }
  /** Fragt die Seite oder einen Rahmen etwas; undefined, wenn keine Antwort kommt, etwa weil sie gerade wechselt */
  private ask(f: WebFrameMain, p: Page, m: Exclude<ToPage, { cmd: 'on' | 'off' }>): Promise<any> {
    return new Promise((ok) => { const key = `${m.cmd} ${m.n} ${f.frameTreeNodeId}`, late = setTimeout(() => { p.waits.delete(key); ok(undefined); }, ANSWER_MS); p.waits.set(key, (a) => { clearTimeout(late); p.waits.delete(key); ok(a); }); this.tell(f, m); });
  }

  private on(wc: WebContents, p: Page, from: WebFrameMain, m: any): void {
    if (m.ev === 'again' || m.ev === 'clean') { p.waits.get(`${m.ev} ${m.n} ${from.frameTreeNodeId}`)?.(m); return; }
    if (from.parent) return;
    if (m.ev === 'down') {
      if (p.downs.size > 4) p.downs.delete(p.downs.keys().next().value!);
      p.downs.set(m.n, { t: this.sink!.t(), url: cleanUrl(trueUrl(wc.getURL())), picture: this.capture(wc, p, m) });
    } else if (m.ev === 'click') {
      const d = p.downs.get(m.n); p.downs.delete(m.n);
      if (d && this.allowed(p)) this.click({ t: d.t, kind: 'click', url: d.url, ...cleanClick(m) }, d.picture);
    }
  }
  private click(line: Click, picture: Promise<Omit<PagePicture, 'frame'> | undefined>): void {
    const s = this.sink!, bare = (): void => { this.open.delete(bare); s.line(line); };
    this.lines++; this.open.add(bare);
    void picture.catch(() => undefined).then((x) => {
      if (!this.open.has(bare)) return; // die Aufnahme ging inzwischen zu Ende
      if (!x || this.pictures >= PICTURES) { bare(); return; }
      this.pictures++; this.open.delete(bare); s.picture({ ...x, frame: line.rect }, (file) => s.line(file ? { ...line, image: file } : line));
    });
  }
  /** Die Felder werden vor und nach dem Bild ausgemessen. Hat sich dazwischen etwas verschoben, könnte eines offen liegen: dann kein Bild */
  private async capture(wc: WebContents, p: Page, m: any): Promise<Omit<PagePicture, 'frame'> | undefined> {
    const was = cleanShape(m);
    if (!was || p.busy) return undefined;
    p.busy = true;
    let late: NodeJS.Timeout | undefined;
    // Zeichnet die Seite gerade nicht, etwa weil ihr Fenster ganz verdeckt ist, käme das Bild nie
    try { const image = await Promise.race([wc.capturePage(), new Promise<undefined>((r) => { late = setTimeout(() => r(undefined), ANSWER_MS); })]), is = image && cleanShape(await this.ask(wc.mainFrame, p, { cmd: 'again', n: m.n }) ?? {}); return image && !image.isEmpty() && JSON.stringify(is) === JSON.stringify(was) ? { image, ...was } : undefined; } finally { clearTimeout(late); p.busy = false; }
  }
  private error(wc: WebContents, p: Page, text: string, source: string, line: number): void {
    const s = this.sink!, t = s.t(), url = cleanUrl(trueUrl(wc.getURL()));
    let told = false;
    const write = (text = ''): void => {
      if (told) return;
      told = true; this.open.delete(write);
      const l: Line = { t, kind: 'console', level: 'error', url, text, source: cleanSource(trueUrl(source), line, url) }, key = `${l.url} ${l.text} ${l.source}`, now = Date.now();
      if (now - (this.said.get(key) ?? -SAME_MS) < SAME_MS) return;
      if (this.said.size > 500) this.said.clear();
      this.said.set(key, now); this.lines++; s.line(l);
    };
    this.open.add(write);
    void this.scrubbed(wc, p, text.slice(0, 4000)).then((x) => write(cleanMessage(x)), () => write());
  }
  /** Was in Feldern steht, weiß nur die Seite selbst, und jeder Rahmen für sich. Welcher von ihnen den Fehler schrieb, sagt Electron nicht, darum streichen alle. Antwortet einer nicht, steht der Fehler ohne Text da */
  private async scrubbed(wc: WebContents, p: Page, text: string): Promise<string> {
    const all = this.frames(wc);
    for (const f of all) { const m = all.length <= FRAMES ? await this.ask(f, p, { cmd: 'clean', n: ++this.n, text }) : undefined; if (typeof m?.text !== 'string') return ''; text = m.text; }
    return text;
  }
}
