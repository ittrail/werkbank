/** Verbrauch: Limits der Claude-Konten und gezählte Tokens. Beides steht nebeneinander und wird nie ineinander umgerechnet, siehe docs/VERBRAUCH.md. */
import './usage.css';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import type { Account, Limit, PeerInfo, Tokens, Usage } from '../shared/types';
import { current, edges, fitting, oldest, PERIODS, range, STEPS, type Period, type Step } from '../shared/verbrauch';
import { getLang, locale, t, type Key } from '../shared/i18n';
import { Token } from './bits';
import { openProject, openSession, openUsage } from './dock-api';
import { HOUR as time, when } from './format';
import { Icon } from './icons';
import { PeerName } from './RemotePane';
import { api, setUi, useStore } from './store';

/** Ab hier gelb, und ab hier steht auch ein fremdes Konto unten im Fenster */
const TIGHT = 80;
const short = (n: number): string => new Intl.NumberFormat(locale(), n < 1e6 ? { maximumFractionDigits: 0 } : { notation: 'compact', maximumFractionDigits: n / 1000 ** Math.floor(Math.log10(n) / 3) < 10 ? 2 : 1 }).format(n);
const percent = (n: number): number => Math.floor(n); // 99,6 % ist noch nicht aus
const LIMIT: Record<Limit['kind'], Key> = { five_hour: 'usage.five_hour', seven_day: 'usage.seven_day' };
const accountName = (a: Account): string => a.name || a.plan || t('usage.account');
const worst = (a: Account): number => Math.max(0, ...a.limits.map((l) => l.used));

function Meter({ l, name }: { l: Limit; name: string }) {
  const n = percent(l.used);
  return <span className={`meter ${l.used >= TIGHT ? 'tight' : ''}`} role="meter" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, n)} aria-valuetext={`${n} %`}><i style={{ width: `${Math.min(100, Math.max(1, l.used))}%` }} /></span>;
}

/* ---------------------------------------------------------------- Zeile unten im Fenster */

/** Das eigene Konto immer, andere erst, wenn es dort eng wird */
export function UsageLine() {
  const { state: s } = useStore();
  const now = Date.now(), list = s.accounts.map((a) => ({ ...a, limits: current(a.limits, now) })).filter((a) => a.limits.length && (a.on.includes('') || worst(a) >= TIGHT));
  const { parts } = useUsage([''], range('heute', now, 0)), today = parts[0]?.u?.bars[0]?.[0] ?? 0;
  return (
    <button type="button" className="usage-line" title={t('usage.lineTip')} onClick={openUsage}>
      <Icon n="chart" size={14} /><span className={list.length ? 'sr' : ''}>{t('usage.title')}</span>
      {list.map((a) => <span key={a.id} className="line-account">
        {(list.length > 1 || !a.on.includes('')) && <strong>{accountName(a)}</strong>}
        {a.limits.map((l) => <span key={l.kind} className={`line-limit ${l.used >= TIGHT ? 'tight' : ''}`}>{t(LIMIT[l.kind])} <b>{percent(l.used)} %</b><span className="line-reset">{t('usage.resets', { when: when(l.resets, now) })}</span></span>)}
      </span>)}
      <span className="grow" />
      {today > 0 && <span className="line-today">{t('usage.lineToday', { n: short(today) })}</span>}
    </button>
  );
}

/* ---------------------------------------------------------------- Fragen */

