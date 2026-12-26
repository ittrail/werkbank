/**
 * Preload jeder Seite im eingebauten Browser und jedes Rahmens darin, in der abgeschotteten Welt: Sie sieht die Seite, die Seite sieht sie nicht. Schläft, bis der Hauptprozess während einer Aufnahme „on“ sagt.
 * Meldet Klicks mit dem angeklickten Element, aus Rahmen nicht. Was in Feldern steht oder stand, bleibt hier: Es wird aus Texten gestrichen und im Bild verdeckt. Im Zweifel meldet sie nichts.
 */
import { ipcRenderer } from 'electron';
import type { Rect } from './botschaft';
import { MOST, ROLES, type FromPage, type Shape, type ToPage } from './ereignis';

const say = (m: FromPage): void => ipcRenderer.send('zeitachse', m);
/** Aus dem Vorbild geholt: In einem Formular verdeckt <input name="getAttribute"> sonst die gleichnamige Funktion, und im Dokument ein <img name="…"> */
const own = <T>(proto: object, name: string): ((of: Node, ...a: unknown[]) => T) => { const d = Object.getOwnPropertyDescriptor(proto, name)!, f = d.get ?? d.value; return (of, ...a) => f.apply(of, a); };
const E = Element.prototype, attr = own<string | null>(E, 'getAttribute'), tag = own<string>(E, 'localName'), is = own<boolean>(E, 'matches'), box = own<DOMRect>(E, 'getBoundingClientRect'), shadow = own<ShadowRoot | null>(E, 'shadowRoot'), shown = own<boolean>(E, 'checkVisibility'), kids = own<number>(E, 'childElementCount');
const parent = own<Element | null>(Node.prototype, 'parentElement'), rootOf = own<Node>(Node.prototype, 'getRootNode'), content = own<string | null>(Node.prototype, 'textContent'), before = own<Element | null>(E, 'previousElementSibling');
const walk = own<TreeWalker>(Document.prototype, 'createTreeWalker'), focus = own<Element | null>(Document.prototype, 'activeElement'), designed = own<string>(Document.prototype, 'designMode');
const find = (from: Document | ShadowRoot | Element, q: string): Element[] => [...own<NodeListOf<Element>>(from instanceof Document ? Document.prototype : from instanceof ShadowRoot ? DocumentFragment.prototype : E, 'querySelectorAll')(from, q)];
const up = (e: Element): Element | null => { const p = parent(e), r = p ? null : rootOf(e); return p ?? (r instanceof ShadowRoot ? r.host : null); };
const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();

/** Alles, dessen Inhalt ein Mensch eingibt oder wählt */
const FIELD = 'input:not([type=button i],[type=submit i],[type=reset i],[type=image i],[type=hidden i]),textarea,select,[contenteditable]:not([contenteditable=false i]),[role=textbox i],[role=searchbox i],[role=combobox i],[role=spinbutton i],[role=slider i],[role=checkbox i],[role=radio i],[role=switch i],.monaco-editor,.CodeMirror,.cm-editor,.ace_editor,.xterm';
/** Dort hinein sieht sie nicht, auch dort können Felder sein */
const FOREIGN = 'iframe,frame,embed,object,fencedframe';
const TYPED = 'input:not([type=button i],[type=submit i],[type=reset i],[type=image i],[type=hidden i],[type=checkbox i],[type=radio i],[type=range i],[type=color i],[type=file i]),textarea';
const EDITED = '[contenteditable]:not([contenteditable=false i])';
const ACTIVE = `a,area,button,summary,label,option,[onclick],${[...ROLES].map((r) => `[role=${r} i]`).join()},input,${FIELD}`;
const climb = (e: Element | null, q: string): Element | undefined => { for (let x = e; x; x = up(x)) if (is(x, q)) return x; return undefined; };
/** Alle Wurzeln: die Seite und jede offene Kapsel darin */
function roots(): (Document | ShadowRoot)[] {
  const out: (Document | ShadowRoot)[] = [document];
  for (const r of out) for (const e of find(r, '*')) { const s = shadow(e); if (s) out.push(s); }
  return out;
}

