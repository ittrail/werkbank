import { useEffect, useMemo, useRef, useState } from 'react';
import { t } from '../shared/i18n';
import type { SearchHit, Session, Turn } from '../shared/types';
import { T } from './T';
import { Age, StatusIcon, Token } from './bits';
import { Icon } from './icons';
import { api, needsYou, project, setUi, useStore } from './store';
import { openMeeting, openProject, openSession, openUrl } from './dock-api';
import { keys, statusText } from './format';
import { score } from '../shared/fuzzy';
import { Markdown } from './Markdown';
import { PeerName } from './RemotePane';
import { rightsOf } from './rights';

interface Hit { key: string; kind: 'session' | 'project' | 'site' | 'meeting'; projectId: string; title: string; sub: string; at: number; session?: Session; run: (side: boolean) => void }

/** Sprungfeld: findet Sitzungen über Namen, Projekt und alles, was man je hineingeschrieben hat. */
export function Palette() {
  const { state: s, ui } = useStore();
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const [found, setFound] = useState<SearchHit[]>([]);
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => { let on = true; const timer = setTimeout(() => { if (q.trim().length > 1) void api.search(q).then((r) => { if (on) setFound(r); }); else setFound([]); }, 60); return () => { on = false; clearTimeout(timer); }; }, [q]);

  const hits = useMemo<Hit[]>(() => {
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

  useEffect(() => setSel(0), [q]);
  useEffect(() => { list.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }); }, [sel, hits]);
  const close = () => setUi({ palette: false });
  const go = (h: Hit | undefined, side: boolean) => { if (h) { close(); h.run(side); } };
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
              else if (e.key === 'Enter') { e.preventDefault(); go(current, e.ctrlKey); }
              else if (e.key === 'Escape') { e.preventDefault(); close(); }
            }} />
        </div>
        <div className="palette-body">
          <ul ref={list} id="treffer" role="listbox" aria-label={t('palette.results')}>
            {hits.map((h, i) => (
              <li key={h.key} id={'treffer-' + i} role="option" aria-selected={i === sel} onMouseMove={() => { if (i !== sel) setSel(i); }} onClick={(e) => go(h, e.ctrlKey)}>
                <Token p={s.projects.find((p) => p.id === h.projectId)} size={26} />
                <span className="two"><strong>{h.session && <StatusIcon s={h.session} />}{h.kind === 'site' && <Icon n="sitebin" />}{h.kind === 'meeting' && <Icon n="meetings" />}<span><Mark text={h.title} q={q} /><PeerName p={project(h.projectId)} sr /></span></strong><span><Mark text={h.sub} q={q} /></span></span>
                <Age at={h.at} />
              </li>))}
          </ul>
          {!hits.length && <p className="palette-none">{t('palette.none')}</p>}
          {current?.session && <Peek s={current.session} />}
        </div>
        <footer><span><T k="palette.open" p={{ key: <kbd>Enter</kbd> }} /></span><span><T k="palette.openBeside" p={{ key: <kbd>{keys('ctrl', 'Enter')}</kbd> }} /></span><span><T k="palette.close" p={{ key: <kbd>Esc</kbd> }} /></span></footer>
      </div>
    </div>
  );
}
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

function Mark({ text, q }: { text: string; q: string }) {
  const words = q.trim().split(/\s+/).filter((w) => w.length > 1).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!words.length) return <>{text}</>;
  return <>{text.split(new RegExp(`(${words.join('|')})`, 'gi')).map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>;
}
