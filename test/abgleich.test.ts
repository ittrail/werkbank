import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isRel, merge, peersIn, Refused, ROUTES, route, safeName, split, type Kind, type Shape } from '../src/remote/routes';
import { scope } from '../src/remote/share';
import { apply, blank, clean, COLLS, createDiffer, keyOf, mixIn, type Delta, type Remote } from '../src/remote/sync';
import { bare, peerOf, withPeer } from '../src/shared/peer';
import { HUES } from '../src/shared/projects';
import type { PeerInfo, Project, Session, ShareRule, State } from '../src/shared/types';

/** Zufall mit festem Anfang, damit sich ein Fehler wiederholen lässt */
function dice(seed: number): (n: number) => number {
  let a = seed;
  return (n) => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) % n; };
}
const T0 = 1_766_000_000_000;
let serial = 0;
const P = (n: number, at = T0): Project => ({ id: `c:\\projects\\p${n}`, name: `P${n}`, root: `C:\\Projects\\p${n}`, dirs: [], hue: n % HUES, mark: 'P' + (n % 10), pinned: false, hidden: false, lastActivity: at });
const MAKE: { [K in Kind | 'script']?: (p: string, at: number, r: (n: number) => number) => object } = {
  session: (projectId, at, r) => ({ id: `s${++serial}`, projectId, cwd: projectId.replace(/^c/, 'C'), title: `Sitzung ${r(1e6)}`, icon: '✳', lastPrompt: 'mach weiter mit dem Bericht und prüfe die Zahlen', lastActivity: at, createdAt: at - 1000, keep: !r(9), ...(r(3) ? {} : { live: { pid: r(9999), status: 'busy', where: 'hier', startedAt: at, statusAt: at }, ptyId: `t${serial}`, attention: { reason: 'waiting', at } }) }),
  asset: (projectId, at, r) => ({ id: `f${++serial}`, projectId, name: `Datei ${serial}.png`, path: `${projectId}\\Datei ${serial}.png`, kind: 'image', by: 'claude', at, size: r(1e6) }),
  link: (projectId, at, r) => ({ id: `${projectId} https://a.at/${++serial}`, projectId, url: `https://a.at/${serial}`, title: `Seite ${r(99)}`, pinned: false, manual: !r(2), by: 'du', at }),
  site: (projectId, at) => ({ id: `${projectId} x${++serial}.sitebin.app`, projectId, name: `Seite ${serial}`, url: `https://x${serial}.sitebin.app/`, domains: [], isProtected: false, hasPassword: false, editUrl: '', at, manual: false }),
  contact: (projectId, _at, r) => ({ id: `k${++serial}`, projectId, name: `Name ${r(999)}`, role: '', company: '', email: 'a@b.at', phone: '', note: 'x' }),
  app: (projectId) => ({ id: String(3000 + ++serial % 60000), projectId, port: 3000 + (serial % 60000), url: `http://localhost:${3000 + (serial % 60000)}/`, title: 'App', process: 'node.exe', pid: 5 }),
  script: (projectId) => ({ projectId, dir: `${projectId}\\${++serial}`, name: 'dev', command: 'npm run dev' }),
  meeting: (projectId, at) => ({ id: `${projectId}\\m${++serial}`, projectId, name: `Meeting ${serial}`, dir: `C:\\m${serial}`, at, durationS: 5.5, audio: [{ kind: 'mic', file: 'a_mic.mp3', offsetS: 0.2 }], videos: [], shots: [{ id: '1', file: 'screenshots/1.png', annotated: '', t: 3, description: '' }], attention: [], transcript: '', linked: true }),
  plan: (projectId, at, r) => ({ id: `z${++serial}`, projectId, title: `Plan ${r(99)}`, prompt: 'Lies die Zahlen\nund prüfe sie', time: '07:30', repeat: 'woechentlich', days: [1, 1 + r(6)], date: '', on: !!r(4), next: at, runs: r(2) ? [{ at: at - 9, result: 'gestartet', sessionId: 's1' }, { at: at - 99, result: 'fehlgeschlagen', why: { k: 'plan.failed', p: { title: 'x' } } }] : [] }),
};
const KIND = { sessions: 'session', assets: 'asset', links: 'link', sitebin: 'site', contacts: 'contact', apps: 'app', scripts: 'script', meetings: 'meeting', plans: 'plan' } as const;
function world(projects: number, n: Partial<Record<keyof typeof KIND, number>>, r: (n: number) => number): State {
  const s = blank() as any;
  s.projects = Array.from({ length: projects }, (_, i) => P(i, T0 - i * 1000));
  for (const [c, k] of Object.entries(KIND)) s[c] = Array.from({ length: n[c as keyof typeof KIND] ?? 0 }, (_, i) => MAKE[k]!(s.projects[r(projects)].id, T0 - i * 1000, r));
  return s;
}
const wire = <T>(x: T): T => JSON.parse(JSON.stringify(x));
const ALL: ShareRule = { projects: 'alle', ids: [], level: 'arbeiten' };

