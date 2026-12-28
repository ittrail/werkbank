import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fit, Refused, ROUTES, route, type Kind, type Reason, type Shape } from '../src/remote/routes';
import { discreet, guard, guardFile, guardTerm, guardTunnel, guardUpload, plain, release, removal, scope, shareTerm, type Extra } from '../src/remote/share';
import { blank } from '../src/remote/sync';
import type { TermInfo } from '../src/shared/api';
import type { ShareRule, State } from '../src/shared/types';

/* Vier Projekte: Alpha und Beta sind freigegeben, Geheim nicht, Versteckt ist ausgeblendet. In Alphas Ordner liegt ein weiteres nicht freigegebenes.
   Alles, was nicht hinaus darf, trägt GEHEIM, VERSTECKT oder PRIVAT im Text. */
const ROOT: Record<string, string> = { alpha: 'C:\\Projects\\alpha', beta: 'C:\\Projects\\beta', geheim: 'C:\\Projects\\GEHEIM', unter: 'C:\\Projects\\alpha\\GEHEIM-unter', versteckt: 'C:\\Projects\\VERSTECKT', heim: 'C:\\Users\\GEHEIM' };
const pid = (n: string): string => ROOT[n].toLowerCase();
const term = (n: string, kind: 'claude' | 'shell', p = n): TermInfo => ({ id: `pty-${kind}-${ROOT[n].split('\\').pop()}`, kind, sessionId: kind === 'claude' ? `sitzung-${ROOT[n].split('\\').pop()}` : '', projectId: pid(p), name: `Terminal ${ROOT[p].split('\\').pop()}`, icon: '✳', exited: false });
const terms: TermInfo[] = [...Object.keys(ROOT).flatMap((n) => [term(n, 'claude'), term(n, 'shell')]),
  { ...term('geheim', 'claude'), id: 'pty-verschoben', sessionId: 'sitzung-verschoben' }, { ...term('alpha', 'claude'), id: 'pty-weg-GEHEIM', sessionId: 'sitzung-weg-GEHEIM' }];

function world(): State {
  const s = blank(), t = 1_766_000_000_000;
  for (const [n, root] of Object.entries(ROOT)) {
    const m = root.split('\\').pop()!, projectId = pid(n), sessionId = `sitzung-${m}`;
    s.projects.push({ id: projectId, name: m, root, dirs: n === 'alpha' ? ['D:\\Extra\\alpha'] : n === 'geheim' ? ['E:\\GEHEIM-dir'] : [], hue: 3, mark: m.slice(0, 2), pinned: true, hidden: n === 'versteckt', lastActivity: t });
    s.sessions.push({ id: sessionId, projectId, cwd: root + '\\src', title: `Titel ${m}`, icon: '✳', lastPrompt: `Prompt ${m}`, lastActivity: t, createdAt: t, keep: false, lost: 'busy', ptyId: `pty-claude-${m}`, live: { pid: 4711, status: 'busy', where: 'hier', startedAt: t, statusAt: t, memMB: 413 }, attention: { reason: 'done', at: t } });
    s.assets.push({ id: `asset-${m}`, projectId, name: `${m}.png`, path: `${root}\\${m}.png`, kind: 'image', by: 'claude', at: t, size: 5, sessionId });
    s.links.push({ id: `${projectId} https://${m}.at/`, projectId, url: `https://${m}.at/`, title: m, pinned: false, manual: false, by: 'claude', at: t, sessionId });
    s.sitebin.push({ id: `${projectId} ${m}.sitebin.app`, projectId, name: m, url: `https://${m}.sitebin.app/`, domains: [`${m}.at`], isProtected: true, hasPassword: true, editUrl: `https://app.sitebin.io/e/${m}`, at: t, manual: false });
    s.contacts.push({ id: `kontakt-${m}`, projectId, name: m, role: m, company: m, email: `${m}@x.at`, phone: '1', note: m });
    s.apps.push({ id: String(5000 + s.apps.length), projectId, port: 5000 + s.apps.length, url: `http://localhost:${5000 + s.apps.length}/`, title: m, process: 'node.exe', pid: 99, sessionId, ptyId: `pty-shell-${m}` });
    s.scripts.push({ projectId, dir: root, name: 'dev', command: `echo ${m}` });
    s.plans.push({ id: `plan-${m}`, projectId, title: m, prompt: `Auftrag ${m}`, time: '07:30', repeat: 'taeglich', days: [], date: '', on: true, next: t, runs: [{ at: t, result: 'gestartet', sessionId }] });
    s.meetings.push({ id: `${root}\\besprechung`.toLowerCase() + m, projectId, name: `Besprechung ${m}`, dir: `${root}\\Besprechung`, at: t, durationS: 60, audio: [{ kind: 'mic', file: 'a_mic.mp3', offsetS: 0 }], videos: [{ id: 'v', file: 'videos/v1.mp4', startS: 0, stopS: 5, width: 10, height: 10 }], shots: [{ id: 's', file: 'screenshots/s1.png', annotated: 'screenshots/s1-notiz.png', t: 1, description: m }], attention: [{ start: 1, end: 2 }], transcript: 'x_transkript.md', linked: false });
  }
  // Querverbindungen, über die etwas durchsickern könnte
  s.scripts.push({ projectId: pid('alpha'), dir: ROOT.unter, name: 'dev', command: 'npm run dev' });
  s.sessions.push({ ...s.sessions[2], id: 'sitzung-verschoben', projectId: pid('alpha'), title: 'Hierher verschoben', lastPrompt: '', ptyId: 'pty-verschoben' }, { ...s.sessions[0], id: 'sitzung-weg-GEHEIM', projectId: pid('geheim'), ptyId: 'pty-weg-GEHEIM' });
  // Ein Lauf, dessen Sitzung jetzt woanders liegt, und ein Grund, der einen fremden Ordner nennt
  s.plans.push({ ...s.plans[0], id: 'plan-quer', runs: [{ at: t, result: 'fehlgeschlagen', sessionId: 'sitzung-GEHEIM', why: { k: 'main.folderGone', p: { dir: 'C:\\Projects\\GEHEIM\\x' } } }, { at: t, result: 'fehlgeschlagen', why: 'EPERM: open C:\\Projects\\VERSTECKT\\y' }] });
  s.apps.push({ ...s.apps[0], id: '6000', port: 6000, sessionId: 'sitzung-GEHEIM', ptyId: 'pty-shell-GEHEIM' });
  s.assets.push({ ...s.assets[0], id: 'asset-fremder-ordner', path: 'C:\\Projects\\GEHEIM\\plan.md' }, { ...s.assets[0], id: 'asset-fremde-sitzung', sessionId: 'sitzung-GEHEIM' });
  s.links.push({ ...s.links[0], id: `${pid('alpha')} file:///c:/PRIVAT`, url: 'file:///C:/PRIVAT' });
  Object.assign(s, { lostAt: t, indexing: 0.437, settings: { ...s.settings, claudePath: 'C:\\PRIVAT\\claude.exe', claudeArgs: '--PRIVAT', dataDir: 'C:\\Users\\GEHEIM\\Werkbank', roots: ['C:\\Projects'] }, recorder: { ...s.recorder, recording: true, dir: 'C:\\PRIVAT', error: 'PRIVAT', mics: ['PRIVAT'] }, remote: { ...s.remote, enabled: true, deviceName: 'PRIVAT', deviceId: 'PRIVAT', proxy: 'https://PRIVAT' } });
  return s;
}
const S = world(), extra: Extra = { terms };
const some = (level: ShareRule['level'] = 'arbeiten'): ShareRule => ({ projects: 'auswahl', ids: [pid('alpha'), pid('beta')], level }), all = (level: ShareRule['level'] = 'arbeiten'): ShareRule => ({ projects: 'alle', ids: [], level });

