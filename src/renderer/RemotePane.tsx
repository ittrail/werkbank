/** Verbindungen zu anderen Werkbanken: einladen, beitreten, freigeben, trennen. Projekte sind runde Marken, Geräte eckige Schilder. */
import './remote.css';
import { useEffect, useId, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { DEFAULT_PROXY } from '../remote/types';
import { peerKey } from '../shared/peer';
import type { Pairing, PeerInfo, Project, ShareRule } from '../shared/types';
import { showsLimits } from '../shared/verbrauch';
import { locale, t, tx, type Key, type Msg } from '../shared/i18n';
import { arrowNav, Button, Dialog, IconButton, Token } from './bits';
import { Icon } from './icons';
import { joinHost, qrImage } from './link';
import { api, showDialog, state as current, toast, useStore } from './store';
import { basename } from '../shared/projects';

/** Adresse eines Proxys ohne https://, mit Port, falls einer dabei ist */
const host = (u: string): string => u.replace(/^https:\/\//i, '').replace(/\/+$/, '');

/** Zwei Schilder, dazwischen die Leitung: ganz, unterbrochen oder erst als Punkt. Der Zustand steckt in der Form, nicht in der Farbe. */
const PLATES = 'M1.2 5.2h3.3v5.6H1.2zM11.5 5.2h3.3v5.6h-3.3z';
const LINE = { on: 'M5.4 8h5.2', off: '', dial: 'M7.7 8h.6' };
export function LinkMark({ is }: { is: keyof typeof LINE }) {
  return <svg className={`ico link-mark is-${is}`} width="18" height="18" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square" aria-hidden="true"><path d={PLATES} /><path className="wire" d={LINE[is]} /></svg>;
}

/** Punktfarben: hell genug für grünes Emaille, der dunkle Ring trägt sie auf hellem Grund. Gelb und Rot fehlen, die bedeuten hier schon etwas. */
const COLORS: [string, Key][] = [['', 'remote.colorNone'], ['#6DB8F2', 'remote.colorBlue'], ['#5FD3C4', 'remote.colorTeal'], ['#9BDB7E', 'remote.colorGreen'], ['#C3A5F5', 'remote.colorLilac'], ['#F59AC0', 'remote.colorPink'], ['#E9A27C', 'remote.colorCopper']];

/* ---------------------------------------------------------------- Bausteine für die übrige Oberfläche */

/** Die Gegenstelle, auf der ein Projekt liegt; undefined bei lokalen */
export const peerFor = (p?: { peer?: string }): PeerInfo | undefined => (p?.peer ? current.remote.peers.find((x) => peerKey(x.id) === peerKey(p.peer!)) : undefined);
/** „auf Büro-PC“ für Tooltips, '' bei lokalen Projekten */
type Placed = Partial<Pick<Project, 'peer' | 'offline' | 'level'>>;
export function peerLabel(p?: Placed): string {
  if (!p?.peer) return '';
  const name = peerFor(p)?.name;
  return !name ? t('remote.tagUnknown') : t(p.offline ? 'remote.tagOffline' : p.level === 'lesen' ? 'remote.tagView' : 'remote.tagOn', { name });
}
/** Winziger Punkt in der Ecke einer Projektmarke: Dieses Projekt liegt auf einem anderen PC. Sitzt in einem Element mit position: relative. */
export function PeerDot({ p, size = 24 }: { p?: Placed; size?: number }) {
  useStore();
  return p?.peer ? <Dot color={peerFor(p)?.color} size={Math.max(5, Math.round(size * 0.28))} title={peerLabel(p)} /> : null;
}
const Dot = ({ color, size, title }: { color?: string; size: number; title?: string }) => <i className="peer-dot" title={title} style={{ width: size, height: size, ...(color ? { background: color } : {}) }} aria-hidden="true" />;
/** Name der Gegenstelle eines Projekts. sr = nur für Vorleseprogramme, dort wo der Punkt allein zu sehen ist. */
export function PeerName({ p, sr }: { p?: Placed; sr?: boolean }) {
  useStore();
  if (!p?.peer) return null;
  return sr ? <span className="sr">, {peerLabel(p)}</span> : <span className="peer-name"><Dot color={peerFor(p)?.color} size={8} />{peerLabel(p)}</span>;
}
/** Eintrag in der Kopfzeile: wird gelb, wenn Ziffern zu vergleichen sind, und nennt, wer gerade zusieht. */
export function RemoteButton({ open }: { open: () => void }) {
  const { state: { remote: r } } = useStore();
  const eyes = r.enabled ? r.peers.filter((p) => p.status === 'verbunden' && p.watching > 0).map((p) => p.name).join(', ') : '';
  if (r.pairing?.step === 'bestaetigen') return <button className="bar-code" onClick={open}><Icon n="eye" />{t('remote.barCode')}</button>;
  if (eyes) return <button className="bar-eyes" onClick={open} title={t('remote.barWatching', { name: eyes })}><Icon n="eye" /><span aria-hidden="true">{eyes}</span><span className="sr">{t('remote.barWatching', { name: eyes })}</span></button>;
  return <button type="button" className="icon-btn" title={t('remote.barTitle')} aria-label={t('remote.barTitle')} onClick={open}><LinkMark is={r.enabled && r.peers.some((p) => p.status === 'verbunden') ? 'on' : 'off'} /></button>;
}

/** Gegenstellen, auf denen man gerade Projekte anlegen darf: verbunden, alle Projekte, arbeiten */
export const canCreateOn = (peers: PeerInfo[]): PeerInfo[] => peers.filter((p) => p.status === 'verbunden' && p.granted?.projects === 'alle' && p.granted.level === 'arbeiten');
/** Ordner auf einem anderen PC aussuchen. Gewählt ist immer der offene; dir '' zeigt die Laufwerke. Mit project geht es bei dessen Ordner los, und nur so weit hinaus, wie die Freigabe reicht. */
export function PeerFolders({ peer, project, start = '', onChange }: { peer: PeerInfo; project?: string; start?: string; onChange: (dir: string) => void }) {
  const [at, setAt] = useState<Awaited<ReturnType<typeof api.folders>>>({ dir: '', parent: '', dirs: [] }), [bad, setBad] = useState(false), box = useRef<HTMLDivElement>(null);
  const go = (dir: string) => void api.folders(project ? { projectId: project } : { peerId: peer.id }, dir).then((x) => {
    const none = !x.dir && !x.dirs.length; // so antwortet der Hauptprozess, wenn es nicht ging
    setBad(none); if (none) return;
    setAt(x); onChange(x.dir); box.current?.querySelector('ul')?.scrollTo(0, 0);
  }, () => setBad(true));
  useEffect(() => go(start), [peer.id, project]);
  return (
    <div className="picker" ref={box}>
      <div className="picker-bar"><IconButton n="up" label={t('remote.folderUp')} disabled={!at.dir || (!!project && peer.granted?.projects !== 'alle' && !at.parent)} onClick={() => go(at.parent)} /><strong className="path grow" role="status">{at.dir || t('remote.folderDrives')}</strong></div>
      <ul aria-label={t('remote.folderList', { name: peer.name })} onKeyDown={arrowNav}>{at.dirs.map((d) => <li key={d}><button type="button" data-row onClick={() => go(d)} title={d}><Icon n="folder" /><span className="ellipsis">{at.dir ? basename(d) : d}</span></button></li>)}</ul>
      {bad ? <p className="picker-none" role="alert">{t('remote.folderBad')}</p> : at.dir && !at.dirs.length && <p className="picker-none">{t(project ? 'remote.folderLast' : 'remote.folderNone')}</p>}
    </div>
  );
}

/* ---------------------------------------------------------------- Schild, Lochwand, Freigabe */

const Plate = ({ children, color, blank, app }: { children: ReactNode; color?: string; blank?: boolean; app?: boolean }) => <span className={`plate ${blank ? 'blank' : ''}`}>{app ? <Icon n="phone" size={16} /> : color !== undefined && <Dot color={color} size={8} />}<span>{children}</span></span>;

const mine = (list: Project[]): Project[] => list.filter((p) => !p.peer);
/** Was eine Freigabe hergibt, in der Reihenfolge der Projektliste */
const shown = (list: Project[], r: ShareRule): Project[] => (r.projects === 'keine' ? [] : mine(list).filter((p) => r.projects === 'alle' || r.ids.includes(p.id)).sort((a, b) => b.lastActivity - a.lastActivity));

/** Ein Stück Lochwand mit genau den Marken, die jemand zu sehen bekommt. */
function Wall({ title, list, future, names, dim, children }: { title: string; list: Project[]; future?: boolean; names?: boolean; dim?: boolean; children?: ReactNode }) {
  const size = names ? 42 : 34, As = names ? 'li' : 'div', H = names ? 'h3' : 'h4';
  const slot = <As className="future" title={t('remote.shareAllHint')}><span className="hang" style={{ width: size, height: size }}><Icon n="plus" /></span><span className={names ? 'tag' : 'sr'}>{t('remote.wallNew')}</span></As>;
  return (
    <div className={`wall ${names ? 'named' : ''} ${dim ? 'dim' : ''}`}>
      <H className="wall-name">{title}</H>
      {/* Mit Namen rollt die Wand ab der fünften Reihe; das muss auch mit der Tastatur gehen */}
      {list.length || future ? <div className="hooks"><ul {...(names && list.length > 8 ? { tabIndex: 0, 'aria-label': title } : {})}>{list.slice(0, 60).map((p) => <li key={p.id} title={p.name}><span className="hang"><Token p={{ hue: p.hue, mark: p.mark }} size={size} /><PeerDot p={p} size={size} /></span><span className={names ? 'tag' : 'sr'}>{p.name}</span></li>)}
        {future && names && slot}</ul>{future && !names && slot}</div> : <p>{children}</p>}
    </div>
  );
}

const Choice = ({ name, on, set, title, hint }: { name: string; on: boolean; set: () => void; title: string; hint: string }) => <label className="choice"><input type="radio" name={name} checked={on} onChange={set} /><span><strong>{title}</strong><small>{hint}</small></span></label>;

/** Freigabe einstellen: beim Einladen, beim Beitreten und zum Ändern dieselbe Bedienung. */
export function ShareEditor({ value: v, onChange, none, title }: { value: ShareRule; onChange: (r: ShareRule) => void; none?: boolean; title?: string }) {
  const id = useId(), warn = useRef<HTMLDivElement>(null), set = (p: Partial<ShareRule>) => onChange({ ...v, ...p });
  // Was „Arbeiten“ bedeutet, darf nicht unter dem Rand verschwinden
  const work = () => { set({ level: 'arbeiten' }); requestAnimationFrame(() => warn.current?.scrollIntoView({ block: 'nearest' })); };
  return (
    <div className="share">
      <fieldset><legend>{title ?? t('remote.shareTitle')}</legend>
        <Choice name={id + 'w'} on={v.projects === 'alle'} set={() => set({ projects: 'alle' })} title={t('remote.shareAll')} hint={t('remote.shareAllHint')} />
        <Choice name={id + 'w'} on={v.projects === 'auswahl'} set={() => set({ projects: 'auswahl' })} title={t('remote.shareSome')} hint={t('remote.shareSomeHint')} />
        {v.projects === 'auswahl' && <ProjectPicker ids={v.ids} onChange={(ids) => set({ ids })} />}
        {none && <Choice name={id + 'w'} on={v.projects === 'keine'} set={() => set({ projects: 'keine' })} title={t('remote.shareNone')} hint={t('remote.shareNoneHint')} />}
      </fieldset>
      {v.projects !== 'keine' && <fieldset><legend>{t('remote.levelTitle')}</legend>
        <Choice name={id + 'l'} on={v.level === 'lesen'} set={() => set({ level: 'lesen' })} title={t('remote.levelView')} hint={t('remote.levelViewHint')} />
        <Choice name={id + 'l'} on={v.level === 'arbeiten'} set={work} title={t('remote.levelWork')} hint={t('remote.levelWorkHint')} />
        <div ref={warn} role="status">{v.level === 'arbeiten' && <div className="warn"><p>{t('remote.workWarn')}</p><p>{t('remote.workLost')}</p></div>}</div>
      </fieldset>}
      {v.projects !== 'keine' && <fieldset><legend>{t('remote.limitsTitle')}</legend>
        <label className="choice"><input type="checkbox" checked={showsLimits(v)} onChange={(e) => set({ limits: e.target.checked })} /><span><strong>{t('remote.limits')}</strong><small>{t('remote.limitsHint')}</small></span></label>
      </fieldset>}
    </div>
  );
}

/** Eigene Projekte anhaken. Eine einzige Tabulatorstelle, darin Pfeiltasten: Sechzig Kästchen einzeln durchzutabben wäre eine Zumutung. */
export function ProjectPicker({ ids, onChange }: { ids: string[]; onChange: (ids: string[]) => void }) {
  const { state: s } = useStore();
  const [q, setQ] = useState(''), [live, setLive] = useState(false), [at, setAt] = useState('');
  const box = useRef<HTMLUListElement>(null), find = useRef<HTMLInputElement>(null);
  const running = useMemo(() => { const m = new Map<string, number>(); for (const x of s.sessions) if (x.live) m.set(x.projectId, (m.get(x.projectId) ?? 0) + 1); return m; }, [s.sessions]);
  // Beim Öffnen schon Gewähltes steht oben; danach bleibt die Reihenfolge, damit beim Anhaken nichts springt
  const before = useRef(new Set(ids)).current;
  const own = useMemo(() => mine(s.projects).sort((a, b) => Number(before.has(b.id)) - Number(before.has(a.id)) || Number(a.hidden) - Number(b.hidden) || a.name.localeCompare(b.name, locale())), [s.projects]);
  const words = q.toLowerCase().split(/\s+/).filter(Boolean), list = own.filter((p) => (!live || running.has(p.id)) && words.every((w) => p.name.toLowerCase().includes(w)));
  const chosen = own.filter((p) => ids.includes(p.id)).length, stop = list.some((p) => p.id === at) ? at : list[0]?.id;
  const flip = (id: string) => onChange(ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]);
  const keys = (e: React.KeyboardEvent) => {
    const all = [...(box.current?.querySelectorAll('input') ?? [])], i = all.indexOf(document.activeElement as HTMLInputElement), y = (x: Element) => Math.round(x.getBoundingClientRect().top);
    const cols = all.findIndex((x) => y(x) > y(all[0])), step = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: cols < 0 ? 1 : cols, ArrowUp: cols < 0 ? -1 : -cols, Home: -i, End: all.length - 1 - i }[e.key];
    if (i < 0 || step === undefined) return;
    e.preventDefault();
    if (e.key === 'ArrowUp' && i + step < 0) find.current?.focus(); else all[Math.max(0, Math.min(all.length - 1, i + step))].focus();
  };
  return (
    <div className="picker">
      <div className="picker-bar"><input ref={find} type="search" value={q} placeholder={t('remote.pickSearch')} aria-label={t('remote.pickSearch')} onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'ArrowDown' || e.key === 'Enter') { e.preventDefault(); if (e.key === 'Enter' && list.length === 1) flip(list[0].id); else box.current?.querySelector('input')?.focus(); } if (e.key === 'Escape' && q) { e.preventDefault(); e.stopPropagation(); setQ(''); } }} />
        <button type="button" className="filter-btn" aria-pressed={live} onClick={() => setLive(!live)}>{t('remote.pickLive')}</button></div>
      <ul ref={box} aria-label={t('remote.pickList')} onKeyDown={keys}>{list.map((p) => (
        <li key={p.id}><label title={p.root}><input type="checkbox" checked={ids.includes(p.id)} tabIndex={p.id === stop ? 0 : -1} onFocus={() => setAt(p.id)} onChange={() => flip(p.id)} /><Token p={p} size={22} /><span className="ellipsis">{p.name}</span>{p.hidden ? <small>{t('remote.pickHidden')}</small> : running.has(p.id) && <small>{t('remote.pickRunning', { n: running.get(p.id)! })}</small>}</label></li>))}
      </ul>
      {!list.length && <p className="picker-none">{t(q ? 'remote.pickNoHit' : 'remote.pickNoLive')}</p>}
      <div className="picker-sum"><strong role="status">{t('remote.pickCount', { n: chosen, all: own.length })}</strong><span className="grow" />
        {list.some((p) => !ids.includes(p.id)) && <button type="button" className="text-btn" onClick={() => onChange([...new Set([...ids, ...list.map((p) => p.id)])])}>{t('remote.pickAll')}</button>}
        {chosen > 0 && <button type="button" className="text-btn" onClick={() => onChange([])}>{t('remote.pickClear')}</button>}</div>
    </div>
  );
}

