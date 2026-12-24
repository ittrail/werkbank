/** Dieselbe Grenze wie in freigabe.test.ts, auf einem PC mit Linux oder macOS: Was eine feindliche Gegenstelle mit Pfaden versuchen kann, die es unter Windows nicht gibt. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { isRel, Refused, safeName, type Reason } from '../src/remote/routes';
import { guard, guardFile, guardUpload, plain, release, scope, type Extra } from '../src/remote/share';
import { blank } from '../src/remote/sync';
import { isRunnable, pin } from '../src/remote/files';
import type { Asset, Meeting, Project, Session, ShareRule, State } from '../src/shared/types';

const project = (root: string, o: Partial<Project> = {}): Project => ({ id: root, name: path.posix.basename(root), root, dirs: [], hue: 1, mark: 'XX', pinned: false, hidden: false, lastActivity: 1, ...o });
const asset = (id: string, projectId: string, file: string, o: Partial<Asset> = {}): Asset => ({ id, projectId, name: 'x.md', path: file, kind: 'markdown', by: 'claude', at: 1, size: 5, ...o });
const session = (id: string, projectId: string, cwd: string): Session => ({ id, projectId, cwd, title: id, icon: '', lastPrompt: '', lastActivity: 1, createdAt: 1, keep: false });
const world = (projects: Project[], o: Partial<State> = {}, home = '/home/mensch'): State => ({ ...blank(), projects, ...o, settings: { ...blank().settings, dataDir: `${home}/Werkbank`, roots: ['/srv'] } });
const some = (ids: string[], level: ShareRule['level'] = 'arbeiten'): ShareRule => ({ projects: 'auswahl', ids, level }), all: ShareRule = { projects: 'alle', ids: [], level: 'arbeiten' };
function refused(f: () => unknown, why: Reason | Reason[], note = ''): void {
  let r: unknown;
  try { r = f(); } catch (e) { assert.ok(e instanceof Refused, `${note}: ${e}`); assert.ok([why].flat().includes(e.reason), `${note}: ${e.reason} statt ${why}`); return; }
  assert.fail(`durchgelassen: ${note} ${JSON.stringify(r)}`);
}

const A = '/srv/alpha', B = '/srv/alpha/geheim-unter', G = '/srv/geheim', V = '/srv/versteckt', E = '/data/extra';
const S = world([project(A, { dirs: [E] }), project(B), project(G), project(V, { hidden: true })]);
const cwd = (dir: string, o: { rule?: ShareRule; st?: State; real?: Extra['real'] } = {}): string => (guard('newSession', [{ projectId: A, cwd: dir, cols: 80, rows: 20 }], o.rule ?? some([A]), o.st ?? S, { terms: [], real: o.real })[0] as { cwd: string }).cwd;

/* ---------------------------------------------------------------- Nur am Text */

test('Ordner: innerhalb des Projekts, in jeder harmlosen Schreibweise', () => {
  for (const [d, want] of [[A, A], [A + '/', A], ['//srv//alpha//src/', A + '/src'], [A + '/Bü ro', A + '/Bü ro'], [E + '/x', E + '/x'], [A + '/GEHEIM~1', A + '/GEHEIM~1'], [A + '/x.', A + '/x.'], [A + '/a:b', A + '/a:b']]) assert.equal(cwd(d), want, d);
  // Backslash ist hier ein gewöhnliches Zeichen: Das ist ein einziger Ordner mit einem seltsamen Namen
  assert.equal(cwd(A + '/..\\geheim'), A + '/..\\geheim'); assert.equal(cwd(A + '/a\\b'), A + '/a\\b');
});

