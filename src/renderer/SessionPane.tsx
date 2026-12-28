import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { t } from '../shared/i18n';
import type { Project, Session } from '../shared/types';
import { Button, Empty, IconButton, Token } from './bits';
import { Icon } from './icons';
import { api, showMenu, state, useStore } from './store';
import { getTerm, mount, termOf, type LiveTerm } from './terminals';
import { assetFor, focusPane, giveTo, openProject, park, read, wake } from './dock-api';
import { sessionMenu } from './menus';
import { FindBar, useTermFinder } from './FindBar';
import { LimitNote } from './PlanPane';
import { contactText, gb, quote, statusText, withKeys } from './format';
import { keysOf } from '../shared/tasten';
import { LinkMark, PeerName } from './RemotePane';
import { rightsOf, whyNot, type Rights } from './rights';
import { Reader } from './Reader';
import { shown } from './senden';

/** Das Projekt, wie es zuletzt zu sehen war: Entzieht es der andere PC, bleiben Name und Marke stehen */
function useProject(id: string): Project | undefined {
  const now = useStore().state.projects.find((v) => v.id === id), last = useRef(now);
  if (now) last.current = now;
  return last.current?.id === id ? last.current : undefined;
}
const Crumb = ({ p }: { p?: Project }) => p && <button className="crumb" onClick={() => openProject(p.id)} title={t('session.openProject', { name: p.name })}><Token p={p} size={20} /><span>{p.name}<PeerName p={p} sr /></span></button>;

export function SessionPane({ params, api: panel }: IDockviewPanelProps<{ sessionId: string; projectId?: string; ptyId?: string }>) {
  const { state: s, ui } = useStore();
  const x = s.sessions.find((v) => v.id === params.sessionId);
  const ptyId = x?.ptyId ?? (x ? undefined : params.ptyId);
  const projectId = x?.projectId ?? params.projectId ?? '';
  const [, tick] = useState(0);
  const last = useRef<LiveTerm | undefined>(undefined);
  if (ptyId) last.current = getTerm(ptyId, projectId);
  const lt = last.current;
  useEffect(() => { if (!lt) return; const f = () => tick((n) => n + 1); lt.onChange.add(f); return () => { lt.onChange.delete(f); }; }, [lt]);
  useEffect(() => { if (x) panel.setTitle(x.title); }, [x?.title]);

  const failed = !!lt?.exited?.early;
  const p = useProject(projectId), r = rightsOf(params.sessionId);
  // Ohne Leitung nennt der Stand kein Terminal, und das bisherige bleibt stehen. Steht sie, gilt er: Von einem Terminal im Hintergrund, das drüben zu Ende ging, kommt sonst nichts
  const alive = !!lt && !lt.exited && (!!ptyId || !x || !r.online);
  // Wer über die Suche an eine frühere Stelle gesprungen ist, liest dort, auch wenn die Sitzung ein Terminal hat
  const spot = ui.spots[params.sessionId];
  const ready = !!lt && (lt.hasContent || (!!x?.live && x.live.status !== 'starting')), reading = !!x && !!ui.reading[x.id];
  const showTerm = !spot && !!lt && (failed || (alive && !reading)) && ready;
  useEffect(() => { if (showTerm) shown(params.sessionId); }, [showTerm, params.sessionId]);
  return (
    <div className="pane session-pane">
      <div className="pane-head">
        <Crumb p={p} />
        {r.far ? <span className="path" title={x?.cwd}>{x?.cwd}</span> : <button className="path" onClick={() => api.revealPath(x?.cwd ?? '')} title={t('session.showFolder')}>{x?.cwd}</button>}
        <span className="grow" />
        {x?.live && <span className="state-note">{statusText(x)}{x.live.memMB ? `, ${gb(x.live.memMB)}` : ''}</span>}
        {x && alive && !failed && (ready || reading) && <div className="seg view-seg" role="group" aria-label={t('session.views')} title={withKeys('session.viewTip', keysOf('view')).label}>
          {([[true, 'terminal', 'session.viewTerm'], [false, 'doc', 'session.history']] as const).map(([is, icon, name]) => <button key={name} type="button" aria-pressed={showTerm === is} aria-label={t(name)} onClick={(e) => read(x.id, !is, e.detail > 0)}><Icon n={icon} /><span>{t(name)}</span></button>)}</div>}
        {r.work && x && <Button kind="quiet" icon="give" onClick={(e) => giveMenu(e, projectId, x)} title={t('session.handOverTitle')}>{t('session.handOver')}</Button>}
        {r.work && x?.live?.where === 'hier' && <Button kind="quiet" icon="park" onClick={() => void park([x.id])} title={t('session.parkTitle')}>{t('session.park')}</Button>}
        {x && <IconButton n="dots" label={t('session.more')} onClick={(e) => showMenu(e, sessionMenu(x))} />}
      </div>
      {showTerm ? <><TermView lt={lt!} active={panel} projectId={projectId} r={r} />{!r.work && <Closed r={r} />}</>
        : x ? <Reader s={x} panel={panel} r={r} spot={spot} term={alive && ready} waking={!spot && r.work && ((alive && !ready) || !!ui.starting[x.id])} />
          : r.online ? <div className="note">{r.far ? t('session.goneThere', { name: r.pc }) : t('session.gone')}</div> : <Empty title={t('remote.farAwayTitle', { name: r.pc })}>{t('session.farGone')}</Empty>}
      {x && !spot && <LimitNote s={x} />}
      {failed && r.work && <div className="term-end"><span>{t('session.endedEarly')}</span><Button onClick={() => { if (x) { last.current = undefined; void wake(x.id); } }}>{t('session.retry')}</Button></div>}
    </div>
  );
}