test('Zufällige Folgen: Unterschied und Anwenden ergeben immer genau den Stand samt Reihenfolge', () => {
  for (let seed = 1; seed <= 25; seed++) {
    const r = dice(seed), diff = createDiffer(), n = 3 + r(25);
    let from = world(3 + r(5), { sessions: n, assets: n, links: n, sitebin: 4, contacts: 4, apps: 4, scripts: 4, meetings: 4, plans: 4 }, r) as any, there = blank();
    for (let step = 0; step < 30; step++) {
      const d = diff(from as State), sent = d && wire(d);
      assert.ok(step || d);
      if (sent) { const c = clean(sent); assert.deepEqual(c, sent, 'Redliches bleibt beim Säubern, wie es ist'); there = apply(there, c); }
      for (const c of [...COLLS, 'indexing'] as const) assert.deepEqual(there[c], wire(from[c]), `Folge ${seed}, Schritt ${step}: ${c}`);
      from = { ...from };
      for (const c of COLLS) {
        if (!r(3)) continue;
        const l: any[] = [...from[c]];
        for (let k = r(4); k > 0; k--) {
          const i = r(l.length + 1), x = l[i];
          if (x && c === 'projects') l[i] = { ...x, lastActivity: x.lastActivity + r(9) };
          else if (x) { const y = { ...x, projectId: x.projectId }; if ('title' in y) y.title += '!'; if (c === 'sessions') { delete y.live; } l[i] = y; }
          if (!r(3) && c !== 'projects') l.splice(r(l.length + 1), 0, MAKE[KIND[c]]!(from.projects[0].id, T0, r));
          if (!r(3) && l.length > 2) l.splice(r(l.length), 1 + r(2));
          if (!r(2) && l.length) l.splice(r(l.length), 0, ...l.splice(r(l.length), 1 + r(3))); // umziehen
          if (!r(40)) l.reverse(); if (!r(60)) l.length = Math.min(l.length, 1);
        }
        from[c] = l;
      }
      if (!r(4)) from.indexing = r(100) / 100;
    }
  }
});

test('Sparsam: Eine Sitzung, die nach vorne rückt, reist allein; Unverändertes bleibt dasselbe Objekt', () => {
  const s = world(20, { sessions: 400, assets: 200 }, dice(7)), diff = createDiffer();
  let there = apply(blank(), clean(wire(diff(s)!)));
  assert.equal(diff(s), null); assert.equal(diff({ ...s, sessions: s.sessions.map((x) => ({ ...x })) }), null, 'gleicher Inhalt in neuen Objekten');
  const last = { ...s.sessions.at(-1)!, lastActivity: T0 + 5 }, next = { ...s, sessions: [last, ...s.sessions.slice(0, -1)] }, d = diff(next)!;
  assert.deepEqual(Object.keys(d), ['sessions']); assert.deepEqual(d.sessions, { set: [last], del: [], order: [[last.id, '']] }); assert.ok(JSON.stringify(d).length < 500);
  const before = there; there = apply(there, clean(wire(d)));
  assert.equal(there.assets, before.assets); assert.equal(there.sessions[5], before.sessions[4]); assert.deepEqual(there.sessions, wire(next.sessions));
  assert.deepEqual(createDiffer()(blank()), { indexing: 1 }, 'auch ein leerer Stand meldet sich');
});

/* ---------------------------------------------------------------- Müll */