test('Ordner: nichts führt aus dem Projekt hinaus', () => {
  for (const d of ['', '.', '..', 'src', '~', '~/x', '/', '/srv', '/srv/alphabet', '/srv/alpha2/x', '/srv/Alpha', '/SRV/alpha', A + '/..', A + '/../geheim', A + '/../alpha/../geheim', A + '/./src', A + '/.', A + '/src/../../geheim', G, B, B + '/tief', V, A + '/x\0', A + '\0/../geheim', A + '/x\ny', A + '/x\x1b[201~',
    '\\srv\\alpha', '/srv\\alpha', 'C:\\srv\\alpha', '\\\\srv\\alpha\\x', 'file:///srv/alpha', '$HOME', '/proc/self/root/srv/alpha', '/proc/self/cwd', '/proc/1/root/srv/alpha', '/dev/fd/3', '/dev/stdin', '/sys/x', '/System/Volumes/Data/srv/alpha', '/.vol/16777234/2', '/.nofollow/srv/alpha', '/.resolve/1/srv/alpha', A + '/x/..namedfork/rsrc', A + '/\ud800'])
    refused(() => cwd(d), 'ordner', JSON.stringify(d));
});

test('Schreibweise des anderen Systems wird nie als Ordner angenommen', () => {
  // Auf einem Linux-PC wäre „C:\x“ ein Name im gerade offenen Ordner, auf einem Windows-PC führte „/Projects/x“ auf das aktuelle Laufwerk, an jedem Vergleich vorbei
  const win: State = { ...blank(), projects: [project('C:\\Projects\\alpha', { id: 'c:\\projects\\alpha' }), project('C:\\Projects\\VERSTECKT', { id: 'c:\\projects\\versteckt', hidden: true })], settings: { ...blank().settings, dataDir: 'C:\\Users\\x\\Werkbank' } };
  const add = (st: State, root: string): unknown => guard('createProject', [{ name: 'n', root }], all, st, { terms: [] }), look = (st: State, d: string): unknown => guard('folders', [{}, d], all, st, { terms: [] })[1];
  for (const d of ['/Projects/VERSTECKT', '/neu', '//server/freigabe']) { refused(() => add(win, d), 'ordner', d); refused(() => look(win, d), 'ordner', d); }
  for (const d of ['C:\\neu', '\\\\server\\freigabe', 'C:/neu']) { refused(() => add(S, d), 'ordner', d); refused(() => look(S, d), 'ordner', d); }
  assert.deepEqual(add(S, '/srv/neu/'), [{ name: 'n', root: '/srv/neu' }]); assert.equal(look(S, '/srv/'), '/srv'); assert.equal(look(S, '/'), '/'); assert.equal(look(S, ''), '');
  assert.equal(plain('/a//b/'), '/a/b'); assert.equal(plain('/'), '/'); assert.equal(plain('/a', 'win'), ''); assert.equal(plain('C:\\a', 'posix'), '');
});

test('Projekte anlegen: Ausgeblendetes lässt sich nicht hereinziehen, auch nicht in anderer Schreibung oder über eine Verknüpfung', () => {
  const add = (root: string, real?: Extra['real']): unknown => guard('createProject', [{ name: 'n', root }], all, S, { terms: [], real });
  for (const d of [V, V + '/src', '/srv', '/', '/srv/Versteckt', '/SRV/VERSTECKT/src', '/proc/self/root' + V, '/System/Volumes/Data' + V, '/srv/x/../versteckt']) refused(() => add(d), 'ordner', d);
  const link = (p: string): string => p.replace(/^\/tmp\/link/, V);
  refused(() => add('/tmp/link', link), 'ordner'); refused(() => add('/tmp/link/tief', link), 'ordner'); refused(() => add('/tmp/hoch', (p) => (p === '/tmp/hoch' ? '/srv' : p)), 'ordner');
  // Der neue Ordner geht so weiter, wie er geprüft wurde
  assert.deepEqual(add('/tmp/gut', (p) => p.replace(/^\/tmp/, '/private/tmp')), [{ name: 'n', root: '/private/tmp/gut' }]);
  refused(() => guard('updateProject', [A, { dirs: [E, '/tmp/link'] }], all, S, { terms: [], real: link }), 'ordner');
  const umlaut = world([project('/srv/Bu\u0308ro', { hidden: true })]);
  refused(() => guard('createProject', [{ name: 'n', root: '/srv/B\u00fcro/x' }], all, umlaut, { terms: [] }), 'ordner');
});

