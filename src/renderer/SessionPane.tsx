import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { t } from '../shared/i18n';
import type { History, Project, Session } from '../shared/types';
import { Button, Empty, IconButton, Token } from './bits';
import { Icon } from './icons';
import { api, setUi, showDialog, showMenu, state, useStore } from './store';
import { getTerm, mount, termOf, type LiveTerm } from './terminals';
import { assetFor, focusPane, giveTo, openProject, park, startAgent, wake } from './dock-api';
import { sessionMenu } from './menus';
import { Markdown } from './Markdown';
import { FindBar, useTermFinder, useTextFinder } from './FindBar';
import { contactText, dateTime, gb, quote, statusText } from './format';
import { LinkMark, PeerName } from './RemotePane';
import { rightsOf, whyNot, type Rights } from './rights';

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
  const showTerm = !!lt && (failed || alive) && (lt.hasContent || (x?.live && x.live.status !== 'starting'));
  return (
    <div className="pane session-pane">
      <div className="pane-head">
        <Crumb p={p} />
        {r.far ? <span className="path" title={x?.cwd}>{x?.cwd}</span> : <button className="path" onClick={() => api.revealPath(x?.cwd ?? '')} title={t('session.showFolder')}>{x?.cwd}</button>}
        <span className="grow" />
        {x?.live && <span className="state-note">{statusText(x)}{x.live.memMB ? `, ${gb(x.live.memMB)}` : ''}</span>}
        {r.work && x && <Button kind="quiet" icon="give" onClick={(e) => giveMenu(e, projectId, x)} title={t('session.handOverTitle')}>{t('session.handOver')}</Button>}
        {r.work && x?.live?.where === 'hier' && <Button kind="quiet" icon="park" onClick={() => void park([x.id])} title={t('session.parkTitle')}>{t('session.park')}</Button>}
        {x && <IconButton n="dots" label={t('session.more')} onClick={(e) => showMenu(e, sessionMenu(x))} />}
      </div>
      {showTerm ? <><TermView lt={lt!} active={panel} projectId={projectId} r={r} />{!r.work && <Closed r={r} />}</>
        : x ? <Reader s={x} panel={panel.id} r={r} waking={r.work && (alive || !!ui.starting[x.id])} />
          : r.online ? <div className="note">{r.far ? t('session.goneThere', { name: r.pc }) : t('session.gone')}</div> : <Empty title={t('remote.farAwayTitle', { name: r.pc })}>{t('session.farGone')}</Empty>}
      {failed && r.work && <div className="term-end"><span>{t('session.endedEarly')}</span><Button onClick={() => { if (x) { last.current = undefined; void wake(x.id); } }}>{t('session.retry')}</Button></div>}
    </div>
  );
}

/** Steht dort, wo man sonst schreibt, und sagt, warum das hier nicht geht. */
const Closed = ({ r, why = whyNot(r) }: { r: Rights; why?: string }) => <div className="composer"><p className="closed" role="status">{r.online ? <Icon n="eye" /> : <LinkMark is="off" />}{why}</p></div>;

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

/** Lesesicht einer geparkten Sitzung: sofort da, ohne Prozess. Erst eine Nachricht weckt Claude auf. */
function Reader({ s, waking, panel, r }: { s: Session; waking: boolean; panel: string; r: Rights }) {
  const { ui } = useStore();
  const pending = waking ? ui.pending[s.id] : '';
  const [h, setH] = useState<History | null>(null);
  const [loading, setLoading] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const stick = useRef(true);
  const finder = useTextFinder(box);
  const extern = s.live?.where === 'extern';
  useEffect(() => { setH(null); stick.current = true; }, [s.id]);
  // Ist der andere PC weg, bleibt stehen, was schon geladen ist; kommt er zurück, geht es von selbst weiter
  useEffect(() => {
    if (!r.online) return;
    // Gleich nach einem Neustart kennt der andere PC seine Sitzungen noch nicht wieder: ein paar Mal nachfragen
    let left = r.far ? 5 : 0, later: ReturnType<typeof setTimeout> | undefined, on = true;
    const load = (): void => void api.history(s.id).then((x) => { if (!on) return; setH((o) => (x.turns.length || !o ? x : o)); if (!x.turns.length && left-- > 0) later = setTimeout(load, 1000); });
    load(); return () => { on = false; clearTimeout(later); };
  }, [s.id, r.online]);
  // Läuft die Sitzung woanders weiter, zieht die Lesesicht nach
  useEffect(() => { if (!extern || !h || !r.online) return; const later = setTimeout(() => void api.history(s.id).then((r) => setH((o) => (o && r.turns.length && r.turns.at(-1)!.at !== o.turns.at(-1)?.at ? r : o))), 800); return () => clearTimeout(later); }, [s.lastActivity, s.live?.status]);
  useLayoutEffect(() => { if (h && stick.current && box.current) box.current.scrollTop = box.current.scrollHeight; }, [h, pending]);
  const older = async () => {
    if (!h?.before || loading || !r.online) return;
    setLoading(true); stick.current = false;
    const el = box.current!, from = el.scrollHeight - el.scrollTop, more = await api.history(s.id, h.before);
    setH({ turns: [...more.turns, ...h.turns], before: more.before }); setLoading(false);
    requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - from; });
  };
  return (
    <div className="reader">
      <FindBar id={panel} finder={finder} more={h?.before ? older : undefined} />
      <div className="reader-scroll" ref={box} tabIndex={0} aria-label={t('session.history')}>
        <div className="reader-col">
          {!!h?.before && r.online && <div className="older"><Button kind="quiet" onClick={() => void older()} disabled={loading}>{t(loading ? 'session.olderLoading' : 'session.older')}</Button></div>}
          {h && !h.turns.length && <p className="note">{t('session.historyEmpty')}</p>}
          {!h && <p className="note">{r.online ? t('session.historyLoading') : t('session.farHistory', { name: r.pc })}</p>}
          {h?.turns.map((v, i) => v.role === 'du'
            ? <section key={i} className="turn you"><time>{dateTime(v.at)}</time><p>{v.text.length > 4000 ? v.text.slice(0, 4000) + ' …' : v.text}</p>{v.images && <small>{t('session.images', { n: v.images })}</small>}</section>
            : <section key={i} className="turn claude">{v.tools ? <small className="tools">{t('session.steps', { n: v.tools })}</small> : null}<Markdown text={v.text} projectId={s.projectId} /></section>)}
          {pending && <section className="turn you"><time>{t('time.now')}</time><p>{pending}</p></section>}
        </div>
      </div>
      {r.work ? <Composer s={s} waking={waking} box={box} /> : <Closed r={r} />}
    </div>
  );
}

