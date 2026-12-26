/** Zeitpläne und „Weitermachen, sobald das Limit neu beginnt“. Die Uhr stellt der Test, gewartet wird nirgends. Alle Verläufe sind erfunden. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { asksTrust, choosing, readStop, stopOf, type Stop } from '../src/kern/limitstopp';
import { Planner, type Look, type PlanDb, type World } from '../src/kern/planer';
import { discreet, guard, scope } from '../src/remote/share';
import { apply, blank, clean, createDiffer } from '../src/remote/sync';
import { byNext, lastDue, LATE, MAX_PLANS, nextRun, planProblem } from '../src/shared/plan';
import type { Msg } from '../src/shared/i18n';
import type { Plan, PlanInput, Project, Session, ShareRule, State } from '../src/shared/types';

const MIN = 60_000, H = 60 * MIN, DAY = 24 * H, zone = process.env.TZ;
before(() => { process.env.TZ = 'Europe/Vienna'; }); after(() => { if (zone === undefined) delete process.env.TZ; else process.env.TZ = zone; });
const T = (s: string): number => new Date(s).getTime(), when = (t: number): string => { const d = new Date(t), p = (n: number): string => String(n).padStart(2, '0'); return t ? `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}` : '-'; };

/* ---------------------------------------------------------------- Am Limit stehen geblieben */

const AT = Date.UTC(2026, 11, 1, 10), RESETS = AT / 1000 + 7200;
const line = (o: object, at = AT): string => JSON.stringify({ parentUuid: null, isSidechain: false, ...o, timestamp: new Date(at).toISOString() }) + '\n';
const user = (content: unknown, o = {}): string => line({ type: 'user', message: { role: 'user', content }, ...o }), said = (text: string, o = {}): string => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, ...o });
const halt = (o = {}, at = AT, resets = RESETS): string => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Limit erreicht' }] }, isApiErrorMessage: true, error: 'rate_limit', quotaLimits: { status: 'rejected', resetsAt: resets, rateLimitType: 'five_hour' }, ...o }, at);
const STOP: Stop = { at: AT, resets: RESETS * 1000, kind: 'five_hour' }, talk = user('Rechne das durch') + said('Gern.');

test('Halt am Limit: Er gilt, bis Claude antwortet oder jemand schreibt; was sonst danach im Verlauf steht, ändert nichts', () => {
  assert.deepEqual(stopOf(talk + halt(), true), STOP); assert.equal(stopOf(talk, true), null); assert.equal(stopOf('', true), null);
  const idle: Record<string, string> = {
    Buchhaltung: '{"type":"last-prompt","lastPrompt":"x"}\n' + line({ type: 'system', subtype: 'turn_duration' }), Befehl: user('<command-name>/login</command-name><command-args></command-args>'), Ausgabe: user('<local-command-stdout>Angemeldet</local-command-stdout>'),
    Hintergrund: user('<task-notification>fertig</task-notification>'), Abbruch: user([{ type: 'text', text: '[Request interrupted by user]' }]), Einschub: user('Nur zur Kenntnis', { isMeta: true }), Unteragent: said('Teil', { isSidechain: true }), halb: '{"parentUuid":null,"type":"assis',
    Meldung: line({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'von einer anderen Sitzung', origin: { kind: 'peer' } } }),
  };
  for (const [k, x] of Object.entries(idle)) assert.deepEqual(stopOf(talk + halt() + x, true), STOP, k);
  const on: Record<string, string> = {
    Nachricht: user('Mach weiter'), Bild: user([{ type: 'image', source: {} }]), Antwort: said('Weiter gehts.'), Werkzeug: user([{ type: 'tool_result', tool_use_id: 'a', content: 'ok' }]), 'Claude macht selbst weiter': user('Weiter', { isMeta: true, origin: { kind: 'auto-continuation' } }),
    dazwischen: line({ type: 'attachment', attachment: { type: 'queued_command', prompt: 'und noch das', origin: { kind: 'human' } } }), 'anderer Fehler': said('API Error', { isApiErrorMessage: true, error: 'server_error' }),
  };
  for (const [k, x] of Object.entries(on)) assert.equal(stopOf(talk + halt() + x, true), null, k);
  // Ohne Zeitpunkt oder nur als Vorwarnung lässt sich nichts planen
  for (const q of [undefined, { status: 'rejected' }, { status: 'allowed_warning', resetsAt: RESETS }, { status: 'rejected', resetsAt: 'bald' }]) assert.equal(stopOf(talk + halt({ quotaLimits: q }), true), null, JSON.stringify(q));
  assert.equal(stopOf(halt({ quotaLimits: { status: 'rejected', resetsAt: RESETS, rateLimitType: 'seven_day' } }), true)?.kind, 'seven_day');
  // Nur ein Stück vom Ende: Die erste Zeile ist meist eine halbe, und steht darin nichts, ist es nicht entschieden
  assert.equal(stopOf(halt().slice(3) + idle.Buchhaltung), undefined); assert.deepEqual(stopOf('halb"}\n' + halt()), STOP);
});