/** Alle Texte samt Feldnamen, egal wie tief */
function* strings(v: unknown): Generator<string> { if (typeof v === 'string') yield v; else if (typeof v === 'object' && v) for (const [k, x] of Object.entries(v)) { yield k; yield* strings(x); } }
const traces = (v: unknown, re: RegExp): string[] => [...strings(v)].filter((x) => re.test(x));
function refused(fn: () => unknown, why?: Reason | Reason[], note = ''): void {
  try { const r = fn(); assert.fail(`durchgelassen: ${note} ${JSON.stringify(r)}`); } catch (e) { if (!(e instanceof Refused)) throw e; if (why) assert.ok([why].flat().includes(e.reason), `${note}: ${e.reason} statt ${why}`); }
}

/* ---------------------------------------------------------------- Argumente aus der Tabelle erzeugen */

const COLL: Partial<Record<Kind, 'sessions' | 'assets' | 'links' | 'sitebin' | 'contacts' | 'meetings' | 'plans'>> = { session: 'sessions', asset: 'assets', link: 'links', site: 'sitebin', contact: 'contacts', meeting: 'meetings', plan: 'plans' };
/** Eine Kennung dieser Art aus dem Projekt */
function idOf(of: Kind, n: string): string {
  if (of === 'project') return pid(n);
  if (of === 'pty') return `pty-shell-${ROOT[n].split('\\').pop()}`;
  if (of === 'entry') return `entfernt-${n}`;
  if (of === 'folder') return 'C:\\Neu';
  return COLL[of] ? S[COLL[of]].find((x) => x.projectId === pid(n))!.id : 'x';
}
function make(s: Shape, ids: (of: Kind) => string): unknown {
  switch (s.t) {
    case 'id': return ids(s.of);
    case 'text': return !s.re ? 'text' : s.re.test('07:30') ? '07:30' : 'a1'; case 'num': return Math.max(s.min, 2); case 'flag': return true; case 'one': return s.of[0];
    case 'list': return [make(s.of, ids)]; case 'url': return 'https://a.at/'; case 'file': case 'rel': return 'a.txt'; case 'msg': return 'x';
    case 'obj': case 'result': return Object.fromEntries(Object.entries(s.of).map(([k, x]) => [k, make(x, ids)]));
  }
}
const methods = Object.keys(ROUTES);
const gone = new Map([['entfernt-alpha', pid('alpha')], ['entfernt-geheim', pid('geheim')], ['entfernt-versteckt', pid('versteckt')]]), full: Extra = { terms, removed: gone };
/** Argumente für eine Methode; die n-te Kennung kommt aus dem anderen Projekt oder ist der genannte Text */
function argsFor(method: string, home: string, n = -1, other = ''): { args: any[]; count: number } {
  let i = 0;
  const args = (route(method).args ?? []).map((s) => make(s, (of) => (i++ === n && of !== 'folder' && of !== 'peer' ? (Object.hasOwn(ROOT, other) ? idOf(of, other) : other) : idOf(of, home)))) as any[];
  if ((method === 'newSession' || method === 'openShell')) args[0].cwd = ROOT[home];
  if (method === 'folders' || method === 'listFiles') args[1] = ROOT[home];
  if (method === 'fileText') args[1] = `${ROOT[home]}\\.env`;
  if (method === 'updateProject') args[1].dirs = S.projects.find((p) => p.id === pid(home))!.dirs;
  return { args, count: i };
}

/* ---------------------------------------------------------------- Tests */

test('Ansehen: aus der ganzen Tabelle geht nur Lesendes durch', () => {
  for (const rule of [some('lesen'), all('lesen')]) {
    const through = methods.filter((m) => { try { guard(m, argsFor(m, 'alpha').args, rule, S, full); return true; } catch (e) { assert.ok(e instanceof Refused, `${m}: ${e}`); assert.ok(['recht', 'unbekannt'].includes(e.reason)); return false; } });
    assert.deepEqual(through.sort(), ['agentHistory', 'assetText', 'history', 'meetingText', 'replay', 'search', 'searchAnswers', 'terms', 'usage', 'viewing']); // von Hand geschrieben: Wer die Tabelle ändert, muss hier vorbei
  }
  // Zusehen heißt nicht „hat er gesehen“: Der Hinweis auf dem anderen PC bleibt stehen
  assert.deepEqual(guard('viewing', [['pty-shell-alpha'], 'sitzung-alpha'], some('lesen'), S, extra), [['pty-shell-alpha'], '']);
  assert.deepEqual(guard('viewing', [['pty-shell-alpha'], 'sitzung-alpha'], some(), S, extra), [['pty-shell-alpha'], 'sitzung-alpha']);
});