const NASTY: unknown[] = [null, undefined, 0, -1, NaN, Infinity, 1e308, '', 'x', 'x'.repeat(9000), '\0', '__proto__', 'constructor', [], {}, [[]], [null], true, 'file:///C:/x', 'javascript:alert(1)', '../../x', 'CON', '@aaaaaaaaaa~x', '\ud800', { length: 5 }, { set: 5 }, { set: [null, 5, []], del: [{}], order: [['a'], ['a', 'a'], ['a', 'b'], ['b', 'a'], [5, 5], 'x'] }];
test('Säubern übersteht jeden Müll, und danach übersteht ihn auch der Rest', () => {
  for (const x of NASTY) { assert.deepEqual(Object.values(clean(x)).filter((v) => typeof v !== 'object' && typeof v !== 'number'), []); for (const c of COLLS) mixIn(blank(), [remote('aaaaaaaaaa', apply(blank(), clean({ [c]: x })))]); }
  const evil = new Proxy({}, { get() { throw new Error('Falle'); }, getOwnPropertyDescriptor() { throw new Error('Falle'); } });
  assert.deepEqual(clean(evil), {}); assert.deepEqual(clean({ sessions: { set: [evil] } }), {});
  const r = dice(99), junk = (depth: number): unknown => { const k = r(5); return depth > 3 || k < 2 ? NASTY[r(NASTY.length)] : k === 2 ? Array.from({ length: r(4) }, () => junk(depth + 1)) : Object.fromEntries(Array.from({ length: r(5) }, () => [['id', 'projectId', 'url', 'name', 'live', '__proto__', 'root', 'audio', 'at', 'port'][r(10)], junk(depth + 1)])); };
  let there = apply(blank(), clean(wire(createDiffer()(world(3, { sessions: 5, assets: 5, links: 5, apps: 3, meetings: 3 }, r))!)));
  for (let i = 0; i < 4000; i++) {
    const c = COLLS[r(COLLS.length)], good = there[c][r(there[c].length || 1)];
    const x = r(2) && good ? { ...good, ...(junk(1) as object) } : junk(0), d = clean({ [c]: { set: [x, junk(1)], del: r(3) ? [] : [junk(3), good && keyOf(c, good)], order: junk(1) }, indexing: junk(3), settings: { claudePath: 'x' }, recorder: {}, lostAt: 5 });
    there = apply(there, d); mixIn(blank(), [remote('aaaaaaaaaa', there)]);
  }
  assert.equal(there.settings.claudePath, ''); assert.equal(there.lostAt, 0); assert.ok(there.indexing >= 0 && there.indexing <= 1);
  for (const a of there.assets) assert.equal(a.name, safeName(a.name)); for (const l of there.links) assert.match(l.url, /^(https?|mailto):/i); for (const a of there.apps) assert.match(a.url, /^https?:\/\/(localhost|127\.0\.0\.1)[:/]/); for (const m of there.meetings) for (const a of m.audio) assert.ok(isRel(a.file));
  for (const c of COLLS) for (const x of there[c]) for (const v of Object.values(x)) assert.ok(typeof v !== 'string' || v.length <= 20_000);
});