test('Der Verlauf wird vom Ende gelesen, auch wenn nach dem Halt noch viel steht; einer, den es nicht gibt, ist kein Halt', async () => {
  const dir = path.join(import.meta.dirname, 'zeitplan'), file = path.join(dir, 'x.jsonl'); fs.mkdirSync(dir, { recursive: true });
  try {
    fs.writeFileSync(file, talk + halt()); assert.deepEqual(readStop(file), STOP);
    fs.writeFileSync(file, talk + halt() + `{"type":"progress","x":"${'ü'.repeat(300_000)}"}\n`); assert.deepEqual(readStop(file), STOP);
    fs.appendFileSync(file, user('weiter')); assert.equal(readStop(file), null); assert.equal(readStop(path.join(dir, 'weg.jsonl')), null);
  } finally { await fs.promises.rm(dir, { recursive: true, force: true }); }
});

test('Eine offene Auswahl im Terminal ist am Pfeil vor der Nummer zu erkennen, die Frage nach dem Vertrauen am Wortlaut', () => {
  const box = '\x1b[2m────\x1b[0m\r\n\x1b[36m❯\x1b[39m \x1b[7m \x1b[27m\r\n────', menu = 'What do you want to do?\r\n\r\n \x1b[36m❯ 1. Stop and wait\x1b[39m\r\n   2. Upgrade\r\n';
  assert.equal(choosing(''), false); assert.equal(choosing(box), false); assert.equal(choosing(box + menu), true); assert.equal(choosing(menu + box), false, 'schon beantwortet');
  assert.equal(choosing(`${menu}\x1b[36m❯\x1b[1C2.\x1b[1CUpgrade`), true, 'mit Sprüngen statt Leerzeichen'); assert.equal(choosing('\x1b]0;❯ 1. Titel\x07' + box), false); assert.equal(choosing(menu + 'Enter › weiter'), true);
  assert.equal(asksTrust(' Do you trust the files in this folder?\r\n'), true); assert.equal(asksTrust('Is this a project you created or one\x1b[1Cyou\x1b[1Ctrust?'), true); assert.equal(asksTrust(box), false);
});

/* ---------------------------------------------------------------- Wann ein Plan dran ist */

const daily = { time: '07:30', repeat: 'taeglich' as const }, series = (p: Parameters<typeof nextRun>[0], from: string, n: number): string[] => { const out: string[] = []; for (let t = T(from); out.length < n; ) { t = nextRun(p, t); out.push(when(t)); if (!t) break; } return out; };

