/** Hält die Terminals außerhalb von React am Leben, damit Tab-Wechsel und Teilen nichts neu aufbauen. */
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { WebglAddon } from '@xterm/addon-webgl';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Unicode11Addon } from '@xterm/addon-unicode11';
import { SearchAddon } from '@xterm/addon-search';
import { t as text } from '../shared/i18n';
import { api, showMenu, state } from './store';
import { openUrl } from './dock-api';
import { quote } from './format';
import { WINDOWS_11 } from '../shared/env';
import { peerKey, peerOf } from '../shared/peer';
import { mend, wire } from './xterm';
import { isMac, isWindows } from './system';

export interface LiveTerm {
  ptyId: string; projectId: string; term: Terminal; fit: FitAddon; find: SearchAddon; el: HTMLDivElement;
  /** Schreibt hinein; left wie bei Api.onTermData */
  put: (data: string, left?: number) => void;
  opened: boolean; hasContent: boolean; /** away: Der andere PC zeigt es nicht mehr, siehe TermExit */ exited?: { code: number; early: boolean; away?: true }; webgl?: WebglAddon; onChange: Set<() => void>;
  /** Name dessen, der gerade die Größe bestimmt, wenn es nicht dieses Fenster ist */
  sizedBy: string;
  /** Zuletzt gemeldete eigene Wunschgröße, solange jemand anderes bestimmt. Jeder Wunsch bekommt eine Antwort, also nie denselben zweimal. */
  wish: string;
}
const terms = new Map<string, LiveTerm>();
/** Bisheriger Inhalt ist unterwegs, so oft wie bestellt; was bis dahin einzeln ankommt, steht schon darin */
const waiting = new Map<string, number>();
/** Beim Laden der Oberfläche schon offene Terminals */
const running = new Set<string>();
/** Läuft das Terminal hinter diesem Tab noch? Bei anderen PCs zeigt sich das erst, wenn die Verbindung steht. */
export const stillThere = (ptyId: string): boolean => running.has(ptyId) || terms.has(ptyId) || !!peerOf(ptyId);

export const TERM_THEME = {
  background: '#141B17', foreground: '#DCE3DA', cursor: '#FFD02B', cursorAccent: '#141B17', selectionBackground: '#3E5A4C',
  black: '#1E2722', red: '#F08070', green: '#8CCB9B', yellow: '#E9C46A', blue: '#7FB2E5', magenta: '#C9A0DC', cyan: '#7CCBC4', white: '#DCE3DA',
  brightBlack: '#7E8C83', brightRed: '#FF9F90', brightGreen: '#A9E0B5', brightYellow: '#FFDE8A', brightBlue: '#A5CCF3', brightMagenta: '#DEBDEB', brightCyan: '#A0E2DC', brightWhite: '#FFFFFF',
};

/**
 * Hinter welcher Windows-Version das Terminal läuft, {} = hinter keiner. ConPTY schickt den Schirm nach einer neuen Größe selbst noch einmal, unter Linux und macOS ordnet ihn xterm allein.
 * Vor Build 21376 bricht xterm auch den Verlauf nicht um, sonst stünde unter Windows 10 alles doppelt da. Gegenstellen nennen nur ihr System; fehlt es, gilt Windows wie in 1.1.
 */
