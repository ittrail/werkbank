/** Zeitpläne eines Projekts und Weitermachen nach dem Limit. Was davon wann geschieht, entscheidet der Kern, siehe docs/ZEITPLAN.md. */
import './plan.css';
import { useState } from 'react';
import type { Plan, PlanInput, PlanRun, Session } from '../shared/types';
import { locale, t, tx, type Key } from '../shared/i18n';
import { nextRun, planProblem } from '../shared/plan';
import { Button, Dialog, Empty, Field, IconButton } from './bits';
import { dateTime, when } from './format';
import { openSession } from './dock-api';
import { clean } from './menus';
import { rightsOf, whyNot } from './rights';
import { api, project, removed, showDialog, showMenu, toast, useStore } from './store';

const REPEATS: [Plan['repeat'], Key][] = [['taeglich', 'plan.daily'], ['werktags', 'plan.workdays'], ['woechentlich', 'plan.weekly'], ['einmal', 'plan.once']];
const RESULT: Record<PlanRun['result'], Key> = { gestartet: 'plan.started', ausgelassen: 'plan.skipped', verpasst: 'plan.missed', fehlgeschlagen: 'plan.notStarted' };
/** 1 = Montag. Der 1. Jänner 2024 war einer */
const dayName = (n: number, weekday: 'short' | 'long'): string => new Date(2024, 0, n).toLocaleDateString(locale(), { weekday });
const clockOf = (time: string): string => { const [h, m] = time.split(':').map(Number); return new Date(2024, 0, 1, h, m).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' }); };
const dayOf = (date: string): string => { const [y, m, d] = date.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString(locale(), { weekday: 'short', day: 'numeric', month: 'long' }); };
const list = (l: string[]): string => new Intl.ListFormat(locale(), { type: 'conjunction' }).format(l);

/** „Werktags um 06:30“ */
function rhythm(p: Plan): string {
  const time = clockOf(p.time);
  return p.repeat === 'einmal' ? t('plan.onceAt', { day: dayOf(p.date), time }) : p.repeat === 'taeglich' ? t('plan.dailyAt', { time }) : p.repeat === 'werktags' ? t('plan.workdaysAt', { time }) : t('plan.weeklyAt', { days: list([...p.days].sort().map((d) => dayName(d, 'long'))), time });
}
const change = async (p: Plan, on: boolean): Promise<void> => { const r = await api.setPlan(p.id, on); if (!r.ok) toast(tx(r.error), 'error'); };

export function Plans({ projectId }: { projectId: string }) {
  const { state: s } = useStore(), r = rightsOf(projectId), mine = s.plans.filter((x) => x.projectId === projectId);
  // Kennt der andere PC das noch nicht, hilft auch kein Knopf
  if (r.far && r.online && !r.plan && r.work) return <Empty title={t('plan.needsUpdate', { name: r.pc })}>{t('plan.needsUpdateText')}</Empty>;
  const add = r.plan && <Button kind={mine.length ? 'plain' : 'main'} icon="plus" onClick={() => showDialog({ kind: 'plan', projectId })}>{t('plan.add')}</Button>;
  if (!mine.length) return <Empty title={t('plan.empty')} action={add}>{t('plan.emptyText')}</Empty>;
  return <>{add && <div className="bar"><span className="grow" />{add}</div>}<ul className="plans">{mine.map((p) => <PlanRow key={p.id} p={p} may={r.plan} />)}</ul></>;
}

function PlanRow({ p, may }: { p: Plan; may: boolean }) {
  const [last, ...before] = p.runs, edit = () => showDialog({ kind: 'plan', projectId: p.projectId, id: p.id });
  const menu = (e: React.MouseEvent) => showMenu(e, clean([{ label: t('plan.edit'), run: edit }, { label: t(p.on ? 'plan.turnOff' : 'plan.turnOn'), run: () => void change(p, !p.on) }, null, { label: t('plan.remove'), danger: true, run: () => { api.removePlan(p.id); removed(p.id, t('plan.removed', { title: p.title })); } }]));
  return (
    <li className={p.on ? '' : 'off'} onContextMenu={may ? menu : undefined}>
      <input type="checkbox" className="plan-on" checked={p.on} disabled={!may} onChange={(e) => void change(p, e.target.checked)} aria-label={t('plan.active', { title: p.title })} title={t('plan.active', { title: p.title })} />
      <div className="plan-main">
        <h3>{may ? <button type="button" className="big-link" onClick={edit}>{p.title}</button> : p.title}</h3>
        <p>{rhythm(p)}{p.repeat !== 'einmal' && p.next > 0 && <span className="soft">{t('plan.next', { when: when(p.next) })}</span>}{!p.on && <span className="soft">{t('plan.off')}</span>}</p>
        {last && <Run r={last} />}
        {before.length > 0 && <details><summary>{t('plan.before')}</summary>{before.map((x) => <Run key={x.at} r={x} />)}</details>}
      </div>
      {may && <IconButton n="dots" label={t('common.moreAbout', { name: p.title })} onClick={menu} />}
    </li>
  );
}
function Run({ r }: { r: PlanRun }) {
  const { state: s } = useStore(), x = s.sessions.find((v) => v.id === r.sessionId);
  return <p className={`plan-run ${r.result === 'fehlgeschlagen' ? 'bad' : ''}`}><span>{t(RESULT[r.result], { when: dateTime(r.at) })}</span>{r.why && <span>{tx(r.why)}</span>}{x && <button type="button" className="text-btn" onClick={() => openSession(x.id)} title={x.title}>{t('plan.openSession')}</button>}</p>;
}

const tomorrow = (): string => { const d = new Date(Date.now() + 864e5); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export function PlanDialog({ projectId, id, prompt = '' }: { projectId: string; id?: string; prompt?: string }) {
  const { state: s } = useStore(), old = s.plans.find((x) => x.id === id), r = rightsOf(projectId);
  const [p, setP] = useState<Required<Omit<PlanInput, 'id'>>>(() => (old ? { projectId, title: old.title, prompt: old.prompt, time: old.time, repeat: old.repeat, days: old.days, date: old.date || tomorrow(), on: old.on } : { projectId, title: '', prompt, time: '07:00', repeat: 'werktags', days: [1], date: tomorrow(), on: true }));
  const [tried, setTried] = useState(''), [busy, setBusy] = useState(false);
  const set = (v: Partial<typeof p>) => { setP({ ...p, ...v }); setTried(''); };
  // Was nur zu einer anderen Wiederholung gehört, geht nicht mit
  const input: PlanInput = { ...p, id, days: p.repeat === 'woechentlich' ? p.days : [], date: p.repeat === 'einmal' ? p.date : '' };
  // Ob ein Zeitpunkt schon vorbei ist, weiß bei einem anderen PC nur seine eigene Uhr
  const wrong = planProblem(input, r.far ? 0 : Date.now()), next = wrong || r.far || !p.on ? 0 : nextRun(input, Date.now());
  const save = async () => {
    if (busy || !r.plan) return;
    if (wrong) { setTried(tx(wrong)); return; }
    setBusy(true); const a = await api.savePlan(input); setBusy(false);
    if (a.ok) showDialog(null); else setTried(tx(a.error));
  };
  return (
    <Dialog title={t(old ? 'plan.editTitle' : 'plan.newTitle', { project: project(projectId)?.name ?? '' })} onSubmit={() => void save()} footer={<><span className="soft plan-next">{next > 0 ? t('plan.nextRun', { when: dateTime(next) }) : ''}</span><span className="grow" /><Button onClick={() => showDialog(null)}>{t('common.cancel')}</Button><Button kind="main" type="submit" disabled={busy || !r.plan}>{t('common.save')}</Button></>}>
      {!r.plan && <p className="warn">{whyNot(r) || t('plan.needsUpdate', { name: r.pc })}</p>}
      <Field label={t('plan.prompt')} hint={t('plan.promptHint')}><textarea data-focus rows={5} value={p.prompt} onChange={(e) => set({ prompt: e.target.value })} /></Field>
      <Field label={t('plan.title')}><input value={p.title} maxLength={100} placeholder={t('plan.titleHint')} onChange={(e) => set({ title: e.target.value })} /></Field>
      <div className="pair">
        <Field label={t('plan.repeat')}><select value={p.repeat} onChange={(e) => set({ repeat: e.target.value as Plan['repeat'] })}>{REPEATS.map(([k, l]) => <option key={k} value={k}>{t(l)}</option>)}</select></Field>
        <Field label={t('plan.time')} hint={r.far ? t('plan.timeThere', { name: r.pc }) : undefined}><input type="time" value={p.time} onChange={(e) => set({ time: e.target.value })} /></Field>
      </div>
      {p.repeat === 'woechentlich' && <fieldset className="plan-days"><legend>{t('plan.days')}</legend>{[1, 2, 3, 4, 5, 6, 7].map((d) => <label key={d}><input type="checkbox" aria-label={dayName(d, 'long')} checked={p.days.includes(d)} onChange={(e) => set({ days: e.target.checked ? [...p.days, d].sort() : p.days.filter((x) => x !== d) })} /><span>{dayName(d, 'short')}</span></label>)}</fieldset>}
      {p.repeat === 'einmal' && <Field label={t('plan.date')}><input type="date" value={p.date} onChange={(e) => set({ date: e.target.value })} /></Field>}
      <div role="alert">{tried && <p className="error">{tried}</p>}</div>
      <p className="soft">{t('plan.how')}</p>
    </Dialog>
  );
}

/** Steht unter dem Terminal oder dem Verlauf, solange eine Sitzung am Limit hält */
export function LimitNote({ s }: { s: Session }) {
  const r = rightsOf(s.id), [busy, setBusy] = useState(false), l = s.limit;
  if (!l) return null;
  const set = async (on: boolean) => { setBusy(true); const a = await api.setGoOn(s.id, on); setBusy(false); if (!a.ok) toast(tx(a.error), 'error'); };
  return (
    <div className="limit-note" role="status">
      <p><strong>{t(l.kind === 'five_hour' ? 'plan.limitFive' : 'plan.limitSeven')}</strong> {l.resets > Date.now() ? t('plan.limitUntil', { when: when(l.resets) }) : t('plan.limitOver')}</p>
      {r.plan && <label className="check"><input type="checkbox" checked={!!l.again} disabled={busy} onChange={(e) => void set(e.target.checked)} /><span>{l.again ? t('plan.goesOn', { when: when(l.again) }) : t('plan.goOnOffer')}</span></label>}
    </div>
  );
}