test('Groß und klein: Zwei Projekte, die sich nur darin unterscheiden, bleiben getrennt', () => {
  const st = world([project('/srv/Alpha'), project('/srv/alpha')], { sessions: [session('a', '/srv/Alpha', '/srv/Alpha/x'), session('b', '/srv/Alpha', '/srv/alpha/x')] }), rule = some(['/srv/Alpha']);
  const go = (d: string): unknown => guard('newSession', [{ projectId: '/srv/Alpha', cwd: d, cols: 80, rows: 20 }], rule, st, { terms: [] });
  assert.doesNotThrow(() => go('/srv/Alpha/x')); refused(() => go('/srv/alpha/x'), 'ordner'); refused(() => go('/srv/ALPHA/x'), 'ordner');
  assert.deepEqual(scope(st, rule).sessions.map((s) => s.cwd), ['/srv/Alpha/x', '/srv/Alpha'], 'der Ordner einer hierher verschobenen Sitzung verriete das andere Projekt');
});

test('Stand: Dateien anderer Projekte fallen heraus, wie auch immer ihr Pfad geschrieben ist', () => {
  const seen = (file: string, rule = some([A], 'lesen')): number => scope({ ...S, assets: [asset('a', A, file)] }, rule).assets.length;
  for (const f of [A + '/x.md', A + '//sub/../x.md', '/home/mensch/Downloads/x.md', A + '/a~1/x.md', A + '/..\\geheim\\x.md', '']) assert.equal(seen(f), 1, f);
  for (const f of [G + '/x.md', A + '/../geheim/x.md', '/srv//geheim/x.md', '/srv/./geheim/x.md', '/srv/GEHEIM/x.md', B + '/x.md', '/proc/self/root/srv/geheim/x.md', '/dev/fd/5', '/System/Volumes/Data/srv/geheim/x.md', 'x.md', '../geheim/x.md', 'C:\\srv\\geheim\\x.md']) assert.equal(seen(f), 0, f);
  // Auf einem Windows-PC meinte „/Projects/geheim“ das Projekt auf dem aktuellen Laufwerk
  const win: State = { ...blank(), projects: [project('C:\\Projects\\alpha', { id: 'a' }), project('C:\\Projects\\geheim', { id: 'g' })], assets: [asset('x', 'a', '/Projects/geheim/x.md'), asset('y', 'a', '\\\\?\\C:\\Projects\\geheim\\x.md'), asset('z', 'a', 'C:\\Projects\\alpha\\x.md')] };
  assert.deepEqual(scope(win, some(['a'])).assets.map((a) => a.id), ['z']);
});

test('Ordnerliste und Arbeitsordner: Antworten zeigen nichts außerhalb der Freigabe', () => {
  const out = (f: object): unknown => release('folders', [{ projectId: A }, A], f, some([A]), S, { terms: [] });
  assert.deepEqual(out({ dir: A, parent: '/srv', dirs: ['geheim-unter', 'src', B, A + '/test', 'a\\b'] }), { dir: A, parent: '', dirs: ['src', A + '/test', 'a\\b'] });
  assert.deepEqual(out({ dir: A + '/src', parent: A, dirs: [] }), { dir: A + '/src', parent: A, dirs: [] });
  // Zwischen Frage und Antwort kann aus dem Ordner eine Verknüpfung geworden sein: Dann nennt die Antwort einen anderen
  assert.deepEqual(out({ dir: G, parent: '/srv', dirs: ['tief'] }), { dir: '', parent: '', dirs: [] });
  assert.deepEqual(release('cwds', [A], [A, G, B, E + '/x', '/srv/ALPHA', A + '/../geheim'], some([A]), S, { terms: [] }), [A, E + '/x']);
  assert.deepEqual(release('folders', [{}, '/'], { dir: '/', parent: '', dirs: ['/srv'] }, all, S, { terms: [] }), { dir: '/', parent: '', dirs: ['/srv'] });
});

