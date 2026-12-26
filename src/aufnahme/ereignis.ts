/**
 * Zeitachse einer Aufnahme (timeline.jsonl): was aus Webseiten hineindarf. Was eine Seite meldet, gilt als feindlich. Es wird hier gekürzt, geprüft und ist danach nur noch Text: nie HTML, nie ein Pfad.
 * Nie dabei: getippter Text, Feldwerte, Passwortfelder, der Teil einer Adresse nach ? und #. Text und Bilder säubert davon schon die Seite selbst (seite.ts), damit kein Feldwert ihren Prozess verlässt.
 */
import type { Rect } from './botschaft';

export interface Click { t: number; kind: 'click'; url: string; selector: string; role: string; text: string; rect?: Rect; image?: string }
export interface ConsoleError { t: number; kind: 'console'; level: 'error'; url: string; text: string; source: string }
export type Line = Click | ConsoleError | { t: number; kind: 'important'; end: number } | { t: number; kind: 'screenshot'; file: string } | { t: number; kind: 'skipped'; count: number };

/** Hauptprozess an die Seite. again: dieselben Felder noch einmal ausmessen, clean: aus diesem Text alles streichen, was in Feldern steht oder stand */
export type ToPage = { cmd: 'on' } | { cmd: 'off' } | { cmd: 'again'; n: number } | { cmd: 'clean'; n: number; text: string };
/** Alles, was im Bild verdeckt sein muss, in Punkten der Seite. null = lässt sich nicht sicher sagen, dann gibt es kein Bild */
export interface Shape { size: [w: number, h: number]; hide: Rect[] | null }
/** Und zurück. Im Hauptprozess ist davon nur n geprüft, alles andere läuft durch die Funktionen unten */
export type FromPage = ({ ev: 'down' | 'again'; n: number } & Shape) | { ev: 'click'; n: number; selector: string; role: string; text: string; rect: Rect } | { ev: 'clean'; n: number; text: string };

export const ROLES = new Set('button link checkbox radio switch tab menuitem menuitemcheckbox menuitemradio option combobox listbox textbox searchbox slider spinbutton treeitem row gridcell cell img heading'.split(' '));
export const PICTURE = /^timeline\/\d{4,6}\.png$/;
/** Mehr Felder misst niemand aus */
export const MOST = 500;
const cap = (s: string, max: number): string => (s.length > max ? s.slice(0, max - 1).trimEnd() + '…' : s);

/** Ohne Anmeldung, ? und #. Von data:, blob: und Ähnlichem bleibt nur der Name, denn dort ist die Adresse selbst der Inhalt */
export function cleanUrl(u: unknown): string {
  if (typeof u !== 'string') return '';
  try { const x = new URL(u.slice(0, 8000)); return cap(/^(https?|wb):$/.test(x.protocol) ? `${x.protocol}//${x.host}${x.pathname}` : x.protocol === 'file:' ? `file://${x.pathname}` : x.protocol, 500); } catch { return ''; }
}
/** Eine Zeile ohne Steuer- und Richtungszeichen */
export const cleanText = (v: unknown, max: number): string => (typeof v === 'string' ? cap(v.slice(0, max * 4).replace(/[\p{C}\s]+/gu, ' ').trim(), max) : '');
/** Auch in einer Meldung stehen Adressen, und lange Zeichenfolgen sind meist Schlüssel */
export const cleanMessage = (v: unknown, max = 500): string => (typeof v !== 'string' ? '' : cleanText(v.slice(0, 4000)
  .replace(/\b(?:data|blob|javascript):[^\s"'`<>)]+/gi, (u) => u.slice(0, u.indexOf(':') + 1))
  .replace(/\b[a-z][a-z\d+.-]*:\/\/[^\s"'`<>)]+/gi, (u) => cleanUrl(u))
  .replace(/(\/[\w.~%/@-]*)[?#][^\s"'`<>)]*/g, '$1').replace(/[\w+/=-]{60,}/g, '…'), max));
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) < 1e5;
export const cleanRect = (r: unknown): Rect | undefined => (Array.isArray(r) && r.length === 4 && r.every(num) && r[2] >= 0 && r[3] >= 0 ? r.map(Math.round) as Rect : undefined);
/** Undefined, wenn auch nur ein Feld nicht stimmt: lieber kein Bild als eines, auf dem etwas offen liegt */
export function cleanShape(m: { size?: unknown; hide?: unknown }): { size: [number, number]; hide: Rect[] } | undefined {
  const { size, hide } = m, rects = Array.isArray(hide) && hide.length <= MOST ? hide.map(cleanRect) : [undefined];
  return Array.isArray(size) && size.length === 2 && size.every((v) => num(v) && v >= 1) && rects.every((r) => r) ? { size: size as [number, number], hide: rects as Rect[] } : undefined;
}
export function cleanClick(m: { selector?: unknown; role?: unknown; text?: unknown; rect?: unknown }): Pick<Click, 'selector' | 'role' | 'text' | 'rect'> {
  const selector = cleanText(m.selector, 200), rect = cleanRect(m.rect);
  return { selector: /^[\w\-.#:()> ]*$/.test(selector) ? selector : '', role: typeof m.role === 'string' && ROLES.has(m.role) ? m.role : '', text: cleanMessage(m.text, 120), ...(rect ? { rect } : {}) };
}
/** „/src/kasse.ts:41“, bei fremder Herkunft mit ihr davor */
export function cleanSource(source: unknown, line: unknown, page: string): string {
  const u = cleanUrl(source), from = /^https?:\/\/[^/]+/.exec(page)?.[0];
  return u && (from && u.startsWith(from + '/') ? u.slice(from.length) : u) + (num(line) && line > 0 ? `:${Math.round(line)}` : '');
}

/** Klicks und Konsolenfehler aus einer timeline.jsonl. Die Datei kann von einem anderen PC sein, darum läuft alles noch einmal durch dieselbe Prüfung */
export function readTimeline(text: string): (Click | ConsoleError)[] {
  const out: (Click | ConsoleError)[] = [];
  for (const row of text.split('\n')) {
    let m: any; try { m = JSON.parse(row); } catch { continue; } // nach einem Absturz kann die letzte Zeile halb sein
    if (!m || typeof m.t !== 'number' || !(m.t >= 0 && m.t < 1e6)) continue;
    if (m.kind === 'click') out.push({ t: m.t, kind: 'click', url: cleanUrl(m.url), ...cleanClick(m), ...(typeof m.image === 'string' && PICTURE.test(m.image) ? { image: m.image } : {}) });
    else if (m.kind === 'console') out.push({ t: m.t, kind: 'console', level: 'error', url: cleanUrl(m.url), text: cleanMessage(m.text), source: cleanText(m.source, 300) });
  }
  return out.sort((a, b) => a.t - b.t);
}