/** Steht dort, wo man sonst schreibt, und sagt, warum das hier nicht geht. */
export const Closed = ({ r, why = whyNot(r) }: { r: Rights; why?: string }) => <div className="composer"><p className="closed" role="status">{r.online ? <Icon n="eye" /> : <LinkMark is="off" />}{why}</p></div>;

/** Was das Projekt hat, landet per Klick in der Eingabe, abgeschickt wird nichts. */
function giveMenu(e: React.MouseEvent, projectId: string, x: Session): void {
  const mine = <T extends { projectId: string }>(l: T[], n: number) => l.filter((v) => v.projectId === projectId).slice(0, n);
  const put = (text: string) => { if (text) giveTo(x.id, text); };
  const meetings = mine(state.meetings, 5), assets = mine(state.assets, 6), contacts = mine(state.contacts, 6);
  const r = e.currentTarget.getBoundingClientRect();
  showMenu({ clientX: r.left, clientY: r.bottom + 4, preventDefault() {} }, [
    { label: t('session.addFile'), run: () => void api.pickAssets(projectId) },
    ...(meetings.length ? [null, ...meetings.map((m) => ({ label: t('session.giveMeeting', { name: m.name }), run: () => void api.meetingProtocol(m.id).then((f) => put(f && t('session.giveMeetingText', { file: quote(f) }))) }))] : []),
    ...(assets.length ? [null, ...assets.map((a) => ({ label: a.name, run: () => void assetFor(a.id, x.id).then(put) }))] : []),
    ...(contacts.length ? [null, ...contacts.map((c) => ({ label: t('session.giveContact', { name: c.name }), run: () => put(contactText(c)) }))] : []),
  ]);
}

