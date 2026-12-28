/** Der Verlauf einer Sitzung als Gespräch: lesen, nachziehen, schreiben. Was unterwegs ist, führt senden.ts, wie Neues zum Alten kommt, steht in gespraech.ts. */
import { createContext, memo, useCallback, useContext, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { flushSync } from 'react-dom';
import type { DockviewPanelApi } from 'dockview-react';
import { locale, t, type Key } from '../shared/i18n';
import { peerKey, peerOf } from '../shared/peer';
import type { AgentRun, Asset, History, Session, Turn } from '../shared/types';
import { AssetThumb } from './AssetThumb';
import { Button, IconButton } from './bits';
import { clearSpot, focusPane, openBeside, read, startAgent, wake } from './dock-api';
import { FindBar, markIn, useTextFinder } from './FindBar';
import { dateTime, gb, HOUR, keys, quote } from './format';
import { earlier, joined, keysFor, settle, threaded, type Mail } from './gespraech';
import { Icon } from './icons';
import { Markdown } from './Markdown';
import { rightsOf, type Rights } from './rights';
import { add, arrived, canSubmit, forget, mailsOf, saw, say, stamp, takeBack, waitedLong } from './senden';
import { Closed, dropFiles } from './SessionPane';
import { api, isDemo, setUi, showDialog, state, ui as uiNow, usePick, useStore, wb, type Spot } from './store';
import { insertText } from './terminals';
import { modelName } from './UsagePane';

type Panel = DockviewPanelApi;
const running = (l: AgentRun[] | undefined): boolean => !!l?.some((a) => a.state === 'laeuft');

/** Ist der Tab zu sehen und das Fenster auch? Nur dann lohnt es sich, nachzulesen */
function useVisible(panel: Panel): boolean {
  const see = () => panel.isVisible && document.visibilityState === 'visible', [on, set] = useState(see);
  useEffect(() => { const f = () => set(see()), d = panel.onDidVisibilityChange(f); document.addEventListener('visibilitychange', f); return () => { d.dispose(); document.removeEventListener('visibilitychange', f); }; }, [panel]);
  return on;
}
/**
 * Liest nach: auf Anstoß und, wenn every nicht 0 ist, immer wieder. Nie zweimal zugleich, bei langsamen Antworten seltener, und nach Fehlschlägen immer seltener. Wer nicht zuschaut, liest erst weiter, wenn er wiederkommt.
 * f sagt, ob etwas zu lesen war.
 */
function usePull(f: () => Promise<boolean>, every: number, on: boolean): () => Promise<void> {
  const c = useRef({ f, on, gone: false, busy: false, again: false, missed: false, took: 0, bad: 0 }).current; c.f = f; c.on = on;
  const pull = useCallback(async (): Promise<void> => {
    if (c.gone) return;
    if (!c.on) { c.missed = true; return; }
    if (c.busy) { c.again = true; return; }
    c.busy = true; const from = performance.now();
    try { c.bad = (await c.f()) ? 0 : c.bad + 1; } catch { c.bad++; } finally { c.busy = false; c.took = performance.now() - from; }
    if (c.again) { c.again = false; void pull(); }
  }, []);
  useEffect(() => { c.gone = false; return () => { c.gone = true; }; }, []);
  useEffect(() => { if (!on) return; if (c.missed) { c.missed = false; void pull(); } return () => { c.missed = true; }; }, [on]);
  useEffect(() => {
    if (!on || !every) return;
    let timer: ReturnType<typeof setTimeout>, end = false;
    const next = () => { if (!end) timer = setTimeout(() => void pull().then(next), Math.min(60_000, Math.max(every * 2 ** Math.min(c.bad, 5), c.took * 10))); };
    next(); return () => { end = true; clearTimeout(timer); };
  }, [on, every]);
  return pull;
}

/** Stand der Assets je Projekt, einmal je Liste gezählt */
const stocks = new WeakMap<Asset[], Map<string, string>>();
function stockOf(all: Asset[], projectId: string): string {
  let m = stocks.get(all);
  if (!m) { const n = new Map<string, [number, number]>(); for (const a of all) { const x = n.get(a.projectId); if (x) { x[0]++; x[1] = Math.max(x[1], a.at); } else n.set(a.projectId, [1, a.at]); } stocks.set(all, (m = new Map([...n].map(([k, x]) => [k, x.join()])))); }
  return m.get(projectId) ?? '';
}
/** Der Index findet Neues bis zu einer Viertelminute nach der Antwort. Erst dann nennt der Verlauf es, also liest er dann noch einmal nach */
function useStock(projectId: string, pull: () => Promise<void>): void {
  const now = usePick(() => stockOf(state.assets, projectId)), was = useRef(now);
  useEffect(() => { if (was.current === now) return; was.current = now; void pull(); }, [now]);
}

/** Zuletzt gelesene Verläufe mit ihrer Stelle: Wer zwischen Terminal und Verlauf wechselt, liest dort weiter, wo er war */
const kept = new Map<string, { h: History; top: number; stick: boolean }>();
function keep(id: string, x: { h: History; top: number; stick: boolean }): void { kept.delete(id); kept.set(id, x); if (kept.size > 8) kept.delete(kept.keys().next().value!); }
/** Wer etwas auf- oder zuklappt, will an dieser Stelle bleiben, auch wenn er ganz unten war */
const Still = createContext<() => void>(() => {});

export function Reader({ s, waking, panel, r, spot, term }: { s: Session; waking: boolean; panel: Panel; r: Rights; /** Die frühere Stelle, an die jemand gesprungen ist */ spot?: Spot; /** Dahinter läuft ein Terminal */ term: boolean }) {
  const box = useRef<HTMLDivElement>(null), [gone, setGone] = useState(false);
  // Verschwindet das Terminal, in dem jemand schrieb, stünde die Tastatur sonst nirgends
  useEffect(() => { if (panel.isActive && document.activeElement === document.body) focusPane(); }, []);
  return (
    <div className="reader">
      <Talk s={s} panel={panel} r={r} spot={spot} waking={waking} box={box} onGone={setGone} />
      {spot ? <div className="composer"><div className="spot-row" role="status"><span>{t(gone ? 'session.spotGone' : 'session.spot')}</span><Button kind="main" icon="bottom" onClick={() => { clearSpot(s.id); requestAnimationFrame(() => focusPane()); }}>{t(term && !uiNow.reading[s.id] ? 'session.spotTerm' : 'session.spotEnd')}</Button></div></div>
        : r.work ? <Composer s={s} waking={waking} term={term} box={box} /> : <Closed r={r} />}
    </div>
  );
}

function Talk({ s, waking, panel, r, spot, box, onGone }: { s: Session; waking: boolean; panel: Panel; r: Rights; spot?: Spot; box: RefObject<HTMLDivElement | null>; onGone: (gone: boolean) => void }) {
  const mails = usePick(() => mailsOf(s.id)), visible = useVisible(panel);
  const was = useRef(spot ? undefined : kept.get(s.id));
  const [got, setGot] = useState<{ id: string; spot?: Spot; h: History } | null>(() => (was.current ? { id: s.id, h: was.current.h } : null));
  const h = got && got.id === s.id && got.spot === spot ? got.h : null;
  const here = useRef({ id: s.id, spot }); here.current = { id: s.id, spot };
  /** Nimmt eine Antwort nur an, wenn hier noch dieselbe Stelle derselben Sitzung steht */
  const take = (f: (o: History | null) => History): void => {
    if (here.current.id !== s.id || here.current.spot !== spot) return;
    setGot((g) => { const o = g && g.id === s.id && g.spot === spot ? g.h : null, n = f(o); return n === o ? g : { id: s.id, spot, h: n }; });
  };
  const [loading, setLoading] = useState(false);
  const stick = useRef(was.current?.stick ?? !spot), top = useRef(was.current?.top ?? 0), now = useRef<History | null>(null), busy = useRef(false);
  now.current = h;
  const finder = useTextFinder(box);
  const [hop, setHop] = useState({ back: false, on: false }), [fresh, setFresh] = useState(false), [told, tell] = useState('');
  const shownSpot = useRef<Spot | undefined>(undefined), first = useRef(true);
  useEffect(() => { if (first.current) { first.current = false; return; } onGone(false); setFresh(false); shownSpot.current = undefined; stick.current = !spot; }, [s.id, spot]);
  useEffect(() => () => { if (now.current && !here.current.spot) keep(here.current.id, { h: now.current, top: top.current, stick: stick.current }); }, []);

  /* ---- lesen und nachziehen */
  // Ist der andere PC weg, bleibt stehen, was schon geladen ist; kommt er zurück, geht es von selbst weiter
  useEffect(() => {
    if (!r.online) return;
    // Gleich nach einem Neustart kennt der andere PC seine Sitzungen noch nicht wieder: ein paar Mal nachfragen
    let left = r.far ? 5 : 0, later: ReturnType<typeof setTimeout> | undefined, on = true;
    const load = (): void => void api.history(s.id, spot?.before).then((x) => { if (!on) return; take((o) => (!o ? x : !x.turns.length ? o : spot ? x : joined(o, x))); if (!x.turns.length && left-- > 0) later = setTimeout(load, 1000); });
    load(); return () => { on = false; clearTimeout(later); };
  }, [s.id, r.online, spot]);
  const status = s.live?.status, last = h?.turns.at(-1);
  const moving = status === 'busy' || status === 'shell' || mails.some((x) => x.state !== 'fehlt') || running(h?.now?.agents) || !!h?.turns.slice(-12).some((x) => running(x.agents));
  const pull = usePull(async () => { const x = await api.history(s.id); take((o) => (o ? joined(o, x) : x)); return x.turns.length > 0 || !now.current?.turns.length; }, !moving ? 0 : r.far ? 3000 : 2000, !spot && r.online && visible && !!h);
  const quiet = useRef(true);
  // Kurz warten: Der Stand meldet sich manchmal, bevor die Zeile in der Datei steht
  useEffect(() => { if (quiet.current) { quiet.current = false; return; } const later = setTimeout(() => void pull(), 250); return () => clearTimeout(later); }, [s.lastActivity, status, s.live?.statusAt]);
  useStock(s.projectId, pull);

  /* ---- was unterwegs ist */
  const waits = useMemo(() => (spot ? [] : h ? settle(mails, h) : mails), [mails, h, spot]);
  useEffect(() => { if (h && !spot) { saw(s.id, h); arrived(s.id, h); } }, [h, mails, spot]);
  const calm = !waking && r.online && visible && !!h && !spot && (!s.live || status === 'idle' || status === 'shell'), open = mails.some((x) => x.state === 'wartet');
  useEffect(() => { if (!calm || !open) return; const later = setTimeout(() => waitedLong(s.id), 20_000); return () => clearTimeout(later); }, [calm, open, h, s.live?.statusAt]);

  /* ---- Bildlauf */
  /** Deine Nachrichten mit ihrem Abstand zu der Stelle oben im Feld, an die ein Sprung sie stellt. Liegt das Suchfeld darüber, beginnt sie darunter. */
  const line = (): number => { const b = box.current!; return b.getBoundingClientRect().top + 14 + (parseFloat(getComputedStyle(b).scrollPaddingTop) || 0); };
  const mine = (): { e: Element; y: number }[] => { const from = line(); return [...box.current!.querySelectorAll('.reader-col > .turn.you')].map((e) => ({ e, y: e.getBoundingClientRect().top - from })); };
  /** Wer weiter oben liest, bleibt dort, auch wenn unten etwas dazukommt. Ein verdeckter Tab hat keine Höhe und sagt darüber nichts */
  const look = (): void => {
    const b = box.current; if (!b?.clientHeight) return;
    const left = b.scrollHeight - b.scrollTop - b.clientHeight, up = b.querySelector('.reader-col > .turn.you'), back = (!!now.current?.before && r.online) || (!!up && up.getBoundingClientRect().top - line() < -2), on = left > 4;
    top.current = b.scrollTop; stick.current = left < 40; if (stick.current) setFresh(false);
    setHop((o) => (o.back === back && o.on === on ? o : { back, on }));
  };
  /** Bleibt unten, außer jemand markiert gerade Text: Der liefe ihm unter der Maus davon */
  const follow = (): void => {
    const b = box.current, sel = getSelection(); if (!b?.clientHeight || !stick.current || (sel && !sel.isCollapsed && b.contains(sel.anchorNode))) return;
    b.scrollTop = b.scrollHeight;
  };
  const end = last && `${s.id} ${last.role} ${last.at}`, seen = useRef(end), sent = useRef(mails.at(-1)?.id), say = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useLayoutEffect(() => {
    const old = seen.current; seen.current = end;
    if (!old || !end || old === end || old.split(' ')[0] !== s.id || spot) return;
    if (!stick.current) setFresh(true);
    // Angesagt wird erst, wenn eine Weile nichts mehr kommt: Während der Arbeit schreibt Claude oft mehrere Absätze hintereinander
    if (last!.role === 'claude') { clearTimeout(say.current); say.current = setTimeout(() => tell(t('session.answered', { time: new Date(last!.at).toLocaleTimeString(locale(), HOUR) })), status === 'busy' ? 5000 : 600); }
  }, [end]);
  useEffect(() => () => clearTimeout(say.current), []);
  useLayoutEffect(() => {
    // Was man selbst abschickt, will man sehen
    const m = waits.at(-1); if (m && m.id !== sent.current && m.state === 'sendet') stick.current = true; sent.current = mails.at(-1)?.id;
    if (was.current && h) { if (!stick.current && box.current) box.current.scrollTop = top.current; was.current = undefined; }
    follow(); look();
  }, [h, waits, r.online]);
  const sized = useRef(() => {}); sized.current = () => { follow(); look(); };
  useEffect(() => { const o = new ResizeObserver(() => sized.current()); o.observe(box.current!); o.observe(box.current!.firstElementChild!); return () => o.disconnect(); }, []);
  const still = useCallback(() => { stick.current = false; }, []);
  // Die gesuchte Antwort steht oben, oder bei einer langen das erste gesuchte Wort auf halber Höhe
  useLayoutEffect(() => {
    const b = box.current, i = spot && h ? h.turns.findIndex((x) => x.role === 'claude' && x.at === spot.at) : -1;
    if (!b || !spot || !h || shownSpot.current === spot) return;
    shownSpot.current = spot; onGone(i < 0);
    const e = b.querySelectorAll<HTMLElement>('.reader-col > .turn')[i]; if (!e) return;
    const hit = markIn(e, spot.q)?.getBoundingClientRect().top ?? 0, y = b.getBoundingClientRect().top;
    b.scrollTop += Math.max(e.getBoundingClientRect().top - y - 14, hit - y - b.clientHeight / 2);
    return () => { CSS.highlights.delete('fund'); };
  }, [h, spot]);
  /** Holt Früheres dazu, ohne dass sich verschiebt, was man gerade liest. false = es kam nichts */
  const older = async (): Promise<boolean> => {
    const before = now.current?.before;
    if (!before || busy.current || !r.online) return false;
    busy.current = true; setLoading(true);
    try {
      const more = await api.history(s.id, before), el = box.current;
      if (!el || now.current?.before !== before) return false; // inzwischen steht hier etwas anderes
      const from = el.scrollHeight - el.scrollTop; stick.current = false;
      flushSync(() => take((o) => (o ? { ...o, turns: [...more.turns, ...o.turns], before: more.before } : more)));
      el.scrollTop = el.scrollHeight - from;
      return true;
    } finally { busy.current = false; setLoading(false); }
  };
  /** Von einer deiner Nachrichten zur nächsten. Davor wird nachgeladen, bis eine kommt; hinter der letzten geht es ans Ende. */
  const jump = async (back: boolean): Promise<void> => {
    const b = box.current!; let to = back ? mine().findLast((x) => x.y < -2) : mine().find((x) => x.y > 2);
    while (back && !to && await older()) to = mine().findLast((x) => x.y < -2);
    if (box.current === b) b.scrollTop = to ? b.scrollTop + to.y : back ? 0 : b.scrollHeight;
  };

  const can = !r.far || !!state.remote.peers.find((x) => peerKey(x.id) === peerOf(s.id))?.can?.includes('agenten');
  const names = useMemo(() => keysFor(h?.turns ?? []), [h?.turns]), works = status === 'busy' && !spot && !!h, doing = (!spot && h?.now?.agents) || [];
  return (
    <>
      <FindBar id={panel.id} finder={finder} more={h?.before ? older : undefined} />
      <div className="reader-scroll" ref={box} onScroll={look} tabIndex={0} role="region" aria-label={t('session.historyOf', { title: s.title })}>
        <Still.Provider value={still}>
          <div className="reader-col">
            {!!h?.before && r.online && <div className="older"><Button kind="quiet" onClick={() => void older()} disabled={loading}>{t(loading ? 'session.olderLoading' : 'session.older')}</Button></div>}
            {h && !h.turns.length && !waits.length && <p className="note">{t('session.historyEmpty')}</p>}
            {!h && <p className="note">{r.online ? t('session.historyLoading') : t('session.farHistory', { name: r.pc })}</p>}
            {h?.turns.map((v, i) => <TurnView key={names[i]} v={v} sid={s.id} projectId={s.projectId} can={can} panel={panel} />)}
            {(works || !!doing.length) && <section className="now">
              {works && <p className="working"><Spin />{[t('session.working'), h!.now?.tools && t('session.steps', { n: h!.now.tools })].filter(Boolean).join(', ')}</p>}
              {!!doing.length && <Agents l={doing} sid={s.id} projectId={s.projectId} can={can} panel={panel} />}
            </section>}
            {waits.map((m) => <Waiting key={m.id} m={m} sid={s.id} />)}
          </div>
        </Still.Provider>
      </div>
      <p className="sr" role="status">{told}</p>
      {(hop.back || hop.on) && <div className="hops"><div role="group" aria-label={t('session.prompts')}>
        {fresh && hop.on && <button type="button" className="hop-new" onClick={() => { const b = box.current!; b.scrollTop = b.scrollHeight; }}><Icon n="bottom" size={14} />{t('session.newBelow')}</button>}
        <IconButton n="up" label={t('session.promptBack')} onClick={() => void jump(true)} disabled={!hop.back || loading} /><IconButton n="down" label={t('session.promptOn')} onClick={() => void jump(false)} disabled={!hop.on} /></div></div>}
    </>
  );
}

const Spin = () => <span className="spin" aria-hidden="true"><i>◐</i><i>◑</i></span>;

/* ------------------------------------------------------------ eine Stelle im Verlauf */

interface Around { sid: string; projectId: string; /** Der PC kennt Verläufe von Subagents */ can: boolean; panel: Panel }
/** Zeichnet nur neu, wenn sich die Stelle selbst geändert hat, siehe joined() */
const TurnView = memo(function TurnView({ v, ...x }: { v: Turn } & Around) {
  if (v.role === 'du') return <section className="turn you">{v.at > 0 && <time>{dateTime(v.at)}</time>}<p>{v.text.length > 4000 ? v.text.slice(0, 4000) + ' …' : v.text}</p><Assets ids={v.assets} images={v.images} panel={x.panel} /></section>;
  return <section className="turn claude"><small className="when">{[v.at > 0 && dateTime(v.at), v.tools && t('session.steps', { n: v.tools })].filter(Boolean).join(', ')}</small>{!!v.agents?.length && <Agents l={v.agents} {...x} />}<Markdown text={v.text} projectId={x.projectId} /><Assets ids={v.assets} panel={x.panel} /></section>;
});

/** Alle Assets nach Kennung, einmal je Stand */
const indexed = new WeakMap<Asset[], Map<string, Asset>>();
function assetsOf(all: Asset[], ids: string[] = []): Asset[] {
  let m = indexed.get(all); if (!m) indexed.set(all, (m = new Map(all.map((a) => [a.id, a]))));
  return ids.flatMap((id) => m.get(id) ?? []);
}
/** Was zu dieser Stelle gehört. Was es nicht mehr gibt, fehlt einfach; nur Bilder, die niemand mehr zeigen kann, zählt die Zeile darunter */
function Assets({ ids, images = 0, panel }: { ids?: string[]; images?: number; panel: Panel }) {
  const all = usePick(() => state.assets), list = assetsOf(all, ids), plays = list.filter((a) => a.kind === 'audio' || a.kind === 'video'), rest = list.filter((a) => !plays.includes(a)), hidden = images - list.filter((a) => a.kind === 'image').length;
  const beside = (id: string): void => openBeside(id, panel.id);
  return <>
    {rest.length > 0 && <ul className="sheet turn-sheet" aria-label={t('session.assets')}>{rest.map((a) => <AssetThumb key={a.id} a={a} onOpen={beside} />)}</ul>}
    {plays.map((a) => <figure key={a.id} className={`turn-play ${a.kind}`}><Plays a={a} /><figcaption><button type="button" onClick={() => beside(a.id)} title={a.path || a.name}><Icon n={a.kind === 'video' ? 'video' : 'sound'} size={14} /><span>{a.name}</span></button></figcaption></figure>)}
    {hidden > 0 && <small>{t('session.images', { n: hidden })}</small>}
  </>;
}
function Plays({ a }: { a: Asset }) {
  const src = isDemo ? undefined : wb(`asset/${encodeURIComponent(a.id)}`);
  return a.kind === 'video' ? <video src={src} poster={wb(`thumb/${encodeURIComponent(a.id)}`)} controls preload="none" aria-label={a.name} /> : <audio src={src} controls preload={peerOf(a.id) ? 'none' : 'metadata'} aria-label={a.name} />;
}

/* ------------------------------------------------------------ Subagents */

const AGENT: Record<AgentRun['state'], Key> = { laeuft: 'session.agentRuns', fertig: 'session.agentDone', abgebrochen: 'session.agentStopped' };
const span = (ms: number): string => { const s = Math.max(0, Math.round(ms / 1000)), m = Math.floor(s / 60); return s < 60 ? t('session.seconds', { n: s }) : m < 60 ? t('time.minutes', { n: m }) : [t('time.hours', { n: Math.floor(m / 60) }), m % 60 && t('time.minutes', { n: m % 60 })].filter(Boolean).join(' '); };
/** Aufgeklappte, mit dem, was zuletzt gelesen ist. Wird aus „arbeitet gerade“ eine Antwort, bleibt der Subagent dort offen */
const threads = new Map<string, History | null>();
const Agents = ({ l, ...x }: { l: AgentRun[] } & Around) => <ul className="agents" aria-label={t('session.agents')}>{l.map((a) => <AgentRow key={a.id} a={a} {...x} />)}</ul>;
function AgentRow({ a, ...x }: { a: AgentRun } & Around) {
  const key = `${x.sid}/${a.id}`, [open, setOpen] = useState(() => threads.has(key)), id = useId(), still = useContext(Still);
  const title = a.title || a.type || t('session.agent'), text = <><Icon n="agents" size={14} /><span className="agent-title">{title}</span><span className="agent-facts">{[a.model && modelName(a.model), a.at > 0 && a.until > a.at && span(a.until - a.at)].filter(Boolean).map((v) => <span key={v as string}>{v}</span>)}<span className={`agent-state ${a.state}`}>{a.state === 'laeuft' && <Spin />}{t(AGENT[a.state])}</span></span></>;
  if (!x.can && !open) return <li className="agent"><div className="agent-row">{text}</div></li>;
  const flip = (): void => { still(); if (open) threads.delete(key); else { threads.set(key, null); if (threads.size > 60) threads.delete(threads.keys().next().value!); } setOpen(!open); };
  return <li className="agent"><button type="button" className="agent-row" aria-expanded={open} aria-controls={open ? id : undefined} onClick={flip} title={a.type || undefined}><Icon n="chevron" size={14} />{text}</button>{open && <AgentThread a={a} id={id} name={title} {...x} />}</li>;
}
function AgentThread({ a, id, name, ...x }: { a: AgentRun; id: string; name: string } & Around) {
  const key = `${x.sid}/${a.id}`, [h, setH] = useState<History | null>(() => threads.get(key) ?? null), [loading, setLoading] = useState(false), visible = useVisible(x.panel), online = usePick(() => rightsOf(x.sid).online);
  const pull = usePull(async () => { const n = await api.agentHistory(x.sid, a.id); setH((o) => (o ? threaded(o, n) : n)); return n.turns.length > 0; }, a.state === 'laeuft' ? 3000 : 0, visible && online);
  useEffect(() => { void pull(); }, [a.state]); useStock(x.projectId, pull);
  useEffect(() => { if (h && threads.has(key)) threads.set(key, h); }, [h]);
  const older = async (): Promise<void> => { const before = h?.before; if (!before) return; setLoading(true); try { const more = await api.agentHistory(x.sid, a.id, before); setH((o) => (o?.before === before ? earlier(o, more) : o)); } finally { setLoading(false); } };
  const names = keysFor(h?.turns ?? []);
  return (
    <div className="agent-thread" id={id} role="group" aria-label={t('session.agentHistory', { name })}>
      {!h && <p className="note">{online ? t('session.historyLoading') : t('session.farHistory', { name: rightsOf(x.sid).pc })}</p>}
      {h && !h.turns.length && <p className="note">{t('session.agentEmpty')}</p>}
      {!!h?.before && online && <div className="older"><Button kind="quiet" onClick={() => void older()} disabled={loading}>{t(loading ? 'session.olderLoading' : 'session.older')}</Button></div>}
      {h?.turns.map((v, i) => (v.role === 'du' ? <Brief key={names[i]} v={v} /> : <TurnView key={names[i]} v={v} {...x} />))}
      {a.state === 'laeuft' && h && <section className="now"><p className="working"><Spin />{[t('session.agentWorks'), h.now?.tools && t('session.steps', { n: h.now.tools })].filter(Boolean).join(', ')}</p></section>}
      {!!h?.now?.agents.length && <Agents l={h.now.agents} {...x} />}
    </div>
  );
}
/** Womit Claude ihn beauftragt hat: oft lang, und selten das, was man sucht */
function Brief({ v }: { v: Turn }) {
  const [open, setOpen] = useState(false), id = useId(), still = useContext(Still);
  return <div className="brief"><button type="button" aria-expanded={open} aria-controls={open ? id : undefined} onClick={() => { still(); setOpen(!open); }}><Icon n="chevron" size={14} />{t('session.agentBrief')}</button>{open && <p id={id}>{v.text}</p>}</div>;
}

/* ------------------------------------------------------------ schreiben */

const MAIL: Record<Mail['state'], Key> = { sendet: 'session.mailSending', wartet: 'session.mailWaits', eingefuegt: 'session.mailPasted', unklar: 'session.mailUnsure', fehlt: 'session.mailMissing' };
/** Eine Nachricht, die noch nicht im Verlauf steht, und was sich mit ihr machen lässt, wenn etwas dazwischenkam */
function Waiting({ m, sid }: { m: Mail; sid: string }) {
  const stuck = m.state === 'eingefuegt' || m.state === 'unklar' || m.state === 'fehlt', term = usePick(() => !!state.sessions.find((x) => x.id === sid)?.ptyId);
  return (
    <section className={`turn you waits ${stuck ? 'stuck' : ''}`}>
      <p>{m.text.length > 4000 ? m.text.slice(0, 4000) + ' …' : m.text}</p>
      <div className="mail-state"><span role="status">{!stuck && <Spin />}{t(MAIL[m.state])}</span>
        {stuck && <span className="mail-acts">{term && m.state !== 'unklar' && <Button onClick={() => read(sid, false)}>{t('session.spotTerm')}</Button>}{m.state !== 'eingefuegt' && <Button onClick={() => { takeBack([m.id]); focusPane(); }}>{t('session.takeBack')}</Button>}<IconButton n="close" label={t('session.forget')} onClick={() => { forget(m.id); focusPane(); }} /></span>}</div>
    </section>
  );
}

/** Dauert der Start länger, sagt Werkbank das, statt nur zu drehen. */
function Patience({ far }: { /** Name des anderen PCs, auf dem sie startet */ far: string }) {
  const [s, setS] = useState(0);
  useEffect(() => { const from = Date.now(), i = setInterval(() => setS(Math.round((Date.now() - from) / 1000)), 1000); return () => clearInterval(i); }, []);
  return s < 8 ? null : <small className="soft" aria-live="off">{far ? t('session.startingSlowFar', { n: s, name: far }) : t('session.startingSlow', { n: s })}</small>;
}

function Composer({ s, waking, term, box }: { s: Session; waking: boolean; /** Sie läuft hier: Die Nachricht geht an ihr Terminal */ term: boolean; box: RefObject<HTMLDivElement | null> }) {
  const { ui } = useStore();
  const text = ui.drafts[s.id] ?? '', reading = !!ui.reading[s.id];
  const hint = useId();
  const extern = s.live?.where === 'extern', busy = extern && s.live?.status !== 'idle' && s.live?.status !== 'waiting', asks = term && s.live?.status === 'waiting', refused = term && ui.refused[s.id] === stamp(s.id), typed = term && !canSubmit(s.id);
  /** Anhängen an das, was jetzt dasteht: Bis Datei oder Bild da sind, hat jemand vielleicht weitergeschrieben */
  const append = (l: string[]): void => { const was = uiNow.drafts[s.id] ?? ''; if (l.length) setUi({ drafts: { ...uiNow.drafts, [s.id]: `${was}${was && !/\s$/.test(was) ? ' ' : ''}${l.map(quote).join(' ')} ` } }); };
  const send = (): void => {
    if (waking || busy || asks) return;
    if (!term) { void wake(s.id, uiNow.drafts[s.id] ?? '', box.current); return; }
    if (typed) lay(s.id); else say(s.id);
  };
  return (
    <div className="composer">
      {extern && <div className="extern"><Icon n="external" /><span><strong>{t(busy ? 'session.externBusy' : 'session.extern')}</strong> {busy ? t('session.externBusyHint') : s.live?.memMB ? t('session.externHintMem', { mem: gb(s.live.memMB) }) : t('session.externHint')}</span>{!busy && <Button onClick={() => showDialog({ kind: 'takeOver', sessionId: s.id, prompt: text || undefined })}>{t('session.bringHere')}</Button>}</div>}
      {waking ? <div className="waking" role="status"><Spin /><span>{t(reading ? 'session.startingHere' : 'session.starting')}<Patience far={rightsOf(s.id).pc} /></span>{reading && !!s.ptyId && <><span className="grow" /><Button onClick={() => read(s.id, false)}>{t('session.spotTerm')}</Button></>}</div> : !extern && <>
        {(asks || refused) && <div className="asks" role="status"><p><strong>{asks ? t(/permission/i.test(s.live?.waitingFor ?? '') ? 'session.asksPermission' : /dialog/i.test(s.live?.waitingFor ?? '') ? 'session.asksDialog' : 'session.asksAnswer') : t('remote.errAsks')}</strong> {t(asks ? 'session.asksHint' : 'session.refusedHint')}</p><Button icon="terminal" onClick={() => read(s.id, false)}>{t('session.spotTerm')}</Button></div>}
        <textarea rows={1} value={text} placeholder={t('session.placeholder')} aria-label={t('session.message', { title: s.title })} aria-describedby={hint} onChange={(e) => setUi({ drafts: { ...ui.drafts, [s.id]: e.target.value } })}
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); if (!e.repeat) send(); } }}
          onPaste={(e) => { if (![...e.clipboardData.types].includes('text/plain')) { e.preventDefault(); void api.pasteImage(s.projectId).then((f) => append(f ? [f] : [])); } }}
          onDragOver={(e) => e.preventDefault()} onDrop={(e) => { if (e.dataTransfer.files.length) { e.preventDefault(); void dropFiles(e, s.projectId).then(append); } }} />
        <div className="composer-row"><span className="hint" id={hint}>{!term ? t('session.parkedHint') : asks ? t('session.sendHintAsks') : typed ? t('session.oldPeer', { name: rightsOf(s.id).pc }) : s.live?.status === 'busy' ? t('session.sendHintBusy') : t('session.sendHint', { keys: keys('shift', 'Enter') })}</span>
          {!term && <Button kind="quiet" onClick={() => void startAgent(s.projectId, s.cwd, text)} title={t('session.asNewAgentTitle')}>{t('session.asNewAgent')}</Button>}
          <Button kind="main" icon="send" onClick={send} disabled={term && (asks || !text.trim())}>{t(typed ? 'session.toField' : term || text.trim() ? 'session.send' : 'session.wake')}</Button></div>
      </>}
    </div>
  );
}
/** Der andere PC kann nicht selbst nachsehen, ob eine Frage offen ist: Der Text kommt ins Terminal, und abschicken muss ihn dort ein Mensch */
function lay(sessionId: string): void {
  const text = uiNow.drafts[sessionId]?.trim(), pty = state.sessions.find((x) => x.id === sessionId)?.ptyId; if (!text || !pty) return;
  const { [sessionId]: _, ...drafts } = uiNow.drafts; setUi({ drafts });
  add(sessionId, text, { state: 'eingefuegt' }); read(sessionId, false); insertText(pty, text);
}