test('Arbeiten: alles Vorgesehene geht, und was nie vorgesehen ist, auch dann nicht', () => {
  for (const m of methods) {
    const r = route(m), rule = m === 'createProject' ? all() : some(), run = (): unknown => guard(m, argsFor(m, 'alpha').args, rule, S, full);
    if (r.right) assert.doesNotThrow(run, m); else refused(run, 'recht', m);
    refused(() => guard(m, argsFor(m, 'alpha').args, { projects: 'keine', ids: [pid('alpha')], level: 'arbeiten' }, S, full), 'recht', m);
  }
  const never = methods.filter((m) => !route(m).right);
  for (const m of ['state', 'saveSettings', 'loadLayout', 'copy', 'clipboardText', 'revealPath', 'pickFolder', 'addAssets', 'openAsset', 'openFile', 'recorderStart', 'recorderCmd', 'remoteUpdate', 'remoteInvite', 'remoteRemove', 'onPatch', 'localUrl', 'unlockSite', 'copySitePassword', 'linkMeeting']) assert.ok(never.includes(m), m);
});

test('Keine Kennung eines nicht freigegebenen Projekts kommt durch, an keiner Stelle', () => {
  let tried = 0;
  for (const m of methods.filter((x) => route(x).right)) {
    const { count } = argsFor(m, 'alpha');
    for (let n = 0; n < count; n++) for (const [rule, others] of [[some(), ['geheim', 'unter', 'versteckt', 'heim']], [all(), ['versteckt']]] as const) {
      for (const o of [...others, 'gibt-es-nicht', '__proto__', 'constructor', 'toString', 'hasOwnProperty', '@aaaaaaaaaa~' + pid('alpha')]) {
        const { args } = argsFor(m, 'alpha', n, o), bad = args.flatMap((a) => [...strings(a)]).filter((x) => /GEHEIM|VERSTECKT|geheim|versteckt/.test(x) || x === o);
        if (!bad.length) continue; // Ordner und Gegenstelle prüfen eigene Tests
        tried++;
        try { const out = guard(m, args, rule, S, full); assert.deepEqual([...strings(out)].filter((x) => bad.includes(x)), [], `${m} lässt ${bad} durch`); } catch (e) { assert.ok(e instanceof Refused && ['fremd', 'recht', 'form', 'ordner'].includes(e.reason), `${m}: ${e}`); }
      }
    }
  }
  assert.ok(tried > 300, String(tried));
  // Ob es etwas gibt, verrät die Ablehnung nicht
  for (const id of ['sitzung-GEHEIM', 'gibt-es-nicht']) refused(() => guard('history', [id], some(), S, extra), 'fremd');
});

test('Der gefilterte Stand enthält keine Spur von anderem', () => {
  for (const level of ['lesen', 'arbeiten'] as const) {
    const s = scope(S, some(level));
    assert.deepEqual(traces(s, /geheim|versteckt|privat/i), []);
    assert.deepEqual(s.projects.map((p) => [p.name, p.level, p.pinned]), [['alpha', level, false], ['beta', level, false]]);
    assert.deepEqual(traces(scope(S, all(level)), /versteckt|privat/i), []);
    assert.equal(scope(S, all(level)).projects.length, 5);
    assert.deepEqual([s.lostAt, s.indexing, s.recorder.recording, s.settings.claudePath], [0, 0.43, false, '']);
    assert.deepEqual([...new Set([...s.sessions.map((x) => x.live!.pid), ...s.apps.map((a) => a.pid)])], [0]);
    assert.ok(s.sessions.every((x) => !('lost' in x)) && s.apps.every((a) => !('ptyId' in a)));
    assert.equal(s.sessions[0].live!.memMB, level === 'lesen' ? undefined : 410);
    assert.ok(s.sitebin.every((x) => x.hasPassword === (level === 'arbeiten') && !!x.editUrl === (level === 'arbeiten')));
  }
  const s = scope(S, some());
  assert.equal(s.sessions.find((x) => x.id === 'sitzung-verschoben')!.cwd, ROOT.alpha);
  assert.ok(!s.assets.some((a) => a.id === 'asset-fremder-ordner')); assert.equal(s.assets.find((a) => a.id === 'asset-fremde-sitzung')!.sessionId, undefined);
  assert.equal(s.apps.find((a) => a.port === 6000)!.sessionId, undefined);
  for (const r of [{ projects: 'keine', ids: [pid('alpha')], level: 'arbeiten' }, { projects: 'auswahl', ids: [], level: 'arbeiten' }, { projects: 'alles', ids: [], level: 'arbeiten' }] as ShareRule[]) assert.deepEqual({ ...scope(S, r), indexing: 1 }, blank());
  // Künftige Felder und Projekte anderer Gegenstellen gehen nicht von selbst mit hinaus
  const odd = { ...S, projects: [{ ...S.projects[0], secret: 'PRIVAT' }, { ...S.projects[1], peer: 'x' }, { ...S.projects[1], id: '@aaaaaaaaaa~c:\\x' }], sitebin: S.sitebin.map((x) => ({ ...x, password: 'PRIVAT' })) } as State;
  assert.deepEqual(traces(scope(odd, all()), /privat|@aaa/i), []); assert.equal(scope(odd, all()).projects.length, 1);
});

test('Ablage im Benutzerordner bleibt sichtbar, auch wenn dort ein anderes Projekt lebt', () => {
  const own = 'C:\\Users\\GEHEIM\\Werkbank\\Projekte\\alpha\\Assets\\x.png', load = 'C:\\Users\\GEHEIM\\Downloads\\y.pdf';
  const s = { ...S, assets: [{ ...S.assets[0], id: 'o1', by: 'du' as const, path: own }, { ...S.assets[0], id: 'f1', path: load }] };
  assert.deepEqual(scope(s, some()).assets.map((a) => a.id), ['o1', 'f1']);
});

test('Eine geänderte Regel gilt sofort, auch wenn dasselbe Objekt verändert wird', () => {
  const rule = some();
  assert.doesNotThrow(() => guard('write', ['pty-shell-alpha', 'x'], rule, S, extra)); assert.doesNotThrow(() => guardTerm('pty-shell-alpha', rule, S, extra)); assert.equal(guardTunnel(5000, rule, S), 5000);
  rule.level = 'lesen';
  refused(() => guard('write', ['pty-shell-alpha', 'x'], rule, S, extra), 'recht'); refused(() => guardTunnel(5000, rule, S), 'recht'); assert.equal(scope(S, rule).projects[0].level, 'lesen'); assert.doesNotThrow(() => guardTerm('pty-shell-alpha', rule, S, extra));
  rule.ids.shift();
  refused(() => guardTerm('pty-shell-alpha', rule, S, extra), 'fremd'); refused(() => guardFile('asset', 'asset-alpha', '', rule, S), 'fremd'); assert.deepEqual(scope(S, rule).projects.map((p) => p.name), ['beta']);
  // Endet die Freigabe, während die Antwort noch gelesen wird, bleibt sie hier
  refused(() => release('history', ['sitzung-alpha'], { turns: [], before: 0 }, rule, S, extra), 'fremd');
  rule.projects = 'keine';
  refused(() => guard('search', ['x'], rule, S, extra), 'recht'); refused(() => release('search', ['x'], [], rule, S, extra), 'recht'); assert.equal(scope(S, rule).sessions.length, 0);
  const hidden = { ...S, projects: S.projects.map((p) => ({ ...p, hidden: true })) };
  refused(() => guard('history', ['sitzung-alpha'], all(), hidden, extra), 'fremd');
});