test('Säubern im Einzelnen: Adressen, Namen, Zahlen, Mengen', () => {
  const p = P(1), base = { projectId: p.id }, one = (c: string, x: object): any => (clean({ [c]: { set: [{ id: 'i', ...base, ...x }], del: [] } }) as any)[c].set[0];
  for (const url of ['file:///C:/Windows', 'FILE:\\\\srv\\x', 'javascript:alert(1)', ' javascript:alert(1)', 'data:text/html,x', 'ms-settings:x', '\\\\srv\\x', 'https://', 5]) assert.equal(one('links', { url }), undefined, String(url));
  assert.equal(one('links', { url: 'mailto:a@b.at' }).url, 'mailto:a@b.at'); assert.equal(one('sitebin', { url: 'https://a.at/', editUrl: 'javascript:x', domains: ['a.at', 'b.at/@x', 5] }).editUrl, ''); assert.deepEqual(one('sitebin', { url: 'https://a.at/', domains: ['a.at', 'b.at/@x', 5] }).domains, ['a.at']);
  assert.equal(one('apps', { port: 5173, url: 'http://boese.at/' }).url, 'http://localhost:5173/'); assert.equal(one('apps', { port: 5173, url: 'http://localhost:22/' }).url, 'http://localhost:5173/'); assert.equal(one('apps', { port: 5173, url: 'http://localhost:5173/a?b' }).url, 'http://localhost:5173/a?b');
  for (const [n, want] of [['..\\..\\Autostart\\x.lnk', 'x.lnk'], ['Bild\u202egnp.exe', 'Bildgnp.exe'], ['aux', '_aux'], ['a/b', 'b']]) assert.equal(one('assets', { name: n }).name, want);
  assert.deepEqual(one('meetings', { name: 'x', audio: [{ kind: 'mic', file: '../../x.mp3', offsetS: 0 }, { kind: 'mic', file: 'ok.mp3', offsetS: 0 }], transcript: 'C:\\x' }).audio, [{ kind: 'mic', file: 'ok.mp3', offsetS: 0 }]);
  const s = one('sessions', { title: 'x'.repeat(5000), live: { status: 'fliegt', pid: -5, startedAt: 1e300 }, lost: 'busy', evil: 1 }); assert.equal(s.title.length, 1000); assert.deepEqual([s.live.status, s.live.pid, s.live.startedAt], ['idle', 0, 8.64e15]); assert.ok(!('lost' in s) && !('evil' in s)); assert.doesNotThrow(() => new Date(s.live.startedAt).toISOString());
  const q = (clean({ projects: { set: [{ ...p, hue: 99, dirs: 5, peer: 'x', offline: true }] } }) as any).projects.set[0]; assert.deepEqual([q.hue, q.dirs, q.peer, q.offline], [HUES - 1, [], undefined, undefined]);
  assert.equal(clean({ apps: { set: Array.from({ length: 5000 }, (_, i) => ({ id: String(i), ...base, port: 1 + i, url: 'http://localhost/' })) } }).apps!.set.length, 500);
  // Auch Stück für Stück wächst nichts über die Grenze, und ein Kreis in der Reihenfolge endet
  let st = blank(); for (let i = 0; i < 4; i++) st = apply(st, clean({ apps: { set: Array.from({ length: 400 }, (_, k) => ({ id: `${i}-${k}`, ...base, port: 80, url: 'http://localhost/' })) } })); assert.equal(st.apps.length, 500);
  assert.equal(apply(st, clean({ apps: { set: [], del: [], order: [['0-1', '0-2'], ['0-2', '0-1'], ['0-3', 'fehlt'], ['fehlt', '']] } })).apps.length, 500);
});

/* ---------------------------------------------------------------- Mischen */

const peer = (id: string, o: Partial<PeerInfo> = {}): PeerInfo => ({ id: id.padEnd(52, 'z'), name: id, color: '', status: 'verbunden', since: 0, lastSeen: 0, proxy: '', share: { projects: 'keine', ids: [], level: 'lesen' }, granted: { projects: 'alle', level: 'arbeiten' }, watching: 0, ...o });
const remote = (key: string, state: State, o: Partial<Remote> = {}): Remote => ({ key, peer: peer(key), state, overrides: {}, ...o });
const KA = 'aaaaaaaaaa', KB = 'bbbbbbbbbb';
/** Dieselben Kennungen auf beiden PCs: So ist es, wenn jemand seine Projekte auf zwei Geräten hat */
const three = () => { const r = dice(3), n = { sessions: 30, assets: 30, links: 20, sitebin: 5, contacts: 5, apps: 4, scripts: 3, meetings: 3 }, a = scope(world(6, n, r), ALL), b = scope(world(5, n, r), ALL), l = world(8, n, r); return { l, a, b }; };