function windowsPty(ptyId: string): { backend?: 'conpty'; buildNumber?: number } {
  const key = peerOf(ptyId), far = key && (state.remote.peers.find((p) => peerKey(p.id) === key)?.system ?? 'win32');
  const buildNumber = !key ? api.windowsBuild() : far === 'win32' ? WINDOWS_11 : 0;
  return buildNumber ? { backend: 'conpty', buildNumber } : {};
}
/** Außerhalb von Windows die mitgebrachte Schrift aus styles.css */
const fontFamily = (): string => (isWindows() ? '"Cascadia Mono", "Cascadia Code", Consolas, "Segoe UI Symbol", monospace' : getComputedStyle(document.documentElement).getPropertyValue('--mono').trim());
export function getTerm(ptyId: string, projectId: string): LiveTerm {
  const have = terms.get(ptyId);
  if (have) { have.projectId = projectId || have.projectId; return have; }
  const term = new Terminal({
    allowProposedApi: true, fontFamily: fontFamily(), fontSize: state.settings.fontSize, lineHeight: 1.15, scrollback: 12000,
    cursorBlink: true, theme: TERM_THEME, minimumContrastRatio: 4.5, windowsPty: windowsPty(ptyId),
    // Mit der Wahltaste schreibt man am Mac @ [ ] { } | \ ~, sie ist also nicht Meta. Wertet ein Programm die Maus selbst aus, lässt sich mit ihr trotzdem markieren, wie anderswo mit Umschalt
    macOptionIsMeta: false, macOptionClickForcesSelection: true,
    linkHandler: { activate: (_e, uri) => openUrl(t.projectId, uri) },
  });
  const el = document.createElement('div');
  el.className = 'xterm-host';
  const t: LiveTerm = { ptyId, projectId, term, fit: new FitAddon(), find: new SearchAddon(), el, put: wire(term, (d) => api.write(ptyId, d)), opened: false, hasContent: false, onChange: new Set(), sizedBy: '', wish: '' };
  terms.set(ptyId, t);
  term.loadAddon(t.fit); term.loadAddon(t.find); term.loadAddon(new Unicode11Addon());
  term.unicode.activeVersion = '11';
  term.loadAddon(new WebLinksAddon((_e, uri) => openUrl(t.projectId, uri)));
  mend(term);
  term.onResize(({ cols, rows }) => { if (!t.sizedBy) api.resize(ptyId, cols, rows); });
  // Wer hineinklickt, übernimmt die Größe
  el.addEventListener('mousedown', () => { if (t.sizedBy) api.write(ptyId, ''); }, true);
  term.attachCustomKeyEventHandler((e) => keys(t, e));
  // Am Mac meldet sich jedes Einfügen als paste, ob mit ⌘V oder aus der Menüleiste, und nur hier wird eingefügt. xterm käme sonst danach auch noch dran und kennt keine Bilder. Wer nur zusieht, legt auch kein Bild in die Assets
  if (isMac()) el.addEventListener('paste', (e) => { e.preventDefault(); e.stopPropagation(); if (!term.options.disableStdin) void paste(t); }, true);
  el.addEventListener('contextmenu', (e) => { e.preventDefault(); if (isMac()) menu(t, e); else if (term.hasSelection()) { api.copy(term.getSelection()); term.clearSelection(); } else void paste(t); });
  waiting.set(ptyId, (waiting.get(ptyId) ?? 0) + 1); api.showTerm(ptyId);
  return t;
}

/** Am Mac erwartet beim Rechtsklick niemand, dass sofort eingefügt wird, und auch Strg-Klick ist dort einer */
function menu(t: LiveTerm, e: MouseEvent): void {
  const copy = t.term.hasSelection(), write = !t.term.options.disableStdin;
  if (copy || write) showMenu(e, [copy && { label: text('session.copy'), run: () => api.copy(t.term.getSelection()) }, write && { label: text('session.paste'), run: () => void paste(t) }]);
}

/**
 * Wie im Windows Terminal: Strg+C kopiert bei Auswahl, Strg+V fügt ein. Bilder landen als Datei in den Assets.
 * Am Mac kopiert ⌘C und lässt die Auswahl stehen, ⌘V löst paste aus (siehe oben), und Strg gehört ganz dem Programm im Terminal.
 */
