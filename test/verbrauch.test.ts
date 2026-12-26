/** Verbrauch: Zeiträume in der eigenen Zeitzone, Summen je Abschnitt, und was davon zu einer Gegenstelle hinausgeht. */
process.env.TZ = 'Europe/Vienna';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarize } from '../src/kern/verbrauch';
import type { Count } from '../src/kern/zaehler';
import { ROUTES, tag } from '../src/remote/routes';
import { guard, release, scope } from '../src/remote/share';
import { apply, blank, clean, createDiffer, mixIn } from '../src/remote/sync';
import type { Account, PeerInfo, ShareRule, State, Usage } from '../src/shared/types';
import { edges, fitting, HOUR, MAX_EDGES, oldest, PERIODS, range, showsLimits } from '../src/shared/verbrauch';

const at = (s: string): number => new Date(s).getTime(), says = (t: number): string => new Date(t).toLocaleString('sv').slice(0, 16), NOW = at('2026-12-24T21:07:30');

test('Zeiträume beginnen und enden, wo ein Mensch es erwartet; die Woche am Montag', () => {
  const r = (p: (typeof PERIODS)[number], now = NOW): string => range(p, now, at('2026-07-11T09:30:00')).map(says).join(' – ');
  assert.deepEqual(['stunde', 'heute', 'gestern', 'woche', 'tage7', 'monat', 'tage30', 'gesamt'].map((p) => r(p as any)), [
    '2026-12-24 21:00 – 2026-12-24 22:00', '2026-12-24 00:00 – 2026-12-25 00:00', '2026-12-23 00:00 – 2026-12-24 00:00', '2026-12-21 00:00 – 2026-12-28 00:00', '2026-12-18 00:00 – 2026-12-25 00:00',
    '2026-12-01 00:00 – 2027-01-01 00:00', '2026-11-25 00:00 – 2026-12-25 00:00', '2026-07-11 00:00 – 2026-12-25 00:00']);
  assert.equal(r('woche', at('2026-12-27T23:59:00')), '2026-12-21 00:00 – 2026-12-28 00:00'); assert.equal(r('woche', at('2026-12-28T00:00:00')), '2026-12-28 00:00 – 2027-01-04 00:00');
  assert.deepEqual(range('frei', NOW, 0, [at('2026-12-05T12:00'), at('2026-12-03T08:00')]).map(says), ['2026-12-03 00:00', '2026-12-06 00:00']); assert.deepEqual(range('gesamt', NOW, 0).map(says), ['2026-12-24 00:00', '2026-12-25 00:00']);
});

test('Balken: Ein Tag hat bei der Zeitumstellung 23 oder 25 Stunden, und kein Abschnitt geht verloren', () => {
  const n = (p: string, s: Parameters<typeof edges>[2]): number => edges(...range('heute', at(p), 0), s)!.length - 1;
  assert.deepEqual([n('2026-03-29T12:00', 'stunde'), n('2026-10-25T12:00', 'stunde'), n('2026-12-24T12:00', 'stunde')], [23, 25, 24]);
  const all = edges(at('2026-07-11T00:00'), at('2026-12-25T00:00'), 'monat')!; assert.deepEqual(all.map(says).map((x) => x.slice(5, 10)), ['07-11', '08-01', '09-01', '10-01', '11-01', '12-01', '12-25']);
  assert.deepEqual(edges(...range('monat', NOW, 0), 'woche')!.map(says).map((x) => x.slice(5, 10)), ['12-01', '12-07', '12-14', '12-21', '12-28', '01-01']);
  assert.equal(edges(...range('tage30', NOW, 0), 'stunde'), undefined); assert.ok(edges(0, 399 * HOUR, 'stunde')!.length <= MAX_EDGES);
  assert.deepEqual(['stunde', 'heute', 'woche', 'tage30', 'gesamt'].map((p) => fitting(...range(p as any, NOW, at('2026-07-11T09:30:00')))), ['stunde', 'stunde', 'tag', 'tag', 'woche']);
  for (const p of PERIODS) for (const s of ['stunde', 'tag', 'woche', 'monat'] as const) { const e = edges(...range(p, NOW, at('2020-01-01')), s); if (e) assert.ok(e.every((x, i) => !i || x > e[i - 1]), `${p} ${s}`); }
});