test('Abschicken darf genau, wer dort tippen darf', () => {
  const t = 'pty-claude-alpha', far = 'pty-claude-GEHEIM', long = 'x'.repeat(2_000_001);
  for (const m of ['write', 'submit']) {
    assert.deepEqual(guard(m, [t, 'x'.repeat(2_000_000)], some(), S, extra), [t, 'x'.repeat(2_000_000)]); assert.deepEqual(guard(m, [t, ''], some(), S, extra), [t, '']);
    refused(() => guard(m, [t, 'x'], some('lesen'), S, extra), 'recht'); refused(() => guard(m, [far, 'x'], some(), S, extra), 'fremd'); refused(() => guard(m, ['gibt-es-nicht', 'x'], all(), S, extra), 'fremd');
    for (const a of [[t, long], [t, 5], [t], [[t], 'x']]) refused(() => guard(m, a, all(), S, extra), 'form', `${m} ${JSON.stringify(a).slice(0, 60)}`);
  }
  // Danach hieße ein Fehler, es sei nichts geschrieben. Auch wer inzwischen nichts mehr darf, erfährt deshalb, was geschah
  const none: ShareRule = { projects: 'keine', ids: [], level: 'lesen' };
  for (const [is, says] of [['sent', 'sent'], ['pasted', 'pasted'], ['etwas Neues', 'pasted'], [undefined, 'pasted']]) assert.equal(release('submit', [t, 'x'], is, none, S, extra), says);
});

test('Methodennamen und Argumente mit Hintergedanken', () => {
  for (const m of ['__proto__', 'constructor', 'toString', 'hasOwnProperty', 'valueOf', '', 'PARK', 'park ', 5, null, undefined, ['park'], { toString: () => 'park' }]) refused(() => guard(m as string, [[]], all(), S, extra), 'unbekannt', String(typeof m));
  for (const a of [undefined, null, {}, 'x', { 0: 'pty-shell-alpha', length: 1 }]) refused(() => guard('replay', a, all(), S, extra), 'form');
  for (const [m, a] of [['write', ['pty-shell-alpha', 5]], ['write', ['pty-shell-alpha', 'x'.repeat(2_000_001)]], ['write', [['pty-shell-alpha'], 'x']], ['resize', ['pty-shell-alpha', 80, NaN]], ['resize', ['pty-shell-alpha', 80, 1e9]], ['resize', ['pty-shell-alpha', 80.5, 20]], ['resize', ['pty-shell-alpha', '80', 20]],
    ['openSession', [{ sessionId: 'sitzung-alpha', cols: 80 }]], ['openSession', ['sitzung-alpha']], ['openSession', [null]], ['openSession', [Object.create({ sessionId: 'sitzung-alpha', cols: 80, rows: 20 })]], ['setKeep', ['sitzung-alpha', 'ja']], ['park', ['sitzung-alpha']], ['park', [Array(5001).fill('sitzung-alpha')]], ['history', ['sitzung-alpha', -1]], ['search', [{}]], ['search', ['x'.repeat(1001)]], ['history', ['sitzung-alpha\0']], ['renameMeeting', [idOf('meeting', 'alpha')]]] as const)
    refused(() => guard(m, a as unknown as unknown[], all(), S, extra), 'form', `${m} ${JSON.stringify(a).slice(0, 80)}`);
  assert.deepEqual(guard('history', ['sitzung-alpha', null, 'überzählig'], all(), S, extra), ['sitzung-alpha', undefined]);
  const [o] = guard('openSession', [JSON.parse('{"sessionId":"sitzung-alpha","cols":80,"rows":20,"args":["--boese"],"__proto__":{"prompt":"x"}}')], all(), S, extra) as Record<string, unknown>[];
  assert.equal(o.prompt, undefined); assert.deepEqual(o, { sessionId: 'sitzung-alpha', cols: 80, rows: 20 });
  // Ansichtssache des Besitzers lässt sich von außen nicht ändern
  assert.deepEqual(guard('updateProject', [pid('alpha'), { name: 'Neu', hidden: true, pinned: true, hue: 1, root: 'C:\\' }], some(), S, extra), [pid('alpha'), { name: 'Neu' }]);
  for (const url of ['file:///C:/x', 'javascript:alert(1)', 'data:text/html,x', 'FILE://x', 'ms-word:x', 'https://', 'https://a.at/\nx']) for (const m of ['saveLink', 'saveSite']) refused(() => guard(m, [{ projectId: pid('alpha'), url, name: 'x' }], some(), S, extra), 'form', `${m} ${url}`);
  assert.deepEqual(guard('saveLink', [{ projectId: pid('alpha'), url: 'a.at/x', title: 't', manual: true }], some(), S, extra), [{ projectId: pid('alpha'), url: 'https://a.at/x', title: 't' }]);
});