test('Mischen: Kennungen, Reihenfolge, Ansichtssache, Farben', () => {
  const { l, a, b } = three(), hues: Record<string, number> = {}, id = withPeer(KA, a.projects[2].id);
  assert.equal(mixIn(l, []), l);
  const m = mixIn(l, [remote(KA, a, { overrides: { [id]: { hue: 5, pinned: true, hidden: true }, [a.projects[1].id]: { hidden: true } } }), remote(KB, b)], hues);
  for (const c of COLLS) { assert.equal(m[c].length, l[c].length + a[c].length + b[c].length, c); assert.equal(new Set(m[c].map((x) => keyOf(c, x))).size, m[c].length, `${c}: Kennungen eindeutig`); }
  const near = (x: number[]) => x.every((v, i) => !i || x[i - 1] >= v);
  assert.ok(near(m.projects.map((p) => p.lastActivity)) && near(m.sessions.map((s) => s.lastActivity)) && near(m.assets.map((x) => x.at)) && near(m.apps.map((x) => -x.port)));
  const p = m.projects.find((x) => x.id === id)!; assert.deepEqual([p.peer, p.level, p.hue, p.pinned, p.hidden, 'offline' in p, p.root], [peer(KA).id, 'arbeiten', 5, true, true, false, a.projects[2].root]);
  assert.ok(!m.projects.find((x) => x.id === withPeer(KA, a.projects[1].id))!.hidden, 'Ansicht gilt nur unter der Kennung samt Kurznamen');
  for (const k of ['settings', 'recorder', 'remote', 'lostAt', 'indexing'] as const) assert.equal(m[k], l[k]);
  for (const q of l.projects) assert.ok(m.projects.includes(q), 'eigene Projekte bleiben unberührt'); for (const s of m.sessions) assert.ok(m.projects.some((x) => x.id === s.projectId) && peerOf(s.projectId) === peerOf(s.id) && (!s.ptyId || peerOf(s.ptyId) === peerOf(s.id)));
  const count = new Array<number>(HUES).fill(0); for (const x of m.projects) count[x.hue]++; assert.ok(Math.max(...count) <= 3, `Farben häufen sich: ${count}`);
  // Farbe ist Erkennungszeichen: Sie bleibt, auch wenn sich Reihenfolge und Menge ändern
  const a2 = { ...a, projects: [P(77, T0 + 9), ...a.projects.map((x, i) => ({ ...x, lastActivity: T0 + i * 7 }))] }, m2 = mixIn(l, [remote(KA, a2), remote(KB, b)], { ...hues });
  for (const x of m.projects) if (x.id !== id) assert.equal(m2.projects.find((y) => y.id === x.id)!.hue, x.hue);
  assert.ok(!(id in hues) && Object.keys(hues).length === 10);
});

test('Mischen: Unverändertes behält sein Objekt; offline bleiben Namen, Laufendes ist weg', () => {
  const { l, a, b } = three(), hues = {}, ra = remote(KA, a), rb = remote(KB, b), m = mixIn(l, [ra, rb], hues);
  const again = mixIn({ ...l }, [{ ...ra }, { ...rb }], hues); for (const c of COLLS) assert.equal(again[c], m[c], c);
  const s = { ...a.sessions[4], title: 'neu' } as Session, a2 = apply(a, { sessions: { set: [s], del: [] } }), n = mixIn(l, [{ ...ra, state: a2 }, rb], hues);
  assert.equal(n.assets, m.assets); assert.equal(n.projects, m.projects); assert.notEqual(n.sessions, m.sessions); assert.equal(n.sessions.filter((x) => !m.sessions.includes(x)).length, 1);
  const off = mixIn(l, [{ ...ra, peer: peer(KA, { status: 'offline' }) }, rb], hues), of = (x: { projectId: string }) => peerOf(x.projectId) === KA;
  assert.ok(off.projects.filter((p) => peerOf(p.id) === KA).every((p) => p.offline) && off.projects.filter((p) => peerOf(p.id) !== KA).every((p) => !p.offline)); assert.equal(off.projects.length, m.projects.length);
  assert.ok(off.sessions.filter(of).length === a.sessions.length && off.sessions.filter(of).every((x) => !x.live && !x.ptyId && !x.attention)); assert.ok(!off.apps.some(of) && !off.scripts.some(of)); assert.ok(off.links.some(of)); assert.ok(m.sessions.filter(of).some((x) => x.live));
  assert.deepEqual(mixIn(l, [ra, rb], hues), m, 'wieder da');
  assert.ok(!mixIn(l, [remote(KA, { ...a, projects: a.projects.slice(1) })], {}).sessions.some((x) => x.projectId === withPeer(KA, a.projects[0].id)), 'nichts ohne Projekt');
});