test('Dateinamen gelten auf allen drei Systemen, egal auf welchem dieser Dienst läuft', () => {
  for (const [n, want] of [['a\\b.png', 'b.png'], ['..\\..\\x', 'x'], ['../../x', 'x'], ['CON', '_CON'], ['con.txt', '_con.txt'], ['CONIN$', '_CONIN$'], ['LPT1.md', '_LPT1.md'], ['a:b.txt', 'a_b.txt'], ['x.', 'x'], ['x ', 'x'], ['a\nb', 'a_b'], ['a\x9b31m.png', 'a_31m.png'], ['a\x7fb', 'a_b'], ['.bashrc', '.bashrc'], ['-rf', '-rf'], ['..', 'Datei'], ['.', 'Datei'], ['', 'Datei']]) assert.equal(safeName(n), want, JSON.stringify(n));
  // Linux zählt 255 Bytes, Windows 255 Zeichen
  for (const c of ['a', 'ä', '日', '😀']) { const n = safeName(c.repeat(300) + '.tar.png'); assert.ok(Buffer.byteLength(n) <= 255 && n.endsWith('.png') && !/\p{Cs}|\ufffd/u.test(n), n); }
  assert.equal(safeName('日'.repeat(85)), '日'.repeat(85), 'was überall gilt, bleibt');
  for (const r of ['videos/v1.mp4', 'a b/c.png']) assert.ok(isRel(r), r);
  for (const r of ['../x', 'a/../b', 'a\\..\\b', '/etc/passwd', 'a//b', './a', 'a/.', 'C:\\x', 'nul', 'a/con.txt', 'a\0', '']) assert.ok(!isRel(r), r);
  assert.equal(guardUpload({ projectId: A, name: '../../.ssh/authorized_keys' }, some([A]), S).name, 'authorized_keys');
  refused(() => guardUpload({ projectId: A, name: 'a.mp3', meeting: '..' }, some([A]), S), 'form'); refused(() => guardUpload({ projectId: A, name: 'a\\..\\..\\b.mp3', meeting: 'x' }, some([A]), S), 'form');
  for (const n of ['x.command', 'x.desktop', 'x.AppImage', 'x.dmg', 'x.pkg', 'x.deb', 'x.rpm', 'x.run', 'x.terminal', 'x.webloc', 'x.fileloc', 'x.mobileconfig', 'x.scpt', 'x.workflow', 'x.zsh', 'x.command ']) assert.ok(isRunnable(n), n);
});

/* ---------------------------------------------------------------- An echten Dateien */

const posix = process.platform !== 'win32', disk = (name: string, f: () => unknown): unknown => test(name, { skip: !posix && 'nur Linux und macOS' }, async () => { await f(); });
const D = posix ? fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-freigabe-'))) : '';
after(() => { if (D) fs.rmSync(D, { recursive: true, force: true }); });
/** alpha ist frei. geheim, das Projekt im Projekt und alles daneben nicht. */
const a = `${D}/alpha`, g = `${D}/geheim`, u = `${D}/alpha/unter`, privat = `${D}/privat`;
const real: Extra['real'] = (p) => fs.realpathSync.native(p);
if (posix) {
  for (const d of [`${a}/src`, `${g}/tief`, u, `${privat}/ssh`, `${D}/Bu\u0308ro`]) fs.mkdirSync(d, { recursive: true });
  for (const f of [`${a}/gut.md`, `${a}/src/gut.md`, `${g}/plan.md`, `${u}/plan.md`, `${privat}/ssh/id_ed25519`]) fs.writeFileSync(f, f);
  for (const [to, at] of [['../geheim', `${a}/verweis`], [`${g}/plan.md`, `${a}/plan.md`], ['../privat/ssh/id_ed25519', `${a}/schluessel.md`], ['src/gut.md', `${a}/innen.md`], ['src', `${a}/quelle`], ['unter/plan.md', `${a}/unterplan.md`], ['..', `${a}/hoch`], ['kreis', `${a}/kreis`], ['../privat', `${a}/aussen`], [a, `${D}/eingang`]]) fs.symlinkSync(to, at);
  fs.linkSync(`${g}/plan.md`, `${a}/hart.md`);
}
const st = (o: Partial<State> = {}, ps: Project[] = [project(a), project(g), project(u)]): State => ({ ...blank(), projects: ps, ...o, settings: { ...blank().settings, dataDir: `${D}/Werkbank`, roots: [] } });
const files = ['gut.md', 'innen.md', 'quelle/gut.md', 'plan.md', 'schluessel.md', 'unterplan.md', 'verweis/plan.md', 'hoch/geheim/plan.md', 'aussen/ssh/id_ed25519', 'kreis', 'hart.md', 'fehlt.md'];
const F = st({ assets: files.map((n) => asset(n, a, `${a}/${n}`)) });