/** Gegenstellen, mit denen eine Kopplung besteht. Eine von drüben getrennte zählt nicht: Nach einem neuen Link kommt sie mit derselben Kennung zurück. */
const paired = (peers: PeerInfo[]): Set<string> => new Set(peers.filter((x) => x.status !== 'getrennt').map((x) => x.id));
const addedTo = (known: Set<string>, peers: PeerInfo[]): PeerInfo | undefined => peers.find((x) => x.status !== 'getrennt' && !known.has(x.id));

const START: ShareRule = { projects: 'auswahl', ids: [], level: 'lesen' };
const isOpen = (r: ShareRule): boolean => r.projects !== 'auswahl' || r.ids.length > 0;
const Problem = ({ m }: { m: Msg | null }) => <div role="alert">{m && <p className="error">{tx(m)}</p>}</div>;
const Turning = ({ children }: { children: ReactNode }) => <p className="wait" role="status"><span className="spin" aria-hidden="true"><i>◐</i><i>◑</i></span>{children}</p>;

/* ---------------------------------------------------------------- Kopplung: Link und Ziffern */

/** Der Zahlenvergleich, auf beiden PCs gleich. Beide Menschen müssen zustimmen; gelb ist das Schild nur, solange dieser hier noch gefragt ist. */
function Sign({ p, refused }: { p: Pairing; refused?: () => void }) {
  const id = useId(), head = useRef<HTMLHeadingElement>(null), name = p.peerName ?? t('remote.otherPc'), code = p.code ?? '', ask = p.step === 'bestaetigen';
  // Der Fokus geht auf die Frage, nie auf „Stimmt überein“: Ein Enter aus Versehen darf nichts bestätigen
  useEffect(() => { const a = document.activeElement; if (!a || a === document.body || head.current?.closest('.conn, dialog')?.contains(a)) head.current?.focus(); }, [code, ask]);
  return (
    <section className={`sign ${ask ? '' : 'calm'}`} aria-labelledby={id}>
      <h3 id={id} ref={head} data-focus tabIndex={-1}>{t(ask ? 'remote.codeAsk' : 'remote.codeWaiting', { name })}</h3>
      <p className="digits"><span className="sr">{t('remote.codeRead', { code: [...code].join(' ') })}</span><span aria-hidden="true">{code.slice(0, 3)}</span><span aria-hidden="true">{code.slice(3)}</span></p>
      {ask ? <><p>{t('remote.codeWhy', { name })}</p><div className="actions"><Button kind="main" icon="check" onClick={() => api.remoteConfirm(true)}>{t('remote.codeSame')}</Button><Button icon="close" onClick={() => { refused?.(); api.remoteConfirm(false); }}>{t('remote.codeDiff')}</Button></div></>
        : <Turning>{t('remote.codeSaid')}</Turning>}
    </section>
  );
}