/* ---- Was in Feldern steht oder stand, solange aufgenommen wird */
const last = new Map<Element, string>(), past = new Set<string>(), secret = new WeakSet<Element>();
/** Tippt jemand, ohne dass ein Feld zu sehen ist, malt die Seite den Text selbst, etwa auf ein Canvas */
let blind = false;
const valueOf = (e: Element): string => (e instanceof HTMLInputElement ? own<string>(HTMLInputElement.prototype, 'value')(e) : e instanceof HTMLTextAreaElement ? own<string>(HTMLTextAreaElement.prototype, 'value')(e) : content(e) ?? '');
function remember(e: Element): void {
  const now = valueOf(e), old = last.get(e);
  if (old && !now.startsWith(old)) { past.add(old); if (past.size > 400) past.delete(past.values().next().value!); }
  if (now) last.set(e, now); else last.delete(e);
}
function look(all = roots()): void {
  for (const e of last.keys()) if (!own<boolean>(Node.prototype, 'isConnected')(e)) { past.add(last.get(e)!); last.delete(e); }
  for (const r of all) { for (const e of find(r, 'input[type=password i]')) secret.add(e); for (const e of find(r, `${TYPED},${EDITED}`)) remember(e); } // einmal Passwortfeld, immer Passwortfeld, auch wenn „Anzeigen“ es umwandelt
}
const known = (): string[] => [...new Set([...last.values(), ...past].flatMap((v) => v.split('\n')).map((v) => norm(v.slice(0, 1000))).filter(Boolean))].sort((a, b) => b.length - a.length);
function scrub(text: string, words = known()): string {
  let s = norm(text);
  for (const w of words) { const x = w.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&'); s = s.replace(new RegExp(w.length < 3 ? `(?<![\\p{L}\\p{N}])${x}(?![\\p{L}\\p{N}])` : x, 'giu'), '…'); }
  return s;
}
const isSecret = (e: Element): boolean => secret.has(e) || is(e, 'input[type=password i]') || /pass|pwd|kennwort|one-time|cc-|otp|cvc|cvv|secret|token|(^|[^a-z])(pin|tan)([^a-z]|$)/i.test(['autocomplete', 'name', 'id'].map((a) => attr(e, a) ?? '').join(' '));

/* ---- Bild: wo überall etwas zu verdecken ist */
const rectOf = (r: DOMRect): Rect => [Math.floor(r.left), Math.floor(r.top), Math.ceil(r.right) - Math.floor(r.left), Math.ceil(r.bottom) - Math.floor(r.top)];
function shape(): Shape {
  const size: Shape['size'] = [innerWidth, innerHeight], hide: Rect[] = [], add = (r: DOMRect): void => { if (r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight) hide.push(rectOf(r)); };
  if ((visualViewport?.scale ?? 1) !== 1 || designed(document) === 'on') return { size, hide: null };
  const all = roots(), words = known();
  for (const r of all) {
    for (const e of find(r, `${FIELD},${FOREIGN}${blind ? ',canvas' : ''}`)) add(box(e));
    // Ein eigenes Element ohne sichtbaren Inhalt kann eine geschlossene Kapsel sein, darin vielleicht ein Feld
    for (const e of find(r, ':defined')) if (tag(e).includes('-') && !shadow(e) && !kids(e) && !norm(content(e) ?? '')) add(box(e));
    // Was getippt wurde und die Seite anderswo wiederholt
    if (words.length) for (const w = walk(document, r, NodeFilter.SHOW_TEXT); w.nextNode();) { const n = w.currentNode as Text, s = norm(n.data); if (s && scrub(s, words) !== s) { const g = document.createRange(); g.selectNodeContents(n); for (const q of g.getClientRects()) add(q); } }
    if (hide.length > MOST) return { size, hide: null };
  }
  return { size, hide };
}

/* ---- Das angeklickte Element */
const SKIP = `${FIELD},script,style,noscript,template,option`;
function textIn(e: Element | ShadowRoot): string {
  let s = '';
  const w = walk(document, e, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, (n: Node) => (n instanceof Element ? (is(n, SKIP) || !shown(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP) : NodeFilter.FILTER_ACCEPT));
  while (s.length < 400 && w.nextNode()) s += ` ${(w.currentNode as Text).data}`;
  return norm(s);
}
const labels = (e: Element): Element[] => (e instanceof HTMLInputElement || e instanceof HTMLTextAreaElement || e instanceof HTMLSelectElement ? [...own<NodeListOf<Element> | null>(Object.getPrototypeOf(e), 'labels')(e) ?? []] : []);
const control = (e: Element): Element | null => (e instanceof HTMLLabelElement ? own<Element | null>(HTMLLabelElement.prototype, 'control')(e) : null);
/** Beschriftung, nie der Wert */
function name(e: Element, active: boolean): string {
  const by = ['aria-label', 'title', 'alt', 'placeholder'].map((a) => attr(e, a) ?? '').find(norm) ?? '';
  if (e instanceof HTMLInputElement && is(e, '[type=button i],[type=submit i],[type=reset i]')) return attr(e, 'value') ?? by;
  if (is(e, FIELD)) return labels(e).map(textIn).find(Boolean) ?? by;
  if (!active) return [...e.childNodes].filter((n): n is Text => n instanceof Text).map((n) => n.data).join(' ') || by; // sonst stünde bei einem Klick ins Leere die halbe Seite da
  const s = shadow(e), img = find(e, 'img[alt]')[0]; return textIn(e) || (s && textIn(s)) || by || (img ? attr(img, 'alt') ?? '' : '');
}
const KINDS: Record<string, string> = { button: 'button', summary: 'button', a: 'link', area: 'link', textarea: 'textbox', select: 'combobox', option: 'option', img: 'img' }, TYPES: Record<string, string> = { button: 'button', submit: 'button', reset: 'button', image: 'button', checkbox: 'checkbox', radio: 'radio', range: 'slider', number: 'spinbutton', search: 'searchbox' };
const role = (e: Element): string => { const r = (attr(e, 'role') ?? '').toLowerCase().split(' ')[0]; return ROLES.has(r) ? r : tag(e) === 'input' ? TYPES[(attr(e, 'type') ?? '').toLowerCase()] ?? 'textbox' : is(e, EDITED) ? 'textbox' : KINDS[tag(e)] ?? ''; };
/** Nur Namen, wie Menschen sie vergeben. In langen Nummern steckt womöglich ein Kunde */
const word = (s: string): boolean => /^[A-Za-z][\w-]{0,40}$/.test(s) && !/\d{4}/.test(s);
function selector(e: Element): string {
  const out: string[] = [];
  for (let x: Element | null = e; x && out.length < 3; x = up(x)) {
    const id = attr(x, 'id') ?? '', kind = /^[a-z][a-z\d-]{0,40}$/.test(tag(x)) ? tag(x) : '*', classes = (attr(x, 'class') ?? '').split(/\s+/).filter(word).slice(0, 2);
    if (word(id)) { out.unshift(`${kind}#${id}`); break; }
    let n = 1; if (!classes.length && x === e) for (let p = before(x); p; p = before(p)) if (tag(p) === tag(x)) n++;
    out.unshift(kind + classes.map((c) => `.${c}`).join('') + (n > 1 ? `:nth-of-type(${n})` : ''));
  }
  return out.join(' > ');
}

/* ---- Klicks. Festgehalten wird beim Drücken, denn danach ist oft schon eine andere Seite da; gemeldet erst, wenn ein Klick daraus wurde */
interface Seen { n: number; el: Element; selector: string; role: string; text: string; rect: Rect }
const top = process.isMainFrame;
let on = false, count = 0, down: Seen | undefined;
function press(e: Event): Seen | undefined {
  look();
  const target = e.composedPath().find((x): x is Element => x instanceof Element);
  if (!target) return undefined;
  const found = climb(target, ACTIVE), el = found ?? target, of = control(el) ?? el, field = climb(of, FIELD) ?? of;
  if (isSecret(of) || isSecret(field)) return undefined;
  const text = scrub(name(el, !!found));
  // Ein Tastenfeld auf dem Schirm neben einem Passwortfeld: Dort verriete jeder Klick ein Zeichen
  if (text.length < 3 && roots().some((r) => find(r, 'input').some(isSecret))) return undefined;
  const s = { n: ++count, el, selector: selector(el), role: role(el), text, rect: rectOf(box(el)) };
  say({ ev: 'down', n: s.n, ...shape() });
  return s;
}
const heard = (type: string, f: (e: any) => void): void => addEventListener(type, (e) => { if (on && e.isTrusted) try { f(e); } catch { down = undefined; /* im Zweifel nichts melden */ } }, { capture: true, passive: true });
if (top) heard('pointerdown', (e: PointerEvent) => { down = undefined; if (!e.button && e.isPrimary) down = press(e); });
if (top) heard('click', (e: MouseEvent) => {
  const s = e.detail ? down : press(e); down = undefined; // detail 0: mit der Tastatur ausgelöst
  if (s && e.composedPath().includes(s.el)) say({ ev: 'click', n: s.n, selector: s.selector, role: s.role, text: s.text, rect: s.rect });
});
heard('input', (e) => { const x = e.composedPath()[0]; if (x instanceof Element) { const f = climb(x, `${TYPED},${EDITED}`); if (f) remember(f); } });
heard('keydown', (e: KeyboardEvent) => {
  if (blind || e.key.length !== 1 || e.ctrlKey || e.metaKey) return;
  let x = focus(document); for (let s = x && shadow(x); s?.activeElement; s = shadow(x)) x = s.activeElement;
  const f = x ? climb(x, FIELD) : undefined, r = f && box(f); if (!r || r.width < 8 || r.height < 8 || !shown(f, { opacityProperty: true, visibilityProperty: true })) blind = true;
});

ipcRenderer.on('zeitachse', (_e, m: ToPage) => {
  try {
    if (m.cmd === 'on') { if (!on) { on = true; look(); } } else if (m.cmd === 'off') { on = blind = false; down = undefined; last.clear(); past.clear(); }
    else if (m.cmd === 'again') { if (!top) return; look(); say({ ev: 'again', n: m.n, ...shape() }); } else { look(); say({ ev: 'clean', n: m.n, text: scrub(m.text) }); }
  } catch { /* keine Antwort: dann ohne Bild oder ohne Text */ }
});