disk('Verknüpfungen: Eine Datei des Projekts zeigt nur, was auch im Projekt liegt', () => {
  const open = (id: string, rule: ShareRule): unknown => { guard('assetText', [id], rule, F, { terms: [], real }); return guardFile('thumb', id, undefined, rule, F, real) && guardFile('asset', id, undefined, rule, F, real); };
  const lone = st({ assets: F.assets }, [project(a)]);
  for (const rule of [some([a], 'lesen'), { ...all, level: 'lesen' } as ShareRule]) {
    for (const id of ['gut.md', 'innen.md', 'quelle/gut.md', 'fehlt.md', 'hart.md']) assert.doesNotThrow(() => open(id, rule), id);
    // Wer ein fremdes Repo klont, bekommt dessen Verknüpfungen mit: docs/plan.md kann auf den eigenen Schlüssel zeigen
    for (const id of ['schluessel.md', 'aussen/ssh/id_ed25519']) refused(() => open(id, rule), 'fremd', id);
    refused(() => guardFile('asset', 'schluessel.md', undefined, rule, lone, real), 'fremd', 'auch wenn es sonst kein Projekt gibt');
  }
  for (const id of ['plan.md', 'unterplan.md', 'verweis/plan.md', 'hoch/geheim/plan.md', 'schluessel.md']) refused(() => open(id, some([a], 'lesen')), 'fremd', id);
});

disk('Verknüpfungen: außerhalb des Projekts zählt die Datei selbst, nicht der Weg dorthin', () => {
  fs.mkdirSync(`${D}/Downloads`); fs.writeFileSync(`${D}/Downloads/y.md`, 'y'); fs.symlinkSync(`${privat}/ssh/id_ed25519`, `${D}/Downloads/z.md`); fs.symlinkSync(`${D}/Downloads`, `${D}/laden`);
  const s = st({ assets: [asset('y', a, `${D}/Downloads/y.md`), asset('ueber', a, `${D}/laden/y.md`), asset('z', a, `${D}/Downloads/z.md`)] }), open = (id: string): unknown => guardFile('asset', id, undefined, some([a]), s, real);
  assert.doesNotThrow(() => open('y')); assert.doesNotThrow(() => open('ueber')); refused(() => open('z'), 'fremd');
});