test('Ordner: nur innerhalb des Projekts, wie auch immer man ihn schreibt', () => {
  const cwd = (d: string, rule = some(), real?: Extra['real']): string => (guard('newSession', [{ projectId: pid('alpha'), cwd: d, cols: 80, rows: 20 }], rule, S, { terms, real })[0] as { cwd: string }).cwd;
  for (const [d, want] of [['C:\\Projects\\alpha', ROOT.alpha], ['c:/PROJECTS/Alpha/', ROOT.alpha], ['C:\\Projects\\alpha\\src\\', ROOT.alpha + '\\src'], ['C:\\Projects\\\\alpha\\\\src', ROOT.alpha + '\\src'], ['d:\\extra\\ALPHA\\x', 'D:\\Extra\\alpha\\x'], ['C:\\Projects\\alpha\\GEHEIM', ROOT.alpha + '\\GEHEIM'], ['C:\\Projects\\alpha\\a~b', ROOT.alpha + '\\a~b']]) assert.equal(cwd(d), want);
  for (const d of ['', '.', 'src', 'C:', 'C:\\', 'C:src', '\\Projects\\alpha', 'C:\\Projects', 'C:\\Projects\\alphabet', 'C:\\Projects\\alpha2\\x', 'C:\\Projects\\alpha\\..\\GEHEIM', 'C:/Projects/alpha/../GEHEIM', 'C:\\Projects\\alpha\\..', 'C:\\Projects\\alpha\\.. \\GEHEIM', 'C:\\Projects\\alpha\\.\\x', 'C:\\Projects\\alpha.', 'C:\\Projects\\alpha\\x.', 'C:\\Projects\\alpha ',
    '\\\\?\\C:\\Projects\\alpha', '\\\\.\\C:\\Projects\\alpha', '//?/C:/Projects/alpha', '\\??\\C:\\Projects\\alpha', '\\\\localhost\\C$\\Projects\\alpha', '\\\\boese\\freigabe\\Projects\\alpha', 'C:\\Projects\\alpha:strom', 'C:\\Projects\\alpha\\x:y', 'C:\\Projects\\alpha\\x\0y', 'C:\\Projects\\alpha\\*', 'file:///C:/Projects/alpha', '%USERPROFILE%', ROOT.geheim, ROOT.unter, ROOT.unter + '\\tief', 'C:\\Projects\\alpha\\GEHEIM~1', 'C:\\Projects\\alpha\\GEHEIM~1\\x', 'C:\\PROJEC~1\\alpha', ROOT.beta])
    refused(() => cwd(d), 'ordner', d);
  // Kelvin-Zeichen: klein geschrieben ein k, auf der Platte ein anderer Ordner. Zurück kommt die Schreibweise des Projekts
  const kelvin = { ...S, projects: [{ ...S.projects[0], id: 'c:\\kasse', root: 'C:\\Kasse' }] };
  assert.equal((guard('openShell', [{ projectId: 'c:\\kasse', cwd: 'C:\\\u212aasse\\x', cols: 80, rows: 20 }], { ...some(), ids: ['c:\\kasse'] }, kelvin, extra)[0] as any).cwd, 'C:\\Kasse\\x');
  // Junctions, soweit der Hauptprozess sie auflösen kann
  const real = (to: string) => (p: string): string => (/verweis/.test(p) ? to : p);
  refused(() => cwd('C:\\Projects\\alpha\\verweis', some(), real(ROOT.geheim)), 'ordner'); refused(() => cwd('C:\\Projects\\alpha\\verweis', some(), real(ROOT.unter)), 'ordner'); refused(() => cwd('C:\\Projects\\alpha\\verweis', some(), real('Z:\\weg')), 'ordner');
  assert.equal(cwd('C:\\Projects\\alpha\\verweis', some(), real(ROOT.alpha + '\\ziel')), ROOT.alpha + '\\verweis'); assert.equal(cwd('C:\\Projects\\alpha\\neu', some(), () => { throw new Error('fehlt'); }), ROOT.alpha + '\\neu');
  assert.equal(cwd('C:\\Projects\\alpha\\x', some(), (p) => p.replace('C:\\Projects\\alpha', 'F:\\echt')), ROOT.alpha + '\\x'); // der Projektordner selbst ist ein Verweis
  refused(() => cwd('C:\\Projects\\alpha\\verweis', some(), (p) => p.replace(/^C:\\Projects\\alpha(\\verweis)?/i, (_m, v) => (v ? 'F:\\echt\\GEHEIM-unter' : 'F:\\echt'))), 'ordner');
  assert.equal(cwd('C:\\Windows', all()), 'C:\\Windows');
  assert.equal(plain('\\\\srv\\daten/x\\'), '\\\\srv\\daten\\x'); assert.equal(plain('\\\\srv\\daten \\x'), ''); assert.equal(plain('c:/'), 'c:\\');
});

test('Projekte anlegen und ändern: Ausgeblendetes lässt sich nicht hereinziehen', () => {
  const add = (root: string, rule: ShareRule): unknown => guard('createProject', [{ name: 'n', root }], rule, S, extra);
  refused(() => add('C:\\Neu', some()), 'recht'); assert.deepEqual(add('C:/Neu/', all()), [{ name: 'n', root: 'C:\\Neu' }]);
  for (const d of [ROOT.versteckt, ROOT.versteckt.toLowerCase() + '\\src', 'C:\\', 'C:\\Projects', 'neu', '..\\x', '']) refused(() => add(d, all()), ['ordner', 'form'], d);
  const dirs = (d: string[], rule: ShareRule): any => guard('updateProject', [pid('alpha'), { name: 'x', dirs: d }], rule, S, extra)[1];
  assert.deepEqual(dirs(['d:/extra/alpha'], some()), { name: 'x' }); refused(() => dirs([], some()), 'ordner'); refused(() => dirs(['D:\\Extra\\alpha', ROOT.geheim], some()), 'ordner');
  assert.deepEqual(dirs(['D:\\Extra\\alpha', 'E:/neu'], all()), { name: 'x', dirs: ['D:\\Extra\\alpha', 'E:\\neu'] }); refused(() => dirs([ROOT.versteckt], all()), 'ordner');
  refused(() => guard('moveSession', ['sitzung-alpha', pid('geheim')], some(), S, extra), 'fremd'); assert.doesNotThrow(() => guard('moveSession', ['sitzung-alpha', pid('beta')], some(), S, extra));
  const look = (t: object, d: string, rule = some()): unknown => guard('folders', [t, d], rule, S, extra);
  assert.deepEqual(look({ projectId: pid('alpha'), peerId: 'egal' }, ''), [{ projectId: pid('alpha') }, ROOT.alpha]); refused(() => look({}, ''), 'ordner'); refused(() => look({}, ROOT.alpha), 'ordner'); refused(() => look({ projectId: pid('alpha') }, 'C:\\'), 'ordner'); refused(() => look({ projectId: pid('alpha') }, ROOT.alpha, some('lesen')), 'recht');
  assert.deepEqual(look({}, '', all()), [{}, '']); refused(() => look({}, 'C:\\x\\..\\y', all()), 'ordner');
});