test('Nächster Zeitpunkt: täglich, werktags, an gewählten Tagen, einmal', () => {
  assert.deepEqual(series(daily, '2026-12-25T07:29', 2), ['2026-12-25 07:30', '2026-12-26 07:30']); assert.deepEqual(series(daily, '2026-12-25T07:30', 1), ['2026-12-26 07:30'], 'nicht zweimal zur selben Minute');
  assert.deepEqual(series({ ...daily, repeat: 'werktags' }, '2026-12-25T12:00', 2), ['2026-12-28 07:30', '2026-12-29 07:30']); // der 25. ist ein Freitag
  assert.deepEqual(series({ ...daily, repeat: 'woechentlich', days: [7, 2] }, '2026-12-25T12:00', 3), ['2026-12-27 07:30', '2026-12-29 07:30', '2027-01-03 07:30']);
  assert.deepEqual(series({ ...daily, repeat: 'woechentlich', days: [5] }, '2026-12-25T07:30', 1), ['2027-01-01 07:30']); assert.equal(nextRun({ ...daily, repeat: 'woechentlich', days: [] }, 0), 0);
  assert.deepEqual(series({ ...daily, repeat: 'einmal', date: '2026-12-31' }, '2026-12-25T12:00', 2), ['2026-12-31 07:30', '-']);
});
test('Zeitumstellung: Was in die fehlende Stunde fällt, läuft eine Stunde später, die doppelte zählt einmal, und jeder Tag kommt genau einmal dran', () => {
  const night = { time: '02:30', repeat: 'taeglich' as const };
  assert.deepEqual(series(night, '2027-03-27T12:00', 2), ['2027-03-28 03:30', '2027-03-29 02:30']);
  const first = nextRun(night, T('2026-10-24T12:00')), second = nextRun(night, first); assert.deepEqual([when(first), when(second), (second - first) / H], ['2026-10-25 02:30', '2026-10-26 02:30', 25]);
  assert.equal(nextRun(night, first + H), second, 'um halb drei nach der Umstellung läuft er nicht noch einmal');
  const days = new Set<string>(); let n = 0; for (let t = nextRun(night, T('2026-12-31T12:00')); t < T('2028-01-01T00:00'); t = nextRun(night, t)) { days.add(when(t).slice(0, 10)); n++; } assert.deepEqual([n, days.size], [365, 365]);
});
test('Stand der Rechner tagelang, zählt nur der letzte Zeitpunkt', () => {
  assert.equal(when(lastDue(daily, T('2026-12-01T07:30'), T('2026-12-25T08:00'))), '2026-12-25 07:30'); assert.equal(when(lastDue(daily, T('2026-12-25T07:30'), T('2026-12-25T07:31'))), '2026-12-25 07:30');
  assert.equal(when(lastDue({ ...daily, repeat: 'woechentlich', days: [3] }, T('2026-11-04T07:30'), T('2026-12-25T08:00'))), '2026-12-23 07:30'); assert.equal(when(lastDue({ ...daily, repeat: 'einmal', date: '2026-12-01' }, T('2026-12-01T07:30'), T('2026-12-25T08:00'))), '2026-12-01 07:30');
});
test('Was an einem Plan nicht stimmt, sagt eine Meldung', () => {
  const good: PlanInput = { projectId: 'p', title: '', prompt: 'Prüfe die Zahlen', time: '07:30', repeat: 'taeglich', on: true }, now = T('2026-12-25T12:00'), k = (o: Partial<PlanInput>): string | undefined => (planProblem({ ...good, ...o }, now) as { k: string } | undefined)?.k;
  assert.equal(k({}), undefined); assert.equal(k({ prompt: ' \n' }), 'plan.noPrompt'); assert.equal(k({ prompt: 'x'.repeat(1_000_001) }), 'plan.tooLong'); for (const time of ['7:30', '24:00', '07:60', '']) assert.equal(k({ time }), 'plan.noTime', time);
  assert.equal(k({ repeat: 'woechentlich' }), 'plan.noDays'); assert.equal(k({ repeat: 'woechentlich', days: [1] }), undefined); for (const date of [undefined, '', '2027-02-30', '31.12.2026']) assert.equal(k({ repeat: 'einmal', date }), 'plan.noDate', date);
  assert.equal(k({ repeat: 'einmal', date: '2026-12-25' }), 'plan.past'); assert.equal(k({ repeat: 'einmal', date: '2026-12-25', on: false }), undefined); assert.equal(k({ repeat: 'einmal', date: '2026-12-25', time: '12:01' }), undefined);
});

/* ---------------------------------------------------------------- Der Planer mit gestellter Uhr */

const FREE: Look = { where: 'hier', status: 'idle', draft: false, choosing: false, trust: false, lastInput: 0 }, PARKED: Look = { ...FREE, where: 'zu', status: undefined };
function setup(from: string) {
  const w = {
    at: T(from), db: { plans: {}, goOn: {} } as PlanDb, looks: {} as Record<string, Look | undefined>, stops: {} as Record<string, Stop | null>, blocked: 0, sent: [] as [string, string][], started: [] as [string, string][], needs: [] as string[], toasts: [] as string[], saves: 0,
    project: { root: 'C:\\Projects\\alpha', hidden: false } as { root: string; hidden: boolean } | undefined, answer: async (_id: string): Promise<boolean> => true, begin: (): Msg | undefined => undefined,
  };
  const world: World = {
    now: () => w.at, random: () => 0.5, db: w.db, save: () => { w.saves++; }, changed: () => {}, look: (id) => w.looks[id], stop: (id) => w.stops[id] ?? null, blocked: () => w.blocked,
    goOn: async (id) => { w.sent.push([id, when(w.at)]); return w.answer(id); }, needsYou: (id) => { w.needs.push(id); }, toast: (_kind, m) => { w.toasts.push((m as { k: string }).k); }, project: () => w.project,
    start: async (p) => { const error = w.begin(); if (error) return { ok: false, error }; const sessionId = `lauf-${w.started.length + 1}`; w.started.push([p.title, when(w.at)]); w.looks[sessionId] = { ...FREE, status: 'busy' }; return { ok: true, sessionId }; },
  };
  let planner = new Planner(world);
  const run = async (ms: number, step = 10_000): Promise<void> => { for (const end = w.at + ms; w.at < end;) { w.at += Math.min(step, end - w.at); await planner.tick(); } };
  /** Werkbank läuft nicht, oder der Rechner schläft */
  const off = async (ms: number): Promise<void> => { w.at += ms; planner = new Planner(world); await planner.tick(); };
  const put = (o: Partial<PlanInput> = {}): string => { const r = planner.save({ projectId: 'p', title: 'Morgens', prompt: 'Prüfe die Zahlen', ...daily, on: true, ...o }); assert.ok(r.ok, JSON.stringify(r)); return r.id; };
  const runs = (id: string): string[] => planner.list().find((p) => p.id === id)!.runs.map((r) => `${r.result} ${when(r.at)}${r.why ? ` ${(r.why as { k: string }).k}` : ''}`);
  return { w, run, off, put, runs, get planner() { return planner; } };
}
/** Eine Sitzung, die um zehn stehen blieb. Das Limit beginnt um zwölf neu */
function stopped(look: Look = FREE) { const s = setup('2026-12-01T11:00'), resets = T('2026-12-01T12:00'); s.w.looks.a = look; s.w.stops.a = { at: T('2026-12-01T10:00'), resets, kind: 'five_hour' }; return { ...s, resets }; }