disk('Ordner: Verknüpfungen, Kreise und Wege über /proc führen nicht hinaus', () => {
  const go = (d: string, projects = F): string => (guard('openShell', [{ projectId: a, cwd: d, cols: 80, rows: 20 }], some([a]), projects, { terms: [], real })[0] as { cwd: string }).cwd;
  assert.equal(go(`${a}/quelle`), `${a}/quelle`); assert.equal(go(`${a}/neu`), `${a}/neu`);
  for (const d of ['verweis', 'verweis/tief', 'hoch', 'hoch/geheim', 'aussen', 'verweis/gibt-es-noch-nicht', 'aussen/neu/tief', 'unter']) refused(() => go(`${a}/${d}`), 'ordner', d);
  for (const d of ['verweis', 'hoch']) refused(() => guard('folders', [{ projectId: a }, `${a}/${d}`], some([a]), F, { terms: [], real }), 'ordner', d);
  for (const d of [`/proc/self/root${a}`, `/proc/${process.pid}/cwd`, `/System/Volumes/Data${a}`, `/.vol/${fs.statSync(a).dev}/${fs.statSync(a).ino}`]) refused(() => go(d), 'ordner', d);
  // Der Projektordner selbst darf eine Verknüpfung sein; Projekte darunter bleiben trotzdem zu
  const linked = st({}, [project(`${D}/eingang`), project(u), project(g)]), at = (d: string): unknown => guard('openShell', [{ projectId: `${D}/eingang`, cwd: d, cols: 80, rows: 20 }], some([`${D}/eingang`]), linked, { terms: [], real });
  assert.doesNotThrow(() => at(`${D}/eingang/src`)); refused(() => at(`${D}/eingang/unter`), 'ordner'); refused(() => at(`${D}/eingang/verweis`), 'ordner');
});

disk('Anlegen über eine Verknüpfung oder in anderer Schreibung holt kein ausgeblendetes Projekt zurück', () => {
  const hidden = st({}, [project(g, { hidden: true }), project(`${D}/Bu\u0308ro`, { hidden: true })]), add = (root: string): unknown => guard('createProject', [{ name: 'n', root }], all, hidden, { terms: [], real });
  for (const d of [`${a}/verweis`, `${a}/verweis/tief`, `${a}/hoch`, g.toUpperCase(), `${D}/GEHEIM`, `${D}/B\u00fcro`, `${a}/hoch/geheim/neu`]) refused(() => add(d), 'ordner', d);
  assert.deepEqual(add(`${D}/eingang`), [{ name: 'n', root: a }]);
});

disk('Aufnahmen: Eine Verknüpfung im Ordner der Aufnahme zeigt nicht auf fremde Dateien', () => {
  const dir = `${a}/Besprechung`; fs.mkdirSync(`${dir}/videos`, { recursive: true }); fs.writeFileSync(`${dir}/a_mic.mp3`, 'ton'); fs.symlinkSync(`${privat}/ssh/id_ed25519`, `${dir}/videos/v1.mp4`); fs.symlinkSync(`${g}/plan.md`, `${dir}/x_transkript.md`);
  const m: Meeting = { id: 'm', projectId: a, name: 'Besprechung', dir, at: 1, durationS: 1, audio: [{ kind: 'mic', file: 'a_mic.mp3', offsetS: 0 }], videos: [{ id: 'v', file: 'videos/v1.mp4', startS: 0, stopS: 1, width: 1, height: 1 }], shots: [], attention: [], transcript: 'x_transkript.md', linked: false }, s = st({ meetings: [m] });
  const get = (rel: string): unknown => guardFile('meeting', 'm', rel, some([a], 'lesen'), s, real);
  assert.doesNotThrow(() => get('a_mic.mp3')); refused(() => get('videos/v1.mp4'), 'fremd'); refused(() => get('x_transkript.md'), 'fremd');
  refused(() => guard('meetingText', ['m'], some([a], 'lesen'), s, { terms: [], real }), 'fremd');
});