test('Mischen: Nur ansehen nimmt den Sitzungen ihr „braucht mich“, sonst fehlt nirgends etwas', () => {
  // Bei Aufnahmen heißen die wichtigen Stellen auch attention; fehlten sie, stürzte deren Ansicht ab
  const { l, a } = three(), there = { ...a, meetings: a.meetings.map((m, i) => ({ ...m, attention: i ? [] : [{ start: 1, end: 2 }] })) }, of = (level: 'arbeiten' | 'lesen') => mixIn(l, [remote(KA, there, { peer: peer(KA, { granted: { projects: 'alle', level } }) })], {});
  const work = of('arbeiten'), view = of('lesen'); assert.ok(work.sessions.some((s) => peerOf(s.projectId) === KA && s.attention)); assert.ok(view.sessions.every((s) => peerOf(s.projectId) !== KA || !s.attention));
  const bare = (s: State, c: (typeof COLLS)[number]) => (s[c] as any[]).map(({ attention, level, ...x }) => (c === 'sessions' ? x : { attention, ...x }));
  for (const c of COLLS) assert.deepEqual(bare(view, c), bare(work, c), c);
});

/* ---------------------------------------------------------------- Aufteilen und Zusammensetzen */

function make(s: Shape, ids: (of: Kind) => string): unknown {
  switch (s.t) {
    case 'id': return ids(s.of); case 'text': return !s.re ? 'text' : s.re.test('07:30') ? '07:30' : 'a1'; case 'num': return Math.min(s.max, Math.max(s.min, 2)); case 'flag': return true; case 'one': return s.of[0]; case 'list': return Array.from({ length: s.full ? s.max : 1 }, () => make(s.of, ids)); case 'url': return 'https://a.at/'; case 'file': case 'rel': return 'a.txt'; case 'msg': return 'x';
    case 'obj': return Object.fromEntries(Object.entries(s.of).map(([k, x]) => [k, make(x, ids)])); case 'result': return { ok: true, ...Object.fromEntries(Object.entries(s.of).map(([k, x]) => [k, make(x, ids)])) };
  }
}
test('Jede Methode: Was mit Kurznamen hineingeht, kommt drüben nackt an und mit Kurznamen zurück', () => {
  const ID = (of: Kind): string => (of === 'peer' ? peer(KA).id : of === 'project' ? 'c:\\projects\\x' : of === 'link' ? 'c:\\projects\\x https://a.at/@b~c' : `${of}-1`);
  for (const m of Object.keys(ROUTES)) {
    const r = route(m);
    if (!r.args) { if (r.kind === 'ereignis') assert.throws(() => split(m, []), Refused); else assert.deepEqual(split(m, ['@aaaaaaaaaa~x']), [{ peer: '', args: ['@aaaaaaaaaa~x'] }]); continue; }
    const far = r.args.map((s) => make(s, (of) => (of === 'peer' ? ID(of) : withPeer(KA, ID(of))))), near = r.args.map((s) => make(s, ID)) as any[], hasId = r.args.some((s) => JSON.stringify(s).includes('"id"'));
    if (m === 'folders') delete near[0].peerId; // sagt nur hier, wohin es geht
    if (m === 'usage') near[0] = ''; // ebenso: Dort heißt es „dieser PC“
    assert.deepEqual(split(m, near), [{ peer: '', args: near }], `${m}: Eigenes bleibt hier und unberührt`);
    const calls = split(m, far, [KA]), there = calls.find((c) => c.peer === KA);
    assert.ok(there, m); assert.deepEqual(there.args, near, m); if (hasId) assert.deepEqual(peersIn(m, far), [KA], m);
    if (r.kind !== 'verteilt') assert.equal(calls.length, 1, m);
    if (r.result) assert.deepEqual(merge(m, [{ peer: KA, value: wire(make(r.result, ID)) }]), make(r.result, (of) => withPeer(KA, ID(of))), m);
  }
  // Umkehrung am gemischten Stand: Jede Kennung findet zu ihrem Eintrag zurück
  const { l, a, b } = three(), mixed = mixIn(l, [remote(KA, a), remote(KB, b)], {}), src: Record<string, State> = { '': l, [KA]: a, [KB]: b };
  for (const [m, c] of [['hideSession', 'sessions'], ['cwds', 'projects'], ['hideAsset', 'assets'], ['removeLink', 'links'], ['removeSite', 'sitebin'], ['removeContact', 'contacts'], ['meetingText', 'meetings']] as const) for (const x of mixed[c]) { const [call] = split(m, [x.id]); assert.equal(call.peer, peerOf(x.id)); assert.ok((src[call.peer][c] as { id: string }[]).some((y) => y.id === call.args[0]), m); assert.equal(call.peer ? withPeer(call.peer, call.args[0] as string) : call.args[0], x.id); }
});

