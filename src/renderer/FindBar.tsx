import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../shared/i18n';
import { IconButton } from './bits';
import { setUi, useStore } from './store';
import { focusPane } from './dock-api';
import { withKeys } from './format';
import type { LiveTerm } from './terminals';

/** Was durchsucht wird: Terminal, Verlauf oder Webseite. Meldet Nummer und Anzahl der Treffer. */
export interface Finder { find(q: string, back: boolean, again: boolean): void; clear(): void; onCount(f: (at: number, of: number) => void): () => void }

export function FindBar({ id, finder, more }: { id: string; finder: Finder; /** Lädt weiteren Text nach, falls noch nicht alles da ist */ more?: () => Promise<unknown> }) {
  const { ui } = useStore();
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState(''), [count, setCount] = useState<[number, number] | null>(null);
  const open = ui.find?.panel === id;
  useEffect(() => finder.onCount((at, of) => setCount([at, of])), [finder]);
  useEffect(() => { if (open) { input.current?.focus(); input.current?.select(); if (q) finder.find(q, true, false); } }, [open, ui.find?.n]);
  useEffect(() => { if (!open) return; if (q) finder.find(q, true, false); else { finder.clear(); setCount(null); } }, [q]);
  useEffect(() => () => finder.clear(), [finder]);
  if (!open) return null;
  const close = () => { finder.clear(); setUi({ find: null }); focusPane(); };
  const step = (back: boolean) => { if (q) finder.find(q, back, true); };
  return (
    <search className="find">
      <input ref={input} aria-label={t('find.label')} placeholder={t('find.label')} value={q} onChange={(e) => setQ(e.target.value)} spellCheck={false}
        onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); step(!e.shiftKey); } else if (e.key === 'Escape') { e.preventDefault(); close(); } }} />
      <span className="find-count" role="status">{!q || !count ? '' : count[1] ? t('find.count', { at: count[0] || '?', of: count[1] }) : t('find.none')}</span>
      {more && q && <button className="text-btn" title={t('find.earlierTip')} onClick={() => void more().then(() => requestAnimationFrame(() => finder.find(q, true, false)))}>{t('find.earlier')}</button>}
      <IconButton n="up" {...withKeys('find.previous', ['Enter'])} onClick={() => step(true)} />
      <IconButton n="down" {...withKeys('find.next', ['shift', 'Enter'])} onClick={() => step(false)} />
      <IconButton n="close" label={t('find.close')} onClick={close} />
    </search>
  );
}

const MARK = { matchBackground: '#6B5A12', matchOverviewRuler: '#E9C46A', activeMatchBackground: '#FFD02B', activeMatchColorOverviewRuler: '#FFD02B' };
export function useTermFinder(live?: LiveTerm): Finder {
  return useMemo(() => ({
    find: (q, back, again) => { const o = { decorations: MARK, incremental: !again }; if (back) live?.find.findPrevious(q, { ...o, incremental: false }); else live?.find.findNext(q, o); },
    clear: () => { live?.find.clearDecorations(); live?.term.clearSelection(); },
    onCount: (f) => { const d = live?.find.onDidChangeResults((r) => f(r.resultIndex + 1, r.resultCount)); return () => d?.dispose(); },
  }), [live]);
}

/** Was in einer Zeile steht, gehört zusammen, auch wenn darin etwas fett oder Code ist. Über Absätze, Listenpunkte und Zellen hinweg sucht niemand. */
const BLOCK = 'p,li,h1,h2,h3,h4,h5,h6,pre,td,th,small,time,button,blockquote,div,section';
function ranges(box: HTMLElement, q: string): Range[] {
  // Jedes Zeichen behält seinen Platz: Leerraum wird zu einem Leerzeichen, und Kleinschreibung zählt nur, wo sie gleich lang bleibt. Den Umbruch zwischen Blöcken kann niemand eintippen
  const flat = (v: string): string => { const low = v.toLocaleLowerCase('de'); return (low.length === v.length ? low : v).replace(/\s/g, ' '); };
  const nodes: Text[] = [], from: number[] = [], found: Range[] = [], want = flat(q), walk = document.createTreeWalker(box, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
  const parts: string[] = [];
  let size = 0, block: Element | null = null;
  for (let n = walk.nextNode(); n; n = walk.nextNode()) {
    if (n.nodeType !== Node.TEXT_NODE) { if (n.nodeName === 'BR') block = null; continue; }
    const mine = n.parentElement!.closest(BLOCK), text = flat(n.nodeValue!);
    if (mine !== block) { parts.push('\n'); size++; block = mine; }
    nodes.push(n as Text); from.push(size); parts.push(text); size += text.length;
  }
  const all = parts.join('');
  for (let i = all.indexOf(want), a = 0; i >= 0 && found.length < 5000; i = all.indexOf(want, i + want.length)) {
    const to = i + want.length, r = document.createRange();
    while (a + 1 < from.length && from[a + 1] <= i) a++;
    let b = a; while (b + 1 < from.length && from[b + 1] < to) b++;
    r.setStart(nodes[a], i - from[a]); r.setEnd(nodes[b], to - from[b]); found.push(r);
  }
  return found;
}

/** Hebt in einem Abschnitt hervor, wonach gesucht wurde: genau so, wie es dasteht, sonst jedes Wort. Gibt die erste Stelle zurück */
export function markIn(el: HTMLElement, q: string): Range | undefined {
  const whole = ranges(el, q.trim()), hits = whole.length ? whole : q.trim().split(/\s+/).filter((w) => w.length > 1).flatMap((w) => ranges(el, w));
  CSS.highlights.set('fund', new Highlight(...hits));
  return hits.reduce<Range | undefined>((a, b) => (a && a.compareBoundaryPoints(Range.START_TO_START, b) <= 0 ? a : b), undefined);
}

/** Sucht im Verlauf und markiert über die Highlight-Schnittstelle, ohne den Text umzubauen. */
export function useTextFinder(box: React.RefObject<HTMLElement | null>): Finder {
  return useMemo(() => {
    let tell: (at: number, of: number) => void = () => {}, hits: Range[] = [], at = 0, last = '';
    const paint = () => {
      CSS.highlights.set('fund', new Highlight(...hits)); CSS.highlights.set('fund-jetzt', new Highlight(...hits.slice(at, at + 1)));
      // Auf den Treffer selbst zielen, nicht auf seinen Absatz: Der kann höher sein als das Fenster
      hits[at]?.startContainer.parentElement?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      // Er kommt auf halbe Höhe, in einem flachen Feld unter das Suchfeld, das oben darüberliegt (den Platz dafür nennt scroll-padding in styles.css)
      const b = box.current, hit = hits[at]?.getClientRects()[0];
      if (b && hit) b.scrollTop += hit.top - b.getBoundingClientRect().top - Math.min(Math.max(b.clientHeight / 2, parseFloat(getComputedStyle(b).scrollPaddingTop) || 0), b.clientHeight - hit.height);
      tell(at + 1, hits.length);
    };
    return {
      find: (q, back, again) => {
        if (again && q === last && hits.length) { at = (at + (back ? -1 : 1) + hits.length) % hits.length; paint(); return; }
        last = q; hits = ranges(box.current!, q);
        at = Math.max(0, hits.length - 1); paint();
      },
      clear: () => { hits = []; last = ''; CSS.highlights.delete('fund'); CSS.highlights.delete('fund-jetzt'); },
      onCount: (f) => { tell = f; return () => { tell = () => {}; }; },
    };
  }, []);
}