function keys(t: LiveTerm, e: KeyboardEvent): boolean {
  if (e.type !== 'keydown') return true;
  const k = e.key.toLowerCase();
  if (isMac()) { if (e.metaKey && !e.ctrlKey && !e.altKey && k === 'c' && t.term.hasSelection()) { api.copy(t.term.getSelection()); e.preventDefault(); return false; } }
  else {
    if (e.ctrlKey && !e.altKey && k === 'c' && (e.shiftKey || t.term.hasSelection())) { api.copy(t.term.getSelection()); t.term.clearSelection(); e.preventDefault(); return false; }
    if (e.ctrlKey && !e.altKey && k === 'v') { e.preventDefault(); void paste(t); return false; }
  }
  if (e.key === 'Enter' && e.shiftKey && !e.ctrlKey && !e.altKey) { e.preventDefault(); api.write(t.ptyId, '\x1b\r'); return false; }
  return true;
}

async function paste(t: LiveTerm): Promise<void> {
  const text = await api.clipboardText();
  if (text) { t.term.paste(text); return; }
  const file = await api.pasteImage(t.projectId);
  if (file) t.term.paste(quote(file) + ' ');
}
/** Fügt Text in das Eingabefeld ein, ohne ihn abzuschicken. */
export function insertText(ptyId: string, raw: string): void {
  // Steuerzeichen könnten das Einfügen beenden und den Rest abschicken; Namen und Pfade können von einem anderen PC stammen
  const text = raw.replace(/\r\n?/g, '\n').replace(/[\x00-\x08\x0b-\x1f\x7f-\x9f]/g, '');
  const t = terms.get(ptyId);
  // Ein Terminal, das noch nie zu sehen war, hat kein Eingabefeld, und xterm wirft dann
  if (t?.opened) { t.term.paste(text); t.term.focus(); } else api.write(ptyId, `\x1b[200~${text}\x1b[201~`);
}

function feed(t: LiveTerm, data: string, left?: number): void {
  t.put(data, left);
  if (!t.hasContent) {
    const visible = data.replace(/\x1b\][^\x07\x1b]*(\x07|\x1b\\)/g, '').replace(/\x1b\[[0-9;?<>=]*[ -/]*[@-~]/g, '').replace(/[\s\x00-\x1f]/g, '');
    if (visible.length > 24) { t.hasContent = true; changed(t); }
  }
}
const changed = (t: LiveTerm) => { for (const f of t.onChange) f(); };

export function mount(t: LiveTerm, host: HTMLElement): () => void {
  host.appendChild(t.el);
  if (!t.opened) { t.opened = true; t.term.open(t.el); }
  try {
    const gl = new WebglAddon();
    gl.onContextLoss(() => { gl.dispose(); t.webgl = undefined; });
    t.term.loadAddon(gl); t.webgl = gl;
  } catch { /* ohne WebGL zeichnet xterm über das DOM */ }
  let timer: ReturnType<typeof setTimeout> | undefined;
  const refit = () => { clearTimeout(timer); timer = setTimeout(() => { if (host.clientWidth > 60 && host.clientHeight > 40) fit(t); }, 50); };
  if (host.clientWidth > 60) fit(t);
  const ro = new ResizeObserver(refit);
  ro.observe(host);
  return () => { ro.disconnect(); clearTimeout(timer); t.webgl?.dispose(); t.webgl = undefined; t.el.remove(); };
}

/** Eigene Größe: einpassen. Bestimmt sie jemand anderes, nur den eigenen Wunsch melden und das Bild verkleinern, bis es hineinpasst. */
function fit(t: LiveTerm): void {
  const box = t.el.style;
  if (!t.sizedBy) { box.transform = box.width = box.height = t.wish = ''; t.fit.fit(); return; }
  box.width = box.height = ''; // zum Messen des eigenen Wunschs so groß wie der Bereich
  const want = t.fit.proposeDimensions(), host = t.el.parentElement, screen = t.el.querySelector<HTMLElement>('.xterm-screen');
  if (want?.cols && want.rows && t.wish !== `${want.cols}x${want.rows}`) { t.wish = `${want.cols}x${want.rows}`; api.resize(t.ptyId, want.cols, want.rows); }
  if (!host || !screen) return;
  // Danach so groß wie das fremde Bild, sonst steht der Rollbalken mittendrin
  const w = screen.offsetWidth + 16, h = screen.offsetHeight, k = Math.min(1, host.clientWidth / w, host.clientHeight / h);
  box.width = `${w}px`; box.height = `${h}px`; box.transform = k < 1 ? `scale(${k})` : '';
}
export function drop(ptyId: string): void { const t = terms.get(ptyId); if (t) { t.term.dispose(); terms.delete(ptyId); } }
export function setFontSize(n: number): void { for (const t of terms.values()) if (t.term.options.fontSize !== n) { t.term.options.fontSize = n; if (t.el.isConnected) fit(t); } }
export const termOf = (ptyId: string): LiveTerm | undefined => terms.get(ptyId);

