import { useMemo, useState } from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { getLang, t } from '../shared/i18n';
import type { Asset, RunningApp, Session } from '../shared/types';
import { Age, arrowNav, Button, copyText, Empty, IconButton, StatusIcon, Token } from './bits';
import { Icon } from './icons';
import { Plans } from './PlanPane';
import { PeerName } from './RemotePane';
import { api, removed, showDialog, showMenu, useStore, wb, type Section } from './store';
import { openAsset, openMeeting, openOutside, openRecorder, openSession, openShell, openUrl } from './dock-api';
import { assetMenu, clean, giveMeeting, projectMenu, sessionMenu } from './menus';
import { KIND_ICON, SECTIONS } from './Sidebar';
import { dropFiles } from './SessionPane';
import { bytes, clock, dateTime, dayGroup, gb, host, shellName, statusText } from './format';
import { basename } from '../shared/projects';
import { drag } from './drag';
import { rightsOf, whyNot } from './rights';
import { canRecord, mod } from './system';

export function ProjectPane({ params, api: panel }: IDockviewPanelProps<{ projectId: string; section: Section }>) {
  const { state: s } = useStore();
  const p = s.projects.find((x) => x.id === params.projectId), sec = params.section, r = rightsOf(params.projectId);
  // Von einem anderen PC: Ob es das Projekt dort noch gibt oder es nur nicht mehr freigegeben ist, sagt er nicht
  if (!p) return <div className="pane">{!r.far ? <Empty title={t('project.gone')}>{t('project.goneText')}</Empty> : r.online ? <Empty title={t('project.notShown', { name: r.pc })}>{t('remote.errRefused')}</Empty> : <Empty title={t('project.farAway')}>{t('project.farAwayText', { name: r.pc })}</Empty>}</div>;
  const n = (k: Section): number => (k === 'agents' ? s.sessions : k === 'contacts' ? s.contacts : s[k]).filter((x: { projectId: string }) => x.projectId === p.id).length;
  return (
    <div className="pane page" onDragOver={(e) => { if (r.work && e.dataTransfer.types.includes('Files')) e.preventDefault(); }} onDrop={(e) => { if (r.work && e.dataTransfer.files.length) { e.preventDefault(); void dropFiles(e, p.id); panel.updateParameters({ projectId: p.id, section: 'assets' }); } }}>
      <header className="page-head">
        <Token p={p} size={52} />
        <div className="page-title"><h2>{p.name}</h2>{p.peer ? <p className="peer-line"><PeerName p={p} /><span className="path">{p.root}</span></p> : <button className="path" onClick={() => api.revealPath(p.root)} title={t('project.showFolder')}>{p.root}</button>}</div>
        <span className="grow" />
        {!r.work ? <p className="far-why">{whyNot(r)}</p> : <><Button kind="main" icon="plus" onClick={() => showDialog({ kind: 'newAgent', projectId: p.id })}>{t('project.newAgent')}</Button>
        <Button icon="terminal" onClick={() => void openShell(p.id, p.root)}>{shellName(p.root)}</Button></>}
        <IconButton n="dots" label={t('common.moreAbout', { name: p.name })} onClick={(e) => showMenu(e, projectMenu(p))} />
      </header>
      <div className="tabs" role="tablist" aria-label={t('project.sections')} onKeyDown={(e) => { const i = SECTIONS.findIndex((x) => x.id === sec), d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { const nx = SECTIONS[(i + d + SECTIONS.length) % SECTIONS.length]; panel.updateParameters({ projectId: p.id, section: nx.id }); requestAnimationFrame(() => document.getElementById(`tab-${nx.id}`)?.focus()); } }}>
        {SECTIONS.map((x) => <button key={x.id} id={`tab-${x.id}`} role="tab" aria-selected={x.id === sec} tabIndex={x.id === sec ? 0 : -1} onClick={() => panel.updateParameters({ projectId: p.id, section: x.id })}>{x.label}{n(x.id) > 0 && <span className="num">{n(x.id)}</span>}</button>)}
      </div>
      <div className="page-body" role="tabpanel" aria-labelledby={`tab-${sec}`} tabIndex={0}>
        {!r.online && !n(sec) ? <Empty title={t('project.farAway')}>{t('project.farAwayText', { name: r.pc })}</Empty> : <>
          {sec === 'agents' && <Agents projectId={p.id} />}{sec === 'assets' && <Assets projectId={p.id} />}{sec === 'apps' && <Apps projectId={p.id} />}{sec === 'sitebin' && <Sites projectId={p.id} />}
          {sec === 'links' && <Links projectId={p.id} />}{sec === 'contacts' && <Contacts projectId={p.id} />}{sec === 'meetings' && <Meetings projectId={p.id} />}{sec === 'plans' && <Plans projectId={p.id} />}</>}
      </div>
    </div>
  );
}

