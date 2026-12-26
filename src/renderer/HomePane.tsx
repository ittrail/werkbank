import { useMemo, useState } from 'react';
import { t, tx } from '../shared/i18n';
import { T } from './T';
import { Button, Kbd, Token } from './bits';
import { api, needsYou, setUi, showDialog, showMenu, useStore } from './store';
import { openProject } from './dock-api';
import { peerLabel, PeerName } from './RemotePane';
import { peerOf } from '../shared/peer';
import { keysOf } from '../shared/tasten';
import { projectMenu } from './menus';
import { useProjects } from './Sidebar';
import { SessionTable } from './ProjectPane';
import { dateTime, gb } from './format';

/** Die Tafel: oben hängen die Projektmarken wie am Werkzeugbrett, darunter alle Sitzungen nach Dringlichkeit. */
export function HomePane() {
  const { state: s, ui } = useStore();
  const data = useProjects(s);
  const [pick, setPick] = useState('');
  const tokens = useMemo(() => [...data.values()].filter((d) => !d.p.hidden && (d.p.pinned || d.sessions.some((x) => x.live) || Date.now() - d.p.lastActivity < 14 * 864e5)).sort((a, b) => Number(b.p.pinned) - Number(a.p.pinned) || b.p.lastActivity - a.p.lastActivity).slice(0, 40), [data]);
  const list = pick ? s.sessions.filter((x) => x.projectId === pick) : s.sessions;
  // Links steht „Braucht dich“ schon; die Tafel wiederholt es nur, wenn die Leiste zu ist
  const lost = list.filter((x) => x.lost && !peerOf(x.id)), cut = lost.filter((x) => x.lost === 'busy').length;
  const needs = ui.sidebarOpen ? [] : needsYou(list), rest = list.filter((x) => !needs.includes(x) && !lost.includes(x));
  const working = rest.filter((x) => x.live && x.live.status !== 'idle' && x.live.status !== 'waiting'), quiet = rest.filter((x) => !working.includes(x));
  return (
    <div className="pane page home">
      <div className="pegs">
        <ul aria-label={t('common.projects')}>{tokens.map((d) => {
          const live = d.sessions.filter((x) => x.live).length, need = d.sessions.some((x) => x.attention), busy = d.sessions.some((x) => x.live && x.live.status === 'busy');
          return <li key={d.p.id}><button aria-pressed={pick === d.p.id} className={`${need ? 'need' : ''} ${live ? '' : 'rest'}`} onClick={() => setPick(pick === d.p.id ? '' : d.p.id)} onDoubleClick={() => { setUi({ open: {} }); openProject(d.p.id); }} onContextMenu={(e) => showMenu(e, projectMenu(d.p))}
            title={`${t(live ? 'home.pegRunning' : 'home.pegIdle', { n: live, project: d.p.name })}${d.p.peer ? `\n${peerLabel(d.p)}` : ''}\n${t('home.pegHint')}`}>
            <span className={busy ? 'swing' : ''}><Token p={d.p} size={46} /></span><span className="peg-name">{d.p.name}<PeerName p={d.p} sr /></span></button></li>;
        })}</ul>
      </div>
      <div className="page-body" tabIndex={0}>
        {pick && <p className="filter-note"><T k="home.only" p={{ project: <strong>{data.get(pick)?.p.name}</strong> }} /> <button className="text-btn" onClick={() => openProject(pick)}>{t('menus.openProject')}</button> <button className="text-btn" onClick={() => setPick('')}>{t('home.showAll')}</button></p>}
        {!ui.introDone && !pick && s.sessions.length > 0 && <Intro />}
        {s.troubles.map((x) => <Block key={x.file + x.kind + x.at} title={t(x.kind === 'unsaved' ? 'home.unsaved' : 'home.damaged')} cls="yellow"><p className="block-note" role="status">{tx(x.text)} {x.kind === 'damaged' && <button className="text-btn" onClick={() => api.dismissTrouble(x.file)}>{t('home.lostDismiss')}</button>}</p></Block>)}
        {lost.length > 0 && <Block title={t('home.lost')}><p className="block-note">{t('home.lostSeen', { when: dateTime(s.lostAt) })} {cut ? t('home.lostCut', { n: cut }) : t('home.lostQuiet')} {t('home.lostHow')} <button className="text-btn" onClick={() => api.dismissLost()}>{t('home.lostDismiss')}</button></p><SessionTable list={[...lost].sort((a, b) => Number(b.lost === 'busy') - Number(a.lost === 'busy') || b.lastActivity - a.lastActivity)} withProject flat /></Block>}
        {needs.length > 0 && <Block title={t('common.needsYou')} cls="yellow"><SessionTable list={needs} withProject flat /></Block>}
        {working.length > 0 && <Block title={t('home.working')}><SessionTable list={working} withProject flat /></Block>}
        <Block title={t(needs.length || working.length ? 'home.rest' : 'home.all')}><SessionTable list={quiet} withProject /></Block>
      </div>
    </div>
  );
}
/** Beim ersten Start: was die App gefunden hat und die drei Handgriffe, die man sonst nicht errät. */
function Intro() {
  const { state: s } = useStore();
  const ext = s.sessions.filter((x) => x.live?.where === 'extern' && !peerOf(x.id)), mem = ext.reduce((n, x) => n + (x.live!.memMB ?? 0), 0);
  return (
    <section className="intro" aria-labelledby="intro">
      <h2 id="intro">{t('home.intro')}</h2>
      <p>{t('home.introFound', { sessions: t('common.sessions', { n: s.sessions.length }), n: s.projects.length })} {t('home.introHow')}</p>
      <dl><div><dt><Kbd k={keysOf('jump')} /></dt><dd>{t('home.introJump')}</dd></div><div><dt>{t('home.introDrag')}</dt><dd>{t('home.introDragText')}</dd></div><div><dt><Kbd k={keysOf('keys')} /></dt><dd>{t('home.introKeys')}</dd></div></dl>
      <div className="actions">{ext.length > 0 && <Button icon="park" onClick={() => showDialog({ kind: 'tidy' })}>{t(mem ? 'home.introOpenMem' : 'home.introOpen', { n: ext.length, mem: gb(mem) })}</Button>}<Button kind="main" onClick={() => setUi({ introDone: true })}>{t('home.introDone')}</Button></div>
    </section>
  );
}
const Block = ({ title, cls = '', children }: { title: string; cls?: string; children: React.ReactNode }) => <section className={`block ${cls}`}><h2>{title}</h2>{children}</section>;