interface Part { peer: string; u?: Usage; /** Hat noch nicht geantwortet */ late?: true }
/** So lange darf ein Rechner zählen, danach fehlt er in der Summe. Auf die anderen wartet niemand länger als einen Augenblick */
const PATIENCE = 20_000, MOMENT = 1200;
const answer = (peer: string, at: number[]): Promise<Part> => Promise.race([
  Promise.resolve(api.usage(peer, at)).then((u) => (u?.bars.length === at.length - 1 ? { peer, u } : { peer }), () => ({ peer })),
  new Promise<Part>((ok) => { setTimeout(ok, PATIENCE, { peer }); }),
]);
/** Fragt jeden Rechner und fragt nach, solange jemand hinsieht: oft, bis alles gelesen ist, dann jede Minute. Bis zur neuen Antwort bleibt die alte stehen. */
function useUsage(peers: string[], at: number[], on = true): { parts: Part[]; at: number[]; fresh: boolean } {
  const [got, setGot] = useState<{ key: string; parts: Part[]; at: number[] }>({ key: '', parts: [], at: [] }), key = JSON.stringify([peers, at]);
  useEffect(() => {
    if (!on) return;
    let gone = false, timer: ReturnType<typeof setTimeout> | undefined;
    const ask = async (): Promise<void> => {
      const parts: Part[] = peers.map((peer) => ({ peer, late: true })), show = (): void => { if (!gone) setGot({ key, parts: [...parts], at }); };
      let open = false;
      const all = Promise.all(peers.map(async (p, i) => { parts[i] = await answer(p, at); if (open) show(); }));
      // Meist sind alle gleich da, dann springt keine Summe. Wer länger braucht, kommt nach
      if (parts.length > 1) { await Promise.race([all, new Promise((ok) => { setTimeout(ok, MOMENT); })]); if (parts.some((x) => x.u)) { open = true; show(); } }
      await all; show();
      if (gone) return;
      timer = setTimeout(() => void ask(), parts.some((x) => x.u && x.u.ready < 1) ? 3000 : 60_000);
    };
    void ask();
    return () => { gone = true; clearTimeout(timer); };
  }, [key, on]);
  return { parts: got.parts, at: got.at, fresh: got.key === key };
}
const zero = (): Tokens => [0, 0, 0, 0, 0];
const plus = (a: Tokens, b: Tokens): Tokens => a.map((x, i) => x + b[i]) as Tokens;
const total = (l: Tokens[]): Tokens => l.reduce(plus, zero());
/** Gleiche Einträge verschiedener Rechner werden einer: Modelle und „Ohne Projekt“ */
function gather<T extends { sum: Tokens }>(all: T[], id: (x: T) => string): T[] {
  const m = new Map<string, T>();
  for (const x of all) { const was = m.get(id(x)); m.set(id(x), was ? { ...was, sum: plus(was.sum, x.sum) } : x); }
  return [...m.values()].sort((a, b) => b.sum[0] - a.sum[0] || b.sum[3] - a.sum[3]);
}
/** claude-opus-5-6-20260101 → Opus 5.6. Was anders heißt, bleibt, wie es ist */
export function modelName(id: string): string {
  const m = /^claude-([a-z]+)-(\d+)(?:-(\d{1,2}))?(?:-\d{8})?(\[.*\])?$/.exec(id);
  return m ? `${m[1][0].toUpperCase()}${m[1].slice(1)} ${m[2]}${m[3] ? '.' + m[3] : ''}${m[4] ? ' ' + m[4] : ''}` : id;
}

/* ---------------------------------------------------------------- Seite */

const PERIOD: Record<Period, Key> = { stunde: 'usage.stunde', heute: 'usage.heute', gestern: 'usage.gestern', woche: 'usage.woche', tage7: 'usage.tage7', monat: 'usage.monat', tage30: 'usage.tage30', gesamt: 'usage.gesamt', frei: 'usage.frei' };
const STEP: Record<Step, Key> = { stunde: 'usage.stepStunde', tag: 'usage.stepTag', woche: 'usage.stepWoche', monat: 'usage.stepMonat' };
const BY = ['projects', 'sessions', 'models', 'bars'] as const, BY_NAME = { projects: 'usage.projects', sessions: 'usage.sessions', models: 'usage.models', bars: 'usage.bars' } satisfies Record<(typeof BY)[number], Key>;
const MAX_BARS = 170;
const isoDay = (at: number): string => { const d = new Date(at); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const day = (at: number, o: Intl.DateTimeFormatOptions = {}): string => new Date(at).toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...o });