test('Verteilen: Jeder bekommt nur seines, Antworten werden eine', () => {
  const x = withPeer(KA, 's1'), y = withPeer(KB, 's1');
  assert.deepEqual(split('park', [['s1', x, 's2', y]]), [{ peer: '', args: [['s1', 's2']] }, { peer: KA, args: [['s1']] }, { peer: KB, args: [['s1']] }]); assert.deepEqual(split('park', [[x]]), [{ peer: KA, args: [['s1']] }]); assert.deepEqual(split('park', [[]]), [{ peer: '', args: [[]] }]);
  assert.equal(merge('park', [{ peer: '', value: 2 }, { peer: KA, value: 1 }, { peer: KB, value: 'viele' }]), 3); assert.deepEqual(merge('endExternal', [{ peer: '', value: ['s1'] }, { peer: KA, value: ['s1', 5] }]), ['s1', x]); assert.deepEqual(merge('endExternal', []), []);
  // Jede Gegenstelle erfährt, dass ihr Terminal gerade nicht zu sehen ist
  assert.deepEqual(split('viewing', [[withPeer(KA, 't')], x], [KA, KB]), [{ peer: '', args: [[], ''] }, { peer: KA, args: [['t'], 's1'] }, { peer: KB, args: [[], ''] }]); assert.deepEqual(split('viewing', [['t'], 's1'], []), [{ peer: '', args: [['t'], 's1'] }]);
  assert.deepEqual(split('search', ['wort'], [KA]), [{ peer: '', args: ['wort'] }, { peer: KA, args: ['wort'] }]);
  assert.deepEqual((merge('search', [{ peer: '', value: [{ sessionId: 's1', text: 'a', at: 1 }] }, { peer: KA, value: [{ sessionId: 's1', text: 'b', at: 9 }, { text: 'ohne' }] }, { peer: KB, value: { x: 1 } }]) as any[]).map((h) => h.sessionId), [x, 's1']);
  for (const [m, a] of [['moveSession', [x, 'c:\\p']], ['moveSession', ['s1', withPeer(KA, 'p')]], ['moveSession', [x, withPeer(KB, 'p')]], ['saveLink', [{ id: withPeer(KA, 'l'), projectId: 'c:\\p', url: 'a.at' }]], ['assetFile', [withPeer(KA, 'f'), 's1']]] as const) assert.throws(() => split(m, a), (e: unknown) => e instanceof Refused && e.reason === 'gemischt', m);
  assert.deepEqual(split('moveSession', [x, withPeer(KA, 'p')]), [{ peer: KA, args: ['s1', 'p'] }]); assert.deepEqual(split('history', [x, undefined]), [{ peer: KA, args: ['s1', undefined] }]);
  // Name und Ordner reisen, Farbe, Anheften und Ausblenden bleiben hier
  const p = withPeer(KA, 'c:\\p');
  assert.deepEqual(split('updateProject', [p, { name: 'n', hue: 3, dirs: ['D:\\x'] }]), [{ peer: '', args: [p, { hue: 3 }], view: true }, { peer: KA, args: ['c:\\p', { name: 'n', dirs: ['D:\\x'] }] }]); assert.deepEqual(split('updateProject', [p, { hidden: false }]), [{ peer: '', args: [p, { hidden: false }], view: true }]); assert.deepEqual(split('updateProject', ['c:\\p', { hue: 3, name: 'n' }]), [{ peer: '', args: ['c:\\p', { hue: 3, name: 'n' }] }]);
  assert.deepEqual(split('createProject', [{ name: 'n', root: withPeer(KB, 'D:\\Neu') }]), [{ peer: KB, args: [{ name: 'n', root: 'D:\\Neu' }] }]); assert.deepEqual(split('folders', [{ peerId: peer(KB).id }, '']), [{ peer: KB, args: [{}, ''] }]); assert.deepEqual(split('folders', [{ projectId: p }, 'C:\\p']), [{ peer: KA, args: [{ projectId: 'c:\\p' }, 'C:\\p'] }]);
  assert.deepEqual(split('saveContact', [{ id: '', projectId: p, name: 'n', role: '', company: '', email: '', phone: '', note: '' }])[0].args[0], { id: '', projectId: 'c:\\p', name: 'n', role: '', company: '', email: '', phone: '', note: '' });
  for (const v of [null, 5, { ok: true }, { ok: 'ja', ptyId: 'x' }, { ok: true, ptyId: '' }]) assert.throws(() => merge('openShell', [{ peer: KA, value: v }]), (e: unknown) => e instanceof Refused && e.reason === 'antwort'); assert.deepEqual(merge('openShell', [{ peer: KA, value: { ok: false, error: 'x'.repeat(9000), ptyId: 'y' } }]), { ok: false, error: 'x'.repeat(2000) });
  assert.equal(bare(withPeer(KA, '@x')), '@x');
});