const H = Math.floor(NOW / HOUR), c = (cwd: string, ...x: [ago: number, model: string, out: number, agents: number][]): Count => { const hours: Count['hours'] = {}; for (const [ago, model, out, agents] of x) (hours[H - ago] ??= {})[model] = [out, agents, 1, 2, 3]; return { cwd, hours }; };
const COUNTS = { a: c('alpha', [0, 'opus', 10, 4], [1, 'opus', 20, 0], [1, 'haiku', 5, 5], [90, 'opus', 1000, 0]), b: c('alpha', [0, 'opus', 7, 0]), g: c('geheim', [0, 'opus', 500, 0]), x: c('', [2, 'opus', 3, 0]) };
const ask = (project: (id: string, cwd: string) => string | undefined, e = [(H - 2) * HOUR, (H - 1) * HOUR, H * HOUR, (H + 1) * HOUR]): Usage => summarize(COUNTS, e, 0.5, { project, name: (p) => p.toUpperCase(), title: (s) => (s === 'b' ? undefined : `Sitzung ${s}`) });

test('Summen: jede Stunde in genau einem Abschnitt, das Größte zuerst, und alle Projekte zusammen ergeben die Balken', () => {
  const u = ask((_id, cwd) => cwd);
  assert.deepEqual(u.bars, [[3, 0, 1, 2, 3], [25, 5, 2, 4, 6], [517, 4, 3, 6, 9]]);
  assert.deepEqual(u.projects.map((p) => [p.id, p.name, p.sum[0]]), [['geheim', 'GEHEIM', 500], ['alpha', 'ALPHA', 42], ['', '', 3]]);
  assert.deepEqual(u.sessions.map((s) => [s.id, s.projectId, s.sum[0]]), [['g', 'geheim', 500], ['a', 'alpha', 35], ['x', '', 3]], 'b steht nicht mehr in der Liste, zählt aber zum Projekt');
  assert.deepEqual(u.models.map((m) => [m.model, m.sum[0]]), [['opus', 540], ['haiku', 5]]); assert.deepEqual([u.since, u.ready], [(H - 90) * HOUR, 0.5]);
  const none = ask((_id, cwd) => cwd, []); assert.deepEqual([none.bars, none.projects], [[], []]);
});
test('Was nicht hinaus darf, steht in keiner Summe', () => {
  const u = ask((_id, cwd) => (cwd === 'alpha' ? cwd : undefined)); assert.ok(!/geheim/i.test(JSON.stringify(u))); assert.deepEqual(u.bars.map((b) => b[0]), [0, 25, 17]); assert.equal(u.since, (H - 90) * HOUR);
});

const limit = (used: number, t = NOW): Account['limits'][number] => ({ kind: 'five_hour', used, resets: Date.now() + HOUR, at: t }), konto = (id: string, on: string[], used: number, t?: number): Account => ({ id: id.repeat(16), name: 'Firma', plan: 'Max', on, limits: [limit(used, t)] });
const world = (): State => { const s = blank(); for (const n of ['alpha', 'geheim', 'versteckt']) { s.projects.push({ id: n, name: n, root: `C:\\${n}`, dirs: [], hue: 1, mark: 'x', pinned: false, hidden: n === 'versteckt', lastActivity: 1 }); s.sessions.push({ id: `s-${n}`, projectId: n, cwd: `C:\\${n}`, title: n, icon: '', lastPrompt: '', lastActivity: 1, createdAt: 1, keep: false }); } s.accounts = [konto('a', [''], 40), konto('b', ['p9'], 90)]; return s; };
const S = world(), ALL: ShareRule = { projects: 'alle', ids: [], level: 'lesen' }, SOME: ShareRule = { projects: 'auswahl', ids: ['alpha'], level: 'arbeiten' }, NONE: ShareRule = { projects: 'keine', ids: [], level: 'lesen' }, extra = { terms: [] };

