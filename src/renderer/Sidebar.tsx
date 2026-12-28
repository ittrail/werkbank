import { useMemo, useRef } from 'react';
import { t, type Key } from '../shared/i18n';
import type { Project, Session, State } from '../shared/types';
import { Age, arrowNav, IconButton, Kbd, StatusIcon, Token } from './bits';
import { Icon } from './icons';
import { peerLabel, PeerName } from './RemotePane';
import { api, needsYou, setUi, showDialog, showMenu, useStore, type Section } from './store';
import { openAsset, openHome, openMeeting, openOutside, openProject, openRecorder, openSession, openShell, openUrl } from './dock-api';
import { assetMenu, clean, giveMeeting, projectMenu, sessionMenu, toggleOpen } from './menus';
import { host, statusText, waitingText, when, withKeys } from './format';
import { keysOf } from '../shared/tasten';
import { canRecord } from './system';
import { drag, type Item } from './drag';
import { rightsOf } from './rights';

/** label als Getter: Der Text entsteht erst beim Zeichnen, in der Sprache, die dann gilt. */
const section = (id: Section, add?: Key) => ({ id, add, get label(): string { return t(id === 'files' ? 'files.title' : `common.${id}`); } });
export const SECTIONS = [
  section('agents', 'sidebar.addAgent'), section('assets', 'sidebar.addAsset'), section('files'), section('apps'), section('sitebin', 'sidebar.addSite'),
  section('links', 'sidebar.addLink'), section('contacts', 'sidebar.addContact'), section('meetings', 'sidebar.addMeeting'), section('plans', 'plan.addIn'),
];

export interface ProjectData { p: Project; sessions: Session[]; count: Record<Section, number> }

/** Daten je Projekt einmal gruppieren, damit der Baum auch bei hunderten Sitzungen flüssig bleibt. */
export function useProjects(s: State): Map<string, ProjectData> {
  return useMemo(() => {
    const m = new Map<string, ProjectData>();
    for (const p of s.projects) m.set(p.id, { p, sessions: [], count: { agents: 0, assets: 0, files: 0, apps: 0, sitebin: 0, links: 0, contacts: 0, meetings: 0, plans: 0 } });
    for (const x of s.sessions) { const d = m.get(x.projectId); if (d) { d.sessions.push(x); d.count.agents++; } }
    const add = (list: { projectId: string }[], k: Section) => { for (const x of list) { const d = m.get(x.projectId); if (d) d.count[k]++; } };
    add(s.assets, 'assets'); add(s.apps, 'apps'); add(s.sitebin, 'sitebin'); add(s.links, 'links'); add(s.contacts, 'contacts'); add(s.meetings, 'meetings'); add(s.plans, 'plans');
    return m;
  }, [s.projects, s.sessions, s.assets, s.apps, s.sitebin, s.links, s.contacts, s.meetings, s.plans]);
}