function useNow(ms: number): number {
  const [now, set] = useState(Date.now());
  useEffect(() => { const i = setInterval(() => set(Date.now()), ms); return () => clearInterval(i); }, [ms]);
  return now;
}

/** Der Link zum Scannen, auf ein Schild gedruckt. In jedem Thema dunkel auf hell, denn umgekehrt liest ihn nicht jede Kamera. Beschriftet ist nur, was er ist: Sein Inhalt ist geheim und steht daneben im Feld. */
function QrPlate({ link }: { link: string }) {
  const { size, px, path } = useMemo(() => qrImage(link), [link]);
  return <div className="qr-plate"><svg style={{ '--n': size, '--px': px } as CSSProperties} viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" aria-label={t('remote.qrLabel')}><rect width={size} height={size} fill="#F1F4EE" /><path d={path} fill="#0F1512" /></svg></div>;
}

function LinkStep({ p, again }: { p: Pairing; again: () => void }) {
  const now = useNow(1000), left = Math.max(0, Math.ceil(((p.expires ?? 0) - now) / 1000)), [copied, setCopied] = useState(false), field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (left && document.activeElement === document.body) field.current?.parentElement?.querySelector('button')?.focus(); }, [p.link]);
  useEffect(() => { if (!copied) return; const i = setTimeout(() => setCopied(false), 2500); return () => clearTimeout(i); }, [copied]);
  if (p.step === 'verbindet') return <section className="link-step"><h3>{t('remote.linkTitle')}</h3><Turning>{t('remote.linkOpened')}</Turning></section>;
  if (!left) return <section className="link-step"><h3>{t('remote.linkGone')}</h3><p>{t('remote.linkGoneText')}</p><Button kind="main" onClick={again}>{t('remote.linkNew')}</Button></section>;
  const time = `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
  return (
    <section className="link-step"><h3>{t('remote.linkTitle')}</h3><p>{t('remote.linkHow')}</p>{p.ownCode && <p className="soft">{t('remote.linkCode')}</p>}
      <div className="offer">
        <div><h4>{t('remote.toPc')}</h4><p>{t(p.ownCode ? 'remote.toPcHowCode' : 'remote.toPcHow')}</p>
          <div className="link-field"><input ref={field} readOnly value={p.link ?? ''} aria-label={t('remote.linkField')} spellCheck={false} onFocus={(e) => e.target.select()} />
            <Button kind="main" icon={copied ? 'check' : 'copy'} onClick={() => { api.copy(p.link ?? ''); field.current?.select(); setCopied(true); }}>{t(copied ? 'remote.linkCopied' : 'remote.linkCopy')}</Button></div></div>
        <div className="to-phone"><h4>{t('remote.toPhone')}</h4><p>{t('remote.toPhoneHow')}</p><QrPlate link={p.link ?? ''} /></div>
        <div className="offer-state"><div className="burn" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, left / 900)})` }} /></div>
          <p className="tnum" role="timer">{t('remote.linkLeft', { time })}</p>
          <Turning>{t('remote.linkWaiting')}</Turning></div>
      </div>
    </section>
  );
}