test('Limits: von selbst nur bei „alle“, sonst nach dem Schalter, nie ohne Freigabe und nie die Konten anderer', () => {
  assert.deepEqual([ALL, SOME, NONE, { ...ALL, limits: false }, { ...SOME, limits: true }, { ...NONE, limits: true }].map(showsLimits), [true, false, false, false, true, false]);
  assert.deepEqual([ALL, SOME, NONE, { ...ALL, limits: false }, { ...SOME, limits: true }].map((r) => scope(S, r).accounts.map((a) => a.id[0])), [['a'], [], [], [], ['a']]);
  assert.ok(!('on' in scope(S, ALL).accounts[0]), 'auf welchen Geräten, geht niemanden etwas an');
});
test('Limits reisen als Unterschied, werden drüben gesäubert und mit den eigenen zu einer Zeile je Konto', () => {
  const d = createDiffer(), first = d(scope(S, ALL))!; assert.equal(first.accounts!.length, 1); assert.equal(d(scope(S, ALL)), null); assert.deepEqual(d(scope(S, { ...ALL, limits: false })), { accounts: [] });
  const evil = clean({ accounts: [{ ...first.accounts![0], extra: 1, name: 'x'.repeat(500) + '\x1b' }, { id: '<b>', name: '', plan: '', limits: [] }, { id: 'c'.repeat(16), name: '', plan: '', limits: [{ kind: 'mond', used: 5, resets: 9, at: 9 }, { kind: 'seven_day', used: 1e9, resets: 9, at: 9 }] }] }).accounts!;
  assert.deepEqual(evil.map((a) => [a.id[0], a.name.length, a.limits.map((l) => l.used)]), [['a', 100, [40]], ['c', 0, [1000]]]); assert.ok(!('extra' in evil[0]));
  assert.deepEqual(apply(blank(), clean({})).accounts, [], 'eine ältere Werkbank schickt nichts');
  const peer = { id: 'p1', status: 'verbunden', granted: null } as unknown as PeerInfo, there = apply(blank(), clean({ accounts: [konto('a', [], 55, NOW + 9000), konto('d', [], 10)] }));
  const m = mixIn({ ...S, accounts: [S.accounts[0]] }, [{ key: 'k1', peer, state: there, overrides: {} }], {}).accounts; assert.deepEqual(m.map((a) => [a.id[0], a.on, a.limits[0].used]), [['a', ['', 'p1'], 55], ['d', ['p1'], 10]]);
});
test('Schräge Summen von drüben: Fünf ganze Zahlen oder gar nichts, und „gesamt“ beginnt nicht 1970', () => {
  const got = (bars: unknown): unknown => (tag((ROUTES.usage as any).result, 'p1', { since: 1, ready: 1, bars, projects: [], sessions: [], models: [{ model: 'x', sum: [1] }, { model: 'y', sum: [1, 2, 3, 4, 5] }] }) as any)?.bars;
  assert.deepEqual(got([[5e-324, 1.4, -3, 1e99, 'x']]), [[0, 1, 0, 1e15, 0]]); assert.deepEqual(got([[1, 2], [1, 2, 3, 4, 5, 6], [1, 2, 3, 4, 5]]), [[1, 2, 3, 4, 5]]); assert.deepEqual(got('x'), []);
  assert.equal(says(oldest([1, NOW, at('2026-07-11T09:30'), NOW + HOUR], NOW)).slice(0, 4), '2024'); assert.equal(oldest([NOW, at('2026-07-11T09:30'), 0], NOW), at('2026-07-11T09:30')); assert.equal(oldest([NOW + 1], NOW), 0);
});
test('Verbrauch von drüben: Ansehen genügt, ohne Freigabe nicht; Unfreigegebenes und Ausgeblendetes fällt heraus, auch wenn der Kern es nennt', () => {
  const args = ['', [1, 2]]; assert.deepEqual(guard('usage', args, ALL, S, extra), args); assert.deepEqual(guard('usage', ['irgendwer', [1, 2]], SOME, S, extra), args);
  assert.throws(() => guard('usage', args, NONE, S, extra)); assert.throws(() => guard('usage', ['', 'alles'], ALL, S, extra)); assert.throws(() => guard('usage', ['', Array(500).fill(1)], ALL, S, extra));
  const all: Usage = { since: 1, ready: 1, bars: [[1, 0, 0, 0, 0]], projects: ['alpha', 'geheim', 'versteckt', ''].map((id) => ({ id, name: id, sum: [1, 0, 0, 0, 0] })), sessions: ['alpha', 'geheim', 'versteckt'].map((n) => ({ id: `s-${n}`, projectId: n, title: n, sum: [1, 0, 0, 0, 0] })), models: [] };
  const out = (r: ShareRule): unknown => { const u = release('usage', args, all, r, S, extra) as Usage; return [u.projects.map((p) => p.id), u.sessions.map((s) => s.id)]; };
  assert.deepEqual(out(SOME), [['alpha'], ['s-alpha']]); assert.deepEqual(out(ALL), [['alpha', 'geheim', ''], ['s-alpha', 's-geheim']]);
});