export function Sidebar() {
  const { state: s, ui } = useStore();
  const data = useProjects(s);
  const needs = needsYou(s.sessions);
  const list = [...data.values()].filter((d) => !d.p.hidden && (!ui.onlyLive || d.sessions.some((x) => x.live)));
  const order = (a: ProjectData, b: ProjectData) => Number(b.p.pinned) - Number(a.p.pinned) || b.p.lastActivity - a.p.lastActivity;
  const fresh = list.filter((d) => d.p.pinned || Date.now() - d.p.lastActivity < 30 * 864e5 || d.sessions.some((x) => x.live)).sort(order);
  const old = list.filter((d) => !fresh.includes(d)).sort(order);
  const oldOpen = !!ui.open['#old'];
  return (
    <nav className="sidebar" aria-label={t('common.projects')} style={{ width: ui.sidebar }} onKeyDown={arrowNav}>
      <div className="side-top">
        <button className="jump" onClick={() => setUi({ palette: true })}><Icon n="search" /><span>{t('sidebar.jumpTo')}</span><Kbd k={keysOf('jump')} /></button>
        <IconButton n="board" {...withKeys('sidebar.boardTip', keysOf('home'))} onClick={openHome} />
      </div>
      <div className="side-scroll">
        {needs.length > 0 && <Needs list={needs} />}
        <div className="side-head">
          <h2>{t('common.projects')}</h2>
          <button className="toggle" aria-pressed={ui.onlyLive} onClick={() => setUi({ onlyLive: !ui.onlyLive })}>{t('sidebar.onlyRunning')}</button>
          <IconButton n="plus" label={t('sidebar.newProject')} onClick={() => showDialog({ kind: 'newProject' })} />
        </div>
        <ul className="tree">
          {fresh.map((d) => <ProjectNode key={d.p.id} d={d} />)}
          {!fresh.length && <li className="tree-note">{t(s.indexing < 1 ? 'sidebar.reading' : ui.onlyLive ? 'sidebar.noneRunning' : 'sidebar.noProjects')}</li>}
          {old.length > 0 && <li>
            <button className="more" data-row aria-expanded={oldOpen} onClick={() => toggleOpen('#old', oldOpen)}><Icon n={oldOpen ? 'down' : 'chevron'} size={12} />{t('sidebar.olderProjects', { n: old.length })}</button>
            {oldOpen && <ul className="tree">{old.map((d) => <ProjectNode key={d.p.id} d={d} />)}</ul>}
          </li>}
        </ul>
      </div>
      <Resizer />
    </nav>
  );
}

/** Der gelbe Zettel: das Einzige in Gelb. Von oben nach unten abarbeiten. */
function Needs({ list }: { list: Session[] }) {
  const { state: s } = useStore();
  return (
    <section className="needs" aria-label={t('common.needsYou')}>
      <header><h2>{t('common.needsYou')}</h2><span className="count">{list.length}</span><Kbd k={keysOf('next')} title={t('sidebar.nextTip')} /></header>
      <ul>{list.slice(0, 7).map((x) => (
        <li key={x.id}>
          <button data-row {...drag({ kind: 'session', id: x.id })} title={x.title} onClick={() => openSession(x.id)} onContextMenu={(e) => showMenu(e, sessionMenu(x))}>
            <Token p={s.projects.find((p) => p.id === x.projectId)} size={22} />
            <span className="two"><strong>{x.title}</strong><span>{x.attention!.reason === 'done' ? t('sidebar.done') : waitingText(x.live?.waitingFor)}</span></span>
            <Age at={x.attention!.at} />
          </button>
        </li>))}
      </ul>
      {list.length > 7 && <button className="more" onClick={openHome}>{t('sidebar.moreOnBoard', { n: list.length - 7 })}</button>}
    </section>
  );
}

function ProjectNode({ d }: { d: ProjectData }) {
  const { state: s, ui } = useStore();
  const { p } = d;
  const isOpen = ui.open[p.id] ?? false;
  const live = d.sessions.filter((x) => x.live), needs = d.sessions.filter((x) => x.attention).length;
  const working = live.filter((x) => x.live!.status === 'busy' || x.live!.status === 'shell').length;
  const rec = s.recorder.recording && s.recorder.projectId === p.id;
  return (
    <li className={`project ${isOpen ? 'open' : ''} ${p.offline ? 'offline' : ''}`}>
      <div className={`row head ${ui.active.projectId === p.id ? 'current' : ''}`} onContextMenu={(e) => showMenu(e, projectMenu(p))}>
        <button className="main" data-row {...drag({ kind: 'project', id: p.id })} aria-expanded={isOpen} onClick={() => toggleOpen(p.id, isOpen)} title={[p.root, peerLabel(p)].filter(Boolean).join('\n')}>
          <Token p={p} size={24} /><span className="name">{p.name}<PeerName p={p} sr /></span>
          {rec && <span className="rec-dot" title={t('sidebar.recording')} />}
          {needs > 0 && <span className="badge" title={t('sidebar.needsTip', { n: needs })}>{needs}</span>}
          {live.length > 0 && <span className={`live ${working ? 'working' : ''}`} title={t('sidebar.runningTip', { n: live.length, working })}>{live.length}</span>}
          {!live.length && <Age at={p.lastActivity} />}
        </button>
        <span className="acts">{rightsOf(p.id).work && <IconButton mouseOnly n="plus" label={t('sidebar.newAgentIn', { project: p.name })} onClick={() => showDialog({ kind: 'newAgent', projectId: p.id })} />}
        <IconButton mouseOnly n="dots" label={t('common.moreAbout', { name: p.name })} onClick={(e) => showMenu(e, projectMenu(p))} /></span>
      </div>
      {isOpen && <ul className="sections">{SECTIONS.map((x) => <SectionNode key={x.id} d={d} id={x.id} label={x.label} add={x.add} />)}</ul>}
    </li>
  );
}