export function UsagePane({ api: panel }: Partial<IDockviewPanelProps>) {
  const { state: s, ui } = useStore(), v = ui.usage, set = (p: Partial<typeof v>): void => setUi({ usage: { ...v, ...p } });
  const [seen, setSeen] = useState(panel?.isVisible ?? true), [since, setSince] = useState(0);
  useEffect(() => { const d = panel?.onDidVisibilityChange((e) => setSeen(e.isVisible)); return () => d?.dispose(); }, [panel]);

  // Wer nichts freigibt, kommt gar nicht vor; Handys zählen nichts
  const pcs = s.remote.enabled ? s.remote.peers.filter((p) => p.role !== 'client' && p.status !== 'getrennt' && p.granted?.projects !== 'keine') : [];
  const pick = pcs.some((p) => p.id === v.peer) ? v.peer! : v.peer === '' ? '' : undefined, chosen = pcs.filter((p) => pick === undefined || p.id === pick);
  const able = chosen.filter((p) => p.status === 'verbunden' && p.granted?.limits !== undefined), ask = [...(pick ? [] : ['']), ...able.map((p) => p.id)];

  const now = Date.now(), [from, to] = range(v.period, now, since, v.free), can = STEPS.filter((x) => { const n = (edges(from, to, x)?.length ?? Infinity) - 1; return n >= 2 && n <= MAX_BARS; });
  const step = v.step && can.includes(v.step) ? v.step : can.includes(fitting(from, to)) ? fitting(from, to) : can[0], at = step ? edges(from, to, step)! : [from, to];
  const { parts, at: shownAt, fresh } = useUsage(ask, at, seen), first = oldest(parts.flatMap((x) => x.u?.since ?? []), now);
  useEffect(() => { if (first && first !== since) setSince(first); }, [first]);

  const data = useMemo(() => {
    const got = parts.flatMap((x) => x.u ?? []), bars = got.length ? got[0].bars.map((_, i) => total(got.map((u) => u.bars[i]))) : [];
    return { bars, sum: total(bars), projects: gather(got.flatMap((u) => u.projects), (x) => x.id), sessions: gather(got.flatMap((u) => u.sessions), (x) => x.id), models: gather(got.flatMap((u) => u.models), (x) => modelName(x.model)) };
  }, [parts]);
  const name = (id: string): string => pcs.find((p) => p.id === id)?.name ?? s.remote.deviceName, ready = Math.min(1, ...parts.flatMap((x) => x.u?.ready ?? []));
  const notes: string[] = [
    ...(parts.length && ready < 1 ? [t('usage.reading', { n: Math.floor(ready * 100) })] : []),
    ...chosen.flatMap((p) => (p.status === 'versionen' || (p.status === 'verbunden' && p.granted && p.granted.limits === undefined) ? [t('usage.missUpdate', { name: p.name })] : p.status !== 'verbunden' ? [t('usage.missOffline', { name: p.name })] : p.granted?.projects === 'auswahl' ? [t('usage.partly', { name: p.name })] : [])),
    ...(fresh ? parts.filter((x) => !x.u && x.peer).map((x) => t(x.late ? 'usage.missLate' : 'usage.missFailed', { name: name(x.peer) })) : []),
  ];
  const [sum, agents, input, read, write] = data.sum;
  return (
    <div className="pane page usage">
      <header className="page-head"><div className="page-title"><h2>{t('usage.title')}</h2></div></header>
      <div className="page-body" tabIndex={0}>
        <section aria-labelledby="usage-limits"><h3 id="usage-limits">{t('usage.limits')}</h3>
          {s.accounts.length ? <ul className="accounts">{s.accounts.map((a) => <AccountRow key={a.id} a={a} peers={s.remote.peers} />)}</ul> : <p className="usage-note">{t('usage.limitsNone')}</p>}
        </section>
        <section aria-labelledby="usage-tokens"><h3 id="usage-tokens">{t('usage.tokens')}</h3>
          <div className="usage-bar">
            <Seg label={t('usage.period')} list={PERIODS} on={v.period} name={(x) => t(PERIOD[x])} set={(period) => set(period === 'frei' && !v.free ? { period, free: [from, to - 1] } : { period })} />
            {v.period === 'frei' && <Free value={v.free ?? [from, to - 1]} max={now} onChange={(free) => set({ free })} />}
            {pcs.length > 0 && <label className="usage-pc"><span>{t('usage.computer')}</span><select value={pick ?? '*'} onChange={(e) => set({ peer: e.target.value === '*' ? undefined : e.target.value })}><option value="*">{t('usage.allPcs')}</option><option value="">{s.remote.deviceName}</option>{pcs.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></label>}
            {can.length > 1 && <Seg label={t('usage.step')} show list={can} on={step} name={(x) => t(STEP[x])} set={(x) => set({ step: x })} />}
          </div>
          <p className="usage-note" role="status">{notes.join(' ')}</p>
          {!parts.length ? <p className="usage-note" role="status">{t('usage.loading')}</p> : <div className={fresh ? '' : 'stale'}>
            <dl className="figures">
              <div className="first"><dt title={t('usage.outHint')}>{t('usage.out')}</dt><dd>{short(sum)}</dd></div>
              <div><dt>{t('usage.agents')}</dt><dd>{short(agents)}{sum > 0 && <small>{t('usage.agentsShare', { n: Math.round((agents / sum) * 100) })}</small>}</dd></div>
              <div><dt>{t('usage.input')}</dt><dd>{short(input)}</dd></div><div><dt>{t('usage.read')}</dt><dd>{short(read)}</dd></div><div><dt>{t('usage.write')}</dt><dd>{short(write)}</dd></div>
            </dl>
            {sum > 0 && data.bars.length > 1 && <Chart bars={data.bars} at={shownAt} step={step ?? 'tag'} now={now} />}
            {sum + input + read + write > 0 ? <>
              <div className="usage-bar split"><Seg label={t('usage.split')} show list={data.bars.length > 1 ? BY : BY.slice(0, 3)} on={v.by} name={(x) => t(BY_NAME[x])} set={(by) => set({ by })} /></div>
              <Split by={v.by === 'bars' && data.bars.length < 2 ? 'projects' : v.by} data={data} at={shownAt} step={step ?? 'tag'} />
            </> : fresh && ready === 1 && <p className="usage-note">{t('usage.nothing')}</p>}
          </div>}
          <p className="usage-note">{since > 0 && `${t('usage.since', { when: day(since, { year: 'numeric' }) })} `}{t('usage.noConvert')}</p>
        </section>
      </div>
    </div>
  );
}

function AccountRow({ a, peers }: { a: Account; peers: PeerInfo[] }) {
  const on = a.on.map((id) => (id ? peers.find((p) => p.id === id)?.name ?? '' : t('usage.thisPc'))).filter(Boolean), now = Date.now(), at = Math.max(...a.limits.map((l) => l.at));
  return (
    <li>
      <div className="account-name"><strong>{accountName(a)}</strong>{a.name && a.plan && <span>{a.plan}</span>}{peers.length > 0 && on.length > 0 && <small>{t('usage.usedOn', { list: on.join(', ') })}</small>}<small>{now - at < 90_000 ? t('usage.asOfNow') : t('usage.asOf', { when: when(at, now) })}</small></div>
      {a.limits.map((l) => <div key={l.kind} className="account-limit"><span>{t(LIMIT[l.kind])}</span><b className={l.used >= TIGHT ? 'tight' : ''}>{percent(l.used)} %</b><Meter l={l} name={t('usage.meter', { limit: t(LIMIT[l.kind]), n: percent(l.used) })} /><small>{t('usage.resetsLong', { when: when(l.resets, now) })}</small></div>)}
    </li>
  );
}

/** Eine von mehreren Möglichkeiten */
function Seg<T extends string>({ label, show, list, on, name, set }: { label: string; show?: boolean; list: readonly T[]; on?: T; name: (x: T) => string; set: (x: T) => void }) {
  return <div className="usage-pick" role="group" aria-label={label}>{show && <span aria-hidden="true">{label}</span>}<div className="seg">{list.map((x) => <button key={x} type="button" aria-pressed={x === on} onClick={() => set(x)}>{name(x)}</button>)}</div></div>;
}
function Free({ value: [a, b], max, onChange }: { value: [number, number]; max: number; onChange: (v: [number, number]) => void }) {
  const one = (label: string, at: number, set: (n: number) => void): ReactNode => <label><span>{label}</span><input type="date" value={isoDay(at)} max={isoDay(max)} onChange={(e) => { const [y, m, d] = e.target.value.split('-').map(Number); if (y > 2000) set(new Date(y, m - 1, d, 12).getTime()); }} /></label>;
  return <div className="usage-free">{one(t('usage.from'), a, (n) => onChange([n, b]))}{one(t('usage.to'), b, (n) => onChange([a, n]))}</div>;
}

/* ---------------------------------------------------------------- Balken */

const span = (from: number, to: number, step: Step): string => {
  if (step === 'stunde') return `${new Date(from).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', ...time })} – ${new Date(to).toLocaleTimeString(locale(), time)}`;
  if (step === 'tag') return day(from, { weekday: 'short' });
  if (step === 'monat' && new Date(from).getDate() === 1) return new Date(from).toLocaleDateString(locale(), { month: 'long', year: 'numeric' });
  return `${day(from)} – ${day(to - 1)}`;
};
const mark = (at: number, step: Step, bars: number): string => (step === 'stunde' ? (bars > 26 ? new Date(at).toLocaleDateString(locale(), { weekday: 'short' }) : new Date(at).toLocaleTimeString(locale(), time)) : step === 'monat' ? new Date(at).toLocaleDateString(locale(), { month: 'short' }) : bars <= 7 ? day(at, { weekday: 'short' }) : day(at));
/** Glatte Marken: 1, 2 oder 5 mal eine Zehnerpotenz, drei bis fünf Stück */
export function ticks(max: number): number[] {
  if (max <= 0) return [0, 1];
  const raw = max / 4, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 5, 10].map((x) => x * p).find((x) => x >= raw)!, n = Math.ceil(max / s - 1e-9);
  return Array.from({ length: n + 1 }, (_, i) => i * s);
}