test('Rückgängig nur, was dieselbe Gegenstelle entfernt hat und noch freigegeben ist', () => {
  const removed = new Map<string, string>(), own: Extra = { terms, removed };
  refused(() => guard('undo', ['sitzung-alpha'], some(), S, own), 'fremd'); refused(() => guard('undo', ['sitzung-alpha'], some(), S, { terms }), 'fremd');
  const undoable = methods.filter((m) => route(m).removes);
  assert.deepEqual(undoable.sort(), ['hideAsset', 'hideSession', 'removeContact', 'removeLink', 'removePlan', 'removeSite']);
  for (const m of undoable) { const a = guard(m, argsFor(m, 'alpha').args, some(), S, own), r = removal(m, a, S)!; assert.deepEqual(r, { id: a[0], projectId: pid('alpha') }); removed.set(r.id, r.projectId); assert.deepEqual(guard('undo', [r.id], some(), S, own), [r.id]); }
  refused(() => guard('undo', ['sitzung-alpha'], { ...some(), ids: [pid('beta')] }, S, own), 'fremd');
  assert.equal(removal('history', ['sitzung-alpha'], S), undefined); assert.equal(removal('hideSession', ['gibt-es-nicht'], S), undefined);
});

test('Dateien, Tunnel, Ablage und Terminals', () => {
  const m = idOf('meeting', 'alpha'), get = (k: unknown, id: unknown, rel?: unknown, rule = some('lesen')): unknown => guardFile(k, id, rel, rule, S);
  assert.deepEqual(get('asset', 'asset-alpha', '..\\x'), { kind: 'asset', id: 'asset-alpha' }); assert.deepEqual(get('thumb', 'asset-beta'), { kind: 'thumb', id: 'asset-beta' });
  assert.deepEqual(get('meeting', m, 'VIDEOS\\v1.mp4'), { kind: 'meeting', id: m, rel: 'videos/v1.mp4' }); assert.deepEqual(get('meeting', m, 'screenshots/s1-notiz.png'), { kind: 'meeting', id: m, rel: 'screenshots/s1-notiz.png' });
  for (const r of ['input.jsonl', 'session.json', 'PROTOKOLL.md', 'videos/v1.mp4 ', 'videos/../input.jsonl', '../x', '/a_mic.mp3', 'a_mic.mp3:x', '', undefined, 5, 'C:\\x']) refused(() => get('meeting', m, r, some()), ['fremd', 'form'], String(r));
  for (const [k, id] of [['asset', 'asset-GEHEIM'], ['asset', 'asset-fremder-ordner'], ['thumb', 'asset-VERSTECKT'], ['asset', '__proto__'], ['asset', 5], ['datei', 'asset-alpha'], ['meeting', idOf('meeting', 'geheim')], ['__proto__', 'x']]) refused(() => get(k, id, 'a_mic.mp3'), ['fremd', 'form']);
  assert.equal(guardTunnel('5001', some(), S), 5001);
  for (const p of [5002, 22, 0, -1, '5000/../', '05000', ' 5000', 5000.5, NaN, null, [5000]]) refused(() => guardTunnel(p, some(), S), 'fremd', String(p));
  refused(() => guardTunnel(5000, all('lesen'), S), 'recht');
  const put = (o: object, rule = some()): any => guardUpload({ projectId: pid('alpha'), name: 'a.png', ...o }, rule, S);
  for (const [n, want] of [['Bild für Büro (2).png', 'Bild für Büro (2).png'], ['..\\..\\Start Menu\\x.lnk', 'x.lnk'], ['../../x', 'x'], ['..', 'Datei'], ['CON', '_CON'], ['nul.txt', '_nul.txt'], ['a:b.txt', 'a_b.txt'], ['x.png. . ', 'x.png'], ['Rechnung\u202efdp.exe', 'Rechnungfdp.exe'], ['a\0b', 'a_b']]) assert.equal(put({ name: n }).name, want);
  const long = put({ name: 'ä'.repeat(400) + '.png' }).name; assert.ok(long.length <= 255 && long.endsWith('.png'));
  assert.deepEqual(put({ name: 'videos/v1.mp4', meeting: 'Besprechung 3' }), { projectId: pid('alpha'), name: 'videos/v1.mp4', meeting: 'Besprechung 3' });
  for (const o of [{ meeting: '../Besprechung' }, { meeting: '..' }, { meeting: 'C:\\x' }, { meeting: 'x', name: '../a.mp3' }, { meeting: 'x', name: 'videos//v.mp4' }, { meeting: 'x', name: '/a.mp3' }, { meeting: 'x', name: 'nul' }]) refused(() => put(o), 'form', JSON.stringify(o));
  for (const o of [{ name: '' }, { name: 5 }, { name: 'x'.repeat(1001) }, { size: -1 }, { size: 2 ** 40 }, { size: NaN }, { meeting: '' }, { meeting: null }]) refused(() => put(o), 'form', JSON.stringify(o));
  refused(() => put({}, some('lesen')), 'recht'); refused(() => put({ projectId: pid('geheim') }), 'fremd'); refused(() => put({ projectId: undefined }), 'fremd');
  // Eine verschobene Sitzung zählt dort, wo sie jetzt ist, obwohl ihr Terminal noch das alte Projekt nennt
  assert.equal(guardTerm('pty-verschoben', some('lesen'), S, extra), 'pty-verschoben'); refused(() => guardTerm('pty-weg-GEHEIM', some(), S, extra), 'fremd');
  assert.equal(shareTerm(terms.find((t) => t.id === 'pty-verschoben')!, some(), S)!.projectId, pid('alpha')); assert.equal(shareTerm(terms.find((t) => t.id === 'pty-weg-GEHEIM')!, some(), S), undefined);
});