/** Sitzungsliste mit letzter Frage, gruppiert nach Tagen; auch auf der Tafel benutzt. */
export function SessionTable({ list, withProject, flat }: { list: Session[]; withProject?: boolean; flat?: boolean }) {
  const { state: s } = useStore();
  const groups = useMemo<[string, Session[]][]>(() => { if (flat) return [['', list]]; const m = new Map<string, Session[]>(); for (const x of list) { const g = dayGroup(x.lastActivity); m.set(g, [...(m.get(g) ?? []), x]); } return [...m]; }, [list, flat, getLang()]);
  const [limit, setLimit] = useState(60);
  let shown = 0;
  return (
    <div className="sessions" onKeyDown={arrowNav}>
      {groups.map(([g, l]) => {
        const part = l.slice(0, Math.max(0, limit - shown));
        shown += part.length;
        return part.length ? (
          <section key={g}>{g && <h3>{g}</h3>}<ul>{part.map((x) => (
            <li key={x.id} className={x.live ? '' : 'parked'} onContextMenu={(e) => showMenu(e, sessionMenu(x))}>
              <button data-row {...drag({ kind: 'session', id: x.id })} onClick={(e) => openSession(x.id, { side: mod(e) })} title={`${x.title}\n${x.cwd}${x.lastPrompt ? `\n\n${t('project.lastPrompt', { text: x.lastPrompt })}` : ''}`}>
                {withProject && <Token p={s.projects.find((p) => p.id === x.projectId)} size={26} />}
                <StatusIcon s={x} />
                <span className="two"><strong>{x.title}</strong><span>{x.lastPrompt || t('project.noPrompt')}</span></span>
                <span className="meta">{x.live || x.lost === 'busy' ? <>{statusText(x)}{x.live?.memMB ? <small>{gb(x.live.memMB)}</small> : null}</> : null}</span>
                <span className="folder" title={x.cwd}>{withProject ? s.projects.find((p) => p.id === x.projectId)?.name : basename(x.cwd)}</span>
                <Age at={x.lastActivity} />
              </button>
              <IconButton n="dots" label={t('common.moreAbout', { name: x.title })} onClick={(e) => showMenu(e, sessionMenu(x))} />
            </li>))}</ul></section>) : null;
      })}
      {list.length > limit && <Button onClick={() => setLimit(limit + 200)}>{t('project.moreSessions', { n: list.length - limit })}</Button>}
    </div>
  );
}

function Agents({ projectId }: { projectId: string }) {
  const { state: s } = useStore();
  const list = s.sessions.filter((x) => x.projectId === projectId);
  if (!list.length) return <Empty title={t('project.agentsEmpty')} action={rightsOf(projectId).work && <Button kind="main" icon="plus" onClick={() => showDialog({ kind: 'newAgent', projectId })}>{t('project.newAgent')}</Button>}>{t('project.agentsEmptyText')}</Empty>;
  return <SessionTable list={list} />;
}