test('Weitermachen: von selbst nie; eingeschaltet geht kurz nach dem Neubeginn genau eine Nachricht hinaus', async () => {
  for (const look of [FREE, PARKED, { ...FREE, status: 'shell' }]) {
    const s = stopped(look); await s.run(3 * H); assert.deepEqual(s.w.sent, [], 'nicht eingeschaltet');
    const t = stopped(look), { planner, w, resets } = t; assert.deepEqual(planner.setGoOn('a', true), { ok: true }); const due = planner.again('a')!; assert.ok(due >= resets + 150_000 && due <= resets + 240_000);
    await t.run(H); assert.deepEqual(w.sent, []); w.answer = async (id) => { w.stops[id] = null; w.looks[id] = { ...FREE, status: 'busy' }; return true; };
    await t.run(5 * H); assert.deepEqual(w.sent, [['a', '2026-12-01 12:03']]); assert.deepEqual([w.db.goOn, w.needs, planner.again('a')], [{}, [], undefined]);
    // Bleibt sie noch einmal stehen, ist es wieder aus
    w.stops.a = { at: w.at, resets: w.at + H, kind: 'five_hour' }; w.looks.a = FREE; await t.run(3 * H); assert.equal(w.sent.length, 1);
  }
  const s = stopped(); s.w.stops.a = null; assert.deepEqual(s.planner.setGoOn('a', true), { ok: false, error: { k: 'plan.notStopped', p: undefined } }); assert.equal(s.planner.setGoOn('weg', true).ok, false);
  const x = stopped(); x.planner.setGoOn('a', true); x.planner.setGoOn('a', false); await x.run(3 * H); assert.deepEqual(x.w.sent, []);
});

test('Weitermachen: Ist sie inzwischen weitergelaufen, ausgeblendet oder weg, passiert nichts', async () => {
  for (const change of [(w: any) => { w.stops.a = null; }, (w: any) => { w.looks.a = undefined; }]) { const s = stopped(); s.planner.setGoOn('a', true); change(s.w); await s.run(3 * H); assert.deepEqual([s.w.sent, s.w.needs, s.w.db.goOn], [[], [], {}]); }
});

test('Weitermachen: Steht dort eine Frage, ein Entwurf oder gar keine Angabe, antwortet Werkbank nicht, sondern die Sitzung braucht dich', async () => {
  const asks: Record<string, Partial<Look>> = { 'wartet auf eine Antwort': { status: 'waiting' }, 'keine Angabe': { status: undefined }, 'unbekannte Angabe': { status: 'dialog' }, Auswahl: { choosing: true }, Entwurf: { draft: true }, 'läuft in einem fremden Terminal': { where: 'extern' } };
  for (const [name, o] of Object.entries(asks)) { const s = stopped({ ...FREE, ...o }); s.planner.setGoOn('a', true); await s.run(4 * H); assert.deepEqual([s.w.sent, s.w.needs, s.w.db.goOn], [[], ['a'], {}], name); }
  // Die Frage ging erst zwischen Nachsehen und Schicken auf
  const s = stopped(); s.w.answer = async () => false; s.planner.setGoOn('a', true); await s.run(4 * H); assert.deepEqual([s.w.sent.length, s.w.needs, s.w.db.goOn], [1, ['a'], {}]);
  const t = stopped(); t.w.answer = async () => { throw new Error('weg'); }; t.planner.setGoOn('a', true); const say = console.error; console.error = () => {}; try { await t.run(4 * H); } finally { console.error = say; } assert.deepEqual([t.w.sent.length, t.w.needs], [1, ['a']]);
  // Geöffnet, aber Claude fragt zuerst, ob es die lange Sitzung zusammenfassen soll: Die Nachricht steht nach zwei Minuten nicht im Verlauf
  const u = stopped(PARKED); u.w.answer = async () => { u.w.looks.a = { ...FREE, status: 'waiting' }; return true; }; u.planner.setGoOn('a', true); await u.run(4 * H); assert.deepEqual([u.w.sent.length, u.w.needs, u.w.db.goOn], [1, ['a'], {}]);
});