const Steps = ({ at }: { at: number }) => <ol className="steps" aria-label={t('remote.steps')}>{([t('remote.stepShare'), t('remote.stepLink'), t('remote.stepCode')]).map((x, i) => <li key={i} aria-current={i === at ? 'step' : undefined} className={i < at ? 'done' : ''}><b>{i < at ? <Icon n="check" size={12} /> : i + 1}</b>{x}</li>)}</ol>;

/** Einladen in drei Schritten. Rechts hängt immer, was die andere Seite zu sehen bekommt. */
function Invite({ leave }: { leave: () => void }) {
  const { state: s } = useStore(), r = s.remote, p = r.pairing?.role === 'eingeladen' ? r.pairing : null;
  const [share, setShare] = useState<ShareRule>(p?.share ?? START), [busy, setBusy] = useState(false), [bad, setBad] = useState<Msg | null>(null);
  const rule = p?.share ?? share, step = !p ? 0 : p.code ? 2 : 1;
  const go = async () => {
    if (busy || !isOpen(rule)) return;
    setBusy(true); setBad(null);
    if (!r.enabled) api.remoteEnable(true);
    const x = await api.remoteInvite(rule);
    setBusy(false); if (!x.ok) setBad(x.error);
  };
  const seen = step === 2 ? t('remote.codeAfter', { name: p!.peerName ?? '' }) : t('remote.wallOther');
  const back = () => { if (p) { setShare(p.share); api.remoteCancelPairing(); } leave(); };
  return (
    <>
      <header className="page-head"><div className="page-title"><h2 tabIndex={-1}>{t('remote.invite')}</h2></div><Steps at={step} /><span className="grow" /><Button onClick={back}>{t(p ? 'remote.withdraw' : 'common.cancel')}</Button></header>
      <div className="page-body flow" tabIndex={0}>
        <div className="flow-main">
          {step === 0 && <ShareEditor value={share} onChange={setShare} />}
          {step === 1 && <LinkStep p={p!} again={() => void go()} />}
          {step === 2 && <Sign p={p!} />}
        </div>
        <aside className="flow-side" aria-label={seen}><Wall names title={seen} list={shown(s.projects, rule)} future={rule.projects === 'alle'}>{t('remote.wallPick')}</Wall><p className="soft">{t(rule.level === 'arbeiten' ? 'remote.theyWork' : 'remote.theyView')}</p></aside>
      </div>
      {step === 0 && <footer className="flow-foot"><Button kind="main" icon="links" disabled={busy || !isOpen(share)} onClick={() => void go()}>{t(busy ? 'remote.creating' : 'remote.createLink')}</Button>{!isOpen(share) && <span className="soft">{t('remote.pickFirst')}</span>}<Problem m={bad} /></footer>}
    </>
  );
}