function Chart({ bars, at, step, now }: { bars: Tokens[]; at: number[]; step: Step; now: number }) {
  const [is, setIs] = useState(-1), lines = ticks(Math.max(...bars.map((b) => b[0]))), top = lines.at(-1)!, n = bars.length, x = bars[is], pc = (v: number): string => `${(v / top) * 100}%`;
  // Bei Stunden über mehrere Tage steht jeder Tag nur einmal da, sonst höchstens etwa acht Marken, gerechnet vom Ende
  const days = step === 'stunde' && n > 26, every = Math.ceil(n / 8), marks = at.slice(0, -1).flatMap((a, i) => ((days ? new Date(a).getHours() === 0 : (n - 1 - i) % every === 0) ? [i] : []));
  const move = (e: React.KeyboardEvent): void => { const to = { ArrowRight: is + 1, ArrowLeft: is < 0 ? n - 1 : is - 1, Home: 0, End: n - 1 }[e.key]; if (e.key === 'Escape') setIs(-1); if (to === undefined) return; e.preventDefault(); setIs(Math.max(0, Math.min(n - 1, to))); };
  return (
    <figure className="chart">
      <figcaption><span className="key own" />{t('usage.own')}<span className="key agents" />{t('usage.byAgents')}</figcaption>
      <div className="plot" role="group" tabIndex={0} aria-label={t('usage.chart')} onKeyDown={move} onBlur={() => setIs(-1)} onPointerLeave={() => setIs(-1)}>
        {lines.map((v) => <span key={v} className="grid" style={{ bottom: pc(v) }}><i>{short(v)}</i></span>)}
        <div className="cols">{bars.map((b, i) => (
          <div key={at[i]} className={`col ${i === is ? 'is' : ''} ${at[i] > now ? 'future' : ''}`} onPointerEnter={() => setIs(i)}>
            {b[1] > 0 && <i className="agents" style={{ height: pc(b[1]) }} />}{b[0] > b[1] && <i className="own" style={{ height: pc(b[0] - b[1]) }} />}
          </div>))}
        </div>
        {x && <div className="tip" style={{ left: `${((is + 0.5) / n) * 100}%`, transform: `translateX(-${((is + 0.5) / n) * 100}%)` }}><span>{span(at[is], at[is + 1], step)}</span><strong>{short(x[0])}</strong><span><span className="key own" />{t('usage.own')} {short(x[0] - x[1])}</span><span><span className="key agents" />{t('usage.byAgents')} {short(x[1])}</span></div>}
      </div>
      <div className="marks" aria-hidden="true">{marks.map((i) => <span key={i} style={{ left: `${((i + 0.5) / n) * 100}%` }}>{mark(at[i], step, n)}</span>)}</div>
      <p className="sr" aria-live="polite">{x && `${span(at[is], at[is + 1], step)}: ${t('usage.out')} ${short(x[0])}, ${t('usage.agents')} ${short(x[1])}`}</p>
    </figure>
  );
}