test('Weitermachen: Arbeitet dort gerade etwas, tippt jemand oder ist das Limit doch noch nicht frei, wird verschoben', async () => {
  const s = stopped({ ...FREE, status: 'busy' }); s.planner.setGoOn('a', true); await s.run(90 * MIN); assert.deepEqual(s.w.sent, []); s.w.looks.a = FREE; await s.run(2 * MIN); assert.equal(s.w.sent.length, 1);
  const t = stopped(); t.planner.setGoOn('a', true); await t.run(63 * MIN); t.w.looks.a = { ...FREE, lastInput: t.w.at }; await t.run(50_000); assert.deepEqual(t.w.sent, []); await t.run(3 * MIN); assert.equal(t.w.sent.length, 1);
  // Das Konto sagt, es ist auch die Woche ausgeschöpft
  const u = stopped(); u.planner.setGoOn('a', true); u.w.blocked = T('2026-12-01T18:00'); await u.run(6 * H); assert.deepEqual(u.w.sent, []); await u.run(3 * H); assert.deepEqual(u.w.sent, [['a', '2026-12-01 18:03']]);
  // Jemand hat es selbst versucht und ist wieder angestoßen: neuer Halt, neuer Zeitpunkt
  const v = stopped(); v.planner.setGoOn('a', true); v.w.stops.a = { at: v.w.at + MIN, resets: T('2026-12-01T15:00'), kind: 'five_hour' }; await v.run(3 * H); assert.deepEqual(v.w.sent, []); await v.run(2 * H); assert.deepEqual(v.w.sent.map((x) => x[1]), ['2026-12-01 15:03']);
});

test('Weitermachen: Galt das Limit nach dem Schicken immer noch, folgt höchstens dreimal ein neuer Versuch, dann braucht sie dich', async () => {
  const s = stopped(); s.w.answer = async () => { s.w.stops.a = { at: s.w.at + 5000, resets: s.w.at + H, kind: 'five_hour' }; return true; };
  s.planner.setGoOn('a', true); await s.run(DAY); assert.deepEqual([s.w.sent.length, s.w.needs, s.w.db.goOn], [3, ['a'], {}]);
});

test('Weitermachen: Mehrere kommen nacheinander, und ein Neustart zwischen Vermerk und Nachweis schickt nichts doppelt', async () => {
  const s = stopped(), { w, planner } = s; for (const id of ['b', 'c']) { w.looks[id] = FREE; w.stops[id] = w.stops.a; } const at: number[] = []; w.answer = async (id) => { at.push(w.at); w.stops[id] = null; return true; };
  for (const id of ['a', 'b', 'c']) planner.setGoOn(id, true); await s.run(2 * H, 1000); assert.deepEqual(w.sent.map((x) => x[0]).sort(), ['a', 'b', 'c']); for (const i of [1, 2]) assert.ok(at[i] - at[i - 1] >= 20_000, String(at));
  const t = stopped(); t.planner.setGoOn('a', true); t.w.answer = async () => { t.w.stops.a = null; return true; }; await t.run(64 * MIN); assert.equal(t.w.sent.length, 1); await t.off(MIN); await t.run(H); assert.equal(t.w.sent.length, 1);
  // Eben geschickt, und der Stand zeigt den Halt noch: Noch einmal einschalten ändert nichts
  const v = stopped(); v.planner.setGoOn('a', true); await v.run(64 * MIN); assert.equal(v.w.sent.length, 1); assert.deepEqual(v.planner.setGoOn('a', true), { ok: true }); await v.run(MIN); assert.equal(v.w.sent.length, 1);
  // Lief Werkbank zu dem Zeitpunkt nicht, holt sie es nach: Der Mensch wartet darauf, dass es weitergeht
  const u = stopped(); u.planner.setGoOn('a', true); await u.off(9 * H); assert.deepEqual(u.w.sent, [['a', '2026-12-01 20:00']]);
});

test('Plan: startet zur Zeit einmal, merkt sich den Lauf mit seiner Sitzung und stellt sich weiter', async () => {
  const s = setup('2026-12-25T07:00'), id = s.put({ title: '', prompt: '\n  Prüfe die Zahlen von gestern\nund schreib sie auf' }); assert.deepEqual([s.planner.list()[0].title, when(s.planner.list()[0].next)], ['Prüfe die Zahlen von gestern', '2026-12-25 07:30']);
  await s.run(2 * H); s.w.looks['lauf-1'] = FREE; await s.run(24 * H); assert.deepEqual(s.w.started.map((x) => x[1]), ['2026-12-25 07:30', '2026-12-26 07:30']); assert.deepEqual(s.runs(id), ['gestartet 2026-12-26 07:30', 'gestartet 2026-12-25 07:30']);
  assert.deepEqual([s.planner.list()[0].runs[0].sessionId, when(s.planner.list()[0].next), s.w.needs, s.w.toasts], ['lauf-2', '2026-12-27 07:30', [], []], 'was gut geht, meldet niemand'); assert.equal('root' in s.planner.list()[0], false);
  for (let i = 0; i < 8; i++) { s.w.looks = {}; await s.run(DAY); } assert.equal(s.runs(id).length, 5);
  const one = setup('2026-12-25T07:00'), x = one.put({ repeat: 'einmal', date: '2026-12-25' }); await one.run(3 * DAY, MIN); assert.deepEqual([one.w.started.length, one.planner.list()[0].on, one.planner.list()[0].next], [1, false, 0]); assert.deepEqual(one.planner.set(x, true), { ok: false, error: { k: 'plan.past', p: undefined } });
  const none = setup('2026-12-25T07:00'); none.put({ on: false }); await none.run(DAY); assert.deepEqual(none.w.started, []);
});