function Assets({ projectId }: { projectId: string }) {
  const { state: s } = useStore();
  const [by, setBy] = useState<'alle' | 'du' | 'claude'>('alle'), [q, setQ] = useState(''), [max, setMax] = useState(60);
  const all = s.assets.filter((a) => a.projectId === projectId);
  const list = all.filter((a) => (by === 'alle' || a.by === by) && a.name.toLowerCase().includes(q.toLowerCase()));
  const images = list.filter((a) => a.kind === 'image' || a.kind === 'video'), docs = list.filter((a) => a.kind !== 'image' && a.kind !== 'video');
  const { work, far, pc } = rightsOf(projectId), add = work && <Button icon="plus" onClick={() => void api.pickAssets(projectId)}>{t('project.assetsAdd')}</Button>;
  if (!all.length) return <Empty title={t('project.assetsEmpty')} action={add}>{work && t('project.assetsEmptyText')}</Empty>;
  return (
    <>
      <div className="bar"><div className="seg" role="group" aria-label={t('project.origin')}>{([['alle', 'project.originAll'], ['du', 'project.originYou'], ['claude', 'project.originClaude']] as const).map(([k, l]) => <button key={k} aria-pressed={by === k} onClick={() => setBy(k)}>{far && k === 'du' ? t('project.originThere', { name: pc }) : t(l)}</button>)}</div>
        <input className="filter" type="search" placeholder={t('project.assetsFilter')} aria-label={t('project.assetsFilterLabel')} value={q} onChange={(e) => setQ(e.target.value)} /><span className="grow" />{add}</div>
      {images.length > 0 && <section><h3>{t('project.images')}</h3><ul className="sheet">{images.slice(0, max).map((a) => <Thumb key={a.id} a={a} />)}</ul>{images.length > max && <Button onClick={() => setMax(max + 120)}>{t('project.moreImages', { n: images.length - max })}</Button>}</section>}
      {docs.length > 0 && <section><h3>{t('project.documents')}</h3><table className="table"><thead><tr><th>{t('project.name')}</th><th>{t('project.from')}</th><th className="r">{t('project.size')}</th><th>{t('project.when')}</th><th><span className="sr">{t('project.actions')}</span></th></tr></thead><tbody>
        {docs.slice(0, 300).map((a) => <tr key={a.id} onContextMenu={(e) => showMenu(e, assetMenu(a))}><td><button className="cell-link" onClick={() => openAsset(a.id)} title={a.path}><Icon n={KIND_ICON[a.kind] ?? 'doc'} /><span>{a.name}</span></button></td><td>{a.by !== 'du' ? 'Claude' : far ? pc : t('project.fromYou')}</td><td className="r">{bytes(a.size)}</td><td><Age at={a.at} /></td><td><IconButton n="dots" label={t('common.moreAbout', { name: a.name })} onClick={(e) => showMenu(e, assetMenu(a))} /></td></tr>)}
      </tbody></table></section>}
      {!list.length && <p className="note">{t('project.assetsNoMatch')}</p>}
    </>
  );
}
function Thumb({ a }: { a: Asset }) {
  const [bad, setBad] = useState(false);
  return <li onContextMenu={(e) => showMenu(e, assetMenu(a))}><button {...drag({ kind: 'asset', id: a.id })} onClick={() => openAsset(a.id)} title={`${a.name}\n${a.path || t('project.fromChat')}\n${dateTime(a.at)}`}>
    {bad ? <span className="no-thumb"><Icon n={KIND_ICON[a.kind] ?? 'doc'} size={26} /></span> : <img loading="lazy" src={wb(`thumb/${encodeURIComponent(a.id)}`)} alt="" onError={() => setBad(true)} />}
    <span className="cap"><span>{a.name}</span></span></button></li>;
}