/** Beitreten: mit angeklicktem Link oder zum Einfügen. Wird der Dialog mitten in der Kopplung geschlossen, geht sie im Bereich „Verbindungen“ weiter (onLeave). */
export function JoinDialog({ link: given = '', onLeave }: { link?: string; onLeave?: () => void }) {
  const { state: s } = useStore(), r = s.remote, p = r.pairing?.role === 'beigetreten' ? r.pairing : null;
  const [link, setLink] = useState(given), [share, setShare] = useState<ShareRule>(START), [busy, setBusy] = useState(false), [bad, setBad] = useState<Msg | null>(null);
  const known = useRef(paired(r.peers)), was = useRef<Pairing | null>(null), quit = useRef(false), [done, setDone] = useState(false);
  const via = joinHost(link), added = addedTo(known.current, r.peers), close = () => showDialog(null);
  // Endet die Kopplung ohne neue Gegenstelle, nennt eine Meldung den Grund. Vor den Ziffern steht er im Formular, das dann wieder erscheint.
  useEffect(() => { const w = was.current; was.current = p; if (!w || p || quit.current) return; if (added) setDone(true); else if (w.code) close(); }, [p, added]);
  useEffect(() => () => { if (was.current && !quit.current) onLeave?.(); }, []);
  const go = async () => {
    if (!via || busy || !isOpen(share)) return;
    setBusy(true); setBad(null);
    if (!r.enabled) api.remoteEnable(true);
    const x = await api.remoteJoin(link.trim(), share);
    setBusy(false); if (!x.ok) setBad(x.error);
  };
  if (done && added) return (
    <Dialog wide title={t('remote.joinDone', { name: added.name })} onSubmit={close} footer={<><span className="grow" /><Button kind="main" type="submit">{t('remote.finish')}</Button></>}>
      <p>{t('remote.joinDoneText', { name: added.name })}</p><Wall names title={t('remote.wallTheirs', { name: added.name })} list={s.projects.filter((x) => peerFor(x) === added)}>{added.granted ? t('remote.wallGone', { name: added.name }) : t('remote.dialing')}</Wall><Colors p={added} />
    </Dialog>);
  if (p) return (
    <Dialog wide title={p.peerName ? t('remote.codeInvited', { name: p.peerName }) : t('remote.joinTitle')} footer={<><span className="grow" /><Button onClick={() => { quit.current = true; api.remoteCancelPairing(); close(); }}>{t('common.cancel')}</Button></>}>
      {p.code ? <><Sign p={p} refused={() => { quit.current = true; close(); }} /><Wall title={t('remote.codeAfter', { name: p.peerName ?? '' })} list={shown(s.projects, p.share)} future={p.share.projects === 'alle'}>{t('remote.wallNone')}</Wall></> : <Turning>{t('remote.joinDialing')}</Turning>}
    </Dialog>);
  return (
    <Dialog wide title={t('remote.joinTitle')} onSubmit={() => void go()} footer={<>{!isOpen(share) && <span className="soft">{t('remote.pickFirst')}</span>}<span className="grow" /><Button onClick={close}>{t('common.cancel')}</Button><Button kind="main" type="submit" disabled={!via || busy || !isOpen(share)}>{t(busy ? 'remote.joinBusy' : 'remote.joinGo')}</Button></>}>
      <div className="join-link"><label className="field"><span>{t('remote.linkField')}</span><input data-focus={given ? undefined : true} className="mono" value={link} spellCheck={false} autoComplete="off" aria-describedby="join-note" aria-invalid={!!link.trim() && !via} onChange={(e) => setLink(e.target.value)} /></label>
        <p id="join-note" role="status" className={link.trim() && !via ? 'error' : 'soft'}>{!link.trim() ? t('remote.joinHint') : via ? t('remote.joinVia', { host: via }) : t('remote.joinBad')}</p></div>
      {via && <ShareEditor none title={t('remote.joinShare')} value={share} onChange={setShare} />}
      <Problem m={bad} />
    </Dialog>
  );
}