test('Plan: Lief Werkbank nicht, wird bis zu einer Stunde später ein Lauf nachgeholt, danach gilt er als verpasst, und nie kommen mehrere', async () => {
  for (const [late, want] of [[LATE - MIN, 'gestartet 2026-12-25 07:30'], [LATE + MIN, 'verpasst 2026-12-25 07:30']] as const) { const s = setup('2026-12-25T07:00'), id = s.put(); await s.off(30 * MIN + late); await s.run(H); assert.deepEqual(s.runs(id), [want]); assert.equal(when(s.planner.list()[0].next), '2026-12-26 07:30'); assert.deepEqual(s.w.toasts, []); }
  const s = setup('2026-12-01T07:00'), id = s.put(); await s.off(24 * DAY + H); await s.run(H); assert.deepEqual([s.runs(id), s.w.started.length], [['gestartet 2026-12-25 07:30'], 1]);
  const t = setup('2026-12-01T07:00'), x = t.put(); await t.off(24 * DAY + 5 * H); assert.deepEqual([t.runs(x), t.w.started.length], [['verpasst 2026-12-25 07:30'], 0]);
  const u = setup('2026-12-01T07:00'), y = u.put({ repeat: 'einmal', date: '2026-12-02' }); await u.off(9 * DAY); assert.deepEqual([u.runs(y), u.planner.list()[0].on], [['verpasst 2026-12-02 07:30'], false]);
});

test('Plan: Läuft der vorige noch, wartet er auf dich, oder ist das Projekt ausgeblendet, wird ausgelassen', async () => {
  for (const [look, want] of [[{ ...FREE, status: 'busy' }, false], [{ ...FREE, status: 'waiting' }, false], [{ ...FREE, status: 'shell' }, false], [FREE, true], [PARKED, true], [undefined, true]] as [Look | undefined, boolean][]) {
    const s = setup('2026-12-25T07:00'), id = s.put(); await s.run(H); s.w.looks['lauf-1'] = look; await s.run(DAY); assert.equal(s.w.started.length, want ? 2 : 1, look?.status); if (!want) assert.equal(s.runs(id)[0], 'ausgelassen 2026-12-26 07:30 plan.stillRunning');
    if (!want) { await s.run(DAY); assert.equal(s.runs(id)[0], 'ausgelassen 2026-12-27 07:30 plan.stillRunning', 'auch über einen ausgelassenen hinweg'); }
  }
  const s = setup('2026-12-25T07:00'), id = s.put(); s.w.project!.hidden = true; await s.run(H); assert.deepEqual([s.runs(id), s.w.started], [['ausgelassen 2026-12-25 07:30 plan.hidden'], []]);
});

test('Plan: Geht der Start schief, steht der Grund da, und es kommt eine Meldung', async () => {
  const s = setup('2026-12-25T07:00'), id = s.put(); s.w.begin = () => ({ k: 'main.folderGone', p: { dir: 'C:\\weg' } }); await s.run(H); assert.deepEqual([s.runs(id), s.w.toasts], [['fehlgeschlagen 2026-12-25 07:30 main.folderGone'], ['plan.failed']]);
  // Claude meldet sich nicht: Es fragt, ob es dem Ordner trauen darf. Das bleibt dem Menschen, und sobald er geantwortet hat, läuft der Auftrag
  for (const [trust, k] of [[true, 'plan.trust'], [false, 'plan.silent']] as const) {
    const t = setup('2026-12-25T07:00'), x = t.put(), quiet = { ...FREE, status: undefined, trust }; await t.run(30 * MIN); t.w.looks['lauf-1'] = quiet; await t.run(50_000); assert.deepEqual(t.runs(x), ['gestartet 2026-12-25 07:30']); await t.run(H);
    assert.deepEqual([t.runs(x), t.w.needs, t.w.toasts], [[`fehlgeschlagen 2026-12-25 07:30 ${k}`], ['lauf-1'], ['plan.failed']]); t.w.looks['lauf-1'] = { ...FREE, status: 'busy' }; await t.run(MIN); assert.deepEqual(t.runs(x), ['gestartet 2026-12-25 07:30']);
  }
  const u = setup('2026-12-25T07:00'), y = u.put(); await u.run(30 * MIN); u.w.looks['lauf-1'] = PARKED; await u.run(MIN); assert.deepEqual([u.runs(y), u.w.toasts], [['fehlgeschlagen 2026-12-25 07:30 plan.ended'], ['plan.failed']]);
});