export async function startTerminals(): Promise<void> {
  // xterm misst seine Schrift einmal beim Öffnen. Die mitgebrachte muss bis dahin geladen sein, sonst stimmen Spalten und Zeichen nicht
  if (!isWindows()) await Promise.allSettled(['400', '700'].map((w) => document.fonts.load(`${w} 14px "Werkbank Mono"`)));
  /** Wieder freigegeben: Es war nie zu Ende */
  const back = (t: LiveTerm | undefined): void => { if (t?.exited?.away) { t.exited = undefined; changed(t); } };
  api.onTermInfo((x) => { if (!x.exited) back(terms.get(x.id)); });
  api.onTermData((id, d, left, whole) => {
    const t = terms.get(id), due = (waiting.get(id) ?? 0) - (whole ? 1 : 0);
    if (due > 0) { waiting.set(id, due); return; }
    waiting.delete(id); if (!t) return;
    if (!whole) back(t);
    if (d) feed(t, d, left);
  });
  api.onTermExit((e) => { running.delete(e.ptyId); const t = terms.get(e.ptyId); if (t) { t.exited = { code: e.code, early: e.early, away: e.away }; t.term.options.cursorBlink = false; changed(t); } });
  api.onTermSize((e) => {
    const t = terms.get(e.ptyId);
    if (!t || (e.mine && !t.sizedBy && t.opened)) return; // was noch nie zu sehen war, hat keine eigene Größe und braucht die, für die sein Verlauf gezeichnet ist
    // Auch die eigene gilt sofort: Was ab hier kommt, ist schon für sie gezeichnet, und im Hintergrund lässt das nächste Bild auf sich warten. Noch unter fremdem Namen, sonst meldete onResize sie zurück
    if (!e.mine) t.sizedBy = e.by || '?';
    if (t.term.cols !== e.cols || t.term.rows !== e.rows) t.term.resize(e.cols, e.rows);
    if (e.mine) t.sizedBy = '';
    if (t.el.isConnected) requestAnimationFrame(() => fit(t));
    changed(t);
  });
  for (const i of await api.terms()) if (!i.exited) running.add(i.id);
}

/** Breite und Höhe eines Zeichens je Schriftgrad. Cascadia Mono ist bekannt, anderswo entscheidet das System, welche Schrift es wird */
function cell(): [number, number] {
  const g = isWindows() ? null : document.createElement('canvas').getContext('2d');
  if (!g) return [0.586, 1.36];
  g.font = `100px ${fontFamily()}`;
  const m = g.measureText('W');
  return [m.width / 100, ((m.fontBoundingBoxAscent + m.fontBoundingBoxDescent) / 100) * 1.15];
}
/** Schätzt Spalten und Zeilen, bevor das Terminal existiert, damit Claude gleich in der richtigen Breite startet. */
export function guessSize(el: HTMLElement | null): { cols: number; rows: number } {
  const f = state.settings.fontSize, w = (el?.clientWidth ?? 1100) - 26, h = (el?.clientHeight ?? 700) - 50, [wide, high] = cell();
  return { cols: Math.max(40, Math.floor(w / (f * wide))), rows: Math.max(12, Math.floor(h / (f * high))) };
}
