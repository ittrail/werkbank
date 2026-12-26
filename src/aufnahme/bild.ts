/** Die Seite im Fenster „Screenshot bearbeiten“: Rechteck, Pfeil, Stift, Text, Nummer und eine Beschreibung. Alles geht auch mit der Tastatur. Das Original bleibt, wie es ist. */
import { getLang, setLang, t, type Key } from '../shared/i18n';
import { clock, keys } from '../renderer/format';
import type { Look, ShotBridge, Shown } from './bild-bruecke';
import { COLORS, dragged, draw, nextNumber, sizes, type Mark, type Point, type Tool } from './marken';

const bridge = (window as unknown as { screenshot: ShotBridge }).screenshot, $ = <E extends HTMLElement>(q: string): E => document.querySelector<E>(q)!;
const pic = $<HTMLCanvasElement>('#bild'), g = pic.getContext('2d', { alpha: false })!, cross = $('#kreuz'), typing = $<HTMLInputElement>('#text'), words = $<HTMLTextAreaElement>('#beschreibung');
let shot: Shown, image: ImageBitmap, marks: Mark[] = [], was = '', stroke = 3, size = 16;
/** Was gerade gezogen wird, und wo das Fadenkreuz der Tastatur steht */
let drag: { tool: 'rect' | 'arrow' | 'pen'; points: Point[]; byKey: boolean } | undefined, at: Point = [0, 0], textAt: Point = [0, 0], late = 0, down = false;

const chosen = (name: string): string => $<HTMLInputElement>(`input[name=${name}]:checked`).value, tool = (): Tool => chosen('tool') as Tool, color = (): string => COLORS[chosen('color') as keyof typeof COLORS];
const state = (): string => JSON.stringify([marks, words.value.trim()]);
const shape = (): Mark | undefined => drag && dragged(drag.tool, drag.points, color(), stroke);

function paint(): void {
  late ||= requestAnimationFrame(() => {
    late = 0; const m = shape();
    g.drawImage(image, 0, 0); draw(g, m ? [...marks, m] : marks);
    $<HTMLButtonElement>('#zurueck').disabled = !marks.length;
    pic.setAttribute('aria-label', t('shot.picture', { w: String(pic.width), h: String(pic.height), marks: t('media.marks', { n: marks.length }) }));
    const [x, y] = place(at); Object.assign(cross.style, { left: `${x}px`, top: `${y}px` });
  });
}
const place = ([x, y]: Point): Point => { const r = pic.getBoundingClientRect(); return [(x + 0.5) * r.width / pic.width, (y + 0.5) * r.height / pic.height]; };
const inside = (v: number, of: number): number => Math.max(0, Math.min(of - 1, Math.floor(v)));
const point = (e: PointerEvent): Point => { const r = pic.getBoundingClientRect(); return [inside((e.clientX - r.left) * pic.width / r.width, pic.width), inside((e.clientY - r.top) * pic.height / r.height, pic.height)]; };
const say = (text: string): void => { $('#ort').textContent = text; };
function add(m: Mark): void { marks.push(m); say(t('media.marks', { n: marks.length })); paint(); }
function undo(): void { drag = undefined; marks.pop(); say(t('media.marks', { n: marks.length })); paint(); }

/* ---- Zeichnen, mit Maus, Stift oder Tastatur */
function begin(p: Point, byKey: boolean): void { const x = tool(); if (x === 'text' || x === 'number') return; drag = { tool: x, points: [p], byKey }; paint(); }
function pull(p: Point): void { if (!drag) return; if (drag.tool === 'pen') drag.points.push(p); else drag.points[1] = p; paint(); }
function end(p: Point): void {
  const x = tool();
  if (x === 'number') add({ type: 'number', x: p[0], y: p[1], n: nextNumber(marks), size, color: color(), width: stroke });
  else if (x === 'text') write(p);
  else if (drag) { const m = shape(); drag = undefined; if (m) add(m); else paint(); }
}
/** Ein Feld dort im Bild, wo der Text hinkommt */
function write(p: Point): void {
  const [x, y] = place(p), r = pic.getBoundingClientRect();
  textAt = p; typing.value = ''; typing.hidden = false;
  Object.assign(typing.style, { left: `${Math.max(0, Math.min(x, r.width - typing.offsetWidth))}px`, top: `${Math.max(0, Math.min(y, r.height - typing.offsetHeight))}px` });
  typing.focus();
}
function written(keep: boolean): void {
  if (typing.hidden) return;
  const text = typing.value.trim(); typing.hidden = true;
  if (keep && text) add({ type: 'text', x: textAt[0], y: textAt[1], text, size, color: color(), width: stroke });
}