test('Plan: Zwei zur selben Zeit starten nacheinander, und eine andere Zeitzone oder eine zurückgestellte Uhr startet nichts doppelt', async () => {
  const s = setup('2026-12-25T07:00'); s.put({ title: 'A' }); s.put({ title: 'B' }); await s.run(H); assert.deepEqual(s.w.started.map((x) => x[0]).sort(), ['A', 'B']);
  const t = setup('2026-12-25T07:00'), id = t.put(); await t.run(31 * MIN); t.w.at -= 5 * MIN; await t.run(H); assert.deepEqual(t.runs(id), ['gestartet 2026-12-25 07:30']);
  try { process.env.TZ = 'America/New_York'; await t.run(10_000); assert.equal(when(t.planner.list()[0].next), '2026-12-25 07:30'); } finally { process.env.TZ = 'Europe/Vienna'; }
});

test('Plan: ändern, ausschalten, löschen und zurückholen; höchstens hundert', async () => {
  const s = setup('2026-12-25T07:00'), id = s.put(); await s.run(H); s.put({ id, title: 'Abends', time: '18:00' }); assert.deepEqual([s.planner.list().length, s.planner.list()[0].title, when(s.planner.list()[0].next), s.runs(id).length], [1, 'Abends', '2026-12-25 18:00', 1]);
  assert.deepEqual(s.planner.set(id, false), { ok: true }); assert.equal(s.planner.list()[0].next, 0); assert.deepEqual(s.planner.set(id, true), { ok: true }); const back = s.planner.remove(id)!; assert.deepEqual(s.planner.list(), []); s.w.at += DAY; back(); assert.equal(when(s.planner.list()[0].next), '2026-12-26 18:00');
  const input = { projectId: 'p', title: '', prompt: 'x', ...daily, on: true }, no = (o: object, k: string): void => { const r = s.planner.save({ ...input, ...o }); assert.equal(!r.ok && (r.error as { k: string }).k, k); };
  no({ id: 'weg' }, 'plan.gone'); no({ time: '' }, 'plan.noTime'); assert.equal(s.planner.set('weg', true).ok, false); assert.equal(s.planner.remove('weg'), undefined);
  s.w.project = undefined; no({}, 'plan.projectGone'); s.put({ id, title: 'Projekt ohne Verläufe' }); s.w.project = { root: 'x', hidden: false };
  for (let i = 1; i < MAX_PLANS; i++) s.put(); no({}, 'plan.tooMany'); s.put({ id });
  const t = setup('2026-12-25T07:00'); for (const prompt of ['x'.repeat(1_000_000), 'x'.repeat(999_999)]) t.put({ prompt }); const r = t.planner.save({ ...input, prompt: 'xx' }); assert.equal(!r.ok && (r.error as { k: string }).k, 'plan.tooLong');
});

/* ---------------------------------------------------------------- Über Verbindungen */

const P = (n: string, o: Partial<Project> = {}): Project => ({ id: `c:\\projects\\${n}`, name: n, root: `C:\\Projects\\${n}`, dirs: [], hue: 1, mark: 'XX', pinned: false, hidden: false, lastActivity: 1, ...o }), pid = (n: string): string => `c:\\projects\\${n}`;
const Z = (n: string, o: Partial<Plan> = {}): Plan => ({ id: `plan-${n}`, projectId: pid(n), title: `Plan ${n}`, prompt: `Auftrag ${n}`, ...daily, days: [], date: '', on: true, next: 5, runs: [{ at: 1, result: 'gestartet', sessionId: `s-${n}` }], ...o });
const S = (n: string): Session => ({ id: `s-${n}`, projectId: pid(n), cwd: `C:\\Projects\\${n}`, title: n, icon: '', lastPrompt: '', lastActivity: 1, createdAt: 1, keep: false, limit: { kind: 'five_hour', resets: 9, at: 3, again: 12 } });
const world = (): State => ({ ...blank(), projects: [P('alpha'), P('beta'), P('geheim', { hidden: true })], sessions: ['alpha', 'beta', 'geheim'].map(S), plans: ['alpha', 'beta', 'geheim'].map((n) => Z(n)), settings: { ...blank().settings, dataDir: 'C:\\Users\\mensch\\Werkbank' } });
const ALL = (level: ShareRule['level']): ShareRule => ({ projects: 'alle', ids: [], level }), SOME = (level: ShareRule['level']): ShareRule => ({ projects: 'auswahl', ids: [pid('alpha'), pid('geheim')], level });