function Apps({ projectId }: { projectId: string }) {
  const { state: s } = useStore();
  const { work } = rightsOf(projectId), list = s.apps.filter((x) => x.projectId === projectId), scripts = work ? s.scripts.filter((x) => x.projectId === projectId) : [];
  const startedBy = (a: RunningApp) => { const title = s.sessions.find((x) => x.id === a.sessionId)?.title; return !a.sessionId ? a.process : title ? t('project.appBySession', { process: a.process, title }) : t('project.appBySomeSession', { process: a.process }); };
  return (
    <>
      {list.length > 0 ? <ul className="plain">{list.map((a) => <li key={a.id}><span className="on" />{work ? <button className="big-link" {...drag({ kind: 'url', projectId, url: a.url, title: a.title })} onClick={() => openUrl(projectId, a.url, a.title)}>{a.title}</button> : <strong>{a.title}</strong>}<span className="path">localhost:{a.port}</span><span className="soft">{startedBy(a)}</span><span className="grow" />{work && <><Button onClick={() => openUrl(projectId, a.url, a.title, { side: true })} icon="split">{t('project.openBeside')}</Button><IconButton n="external" label={t('project.appExternal', { name: a.title })} onClick={() => void openOutside(projectId, a.url)} /></>}</li>)}</ul>
        : <Empty title={t('project.appsEmpty')}>{t('project.appsEmptyText')}</Empty>}
      {!work && list.length > 0 && <p className="note">{t('project.farApps')}</p>}
      {scripts.length > 0 && <section><h3>{t('project.scripts')}</h3><ul className="plain">{scripts.map((x) => <li key={x.dir}><Icon n="play" /><strong>{x.command}</strong><span className="path">{x.dir}</span><span className="grow" /><Button onClick={() => void openShell(projectId, x.dir, x.command)}>{t('project.scriptStart')}</Button></li>)}</ul></section>}
    </>
  );
}

function Sites({ projectId }: { projectId: string }) {
  const { state: s } = useStore();
  const list = s.sitebin.filter((x) => x.projectId === projectId);
  const [shown, setShown] = useState<Record<string, string>>({});
  const { work } = rightsOf(projectId), add = work && <Button icon="plus" onClick={() => showDialog({ kind: 'site', projectId })}>{t('project.siteAdd')}</Button>;
  if (!list.length) return <Empty title={t('project.sitesEmpty')} action={add}>{t('project.sitesEmptyText')}</Empty>;
  return (
    <>
      {add && <div className="bar"><span className="grow" />{add}</div>}
      <table className="table"><thead><tr><th>{t('project.site')}</th><th>{t('project.siteAddress')}</th><th>{t('project.sitePassword')}</th><th>{t('project.siteLast')}</th><th><span className="sr">{t('project.actions')}</span></th></tr></thead><tbody>
        {list.map((x) => { const u = x.domains[0] ? `https://${x.domains[0]}/` : x.url; return (
          <tr key={x.id}>
            <td><button className="cell-link" {...drag({ kind: 'url', projectId, url: u, title: x.name, siteId: x.id })} onClick={() => openUrl(projectId, u, x.name, { siteId: x.id })}><Icon n="sitebin" /><span>{x.name}</span></button></td>
            <td><button className="path" title={t('project.copyAddress')} onClick={() => copyText(u, t('project.addressCopied'))}>{host(u)}</button>{x.domains.length > 1 && <small className="soft"> {t('project.siteMoreDomains', { n: x.domains.length - 1 })}</small>}</td>
            <td className="pw">{x.hasPassword && work ? <><code>{shown[x.id] ?? '••••••••'}</code><IconButton n="eye" label={t(shown[x.id] ? 'project.passwordHide' : 'project.passwordShow')} active={!!shown[x.id]} onClick={() => { if (shown[x.id]) { const { [x.id]: _o, ...r } = shown; setShown(r); } else void api.sitePassword(x.id).then((v) => setShown({ ...shown, [x.id]: v })); }} /><IconButton n="copy" label={t('project.passwordCopy')} onClick={() => void api.copySitePassword(x.id)} /></> : x.isProtected && !work ? <span className="soft">{t('project.passwordProtected')}</span> : x.isProtected ? <button className="cell-link" onClick={() => showDialog({ kind: 'site', projectId, id: x.id })}><span>{t('project.passwordMissing')}</span></button> : <span className="soft">{t('project.passwordNone')}</span>}</td>
            <td>{x.at ? <Age at={x.at} /> : ''}</td>
            <td><IconButton n="dots" label={t('common.moreAbout', { name: x.name })} onClick={(e) => showMenu(e, clean([{ label: t('project.openBeside'), run: () => openUrl(projectId, u, x.name, { siteId: x.id, side: true }) }, { label: t('project.openExternal'), run: () => api.openExternal(u) }, !!x.editUrl && { label: t('project.siteEdit'), run: () => api.openExternal(x.editUrl) }, { label: t('project.giveAgentMenu'), run: () => showDialog({ kind: 'give', projectId, what: x.name, text: x.editUrl ? t('project.siteGiveEdit', { name: x.name, url: u, id: x.editUrl.split('/').pop() ?? '' }) : t('project.siteGive', { name: x.name, url: u }) }) }, null, work && { label: t('project.siteChange'), run: () => showDialog({ kind: 'site', projectId, id: x.id }) }, work && { label: t('project.siteRemove'), run: () => { api.removeSite(x.id); removed(x.id, t('project.siteRemoved', { name: x.name })); } }]))} /></td>
          </tr>); })}
      </tbody></table>
    </>
  );
}