pic.addEventListener('pointerdown', (e) => { if (e.button) return; down = true; try { pic.setPointerCapture(e.pointerId); } catch { /* Stift schon wieder weg */ } cross.hidden = true; begin(point(e), false); });
pic.addEventListener('pointermove', (e) => { if (drag && !drag.byKey) pull(point(e)); });
pic.addEventListener('pointerup', (e) => { if (e.button || !down) return; down = false; if (drag && !drag.byKey) pull(point(e)); at = point(e); end(at); });
pic.addEventListener('pointercancel', () => { down = false; drag = undefined; paint(); });
pic.addEventListener('blur', () => { cross.hidden = true; if (drag?.byKey) { drag = undefined; paint(); } });
const ARROWS: Record<string, Point> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
pic.addEventListener('keydown', (e) => {
  const d = ARROWS[e.key], step = e.shiftKey ? 1 : Math.max(2, Math.round(Math.max(pic.width, pic.height) / 80));
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  if (d) { at = [inside(at[0] + d[0] * step, pic.width), inside(at[1] + d[1] * step, pic.height)]; pull(at); say(`${at[0]}, ${at[1]}`); }
  else if (e.key === 'Enter' || e.key === ' ') { if (drag || tool() === 'text' || tool() === 'number') end(at); else { begin(at, true); say(t('shot.begun')); } }
  else if (e.key === 'Escape' && drag) { drag = undefined; say(t('shot.cancelled')); }
  else return;
  e.preventDefault(); if (document.activeElement === pic) cross.hidden = false; paint();
});
typing.addEventListener('keydown', (e) => { if (e.key !== 'Enter' && e.key !== 'Escape') return; e.preventDefault(); e.stopPropagation(); written(e.key === 'Enter'); pic.focus(); });
typing.addEventListener('blur', () => written(true));

/* ---- Speichern und Löschen. Schließen heißt speichern, damit nichts verloren geht */
let busy = false;
async function run(what: () => Promise<string>): Promise<void> {
  if (busy) return;
  busy = true; let wrong: string;
  try { wrong = await what(); } catch (e) { wrong = (e as Error).message; }
  busy = false; $('#fehler').hidden = !wrong; if (wrong) $('#fehler').textContent = t('shot.failed', { why: wrong });
}
const save = (): Promise<void> => run(async () => {
  written(true); drag = undefined;
  if (state() === was) return bridge.save();
  let png: Uint8Array | undefined;
  if (marks.length) { const c = new OffscreenCanvas(pic.width, pic.height), x = c.getContext('2d', { alpha: false })!; x.drawImage(image, 0, 0); draw(x, marks); png = new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer()); }
  return bridge.save({ marks, description: words.value.trim(), png });
});
$('#zurueck').onclick = undo; $('#fertig').onclick = () => void save();
$('#weg').onclick = () => $<HTMLDialogElement>('dialog').showModal();
$('dialog').addEventListener('close', () => { const d = $<HTMLDialogElement>('dialog'); if (d.returnValue === 'ja') void run(bridge.remove); d.returnValue = ''; });
addEventListener('keydown', (e) => {
  if (!(e.ctrlKey || e.metaKey) || e.altKey || $<HTMLDialogElement>('dialog').open) return;
  if (e.key.toLowerCase() === 's' || e.key === 'Enter') { e.preventDefault(); void save(); }
  else if (e.key.toLowerCase() === 'z' && !(e.target as HTMLElement).closest('textarea, input[type=text]')) { e.preventDefault(); if (marks.length) undo(); }
});

/* ---- Aufbau */
/** So groß wie auf dem Bildschirm, nie größer als der Platz */
function fit(): void {
  const s = $('.stage'), k = Math.min(1 / devicePixelRatio, (s.clientWidth - 28) / pic.width, (s.clientHeight - 28) / pic.height);
  Object.assign(pic.style, { width: `${Math.max(1, pic.width * k)}px`, height: `${Math.max(1, pic.height * k)}px` }); if (image) paint();
}
function label(l: Look): void {
  setLang(l.lang, l.region); document.documentElement.lang = getLang(); document.documentElement.dataset.theme = l.dark ? 'nacht' : 'tag';
  const was = document.querySelector<HTMLInputElement>('input[name=color]:checked')?.value ?? 'red';
  $('.farben').replaceChildren($('.farben legend'), ...Object.entries(COLORS).map(([name, value]) => { const x = document.createElement('span'), i = Object.assign(document.createElement('input'), { type: 'radio', name: 'color', value: name, checked: name === was }), dot = document.createElement('i'); x.title = t(`shot.${name}` as Key); i.setAttribute('aria-label', x.title); dot.style.background = value; x.append(i, dot); return x; }));
  for (const e of document.querySelectorAll<HTMLElement>('[data-t]')) e.textContent = t(`shot.${e.dataset.t}` as Key);
  const title = t('shot.title', { time: clock(shot.t) }); document.title = title; $('#titel').textContent = title;
  $('#hilfe').textContent = t('shot.help', { enter: keys('Enter'), undo: keys('ctrl', 'Z').replace(' ', '+'), save: keys('ctrl', 'S').replace(' ', '+') });
  $('#zurueck').title = keys('ctrl', 'Z').replace(' ', '+'); $('#fertig').title = keys('ctrl', 'S').replace(' ', '+'); typing.setAttribute('aria-label', t('shot.textLabel')); typing.placeholder = t('shot.textLabel');
}
async function start(): Promise<void> {
  shot = await bridge.load();
  label(shot); bridge.onLook((l) => { label(l); paint(); }); bridge.onClose(() => void save());
  image = await createImageBitmap(new Blob([shot.png as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
  pic.width = image.width; pic.height = image.height; at = [image.width >> 1, image.height >> 1]; ({ stroke, text: size } = sizes(image.width, image.height));
  marks = shot.marks; words.value = shot.description; was = state();
  new ResizeObserver(fit).observe($('.stage')); fit(); pic.focus({ preventScroll: true }); document.body.dataset.ready = '';
}
void start();