/** Dauert der Start länger, sagt Werkbank das, statt nur zu drehen. */
function Patience() {
  const [s, setS] = useState(0);
  useEffect(() => { const from = Date.now(), i = setInterval(() => setS(Math.round((Date.now() - from) / 1000)), 1000); return () => clearInterval(i); }, []);
  return s < 8 ? null : <small className="soft" aria-live="off">{t('session.startingSlow', { n: s })}</small>;
}

function Composer({ s, waking, box }: { s: Session; waking: boolean; box: React.RefObject<HTMLDivElement | null> }) {
  const { ui } = useStore();
  const text = ui.drafts[s.id] ?? '';
  const area = useRef<HTMLTextAreaElement>(null);
  const extern = s.live?.where === 'extern', busy = extern && s.live?.status !== 'idle' && s.live?.status !== 'waiting';
  useLayoutEffect(() => { const a = area.current; if (a) { a.style.height = 'auto'; a.style.height = Math.min(260, a.scrollHeight + a.offsetHeight - a.clientHeight) + 'px'; } }, [text]);
  const send = useCallback(() => { if (!waking && !busy) void wake(s.id, text, box.current); }, [s.id, text, waking, busy]);
  return (
    <div className="composer">
      {extern && <div className="extern"><Icon n="external" /><span><strong>{t(busy ? 'session.externBusy' : 'session.extern')}</strong> {busy ? t('session.externBusyHint') : s.live?.memMB ? t('session.externHintMem', { mem: gb(s.live.memMB) }) : t('session.externHint')}</span>{!busy && <Button onClick={() => showDialog({ kind: 'takeOver', sessionId: s.id, prompt: text || undefined })}>{t('session.bringHere')}</Button>}</div>}
      {waking ? <div className="waking" role="status"><span className="spin" aria-hidden="true"><i>◐</i><i>◑</i></span><span>{t('session.starting')}<Patience /></span></div> : !extern && <>
        <textarea ref={area} rows={1} value={text} placeholder={t('session.placeholder')} aria-label={t('session.message', { title: s.title })} onChange={(e) => setUi({ drafts: { ...ui.drafts, [s.id]: e.target.value } })}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }}
          onPaste={(e) => { if (![...e.clipboardData.types].includes('text/plain')) { e.preventDefault(); void api.pasteImage(s.projectId).then((f) => { if (f) setUi({ drafts: { ...ui.drafts, [s.id]: `${text}${text ? ' ' : ''}${quote(f)} ` } }); }); } }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); void dropFiles(e, s.projectId).then((l) => setUi({ drafts: { ...ui.drafts, [s.id]: `${text}${text ? ' ' : ''}${l.map(quote).join(' ')} ` } })); } }} />
        <div className="composer-row"><span className="hint">{t('session.parkedHint')}</span><Button kind="quiet" onClick={() => void startAgent(s.projectId, s.cwd, text)} title={t('session.asNewAgentTitle')}>{t('session.asNewAgent')}</Button><Button kind="main" icon="send" onClick={send}>{t(text.trim() ? 'session.send' : 'session.wake')}</Button></div>
      </>}
    </div>
  );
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