/* ---------------------------------------------------------------- Gegenstellen */

function Colors({ p }: { p: PeerInfo }) {
  const id = useId();
  return <fieldset className="colors"><legend>{t('remote.dotColor')}<span className="sr">, {p.name}</span></legend>{COLORS.map(([c, k]) => <span key={c} title={t(k)} style={c ? { '--punkt': c } as CSSProperties : undefined}><input type="radio" name={id} aria-label={t(k)} checked={p.color.toLowerCase() === c.toLowerCase()} onChange={() => api.remoteUpdate(p.id, { color: c })} /><i aria-hidden="true">{!c && <Icon n="close" size={10} />}</i></span>)}</fieldset>;
}

/** „14:10“, „Montag, 18:40“ oder „9. Dezember“, je nachdem, wie lange es her ist */
function since(at: number, now = Date.now()): string {
  const d = new Date(at), time = { hour: '2-digit', minute: '2-digit' } as const;
  return d.toLocaleString(locale(), d.toDateString() === new Date(now).toDateString() ? time : now - at < 6 * 864e5 ? { weekday: 'long', ...time } : { day: 'numeric', month: 'long' });
}

function Peer({ p, fresh }: { p: PeerInfo; fresh: boolean }) {
  const { state: s } = useStore(), r = s.remote;
  const [draft, setDraft] = useState<ShareRule | null>(null), [cut, setCut] = useState(false), [name, setName] = useState<string | null>(null), box = useRef<HTMLElement>(null);
  const app = p.role === 'client', gone = p.status === 'getrennt', on = r.enabled && p.status === 'verbunden', rule = draft ?? p.share, theirs = s.projects.filter((x) => x.peer && peerKey(x.peer) === peerKey(p.id));
  useEffect(() => { if (!fresh) return; box.current?.scrollIntoView({ block: 'nearest' }); box.current?.focus({ preventScroll: true }); }, [fresh]);
  useEffect(() => { if (draft) box.current?.scrollIntoView({ block: 'start' }); }, [!draft]);
  const save = () => { if (name !== null && name.trim() !== p.name) api.remoteUpdate(p.id, { name: name.trim() }); setName(null); };
  const status = !r.enabled && !gone ? t('remote.paused') : p.status === 'verbunden' ? t('remote.on') : p.status === 'verbindet' ? t('remote.dialing') : p.saidRemoved ? t('remote.saidRemoved') : p.status === 'offline' ? t('remote.offlineSince', { when: since(p.lastSeen) }) : t(gone ? 'remote.removed' : 'remote.versions');
  const mineSum = rule.projects === 'alle' ? t('remote.sumAll', { n: shown(s.projects, rule).length }) : rule.projects === 'keine' ? t('remote.sumNone') : t('remote.sumSome', { n: shown(s.projects, rule).length });
  return (
    <section ref={box} className={`peer ${on ? '' : 'away'} ${fresh ? 'fresh' : ''}`} aria-label={p.name} tabIndex={-1}>
      <header>
        {name === null ? <h3><Plate color={p.color} app={app}>{p.name}</Plate></h3> : <form onSubmit={(e) => { e.preventDefault(); save(); }}><input autoFocus className="plate-input" aria-label={t('remote.renameField', { name: p.name })} value={name} onFocus={(e) => e.target.select()} onChange={(e) => setName(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setName(null); } }} /></form>}
        {!gone && name === null && <IconButton n="pen" label={t('remote.rename', { name: p.name })} onClick={() => setName(p.name)} />}
        <p className="peer-state"><LinkMark is={on ? 'on' : r.enabled && p.status === 'verbindet' ? 'dial' : 'off'} /><span>{status}</span></p>
        {on && p.watching > 0 && <p className="peer-eyes"><Icon n="eye" />{t('remote.watching', { n: p.watching })}</p>}
        {!gone && <button type="button" className="cut" aria-expanded={cut} onClick={() => setCut(!cut)}>{t('remote.cut')}</button>}
      </header>
      {cut && <Cut p={p} keep={() => { setCut(false); box.current?.querySelector<HTMLElement>('.cut')?.focus(); }} />}
      {gone ? <div className="peer-gone"><p>{t('remote.removedText', { name: p.name })}</p><Button onClick={() => api.remoteRemove(p.id)}>{t('remote.dismiss')}</Button></div> : <>
        <div className={`sides ${app ? 'solo' : ''}`}>
          <div><Wall title={t('remote.wallMine', { name: p.name })} list={shown(s.projects, rule)} future={rule.projects === 'alle'}>{t(rule.projects === 'keine' ? 'remote.wallNone' : 'remote.wallPick')}</Wall>
            {!draft && <div className="side-foot"><p><strong>{mineSum}</strong>{rule.projects !== 'keine' && <span>{t(rule.level === 'arbeiten' ? 'remote.theyWork' : 'remote.theyView')}{showsLimits(rule) && ` ${t('remote.theySeeLimits')}`}</span>}</p>{app && <p className="soft">{t('remote.appOnly')}</p>}<Button icon="pen" onClick={() => setDraft(p.share)}>{t('remote.change')}</Button></div>}</div>
          {!app && <div><Wall dim={!on} title={t('remote.wallTheirs', { name: p.name })} list={theirs}>{p.granted ? t('remote.wallGone', { name: p.name }) : t('remote.wallUnknown')}</Wall>
            {!draft && <div className="side-foot">{p.granted && p.granted.projects !== 'keine' && <p><strong>{p.granted.projects === 'alle' ? t('remote.sumAll', { n: theirs.length }) : t('remote.sumSome', { n: theirs.length })}</strong><span>{t(p.granted.level === 'arbeiten' ? 'remote.youWork' : 'remote.youView')}</span></p>}<Colors p={p} /></div>}</div>}
        </div>
        {draft && <form className="peer-edit" onSubmit={(e) => { e.preventDefault(); if (!isOpen(draft)) return; api.remoteUpdate(p.id, { share: draft }); setDraft(null); }}>
          <ShareEditor none value={draft} onChange={setDraft} />
          <div className="flow-end"><Button kind="main" type="submit" disabled={!isOpen(draft)}>{t('remote.changeSave')}</Button><Button onClick={() => setDraft(null)}>{t('common.cancel')}</Button><span className="soft">{t(isOpen(draft) ? 'remote.changeNow' : 'remote.pickFirst')}</span></div>
        </form>}
        {p.saidRemoved && <p className="peer-note">{t('remote.saidRemovedText', { name: p.name })}</p>}
        {p.proxyError && <p className="peer-note">{tx(p.proxyError)}</p>}
        {p.status === 'versionen' && <p className="peer-note">{t(app ? 'remote.versionsApp' : 'remote.versionsText')}</p>}
        {p.proxy !== r.proxy && <p className="peer-note soft">{t('remote.viaProxy', { host: host(p.proxy) })}</p>}
      </>}
    </section>
  );
}