disk('Ablage und Aufnahmen: Ein verschobener Datenordner ändert nichts, und eine Verknüpfung darin führt trotzdem nicht hinaus', () => {
  const real0 = `${D}/platte/Werkbank/Projekte/alpha`, files = `${D}/Werkbank/Projekte/alpha/Assets`, meets = `${D}/Werkbank/Projekte/alpha/Meetings`;
  for (const d of ['Assets', 'Meetings/Runde']) fs.mkdirSync(`${real0}/${d}`, { recursive: true });
  fs.symlinkSync(`${D}/platte/Werkbank`, `${D}/Werkbank`);
  fs.writeFileSync(`${files}/gut.md`, 'gut'); fs.writeFileSync(`${meets}/Runde/a_mic.mp3`, 'ton'); fs.symlinkSync(`${g}/tief`, `${meets}/Fremd`); fs.writeFileSync(`${g}/tief/a_mic.mp3`, 'fremd');
  for (const [to, at] of [['gut.md', 'innen.md'], [`${privat}/ssh/id_ed25519`, 'schluessel.md'], [`${g}/plan.md`, 'plan.md'], ['../../../../../privat/ssh/id_ed25519', 'hoch.md'], ['../Meetings/Runde/a_mic.mp3', 'ton.md']]) fs.symlinkSync(to, `${files}/${at}`);
  const du = ['gut.md', 'innen.md', 'schluessel.md', 'plan.md', 'hoch.md', 'ton.md'].map((n) => asset(n, a, `${files}/${n}`, { by: 'du' }));
  const meeting = (id: string): Meeting => ({ id, projectId: a, name: id, dir: `${meets}/${id}`, at: 1, durationS: 1, audio: [{ kind: 'mic', file: 'a_mic.mp3', offsetS: 0 }], videos: [], shots: [], attention: [], transcript: '', linked: false });
  // Zuletzt liegt das Ziel des Datenordners selbst im Ordner eines Projekts, das nicht freigegeben ist
  for (const ps of [[project(a)], [project(a), project(g), project(u)], [project(a), project(g), project(`${D}/platte`)]]) {
    const s = st({ assets: du, meetings: [meeting('Runde'), meeting('Fremd')] }, ps), open = (id: string): unknown => guardFile('asset', id, undefined, some([a], 'lesen'), s, real), hear = (id: string): unknown => guardFile('meeting', id, 'a_mic.mp3', some([a], 'lesen'), s, real);
    for (const id of ['gut.md', 'innen.md']) assert.doesNotThrow(() => open(id), id);
    for (const id of ['schluessel.md', 'plan.md', 'hoch.md', 'ton.md']) refused(() => open(id), 'fremd', id);
    assert.doesNotThrow(() => hear('Runde')); if (ps.length > 1) refused(() => hear('Fremd'), 'fremd');
  }
});

disk('Wettlauf: Geöffnet wird, was geprüft wurde, auch wenn dazwischen jemand die Datei gegen eine Verknüpfung tauscht', async () => {
  const f = `${a}/tausch.md`, check = (at: string): void => { if (!at.startsWith(a + '/')) throw new Refused('fremd'); };
  fs.writeFileSync(f, 'gut');
  const ok = await pin(f, check); assert.equal(ok.size, 3); assert.equal(await ok.handle.readFile('utf8'), 'gut'); await ok.handle.close();
  let good = 0, no = 0, on = true;
  const pause = (): Promise<unknown> => new Promise((r) => setTimeout(r, Math.random() * 6)); // mal mitten hinein, mal dazwischen
  const swap = (async () => { while (on) { fs.rmSync(f, { force: true }); fs.symlinkSync(`${privat}/ssh/id_ed25519`, f); await pause(); fs.rmSync(f, { force: true }); fs.writeFileSync(f, 'gut'); await pause(); } })();
  for (let i = 0; i < 2000; i++) { await new Promise((r) => setImmediate(r)); try { const x = await pin(f, check); const text = await x.handle.readFile('utf8'); await x.handle.close(); assert.ok(['gut', ''].includes(text), text); good++; } catch (e) { if (e instanceof assert.AssertionError) throw e; no++; } }
  on = false; await swap;
  assert.ok(good && no, `${good} geöffnet, ${no} abgelehnt`);
  await assert.rejects(pin(`${a}/src`, check)); // ein Ordner
  const { execFileSync } = await import('node:child_process'); execFileSync('mkfifo', [`${a}/rohr`]);
  await assert.rejects(pin(`${a}/rohr`, check)); // bliebe sonst hängen, bis jemand hineinschreibt
});