function Links({ projectId }: { projectId: string }) {
  const { state: s } = useStore();
  const [q, setQ] = useState('');
  const all = s.links.filter((x) => x.projectId === projectId), list = all.filter((x) => `${x.title} ${x.url}`.toLowerCase().includes(q.toLowerCase()));
  const pinned = list.filter((x) => x.pinned), rest = list.filter((x) => !x.pinned);
  const { work } = rightsOf(projectId), add = work && <Button icon="plus" onClick={() => showDialog({ kind: 'link', projectId })}>{t('project.linkAdd')}</Button>;
  if (!all.length) return <Empty title={t('project.linksEmpty')} action={add}>{work && t('project.linksEmptyText')}</Empty>;
  const row = (x: (typeof all)[number]) => (
    <li key={x.id}>{work && <IconButton n="star" label={t(x.pinned ? 'project.linkUnpin' : 'project.linkPin')} active={x.pinned} className={x.pinned ? 'gold' : ''} onClick={() => api.pinLink(x.id, !x.pinned)} />}
      <button className="link-main" {...drag({ kind: 'url', projectId, url: x.url, title: x.title })} onClick={(e) => openUrl(projectId, x.url, x.title, { side: mod(e) })} title={x.url}><strong>{x.title || host(x.url)}</strong><span>{x.url.replace(/^https?:\/\/(www\.)?/, '')}</span></button><Age at={x.at} />
      <IconButton n="dots" label={t('common.moreAbout', { name: x.title || host(x.url) })} onClick={(e) => showMenu(e, clean([{ label: t('project.openExternal'), run: () => void openOutside(projectId, x.url) }, { label: t('project.copyAddress'), run: () => copyText(x.url, t('project.addressCopied')) }, { label: t('project.giveAgentMenu'), run: () => showDialog({ kind: 'give', projectId, what: x.title || host(x.url), text: x.url }) }, !!x.sessionId && { label: t('project.linkSession'), run: () => openSession(x.sessionId!) }, null, work && { label: t('project.edit'), run: () => showDialog({ kind: 'link', projectId, id: x.id }) }, work && { label: t('project.remove'), run: () => { api.removeLink(x.id); removed(x.id, t('project.linkRemoved')); } }]))} /></li>);
  return (
    <>
      <div className="bar"><input className="filter" type="search" placeholder={t('project.linksSearch')} aria-label={t('project.linksSearch')} value={q} onChange={(e) => setQ(e.target.value)} /><span className="grow" />{add}</div>
      {pinned.length > 0 && <section><h3>{t('project.linksPinned')}</h3><ul className="link-list">{pinned.map(row)}</ul></section>}
      {rest.length > 0 && <section><h3>{t('project.linksFound')}</h3><ul className="link-list">{rest.slice(0, 200).map(row)}</ul></section>}
      {!list.length && <p className="note">{t('project.linksNoMatch')}</p>}
    </>
  );
}