/** Nachfrage an Ort und Stelle: Anders als sonst gibt es hier kein Zurückholen, denn die andere Seite ist sofort weg. */
function Cut({ p, keep }: { p: PeerInfo; keep: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { ref.current?.querySelector<HTMLElement>('.btn:last-of-type')?.focus(); }, []);
  return <div ref={ref} className="cut-ask" role="alertdialog" aria-labelledby={`cut-${p.id}`} aria-describedby={`cut-text-${p.id}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); keep(); } }}><h4 id={`cut-${p.id}`}>{t('remote.cutTitle', { name: p.name })}</h4><p id={`cut-text-${p.id}`}>{t(p.role === 'client' ? 'remote.cutApp' : 'remote.cutText', { name: p.name })}</p><div className="actions"><Button kind="danger" onClick={() => api.remoteRemove(p.id)}>{t('remote.cutGo')}</Button><Button onClick={keep}>{t('remote.cutKeep')}</Button></div></div>;
}

/* ---------------------------------------------------------------- Der Bereich */

/** Speichert beim Verlassen oder mit Enter; was der Hauptprozess ablehnt, bleibt mit Begründung stehen. */
function Setup({ label, value, save, mono, reset }: { label: string; value: string; save: (v: string) => ReturnType<typeof api.remoteSetup>; mono?: boolean; reset?: string }) {
  const [v, setV] = useState(value), [bad, setBad] = useState<Msg | null>(null);
  useEffect(() => { setV(value); setBad(null); }, [value]);
  const go = async (x: string) => { if (x.trim() === value) { setV(value); setBad(null); return; } const y = await save(x.trim()); setBad(y.ok ? null : y.error); };
  return <div><label className="field"><span>{label}</span><input className={mono ? 'mono' : ''} value={v} spellCheck={false} onChange={(e) => setV(e.target.value)} onBlur={() => void go(v)} onKeyDown={(e) => { if (e.key === 'Enter') void go(v); if (e.key === 'Escape') { setV(value); setBad(null); } }} /></label><Problem m={bad} />{reset !== undefined && value !== reset && <button type="button" className="text-btn" onClick={() => void go(reset)}>{t('remote.proxyReset')}</button>}</div>;
}

/** Zugangscode des Proxys: lässt sich setzen und entfernen, aber nicht mehr ansehen */
function Access({ kept }: { kept: boolean }) {
  const [v, setV] = useState(''), [bad, setBad] = useState<Msg | null>(null);
  const go = async (code: string) => { const y = await api.remoteSetup({ code }); setBad(y.ok ? null : y.error); if (y.ok) setV(''); };
  const save = () => { if (v.trim()) void go(v.trim()); else setBad(null); };
  return <div><label className="field"><span>{t('remote.code')}</span><input type="password" autoComplete="off" className="mono" value={v} placeholder={t(kept ? 'remote.codeKept' : 'remote.codeNone')} onChange={(e) => setV(e.target.value)} onBlur={save} onKeyDown={(e) => { if (e.key === 'Enter') save(); if (e.key === 'Escape') { setV(''); setBad(null); } }} /><small>{t('remote.codeHint')}</small></label><Problem m={bad} />{kept && <button type="button" className="text-btn" onClick={() => void go('')}>{t('remote.codeRemove')}</button>}</div>;
}

export function RemotePane() {
  const { state: s, ui } = useStore(), r = s.remote, bare = host(DEFAULT_PROXY);
  const [inviting, setInviting] = useState(false), known = useRef(paired(r.peers)), pairing = r.pairing, flow = inviting || pairing?.role === 'eingeladen', joining = (ui.dialog?.kind as string) === 'join';
  // Nach dem letzten Schritt schließt sich der Ablauf von selbst und zeigt die neue Gegenstelle. Ein abgelaufener Link führt zurück zur Freigabe.
  const last = useRef(pairing), pane = useRef<HTMLDivElement>(null), first = useRef(true);
  useEffect(() => {
    const was = last.current; last.current = pairing;
    if (pairing && !was) known.current = paired(r.peers);
    if (!was || pairing) return;
    const added = addedTo(known.current, r.peers);
    if (added && !joining) toast(t('remote.joinDone', { name: added.name }));
    if (was.role !== 'eingeladen') return;
    if (was.step === 'wartet' && (was.expires ?? Infinity) <= Date.now() + 1500) { setInviting(true); toast(t('remote.linkGone')); } else setInviting(false);
  }, [pairing]);
  // Verschwindet der gedrückte Knopf mit seiner Ansicht, bekommt die neue Überschrift den Fokus, statt dass er verloren geht
  useEffect(() => { if (first.current) first.current = false; else if (!document.activeElement || document.activeElement === document.body) pane.current?.querySelector<HTMLElement>('h2')?.focus(); }, [flow, r.peers.length]);
  const proxy = (v: string) => api.remoteSetup({ proxy: /^https?:\/\//i.test(v) || !v ? v || DEFAULT_PROXY : `https://${v}` });
  const state = !r.enabled ? 'remote.proxyOff' : r.proxyStatus === 'verbunden' ? 'remote.proxyOn' : r.proxyStatus === 'verbindet' ? 'remote.proxyDialing' : 'remote.proxyDown';
  const side = <aside className="conn-side" aria-label={t('remote.thisPc')}><h3>{t('remote.thisPc')}</h3>
    <Setup label={t('remote.deviceName')} value={r.deviceName} save={(deviceName) => api.remoteSetup({ deviceName })} />
    <Setup mono label={t('remote.proxyField')} value={host(r.proxy)} reset={bare} save={proxy} />
    <Access kept={r.proxyCode} />
    <p className="proxy-state"><LinkMark is={r.enabled && r.proxyStatus === 'verbunden' ? 'on' : r.proxyStatus === 'verbindet' ? 'dial' : 'off'} /><span>{t(state)}</span></p>
    <p className="soft">{t('remote.proxySees')}</p>{r.proxy === DEFAULT_PROXY && <p className="soft">{t('remote.proxyPublic')}</p>}</aside>;
  if (flow) return <div ref={pane} className="pane page conn"><Invite leave={() => setInviting(false)} /></div>;
  const join = () => showDialog({ kind: 'join' } as never);
  if (!r.peers.length && !pairing) return (
    <div ref={pane} className="pane page conn conn-empty">
      <div className="walls big"><div><Plate>{r.deviceName}</Plate><Wall names title={t('remote.thisPc')} list={shown(s.projects, { projects: 'alle', ids: [], level: 'lesen' }).slice(0, 8)} /></div><div><Plate blank>{t('remote.otherPc')}</Plate><div className="wall holes"><p>{t('remote.otherWall')}</p><p>{t('remote.otherList')}</p></div></div></div>
      <div className="page-body conn-grid" tabIndex={0}><div><h2 tabIndex={-1}>{t('remote.emptyTitle')}</h2><p className="lead">{t('remote.emptyText')}</p>
        <div className="ways"><button type="button" onClick={() => setInviting(true)}><Icon n="plus" size={20} /><strong>{t('remote.invite')}</strong><span>{t('remote.inviteWhat')}</span></button><button type="button" onClick={join}><Icon n="links" size={20} /><strong>{t('remote.paste')}</strong><span>{t('remote.pasteWhat')}</span></button></div>
        <p className="soft">{t('remote.emptySafe')}</p></div>{side}</div>
    </div>);
  return (
    <div ref={pane} className="pane page conn">
      <header className="page-head"><div className="page-title"><h2 tabIndex={-1}>{t('remote.title')}</h2><p className="soft">{r.enabled ? t('remote.headCount', { n: r.peers.filter((p) => p.status !== 'getrennt').length, on: r.peers.filter((p) => p.status === 'verbunden').length }) : t('remote.headOff')}</p></div><span className="grow" />
        <button type="button" role="switch" aria-checked={r.enabled} className="switch" onClick={() => api.remoteEnable(!r.enabled)}><i aria-hidden="true" />{t('remote.allow')}</button>
        <Button icon="links" onClick={join}>{t('remote.paste')}</Button><Button kind="main" icon="plus" onClick={() => setInviting(true)}>{t('remote.invite')}</Button></header>
      <div className="page-body conn-grid" tabIndex={0}>
        <div className="peers">
          {!r.enabled ? <p className="warn">{t('remote.offText')}</p> : r.proxyStatus === 'offline' && <div className="warn" role="status"><strong>{t('remote.downTitle', { host: host(r.proxy) })}</strong>{r.proxyError && <p>{tx(r.proxyError)}</p>}<p>{t('remote.downText')}</p></div>}
          {pairing && !joining && <div className="joining">{pairing.code ? <Sign p={pairing} /> : <Turning>{t('remote.joinDialing')}</Turning>}<Button onClick={() => api.remoteCancelPairing()}>{t('common.cancel')}</Button></div>}
          {r.peers.map((p) => <Peer key={p.id} p={p} fresh={p.status !== 'getrennt' && !known.current.has(p.id)} />)}
        </div>{side}
      </div>
    </div>
  );
}