function SectionNode({ d, id, label, add }: { d: ProjectData; id: Section; label: string; add?: Key }) {
  const { state: s, ui } = useStore();
  const n = d.count[id], pid = d.p.id, r = rightsOf(pid);
  const scripts = id === 'apps' && r.work ? s.scripts.filter((x) => x.projectId === pid) : [];
  if ((id === 'apps' && !n && !scripts.length) || (id === 'plans' && !n)) return null;
  const key = `${pid}/${id}`, isOpen = ui.open[key] ?? id === 'agents';
  const onAdd = (e: React.MouseEvent) => {
    if (id === 'agents') showDialog({ kind: 'newAgent', projectId: pid });
    else if (id === 'assets') void api.pickAssets(pid);
    else if (id === 'sitebin') showDialog({ kind: 'site', projectId: pid });
    else if (id === 'links') showDialog({ kind: 'link', projectId: pid });
    else if (id === 'contacts') showDialog({ kind: 'contact', projectId: pid });
    else if (id === 'plans') showDialog({ kind: 'plan', projectId: pid });
    else if (!canRecord()) link();
    else if (r.far) openRecorder(pid);
    else showMenu(e, [{ label: t('sidebar.startRecording'), run: () => openRecorder(pid) }, { label: t('sidebar.linkRecording'), run: link }]);
  };
  const link = () => void api.linkMeeting(pid).then((m) => { if (m) openMeeting(m); });
  // Verknüpfen lässt sich nur ein Ordner auf diesem PC. Wer hier nicht aufnehmen kann, hat bei einem Projekt auf einem anderen also nichts hinzuzufügen
  const adds = id === 'plans' ? r.plan : id !== 'meetings' ? r.work : r.may && (canRecord() || !r.far);
  const isEmpty = !n && !scripts.length;
  return (
    <li className={`section ${isEmpty && id !== 'files' ? 'is-empty' : ''}`}>
      <div className={`row sec ${ui.active.projectId === pid && ui.active.section === id && !ui.active.sessionId ? 'current' : ''}`}>
        <button className="twist" aria-label={t(isOpen ? 'sidebar.collapse' : 'sidebar.expand', { name: label })} aria-expanded={isOpen} disabled={isEmpty} onClick={() => toggleOpen(key, isOpen)}><Icon n={isOpen && !isEmpty ? 'down' : 'chevron'} size={12} /></button>
        <button className="main" data-row onClick={() => openProject(pid, id)}><Icon n={id} /><span className="name">{label}</span>{n > 0 && <span className="num">{n}</span>}</button>
        {add && adds && <span className="acts"><IconButton mouseOnly n={id !== 'meetings' ? 'plus' : canRecord() ? 'meetings' : 'links'} label={t(id === 'meetings' && !canRecord() ? 'sidebar.addMeetingLink' : add, { project: d.p.name })} onClick={onAdd} /></span>}
      </div>
      {isOpen && !isEmpty && <ul className="items"><Items d={d} id={id} /></ul>}
    </li>
  );
}

