import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../shared/i18n';
import type { AnswerHit, SearchHit, Session, Turn } from '../shared/types';
import { T } from './T';
import { Age, Kbd, StatusIcon, Token } from './bits';
import { Icon } from './icons';
import { api, needsYou, project, setUi, useStore } from './store';
import { openMeeting, openProject, openSession, openUrl } from './dock-api';
import { dateTime, statusText } from './format';
import { markIn } from './FindBar';
import { mod, modKey } from './system';
import { score } from '../shared/fuzzy';
import { Markdown } from './Markdown';
import { PeerName } from './RemotePane';
import { rightsOf } from './rights';

/** Gibt es auch Antworten, stehen darüber nur so viele andere Treffer, sonst sähe man sie nicht */
const FEW = 6;
interface Hit { key: string; kind: 'session' | 'project' | 'site' | 'meeting' | 'answer' | 'all'; answer?: AnswerHit; projectId: string; title: string; sub: string; at: number; session?: Session; run: (side: boolean) => void }

/** Sprungfeld: findet Sitzungen über Namen, Projekt, alles, was man je hineingeschrieben hat, und Claudes Antworten. */
export function Palette() {
  const { state: s, ui } = useStore();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [found, setFound] = useState<SearchHit[]>([]);
  const [answers, setAnswers] = useState<AnswerHit[]>([]), [every, setEvery] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { let on = true; const timer = setTimeout(() => { if (q.trim().length > 1) void api.search(q).then((r) => { if (on) setFound(r); }); else setFound([]); }, 60); return () => { on = false; clearTimeout(timer); }; }, [q]);

  // Eine neuere Frage beendet die ältere mit einer leeren Antwort, darum zählt nur die letzte. Bis sie da ist, bleibt die alte stehen
  useEffect(() => { let on = true; if (q.trim().length < 2) { setAnswers([]); return; } const timer = setTimeout(() => { void api.searchAnswers(q).then((r) => { if (on) setAnswers(r); }, () => {}); }, 120); return () => { on = false; clearTimeout(timer); }; }, [q, s.answersReady >= 1]);

  const places = useMemo<Hit[]>(() => {
    const name = new Map(s.projects.map((p) => [p.id, p.name]));
    const session = (x: Session, sub = ''): Hit => ({ key: x.id, kind: 'session', projectId: x.projectId, title: x.title, sub: sub || x.lastPrompt, at: x.lastActivity, session: x, run: (side) => openSession(x.id, { side }) });
    if (!q.trim()) {
      const first = needsYou(s.sessions), recent = ui.mru.filter((id) => id !== ui.active.sessionId).map((id) => s.sessions.find((x) => x.id === id)).filter((x): x is Session => !!x);
      return [...new Set([...first, ...recent, ...s.sessions])].slice(0, 40).map((x) => session(x));
    }
    const text = new Map(found.map((f) => [f.sessionId, f]));
    const out: { h: Hit; v: number }[] = [];
    for (const x of s.sessions) {
      const v = Math.max(score(q, x.title), score(q, `${name.get(x.projectId) ?? ''} ${x.title}`) * 0.9), f = text.get(x.id);
      if (v > 0 || f) out.push({ h: session(x, v <= 0.3 && f ? f.text : ''), v: v + (f ? 0.35 : 0) + (x.live ? 0.08 : 0) + recency(x.lastActivity) });
    }
    for (const p of s.projects) { const v = score(q, p.name); if (v > 0) out.push({ v: v + 0.2 + recency(p.lastActivity), h: { key: 'p' + p.id, kind: 'project', projectId: p.id, title: p.name, sub: p.root, at: p.lastActivity, run: (side) => openProject(p.id, 'agents', { side }) } }); }
    for (const x of s.sitebin) { const v = score(q, `${x.name} ${x.domains.join(' ')}`); if (v > 0) out.push({ v, h: { key: 'w' + x.id, kind: 'site', projectId: x.projectId, title: x.name, sub: x.domains[0] ?? x.url, at: x.at, run: (side) => openUrl(x.projectId, x.domains[0] ? `https://${x.domains[0]}/` : x.url, x.name, { side, siteId: x.id }) } }); }
    for (const m of s.meetings) { const v = score(q, `${m.name} ${name.get(m.projectId) ?? ''}`); if (v > 0) out.push({ v, h: { key: 'm' + m.id, kind: 'meeting', projectId: m.projectId, title: m.name, sub: t('common.meeting'), at: m.at, run: (side) => openMeeting(m.id, { side }) } }); }
    return out.sort((a, b) => b.v - a.v).slice(0, 50).map((x) => x.h);
  }, [q, found, s.sessions, s.projects, s.sitebin, s.meetings]);

  const said = useMemo<Hit[]>(() => (q.trim().length < 2 ? [] : answers).flatMap((a, i) => { const x = s.sessions.find((v) => v.id === a.sessionId); return x ? [{ key: `a${i}${a.sessionId}${a.at}`, kind: 'answer' as const, projectId: x.projectId, title: x.title, sub: bareText(a.text), at: a.at, session: x, answer: a, run: (side: boolean) => openSession(x.id, { side, spot: { before: a.before, at: a.at, q } }) }] : []; }), [answers, q, s.sessions]);
  const cut = said.length > 0 && !every && places.length > FEW + 1;
  const above = cut ? [...places.slice(0, FEW), { key: 'all', kind: 'all' as const, projectId: '', title: t('palette.showAll', { n: places.length }), sub: '', at: 0, run: () => setEvery(true) }] : places, hits = [...above, ...said];
  useEffect(() => { setSel(0); setEvery(false); }, [q]);
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [sel, hits.length]);
  const close = () => setUi({ palette: false });
  const go = (h: Hit | undefined, side: boolean) => { if (h?.kind === 'all') h.run(side); else if (h) { close(); h.run(side); } };
  const current = hits[sel];
  return (
    <div className="palette-layer" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="palette" role="dialog" aria-label={t('palette.title')} aria-modal="true">
        <div className="palette-in">
          <Icon n="search" size={18} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('palette.placeholder')} aria-label={t('palette.search')} role="combobox" aria-expanded="true" aria-controls="treffer" aria-activedescendant={current ? 'treffer-' + sel : undefined}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') { e.preventDefault(); setSel((n) => Math.min(hits.length - 1, n + 1)); }
              else if (e.key === 'ArrowUp') { e.preventDefault(); setSel((n) => Math.max(0, n - 1)); }
              else if (e.key === 'Enter') { e.preventDefault(); go(current, mod(e)); }
              else if (e.key === 'Escape') { e.preventDefault(); close(); }
            }} />
        </div>
        <div className="palette-body">
          <div ref={list} id="treffer" className="palette-list" role="listbox" aria-label={t('palette.results')}>
            {[{ name: t('palette.places'), id: 'orte', part: above, from: 0 }, { name: t('palette.answers'), id: 'antworten', part: said, from: above.length }].map(({ name, id, part, from }) => part.length > 0 && (
              <ul key={id} role="group" aria-label={name}>
                {said.length > 0 && <li role="presentation" className="group-name"><h3 aria-hidden="true">{name}</h3></li>}
                {part.map((h, n) => { const i = from + n; return (
                  <li key={h.key} id={'treffer-' + i} role="option" className={h.kind === 'answer' ? 'quote' : h.kind === 'all' ? 'all' : ''} aria-selected={i === sel} onMouseMove={() => { if (i !== sel) setSel(i); }} onClick={(e) => go(h, mod(e))}>
                    {h.kind === 'all' ? h.title : <><Token p={s.projects.find((p) => p.id === h.projectId)} size={26} />
                    {h.kind === 'answer' ? <span className="said"><span><span>{h.title}<PeerName p={project(h.projectId)} sr /></span></span><span><Mark text={h.sub} q={q} /></span></span>
                      : <span className="two"><strong>{h.session && <StatusIcon s={h.session} />}{h.kind === 'site' && <Icon n="sitebin" />}{h.kind === 'meeting' && <Icon n="meetings" />}<span><Mark text={h.title} q={q} /><PeerName p={project(h.projectId)} sr /></span></strong><span><Mark text={h.sub} q={q} /></span></span>}
                    <Age at={h.at} /></>}
                  </li>); })}
              </ul>))}
          </div>
          {!hits.length && <p className="palette-none">{t('palette.none')}</p>}
          {current?.answer && current.session ? <Said key={current.key} s={current.session} a={current.answer} q={q} /> : current?.session && <Peek s={current.session} />}
        </div>
        <footer><span><T k="palette.open" p={{ key: <Kbd k={['Enter']} /> }} /></span><span><T k="palette.openBeside" p={{ key: <Kbd k={[modKey(), 'Enter']} /> }} /></span><span><T k="palette.close" p={{ key: <Kbd k={['Esc']} /> }} /></span>{s.answersReady < 1 && <><span className="grow" /><span>{t('palette.reading', { n: Math.floor(s.answersReady * 100) })}</span></>}</footer>
      </div>
    </div>
  );
}
/** Ein Ausschnitt ohne die Zeichen, mit denen Claude fett, Code und Tabellen schreibt */
const bareText = (s: string): string => s.replace(/\|(\s*:?-+:?\s*\|)+/g, ' ').replace(/\*\*|`+/g, '').replace(/\s\|(?=\s|$)|(^|\s)#{1,6}(?=\s)/g, ' ').replace(/\s+/g, ' ').trim();
const recency = (at: number): number => 0.25 * Math.exp(-(Date.now() - at) / (12 * 864e5));

/** Blick in die Sitzung, ohne sie zu öffnen: der letzte Austausch. */
function Peek({ s }: { s: Session }) {
  const [turns, setTurns] = useState<{ id: string; t: Turn[] } | null>(null);
  const r = rightsOf(s.id);
  useEffect(() => { if (!r.online) return; let on = true; const timer = setTimeout(() => { void api.history(s.id).then((h) => { if (on) setTurns({ id: s.id, t: h.turns }); }); }, 140); return () => { on = false; clearTimeout(timer); }; }, [s.id, r.online]);
  const l = turns?.id === s.id ? turns.t : [], you = l.filter((x) => x.role === 'du').at(-1), claude = l.filter((x) => x.role === 'claude').at(-1);
  return (
    <aside className="peek" aria-label={t('palette.peek')}>
      <p className="peek-state">{statusText(s)}<PeerName p={project(s.projectId)} /><span className="path">{s.cwd}</span></p>
      <blockquote>{(you?.text || s.lastPrompt).slice(0, 600) || t('palette.peekEmpty')}</blockquote>
      {!r.online && <p className="soft">{t('session.farHistory', { name: r.pc })}</p>}
      {claude && <Markdown text={claude.text.slice(0, 1600)} projectId={s.projectId} />}
    </aside>
  );
}

/** Die gefundene Antwort selbst, mit deiner Nachricht davor. Bei einer langen beginnt sie bei dem Absatz, in dem es steht. */
function Said({ s, a, q }: { s: Session; a: AnswerHit; q: string }) {
  const [turns, setTurns] = useState<Turn[]>([]), box = useRef<HTMLDivElement>(null);
  useEffect(() => { let on = true; const timer = setTimeout(() => { void api.history(s.id, a.before).then((h) => { if (on) setTurns(h.turns); }, () => {}); }, 140); return () => { on = false; clearTimeout(timer); }; }, []);
  const i = turns.findIndex((x) => x.role === 'claude' && x.at === a.at), text = turns[i]?.text ?? '', you = turns.slice(0, Math.max(0, i)).findLast((x) => x.role === 'du');
  const low = text.toLowerCase(), hit = [q.trim(), ...q.trim().split(/\s+/)].map((w) => low.indexOf(w.toLowerCase())).find((n) => n >= 0) ?? 0, from = hit < 500 ? 0 : Math.max(0, text.lastIndexOf('\n\n', hit));
  useEffect(() => { if (text && box.current) markIn(box.current, q); return () => { CSS.highlights.delete('fund'); }; }, [text, q]);
  return (
    <aside className="peek" aria-label={t('palette.peekAnswer')}>
      <p className="peek-state">{dateTime(a.at)}<PeerName p={project(s.projectId)} /><span className="path">{s.cwd}</span></p>
      {you && <blockquote>{you.text.slice(0, 300)}</blockquote>}
      <div ref={box}><Markdown text={text ? (from ? '…\n\n' : '') + text.slice(from, from + 2400) : a.text} projectId={s.projectId} /></div>
    </aside>
  );
}

function Mark({ text, q }: { text: string; q: string }) {
  const words = q.trim().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return <>{text}</>;
  return <>{text.split(new RegExp(`(${words.join('|')})`, 'gi')).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>;
}