/* ---------------------------------------------------------------- Tempo */

test('Tempo mit großen Mengen', () => {
  const r = dice(5), n = { sessions: 400, assets: 2000, links: 1500, sitebin: 60, contacts: 60, apps: 20, scripts: 60, meetings: 40 }, base = { ...world(120, n, r), settings: { ...blank().settings, dataDir: 'C:\\Users\\x\\Werkbank', roots: ['C:\\Projects'] } };
  const rule = { projects: 'auswahl' as const, ids: base.projects.slice(0, 110).map((p) => p.id), level: 'arbeiten' as const }, time = (f: () => void): number => { const a = performance.now(); f(); return performance.now() - a; };
  /**
   * Gemessen wird in Einheiten desselben Laufs: Vor jeder Runde geht der ganze Stand einmal durch JSON und zurück. Eine Grenze in Millisekunden risse auf einem langsamen oder ausgelasteten
   * Rechner von selbst; so bremst er beide Seiten gleich, und nur ein echter Rückschritt fällt auf.
   */
  let share = 0;
  const runs = (f: (i: number) => void, k = 15): string => {
    const t: number[] = [], unit: number[] = [];
    for (let i = 0; i < k; i++) { unit.push(time(() => { JSON.parse(JSON.stringify(base)); })); t.push(time(() => f(i))); }
    share = Math.min(...t) / Math.min(...unit); return `bestes ${Math.min(...t).toFixed(1)} ms, das ${share.toFixed(2)}-Fache von ${Math.min(...unit).toFixed(1)} ms`;
  };
  /** Wie der Hauptprozess: Jede Runde baut alle Objekte neu, geändert hat sich eine Sitzung */
  const fresh = (i: number): State => ({ ...Object.fromEntries(Object.entries(base).map(([k, v]) => [k, Array.isArray(v) ? v.map((x) => ({ ...x })) : v])), sessions: base.sessions.map((s, j) => (j === i ? { ...s, title: `neu ${i}` } : { ...s })) }) as unknown as State;
  const states = Array.from({ length: 16 }, (_, i) => fresh(i)), diff = createDiffer(), start = performance.now(), whole = diff(scope(states[15], rule))!; console.log(`Erster Stand: ${(performance.now() - start).toFixed(1)} ms, ${Math.round(JSON.stringify(whole).length / 1024)} kB`);
  let d: Delta | null = null;
  console.log(`scope + diff, alles neu gebaut: ${runs((i) => { d = diff(scope(states[i], rule)); })}, ${JSON.stringify(d).length} Zeichen`); assert.ok(share < 12, `das ${share}-Fache`); assert.ok(JSON.stringify(d).length < 2000);
  const push = Array.from({ length: 15 }, (_, i) => ({ ...states[0], sessions: fresh(i).sessions, projects: base.projects.map((p) => ({ ...p })) }));
  console.log(`scope + diff, nur Sitzungen neu: ${runs((i) => { diff(scope(push[i], rule)); })}`); assert.ok(share < 1, `das ${share}-Fache`);
  let there = apply(blank(), clean(wire(whole))); console.log(`clean des ersten Standes: ${runs(() => { clean(whole); }, 5)}`);
  mixIn(base, [remote(KA, there)], {}); const hues = {};
  console.log(`apply + mixIn nach einer Änderung: ${runs((i) => { there = apply(there, { sessions: { set: [{ ...there.sessions[i], title: String(i) }], del: [] } }); mixIn(base, [remote(KA, there)], hues); })}`); assert.ok(share < 0.5, `das ${share}-Fache`);
});