function Items({ d, id }: { d: ProjectData; id: Section }) {
  const { state: s, ui } = useStore();
  const pid = d.p.id, r = rightsOf(pid), mine = <T extends { projectId: string }>(l: T[]) => l.filter((x) => x.projectId === pid);
  const allKey = `${pid}/${id}/all`, all = !!ui.open[allKey];
  const row = (key: string, icon: React.ReactNode, title: string, side: React.ReactNode, run: () => void, menu?: (e: React.MouseEvent) => void, extra?: React.ReactNode, tip?: string, pull?: Item) => (
    <li key={key}><div className="row item" onContextMenu={menu}><button className="main" data-row {...(pull ? drag(pull) : {})} onClick={run} title={tip ?? title}>{icon}<span className="name">{title}</span>{side}</button>{extra}</div></li>
  );
  const rest = (total: number, shown: number) => total > shown && <li key="rest"><button className="more" data-row onClick={() => openProject(pid, id)}>{t('sidebar.showAll', { n: total })}</button></li>;

  if (id === 'agents') {
    const live = d.sessions.filter((x) => x.live), list = [...live, ...d.sessions.filter((x) => !x.live)];
    const shown = all ? list : list.slice(0, Math.max(5, live.length));
    return <>{shown.map((x) => <SessionRow key={x.id} x={x} />)}
      {list.length > shown.length && <li><button className="more" data-row onClick={() => toggleOpen(allKey, all)}>{t('sidebar.showParked', { n: list.length - shown.length })}</button></li>}
      {all && list.length > 5 && <li><button className="more" data-row onClick={() => toggleOpen(allKey, all)}>{t('sidebar.showLess')}</button></li>}</>;
  }
  if (id === 'assets') {
    const l = mine(s.assets);
    return <>{l.slice(0, 6).map((a) => row(a.id, <Icon n={KIND_ICON[a.kind] ?? 'doc'} />, a.name, <span className="by">{a.by === 'du' && !r.far ? t('sidebar.fromYou') : ''}</span>, () => openAsset(a.id), (e) => showMenu(e, assetMenu(a)), undefined, a.path || a.name, { kind: 'asset', id: a.id }))}{rest(l.length, 6)}</>;
  }
  if (id === 'apps') return <>
    {mine(s.apps).map((a) => !r.work ? <li key={a.id}><p className="row item still" title={a.url}><span className="on" /><span className="name">{a.title}</span><span className="num">:{a.port}</span></p></li> : row(a.id, <span className="on" />, a.title, <span className="num">:{a.port}</span>, () => openUrl(pid, a.url, a.title), (e) => showMenu(e, [{ label: t('menus.openBeside'), run: () => openUrl(pid, a.url, a.title, { side: true }) }, { label: t('menus.openInBrowser'), run: () => void openOutside(pid, a.url) }]), undefined, a.url, { kind: 'url', projectId: pid, url: a.url, title: a.title }))}
    {r.work && s.scripts.filter((x) => x.projectId === pid).map((x) => row(x.dir, <Icon n="play" />, t('sidebar.run', { command: x.command }), null, () => void openShell(pid, x.dir, x.command), undefined, undefined, x.dir))}
  </>;
  if (id === 'sitebin') {
    const l = mine(s.sitebin);
    return <>{l.slice(0, 8).map((x) => row(x.id, <Icon n="sitebin" />, x.name, null, () => openUrl(pid, x.domains[0] ? `https://${x.domains[0]}/` : x.url, x.name, { siteId: x.id }), undefined, x.hasPassword && r.work ? <IconButton n="lock" label={t('sidebar.copyPassword', { name: x.name })} onClick={() => void api.copySitePassword(x.id)} /> : undefined, x.domains[0] ?? x.url, { kind: 'url', projectId: pid, url: x.domains[0] ? `https://${x.domains[0]}/` : x.url, title: x.name, siteId: x.id }))}{rest(l.length, 8)}</>;
  }
  if (id === 'links') {
    const l = mine(s.links), top = [...l.filter((x) => x.pinned), ...l.filter((x) => !x.pinned)].slice(0, Math.max(5, l.filter((x) => x.pinned).length));
    return <>{top.map((x) => row(x.id, <Icon n={x.pinned ? 'star' : 'links'} fill={x.pinned} />, x.title || host(x.url), null, () => openUrl(pid, x.url, x.title), undefined, undefined, x.url, { kind: 'url', projectId: pid, url: x.url, title: x.title }))}{rest(l.length, top.length)}</>;
  }
  if (id === 'plans') return <>{mine(s.plans).map((x) => row(x.id, <Icon n="plans" />, x.title, <span className="by">{x.next ? when(x.next) : t('plan.off')}</span>, () => openProject(pid, 'plans')))}</>;
  if (id === 'contacts') return <>{mine(s.contacts).map((c) => row(c.id, <Icon n="contacts" />, c.name, <span className="by">{c.role || c.company}</span>, () => openProject(pid, 'contacts'), undefined, undefined, undefined, { kind: 'contact', id: c.id }))}</>;
  return <>{mine(s.meetings).slice(0, 6).map((m) => row(m.id, <Icon n={m.audio.length ? 'sound' : m.videos.length ? 'video' : 'camera'} />, m.name, <Age at={m.at} />, () => openMeeting(m.id), (e) => showMenu(e, clean([{ label: t('menus.openBeside'), run: () => openMeeting(m.id, { side: true }) }, r.work && { label: t('menus.giveToAgent'), run: () => void giveMeeting(m.id, m.name, pid) }, !r.far && { label: t('menus.openFolder'), run: () => api.revealMeeting(m.id) }])), undefined, undefined, { kind: 'meeting', id: m.id }))}{rest(d.count.meetings, 6)}</>;
}
export const KIND_ICON: Record<string, string> = { image: 'assets', video: 'video', audio: 'sound', html: 'sitebin', model: 'cube' };