function Contacts({ projectId }: { projectId: string }) {
  const { state: s } = useStore();
  const list = s.contacts.filter((x) => x.projectId === projectId);
  const { work } = rightsOf(projectId), add = work && <Button icon="plus" onClick={() => showDialog({ kind: 'contact', projectId })}>{t('project.contactAdd')}</Button>;
  if (!list.length) return <Empty title={t('project.contactsEmpty')} action={add}>{work && t('project.contactsEmptyText')}</Empty>;
  return (
    <>
      {add && <div className="bar"><span className="grow" />{add}</div>}
      <ul className="people">{list.map((c) => (
        <li key={c.id}><div><h3>{c.name}</h3><p className="soft">{[c.role, c.company].filter(Boolean).join(', ')}</p></div>
          <div className="reach">{c.email && <button className="path" onClick={() => api.openExternal(`mailto:${c.email}`)}>{c.email}</button>}{c.phone && <button className="path" onClick={() => api.openExternal(`tel:${c.phone.replace(/[^\d+]/g, '')}`)}>{c.phone}</button>}</div>
          <p className="person-note">{c.note}</p>
          {(work || c.email) && <IconButton n="dots" label={t('common.moreAbout', { name: c.name })} onClick={(e) => showMenu(e, clean([work && { label: t('project.edit'), run: () => showDialog({ kind: 'contact', projectId, id: c.id }) }, !!c.email && { label: t('project.copyEmail'), run: () => copyText(c.email, t('project.addressCopied')) }, null, work && { label: t('project.remove'), danger: true, run: () => { api.removeContact(c.id); removed(c.id, t('project.contactRemoved', { name: c.name })); } }]))} />}</li>))}</ul>
    </>
  );
}

function Meetings({ projectId }: { projectId: string }) {
  const { state: s } = useStore();
  const list = s.meetings.filter((x) => x.projectId === projectId);
  const r = rightsOf(projectId), add = r.may && (canRecord() || !r.far) && <>{!r.far && <Button icon="links" onClick={() => void api.linkMeeting(projectId).then((m) => { if (m) openMeeting(m); })}>{t(canRecord() ? 'project.meetingLink' : 'project.meetingLinkOnly')}</Button>}{canRecord() && <Button kind="main" icon="meetings" onClick={() => openRecorder(projectId)}>{t('project.meetingRecord')}</Button>}</>;
  if (!list.length) return <Empty title={t('project.meetingsEmpty')} action={add && <div className="actions">{add}</div>}>{r.may && (canRecord() ? t('project.meetingsEmptyText') : r.far ? t('project.meetingsEmptyFar', { name: r.pc }) : t('project.meetingsEmptyLink'))}</Empty>;
  return (
    <>
      {add && <div className="bar"><span className="grow" />{add}</div>}
      <ul className="plain">{list.map((m) => <li key={m.id}><Icon n={m.audio.length ? 'sound' : m.videos.length ? 'video' : 'camera'} /><button className="big-link" {...drag({ kind: 'meeting', id: m.id })} onClick={() => openMeeting(m.id)}>{m.name}</button>
        <span className="soft">{[m.durationS && clock(m.durationS), m.videos.length && t('project.videos', { n: m.videos.length }), m.shots.length && t('project.screenshots', { n: m.shots.length }), !m.audio.length && t('project.noSound'), m.transcript && t('project.withTranscript')].filter(Boolean).join(', ')}</span>
        <span className="grow" /><Age at={m.at} />{r.work && <Button icon="give" onClick={() => void giveMeeting(m.id, m.name, projectId)}>{t('project.giveAgent')}</Button>}</li>)}</ul>
    </>
  );
}