test('Fehlertexte: Kein Pfad geht hinüber, den die Gegenstelle nicht im Stand sähe, auch nicht mitten im Satz', () => {
  const A = ROOT.alpha, G = ROOT.geheim, cut = (s: string, r = some()): unknown => discreet(s, r, S);
  for (const [said, want] of [
    [`ENOENT: no such file or directory, open '${G}\\a b.txt'`, "ENOENT: no such file or directory, open '…"], [`EPERM, open '${G}\\Anna's Ordner\\x'`, "EPERM, open '…"],
    [`ENOENT: no such file or directory, rename '${A}\\a.txt' -> '${G}\\b.txt'`, "ENOENT: no such file or directory, rename '…"],
    [`EACCES: permission denied, mkdir "/home/anna/geheim"`, 'EACCES: permission denied, mkdir "…'],
    [`File not found: ${G}\\claude.exe`, 'File not found: …'], [`spawn ${G}/mit Leerzeichen/x ENOENT`, 'spawn …'], ['„\\\\srv\\c$\\geheim“ fehlt', '„…'], ['(/root/x', '(…'],
    ['c:/projects/GEHEIM/x', '…'], ['file:///C:/Projects/GEHEIM/x', 'file:///…'], ['file:///home/anna/x', 'file://…'], ['Datei=/home/anna/x', 'Datei=…'], [`eins\n${G}\nzwei`, 'eins\n…\nzwei'], [G, '…'], [`${A}\\..\\GEHEIM\\x`, '…'],
  ]) assert.equal(cut(said), want);
  // Was kein Pfad ist, bleibt: Verhältnisse, Adressen, Befehle
  for (const s of ['3 / 4 Dateien', 'https://beispiel.at/a/b', 'und/oder', 'Grüß/Gott', 'Fehler 5: Zugriff verweigert', 'ERR_X']) assert.equal(cut(s), s);
  assert.deepEqual(discreet({ k: 'main.claudeFailed', p: { e: `spawn '${G}\\x'`, n: 3 } }, some(), S), { k: 'main.claudeFailed', p: { e: "spawn '…", n: 3 } }); assert.deepEqual(discreet({ k: 'remote.errRight' }, some(), S), { k: 'remote.errRight' });
  // Steht ein Pfad für sich, lässt er sich prüfen. Mit „alle Projekte“ ist nur zu, was zu einem gesperrten gehört, und gibt es keines, bleibt jeder Satz ganz
  const at = (dir: string, r: ShareRule): unknown => (discreet({ k: 'main.folderGone', p: { dir } }, r, S) as any).p.dir;
  assert.deepEqual([at(`${A}\\Anna's Ordner`, some()), at(`${A}\\..\\GEHEIM`, some()), at('D:\\sonst', all()), at('claude', some())], [`${A}\\Anna's Ordner`, '…', 'D:\\sonst', 'claude']); assert.equal(at(A, { projects: 'keine', ids: [], level: 'lesen' }), '…');
  const open = { ...S, projects: S.projects.filter((p) => !p.hidden) }; assert.equal(discreet(`open '${A}\\x'`, all(), open), `open '${A}\\x'`); assert.equal(cut(`open '${A}\\x'`, all()), "open '…");
});

test('Verlauf mit Subagents: Assets stehen nur daran, wenn die Gegenstelle sie auch im Stand sieht, und eine Kennung ist nie ein Weg', () => {
  const run = { id: 'a1', title: 'Sucht', type: 'Explore', model: 'claude-opus-5-5', at: 1, until: 2, state: 'fertig', steps: 3 };
  const h = { turns: [{ role: 'claude', text: 'Da', at: 1, agents: [run, { ...run, id: '../x' }, { ...run, state: 'neu' }], assets: ['asset-alpha', 'asset-GEHEIM', 'asset-fremder-ordner', 'gibt-es-nicht'] }], before: 0, now: { at: 5, tools: 2, agents: [run] } };
  for (const [m, args] of [['history', ['sitzung-alpha']], ['agentHistory', ['sitzung-alpha', 'a1']]] as const) {
    const out = release(m, args, h, some('lesen'), S, extra) as any; assert.deepEqual(out.turns[0].assets, ['asset-alpha'], m); assert.deepEqual(out.turns[0].agents.map((x: any) => [x.id, x.state]), [['a1', 'fertig'], ['a1', 'fertig']]); assert.deepEqual(out.now, h.now);
  }
  assert.deepEqual(guard('agentHistory', ['sitzung-alpha', 'a1', null], some('lesen'), S, extra), ['sitzung-alpha', 'a1', undefined]); refused(() => guard('agentHistory', ['sitzung-GEHEIM', 'a1'], some('lesen'), S, extra), 'fremd');
  for (const id of ['', '..', '../a1', '..\\a1', 'a/b', 'C:', 'a1\0', 'a1\n', 'a.b', 'ä', 'a'.repeat(65), 7, null]) refused(() => guard('agentHistory', ['sitzung-alpha', id], some(), S, extra), 'form', String(id));
});