function SessionRow({ x }: { x: Session }) {
  const { ui } = useStore();
  return (
    <li>
      <div className={`row item session ${ui.active.sessionId === x.id ? 'current' : ''} ${x.live ? '' : 'parked'}`} onContextMenu={(e) => showMenu(e, sessionMenu(x))}>
        <button className="main" data-row {...drag({ kind: 'session', id: x.id })} onClick={() => openSession(x.id)} title={`${x.title}\n${statusText(x)}\n${x.cwd}${x.lastPrompt ? '\n\n' + t('sidebar.lastPrompt', { prompt: x.lastPrompt }) : ''}`}>
          <StatusIcon s={x} /><span className="name">{x.title}</span><span className="sr">, {statusText(x)}</span>
          {x.keep && <Icon n="keep" size={12} />}{x.live?.where === 'extern' && <span className="where" title={t('sidebar.elsewhere')}><Icon n="external" size={12} /></span>}
          <Age at={x.lastActivity} />
        </button>
        <span className="acts"><IconButton mouseOnly n="dots" label={t('common.moreAbout', { name: x.title })} onClick={(e) => showMenu(e, sessionMenu(x))} /></span>
      </div>
    </li>
  );
}

function Resizer() {
  const { ui } = useStore();
  const from = useRef(0);
  const set = (w: number) => setUi({ sidebar: Math.max(240, Math.min(560, w)) });
  return <div className="resizer" role="separator" aria-orientation="vertical" aria-label={t('sidebar.resize')} aria-valuenow={ui.sidebar} aria-valuemin={240} aria-valuemax={560} tabIndex={0}
    onKeyDown={(e) => { if (e.key === 'ArrowLeft') set(ui.sidebar - 16); if (e.key === 'ArrowRight') set(ui.sidebar + 16); }}
    onPointerDown={(e) => { from.current = ui.sidebar - e.clientX; e.currentTarget.setPointerCapture(e.pointerId); }}
    onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) set(from.current + e.clientX); }} />;
}
