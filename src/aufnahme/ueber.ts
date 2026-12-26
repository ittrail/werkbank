/** Preload der Fenster, die über allem liegen: Auswahl eines Bereichs und der Hinweis „Wichtig“. Die Seite selbst hat kein Skript und keinen Zugriff auf Node. */
import { ipcRenderer } from 'electron';
import type { Rect } from './botschaft';
import { between, toScreen, type Area, type Point } from './flaeche';

/** An die Auswahl: welchen Bildschirm dieses Fenster zeigt. Das Bild davon kommt über den Anschluss, der dabei liegt */
export interface Shown { screen: Area; /** Nur auf dem Bildschirm mit der Maus */ help: string }
export type FromOver = { ev: 'ready' } | { ev: 'drag' | 'end'; from: Point; to: Point } | { ev: 'cancel' } | { ev: 'click' } | { ev: 'size'; w: number; h: number };
const say = (m: FromOver): void => ipcRenderer.send('ueber', m), $ = <E extends HTMLElement>(q: string): E => document.querySelector<E>(q)!;

let s: Area, from: Point | undefined, to: Point, late = 0;
const at = (e: PointerEvent): Point => toScreen(s, devicePixelRatio, [e.clientX, e.clientY]);
/** Dasselbe Rechteck steht in jedem Fenster, jedes zeigt davon seinen Teil */
function draw(box: Rect | null): void {
  $('#dunkel').hidden = !!box; $('#box').hidden = $('#groesse').hidden = !box;
  if (!box) return;
  const [x, y, w, h] = [box[0] - s.x, box[1] - s.y, box[2], box[3]].map((v) => v / devicePixelRatio);
  Object.assign($('#box').style, { left: `${x}px`, top: `${y}px`, width: `${w}px`, height: `${h}px` });
  Object.assign($('#groesse').style, { left: `${x}px`, top: `${y > 28 ? y - 28 : y + h + 4}px` });
  $('#groesse').textContent = `${box[2]} × ${box[3]}`;
}

ipcRenderer.on('auswahl', (e, m: Shown) => {
  s = m.screen;
  document.body.className = 'auswahl';
  $('#dunkel').hidden = false; $('#hilfe').hidden = !m.help; $('#hilfe').textContent = m.help;
  const port = e.ports[0];
  port.onmessage = ({ data }: MessageEvent<Uint8Array<ArrayBuffer>>) => {
    const c = $<HTMLCanvasElement>('canvas'), f = new VideoFrame(data, { format: 'BGRX', codedWidth: s.width, codedHeight: s.height, timestamp: 0 });
    c.width = s.width; c.height = s.height; c.style.width = `${s.width / devicePixelRatio}px`; c.style.height = `${s.height / devicePixelRatio}px`; c.getContext('2d', { alpha: false })!.drawImage(f, 0, 0);
    f.close(); port.close(); c.hidden = false;
    say({ ev: 'ready' });
  };
  addEventListener('pointerdown', (e) => {
    if (e.button) return;
    try { document.documentElement.setPointerCapture(e.pointerId); } catch { /* Stift schon wieder weg */ } // damit das Ziehen auf den nächsten Bildschirm hinüber hier ankommt
    from = to = at(e);
  });
  addEventListener('pointermove', (e) => {
    if (!from) return;
    to = at(e); draw(between(from, to));
    late ||= requestAnimationFrame(() => { late = 0; if (from) say({ ev: 'drag', from, to }); });
  });
  addEventListener('pointerup', (e) => { if (!from || e.button) return; say({ ev: 'end', from, to: at(e) }); from = undefined; });
  addEventListener('pointercancel', () => { from = undefined; draw(null); });
  addEventListener('contextmenu', (e) => { e.preventDefault(); say({ ev: 'cancel' }); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') say({ ev: 'cancel' }); });
});
ipcRenderer.on('zug', (_e, box: Rect | null) => draw(box));

ipcRenderer.on('hinweis', (_e, m: { text: string; quiet: boolean }) => {
  const x = $('#text'); document.body.className = m.quiet ? 'hinweis leise' : 'hinweis';
  x.hidden = false; x.textContent = m.text;
  const r = x.getBoundingClientRect(); say({ ev: 'size', w: Math.ceil(r.width), h: Math.ceil(r.height) });
});
addEventListener('click', () => { if (document.body.classList.contains('hinweis')) say({ ev: 'click' }); });