test('Freigabe: Pläne reisen nur mit ihrem Projekt, ändern darf nur, wer arbeiten darf', () => {
  const st = world(), ids = (r: ShareRule): string[] => scope(st, r).plans.map((p) => p.id), extra = { terms: [] }, input = (n: string, id?: string) => [{ ...(id ? { id } : {}), projectId: pid(n), title: '', prompt: 'x', ...daily, on: true }];
  assert.deepEqual([ids(ALL('lesen')), ids(SOME('lesen')), ids({ ...ALL('lesen'), projects: 'keine' })], [['plan-alpha', 'plan-beta'], ['plan-alpha'], []]);
  const why = (e: any): string => e.reason, no = (m: string, args: unknown[], r: ShareRule, reason: string): void => assert.throws(() => guard(m, args, r, st, extra), (e) => why(e) === reason, `${m} ${JSON.stringify(args)}`);
  for (const [m, args] of [['savePlan', input('alpha')], ['savePlan', input('alpha', 'plan-alpha')], ['setPlan', ['plan-alpha', false]], ['removePlan', ['plan-alpha']], ['setGoOn', ['s-alpha', true]]] as [string, unknown[]][]) { for (const r of [ALL('lesen'), SOME('lesen')]) no(m, args, r, 'recht'); for (const r of [ALL('arbeiten'), SOME('arbeiten')]) assert.deepEqual(guard(m, args, r, st, extra), args, m); }
  for (const n of ['beta', 'geheim']) for (const [m, args] of [['savePlan', input(n)], ['savePlan', input('alpha', `plan-${n}`)], ['setPlan', [`plan-${n}`, true]], ['removePlan', [`plan-${n}`]], ['setGoOn', [`s-${n}`, true]]] as [string, unknown[]][]) no(m, args, SOME('arbeiten'), 'fremd');
  no('savePlan', [{ ...input('alpha')[0], time: 'bald' }], ALL('arbeiten'), 'form');
});

test('Freigabe: Ein Lauf nennt keine Sitzung und keinen Ordner, die drüben niemand sieht', () => {
  const st = world(); st.plans = [Z('alpha', { runs: [{ at: 1, result: 'fehlgeschlagen', sessionId: 's-geheim', why: { k: 'main.folderGone', p: { dir: 'C:\\Projects\\geheim\\x' } } }, { at: 1, result: 'fehlgeschlagen', sessionId: 's-alpha', why: { k: 'main.folderGone', p: { dir: 'C:\\Projects\\alpha\\x' } } }] })];
  for (const r of [ALL('arbeiten'), SOME('lesen')]) { const [a, b] = scope(st, r).plans[0].runs; assert.deepEqual([a.sessionId, b.sessionId], [undefined, 's-alpha']); assert.doesNotMatch(JSON.stringify(a), /geheim/i); assert.deepEqual(b.why, { k: 'main.folderGone', p: { dir: 'C:\\Projects\\alpha\\x' } }); assert.deepEqual(a.why, discreet(st.plans[0].runs[0].why!, r, st)); }
});

test('Pläne und das Limit einer Sitzung reisen als Unterschied; was eine Gegenstelle an Unsinn schickt, wird brauchbar oder fällt weg', () => {
  const st = scope(world(), ALL('lesen')), diff = createDiffer(), there = apply(blank(), clean(JSON.parse(JSON.stringify(diff(st))))); assert.deepEqual([there.plans, there.sessions[0].limit], [st.plans, { kind: 'five_hour', resets: 9, at: 3, again: 12 }]); assert.equal(diff(st), null);
  const plans = [{ ...Z('a'), time: 'x' }, { ...Z('b'), repeat: 'stuendlich', days: [1, 99], runs: 'nein', extra: 1 }, { ...Z('c'), runs: [{ at: 1, result: 'pausiert', why: { k: 'plan.neu' } }] }], got = clean({ plans: { set: plans, del: [] } }).plans!.set;
  assert.deepEqual(got.map((p) => [p.id, p.repeat, p.days, p.runs]), [['plan-b', 'einmal', [1, 7], []], ['plan-c', 'taeglich', [], [{ at: 1, result: 'ausgelassen', why: { k: 'plan.neu' } }]]]);
  // Eine ältere Gegenstelle kennt weder Pläne noch Limit: Dort fehlen sie einfach
  assert.deepEqual(apply(blank(), clean({ projects: { set: [P('a')], del: [] } })).plans, []); assert.deepEqual([Z('b', { next: 0 }), Z('c', { next: 9 }), Z('a', { next: 3 })].sort(byNext).map((p) => p.id), ['plan-a', 'plan-c', 'plan-b']);
});