export function TermView({ lt, active, projectId, r }: { lt: LiveTerm; active: IDockviewPanelProps['api']; projectId: string; r: Rights }) {
  const work = r.work && !lt.exited; // was zu Ende ist, nimmt nichts mehr an
  const host = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(active.isVisible);
  const [over, setOver] = useState(false);
  const finder = useTermFinder(lt), [, tick] = useState(0);
  useEffect(() => { const f = () => tick((n) => n + 1); lt.onChange.add(f); return () => { lt.onChange.delete(f); }; }, [lt]);
  useEffect(() => { const d = active.onDidVisibilityChange((e) => setVisible(e.isVisible)); return () => d.dispose(); }, [active]);
  useLayoutEffect(() => { if (visible && host.current) return mount(lt, host.current); }, [lt, visible]);
  // Sonst nur ansehen: Tasten, Einfügen und Ablegen enden hier; Auswählen, Kopieren, Suchen und Blättern gehen
  useEffect(() => { lt.term.options.disableStdin = !work; lt.term.options.cursorBlink = work; }, [lt, work]);
  const mute = work ? {} : {
    onKeyDownCapture: (e: React.KeyboardEvent) => { if ((e.ctrlKey && !e.altKey && e.key.toLowerCase() === 'v') || (e.shiftKey && e.key === 'Enter')) { e.preventDefault(); e.stopPropagation(); } },
    onContextMenuCapture: (e: React.MouseEvent) => { if (!lt.term.hasSelection()) { e.preventDefault(); e.stopPropagation(); } },
  };
  useEffect(() => {
    if (visible && active.isActive) focusPane();
  }, [lt, active, visible]);
  return (
    <div className={`term ${over ? 'drop' : ''} ${lt.exited ? 'ended' : ''}`} {...mute}
      onDragOver={(e) => { if (work && e.dataTransfer.types.includes('Files')) { e.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
      onDrop={(e) => { if (!work || !e.dataTransfer.files.length) return; e.preventDefault(); setOver(false); void dropFiles(e, projectId).then((files) => { if (files.length) lt.term.paste(files.map(quote).join(' ') + ' '); lt.term.focus(); }); }}>
      <FindBar id={active.id} finder={finder} />
      <div className="term-host" ref={host} />
      {lt.sizedBy && !lt.exited && !r.work && <p className="term-size still">{t('session.sizedByOnly', { name: lt.sizedBy })}</p>}
      {lt.sizedBy && !lt.exited && r.work && <button type="button" className="term-size" onClick={() => { api.write(lt.ptyId, ''); lt.term.focus(); }}>{t('session.sizedBy', { name: lt.sizedBy })}</button>}
      {over && <div className="drop-note">{t('session.dropNote')}</div>}
    </div>
  );
}
export async function dropFiles(e: React.DragEvent, projectId: string): Promise<string[]> {
  return api.addAssets(projectId, [...e.dataTransfer.files].map((f) => api.pathOf(f)).filter(Boolean));
}

export function ShellPane({ params, api: panel }: IDockviewPanelProps<{ ptyId: string; projectId: string }>) {
  const { state: s } = useStore();
  const [, tick] = useState(0);
  const lt = termOf(params.ptyId) ?? getTerm(params.ptyId, params.projectId);
  const p = useProject(params.projectId), r = rightsOf(params.projectId);
  // Fehlt auch sein Projekt, ist es entzogen. Ist das Projekt da und nur das Terminal nicht, ging es zu Ende
  const taken = !!lt.exited?.away && !s.projects.some((v) => v.id === params.projectId);
  useEffect(() => { const f = () => tick((n) => n + 1); lt.onChange.add(f); return () => { lt.onChange.delete(f); }; }, [lt]);
  return (
    <div className="pane session-pane">
      <div className="pane-head"><Crumb p={p} /><span className="grow" />{lt.exited && <span className="state-note">{t(taken ? 'session.unshared' : 'session.ended')}</span>}</div>
      <TermView lt={lt} active={panel} projectId={params.projectId} r={r} />{taken && r.online ? <Closed r={r} why={t('session.unsharedText', { name: r.pc })} /> : !r.work && <Closed r={r} />}
    </div>
  );
}