/* ---------------------------------------------------------------- Aufteilung */

type Data = Pick<Usage, 'bars' | 'projects' | 'sessions' | 'models'>;
function Split({ by, data, at, step }: { by: (typeof BY)[number]; data: Data; at: number[]; step: Step }) {
  const { state: s } = useStore(), find = (id: string) => s.projects.find((p) => p.id === id);
  const project = (id: string, name: string): ReactNode => { const p = find(id); return p ? <button className="cell-link" onClick={() => openProject(id)}><Token p={p} size={22} /><span>{p.name}</span><PeerName p={p} sr /></button> : <span className="cell-plain">{name || t('usage.noProject')}</span>; };
  const rows: { key: string; head: ReactNode; sum: Tokens }[] = by === 'projects' ? data.projects.map((x) => ({ key: x.id, head: project(x.id, x.name), sum: x.sum }))
    : by === 'sessions' ? data.sessions.map((x) => ({ key: x.id, head: <button className="cell-link" title={x.title} onClick={() => openSession(x.id)}><Token p={find(x.projectId)} size={22} /><span>{x.title}</span></button>, sum: x.sum }))
    : by === 'models' ? data.models.map((x) => ({ key: x.model, head: <span className="cell-plain" title={x.model}>{modelName(x.model)}</span>, sum: x.sum }))
    : data.bars.map((sum, i) => ({ key: String(at[i]), head: <span className="cell-plain">{span(at[i], at[i + 1], step)}</span>, sum })).filter((x) => x.sum.some(Boolean)).reverse();
  const most = Math.max(1, ...rows.map((r) => r.sum[0])), title = { projects: 'usage.project', sessions: 'usage.session', models: 'usage.model', bars: 'usage.time' } as const;
  return (
    <>
      <div className="usage-table"><table className="table" lang={getLang()}>
        <thead><tr><th scope="col">{t(title[by])}</th><th scope="col" className="r">{t('usage.out')}</th><th aria-hidden="true" className="share-col" /><th scope="col" className="r">{t('usage.agents')}</th><th scope="col" className="r opt">{t('usage.input')}</th><th scope="col" className="r opt">{t('usage.read')}</th><th scope="col" className="r opt">{t('usage.write')}</th></tr></thead>
        <tbody>{rows.map(({ key, head, sum }) => <tr key={key}><th scope="row">{head}</th><td className="r"><strong>{short(sum[0])}</strong></td><td aria-hidden="true" className="share-col"><i style={{ width: `${(sum[0] / most) * 100}%` }} /></td><td className="r">{short(sum[1])}</td><td className="r opt">{short(sum[2])}</td><td className="r opt">{short(sum[3])}</td><td className="r opt">{short(sum[4])}</td></tr>)}</tbody>
      </table></div>
      {by === 'sessions' && <p className="usage-note">{t('usage.sessionsNote')}</p>}
    </>
  );
}