test('Dateien eines Projekts: nur mit „arbeiten“ und nur in seinen Ordnern, gleich wie man den Weg schreibt und ob alle Projekte freigegeben sind', () => {
  const A = ROOT.alpha, p = pid('alpha'), ways: Record<string, (path: unknown, rule?: ShareRule, real?: Extra['real'], id?: string) => unknown> = {
    listFiles: (path, rule = some(), real, id = p) => guard('listFiles', [id, path], rule, S, { terms, real })[1],
    fileText: (path, rule = some(), real, id = p) => guard('fileText', [id, path], rule, S, { terms, real })[1],
    wb: (path, rule = some(), real, id = p) => guardFile('file', id, path, rule, S, real).rel,
  };
  for (const [how, at] of Object.entries(ways)) for (const [rule, foreign] of [[some(), [ROOT.geheim, ROOT.beta, ROOT.unter, ROOT.versteckt]], [all(), [ROOT.geheim, ROOT.beta, ROOT.versteckt]]] as const) { // mit „alle“ gehört das Projekt darunter dazu
    for (const [asked, want] of [[`${A}\\.env`, `${A}\\.env`], [`${A}/src/a b.ts`, `${A}\\src\\a b.ts`], ['c:\\PROJECTS\\Alpha\\src\\x.ts', `${A}\\src\\x.ts`], ['D:\\Extra\\alpha\\x.stl', 'D:\\Extra\\alpha\\x.stl']]) assert.equal(at(asked, rule), want, how);
    for (const d of [`${A}\\..\\GEHEIM\\.env`, `${A}/../GEHEIM/.env`, `${A}\\src\\..\\..\\GEHEIM`, 'C:\\Projects', 'C:\\Projects\\alphabet\\x', 'C:\\Windows\\win.ini', 'D:\\', 'D:\\Extra', 'Z:\\alpha\\x', 'x.md', '..\\x', 'C:x.md', '/etc/passwd', 'file:///C:/Projects/alpha/x', '\\\\srv\\daten\\x', `\\\\?\\${A}\\x`, `\\\\.\\${A}\\x`, `\\\\localhost\\C$\\Projects\\alpha\\x`,
      `${A}\\x.md:geheim`, `${A}\\GEHEIM~1\\x`, `${A}\\src.\\x`, `${A}\\src \\x`, `${A}\\x\0.md`, `${A}\\*`, ...foreign.map((f) => `${f}\\plan.md`)]) refused(() => at(d, rule), ['ordner', 'form'], `${how} ${d}`);
    for (const id of ['gibt-es-nicht', '__proto__', ...(rule.projects === 'alle' ? [] : [pid('geheim'), pid('unter')])]) refused(() => at(`${ROOT.geheim}\\x`, rule, undefined, id), 'fremd', `${how} ${id}`);
    refused(() => at(`${ROOT.versteckt}\\x`, rule, undefined, pid('versteckt')), 'fremd', how);
    refused(() => at(`${A}\\.env`, { ...rule, level: 'lesen' }), 'recht', how); refused(() => at(`${A}\\.env`, { ...rule, projects: 'keine' }), 'recht', how);
    // Eine Verknüpfung zählt, wohin sie führt, auch wenn sie erst auf dem Weg liegt oder ihr Ziel fehlt
    for (const to of [ROOT.geheim, ROOT.beta, ...(rule.projects === 'alle' ? [] : [ROOT.unter]), 'C:\\Users\\GEHEIM\\.ssh', 'Z:\\weg']) refused(() => at(`${A}\\verweis\\x.md`, rule, (x) => x.replace(`${A}\\verweis`, to)), 'ordner', `${how} nach ${to}`);
    assert.equal(at(`${A}\\verweis\\x.md`, rule, (x) => x.replace(`${A}\\verweis`, `${A}\\src`)), `${A}\\verweis\\x.md`, 'im Projekt bleibt sie offen');
    refused(() => at(`${A}\\verweis\\neu.md`, rule, (x) => { if (/neu/.test(x)) throw new Error('fehlt'); return x.replace(`${A}\\verweis`, ROOT.geheim); }), 'ordner', how);
  }
  assert.equal(ways.listFiles(''), A); refused(() => ways.fileText(''), 'ordner'); refused(() => ways.wb(''), 'ordner'); for (const x of [undefined, 7, 'x'.repeat(2000)]) refused(() => ways.wb(x), 'form');

  const E = (name: string, o: object = {}) => ({ name, folder: false, size: 5, at: 9, ...o }), list = { dir: A, entries: [E('GEHEIM-unter', { folder: true, size: 0 }), E('src', { folder: true, size: 0 }), E('drin', { folder: true, link: true }), E('raus', { folder: true, link: true }), E('.env')], rest: 2, geheim: 1 };
  const real = (x: string): string => x.replace(`${A}\\raus`, ROOT.geheim).replace(`${A}\\drin`, `${A}\\src`), out = (rule: ShareRule, l: object = list, ask = real): unknown => release('listFiles', [p, A], l, rule, S, { terms, real: ask });
  assert.deepEqual(out(some()), { dir: A, entries: [E('src', { folder: true, size: 0 }), E('drin', { folder: true, link: true }), { name: 'raus', folder: false, size: 0, at: 0, link: true }, E('.env')], rest: 2 });
  assert.deepEqual((out(all()) as any).entries.map((e: any) => e.name), ['GEHEIM-unter', 'src', 'drin', 'raus', '.env']);
  // Wird der Ordner zwischen Frage und Antwort zur Verknüpfung nach draußen, bleibt die Liste hier
  assert.deepEqual(out(some(), { ...list, dir: `${A}\\src` }, (x) => x.replace(`${A}\\src`, ROOT.geheim)), { dir: '', entries: [], rest: 0 }); refused(() => out(some('lesen')), 'recht');
});

test('Antworten: Fremdes fällt heraus, bevor sie den PC verlassen', () => {
  const out = release('terms', [], terms.map((t) => ({ ...t, cwd: 'PRIVAT' })), some('lesen'), S, extra) as TermInfo[];
  assert.deepEqual(out.map((t) => t.id).sort(), ['pty-claude-alpha', 'pty-claude-beta', 'pty-shell-alpha', 'pty-shell-beta', 'pty-verschoben']); assert.ok(!traces(out.filter((t) => t.id !== 'pty-verschoben'), /geheim|privat/i).length);
  assert.deepEqual(release('search', ['x'], S.sessions.map((s) => ({ sessionId: s.id, text: s.title, at: 1 })), some('lesen'), S, extra), ['alpha', 'beta'].map((n) => ({ sessionId: `sitzung-${n}`, text: `Titel ${n}`, at: 1 })).concat({ sessionId: 'sitzung-verschoben', text: 'Hierher verschoben', at: 1 }));
  assert.deepEqual(release('cwds', [pid('alpha')], [ROOT.alpha, ROOT.geheim, ROOT.unter, 'D:\\Extra\\alpha\\x'], some(), S, extra), [ROOT.alpha, 'D:\\Extra\\alpha\\x']);
  assert.deepEqual(release('folders', [{ projectId: pid('alpha') }, ROOT.alpha], { dir: ROOT.alpha, parent: 'C:\\Projects', dirs: ['GEHEIM-unter', 'src', ROOT.unter, ROOT.alpha + '\\test'] }, some(), S, extra), { dir: ROOT.alpha, parent: '', dirs: ['src', ROOT.alpha + '\\test'] });
  assert.deepEqual(release('folders', [{}, 'C:\\'], { dir: 'C:\\', parent: '', dirs: ['Projects'] }, all(), S, extra), { dir: 'C:\\', parent: '', dirs: ['Projects'] });
  assert.deepEqual(release('openShell', [{ projectId: pid('alpha') }], { ok: true, ptyId: 'neu', pid: 5 }, some(), S, extra), { ok: true, ptyId: 'neu' });
  // Eine Absage geht hinüber, aber den Ordner nennt sie nur, wenn ihn auch der Stand nennte
  const gone = (dir: string, r: ShareRule) => release('openShell', [{ projectId: pid('alpha') }], { ok: false, error: { k: 'main.folderGone', p: { dir } } }, r, S, extra) as any;
  assert.deepEqual(gone(`${ROOT.alpha}\\weg`, some()), { ok: false, error: { k: 'main.folderGone', p: { dir: `${ROOT.alpha}\\weg` } } });
  for (const [dir, r] of [['C:\\x', some()], [ROOT.geheim, some()], [ROOT.versteckt, all()], [`${ROOT.unter}\\tief`, some()], ['\\\\srv\\geheim\\x', some()], ['/home/anna/geheim', some()]] as const) assert.deepEqual(gone(dir, r), { ok: false, error: { k: 'main.folderGone', p: { dir: '…' } } }, dir);
  assert.equal(release('write', ['pty-shell-alpha', 'x'], { geheim: 1 }, some(), S, extra), undefined);
  // Eine Meldung, die beim Übersetzen auf Object.prototype zeigte, kommt nicht durch
  for (const k of ['main.constructor', 'constructor.name', '__proto__.x', 'main', 'a.b.c']) assert.equal(fit({ t: 'msg' }, { k }, { strict: false, id: (_o, x) => x }), undefined, k);
});
