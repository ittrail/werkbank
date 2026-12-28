/**
 * Zweite Durchsicht der Freigabe: jeder Aufruf mal Recht mal Projekt auf beiden Pfadwelten, und die Stellen, an denen Prüfen und Benutzen auseinanderlaufen könnten.
 * Die Grundfälle stehen in freigabe.test.ts und freigabe-posix.test.ts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http2, { type ClientHttp2Stream } from 'node:http2';
import { createRequire } from 'node:module';
import net, { type AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { after, test } from 'node:test';
import { build } from 'esbuild';
import { openFile, readText, receiveInto, receiveMeeting } from '../src/kern/files';
import { readMeeting } from '../src/kern/meetings';
import { Store } from '../src/kern/store';
import { Host } from '../src/remote/host';
import { createIdentity } from '../src/remote/identity';
import { Refused, ROUTES, route, type Kind, type Reason, type Shape } from '../src/remote/routes';
import { guard, guardFile, guardTerm, guardTunnel, guardUpload, release, scope, type Extra } from '../src/remote/share';
import { blank } from '../src/remote/sync';
import { secureClient, secureServer } from '../src/remote/tunnel';
import type { HostApi, HostFile } from '../src/remote/types';
import type { TermInfo } from '../src/shared/api';
import { norm } from '../src/shared/projects';
import type { Asset, Meeting, Project, Session, ShareRule, State } from '../src/shared/types';
import { line } from './leitung';

const cleanup: (() => unknown)[] = [];
after(async () => { for (const f of cleanup.reverse()) await f(); });

const project = (root: string, o: Partial<Project> = {}): Project => ({ id: norm(root), name: root.split(/[\\/]/).pop()!, root, dirs: [], hue: 1, mark: 'XX', pinned: false, hidden: false, lastActivity: 1, ...o });
const asset = (id: string, root: string, file: string, o: Partial<Asset> = {}): Asset => ({ id, projectId: norm(root), name: 'x.md', path: file, kind: 'markdown', by: 'claude', at: 1, size: 5, ...o });
const session = (id: string, root: string, cwd = root): Session => ({ id, projectId: norm(root), cwd, title: id, icon: '', lastPrompt: '', lastActivity: 1, createdAt: 1, keep: false });
const meeting = (id: string, root: string, dir: string, o: Partial<Meeting> = {}): Meeting => ({ id, projectId: norm(root), name: 'Besprechung', dir, at: 1, durationS: 1, audio: [{ kind: 'mic', file: 'a_mic.mp3', offsetS: 0 }], videos: [], shots: [], attention: [], transcript: '', linked: false, ...o });
const world = (projects: Project[], o: Partial<State> = {}): State => { const posix = projects[0].root.startsWith('/'); return { ...blank(), projects, ...o, settings: { ...blank().settings, dataDir: posix ? '/home/mensch/Werkbank' : 'C:\\Users\\mensch\\Werkbank', roots: [] } }; };
const some = (roots: string[], level: ShareRule['level'] = 'arbeiten'): ShareRule => ({ projects: 'auswahl', ids: roots.map(norm), level }), all = (level: ShareRule['level'] = 'arbeiten'): ShareRule => ({ projects: 'alle', ids: [], level });
function refused(f: () => unknown, why?: Reason | Reason[], note = ''): void {
  let r: unknown;
  try { r = f(); } catch (e) { assert.ok(e instanceof Refused, `${note}: ${e}`); if (why) assert.ok([why].flat().includes(e.reason), `${note}: ${e.reason} statt ${why}`); return; }
  assert.fail(`durchgelassen: ${note} ${JSON.stringify(r)}`);
}

/* ---------------------------------------------------------------- Die ganze Tabelle, auf beiden Pfadwelten */

test('Die Tabelle nennt für jeden Aufruf genau ein Recht, von Hand gegengelesen', () => {
  const by = (right?: string): string[] => Object.keys(ROUTES).filter((m) => route(m).right === right && route(m).kind !== 'ereignis').sort();
  assert.deepEqual(by('lesen'), ['agentHistory', 'assetText', 'history', 'meetingText', 'replay', 'search', 'searchAnswers', 'terms', 'usage', 'viewing']);
  assert.deepEqual(by('arbeiten'), ['assetFile', 'closeTerm', 'createProject', 'cwds', 'endExternal', 'fileText', 'folders', 'hideAsset', 'hideSession', 'listFiles', 'meetingProtocol', 'moveSession', 'newSession', 'openSession', 'openShell', 'park', 'pinLink', 'removeContact', 'removeLink', 'removeMeeting', 'removePlan', 'removeSite',
    'renameMeeting', 'resize', 'saveContact', 'saveLink', 'savePlan', 'saveSite', 'seen', 'setGoOn', 'setKeep', 'setPlan', 'sitePassword', 'submit', 'undo', 'updateProject', 'write']);
  assert.deepEqual(by(undefined), ['addAssets', 'badge', 'clipboardText', 'copy', 'copySitePassword', 'dismissLost', 'dismissTrouble', 'firstLook', 'linkMeeting', 'loadLayout', 'localUrl', 'openAsset', 'openExternal', 'openFile', 'pasteImage', 'pathOf', 'pickAssets', 'pickFolder', 'recorderClose', 'recorderCmd', 'recorderEditShot', 'recorderOpen', 'recorderRemoveRegion', 'recorderStart', 'recording',
    'remoteCancelPairing', 'remoteConfirm', 'remoteEnable', 'remoteInvite', 'remoteJoin', 'remoteRemove', 'remoteSetup', 'remoteUpdate', 'revealAsset', 'revealMeeting', 'revealPath', 'saveLayout', 'saveSettings', 'setTheme', 'showTerm', 'state', 'system', 'unlockSite', 'windowsBuild']);
});

type Name = 'frei' | 'fremd' | 'darin' | 'versteckt';
const ROOTS: Record<'win' | 'posix', Record<Name, string>> = {
  win: { frei: 'C:\\Projects\\Büro', fremd: 'C:\\Projects\\fremd', darin: 'C:\\Projects\\Büro\\darin', versteckt: 'D:\\versteckt' },
  posix: { frei: '/srv/Büro', fremd: '/srv/fremd', darin: '/srv/Büro/darin', versteckt: '/data/versteckt' },
};
const NAMES = Object.keys(ROOTS.win) as Name[];

test('Jeder Aufruf mal Recht mal Projekt innen, daneben, darunter und ausgeblendet, unter Windows wie unter Linux und macOS', () => {
  let tried = 0, through = 0;
  for (const at of Object.values(ROOTS)) {
    const st = world(NAMES.map((n) => project(at[n], { hidden: n === 'versteckt' }))), terms: TermInfo[] = [], removed = new Map<string, string>();
    for (const n of NAMES) {
      const p = norm(at[n]), m = `${at[n]}/b`.replace(/\//g, at[n][0] === '/' ? '/' : '\\');
      st.sessions.push(session(`session ${n}`, at[n])); st.assets.push(asset(`asset ${n}`, at[n], `${m}.md`)); st.meetings.push(meeting(`meeting ${n}`, at[n], m));
      st.links.push({ id: `link ${n}`, projectId: p, url: 'https://a.at/', title: '', pinned: false, manual: true, by: 'du', at: 1 });
      st.sitebin.push({ id: `site ${n}`, projectId: p, name: n, url: 'https://a.at/', domains: [], isProtected: true, hasPassword: true, editUrl: '', at: 1, manual: true });
      st.contacts.push({ id: `contact ${n}`, projectId: p, name: n, role: '', company: '', email: '', phone: '', note: '' });
      st.plans.push({ id: `plan ${n}`, projectId: p, title: n, prompt: n, time: '07:30', repeat: 'taeglich', days: [], date: '', on: true, next: 1, runs: [] });
      terms.push({ id: `pty ${n}`, kind: 'shell', sessionId: '', projectId: p, name: '', icon: '', exited: false }); removed.set(`entry ${n}`, p);
    }
    const make = (s: Shape, of: (k: Kind) => string): unknown => {
      switch (s.t) {
        case 'id': return of(s.of);
        case 'num': return Math.max(s.min, 2); case 'flag': return true; case 'one': return s.of[0]; case 'url': return 'https://a.at/'; case 'text': return !s.re ? 'x' : s.re.test('07:30') ? '07:30' : 'a1'; case 'list': return [make(s.of, of)];
        case 'obj': case 'result': return Object.fromEntries(Object.entries(s.of).map(([k, x]) => [k, make(x, of)]));
        default: return 'x';
      }
    };
    for (const method of Object.keys(ROUTES)) for (const level of ['lesen', 'arbeiten'] as const) for (const rule of [some([at.frei], level), all(level), { ...some([at.frei], level), projects: 'keine' } as ShareRule]) for (const n of NAMES) {
      const r = route(method), kinds: Kind[] = [], idOf = (k: Kind, who: Name): string => (k === 'project' ? norm(at[who]) : k === 'folder' ? at[who] : k === 'peer' ? 'egal' : `${k} ${who}`);
      (r.args ?? []).forEach((s) => make(s, (k) => { kinds.push(k); return ''; }));
      // Erst stammt alles aus diesem Projekt, dann je eine Kennung aus ihm und der Rest aus dem freigegebenen
      for (const only of [-1, ...kinds.keys()]) {
        let i = 0;
        const args = (r.args ?? []).map((s) => make(s, (k) => idOf(k, only < 0 || i++ === only ? n : 'frei'))) as any[], home = only < 0 ? n : 'frei';
        if (method === 'newSession' || method === 'openShell') args[0].cwd = at[home]; else if (method === 'folders') args[1] = at[home]; else if (method === 'listFiles') args[1] = at[n]; /* der Weg gehört zum genannten Projekt */ else if (method === 'fileText') args[1] = `${at[n]}${at[n].startsWith('/') ? '/' : '\\'}x.md`; else if (method === 'updateProject') args[1] = { name: 'x', dirs: [] };
        const real = only < 0 ? kinds.filter((k) => k !== 'peer') : kinds[only] === 'peer' ? [] : [kinds[only]], note = `${method} ${rule.projects} ${level} ${n} ${only}`, run = (): unknown => guard(method, args, rule, st, { terms, removed });
        const may = !!r.right && rule.projects !== 'keine' && (r.right === 'lesen' || level === 'arbeiten') && (method !== 'createProject' || rule.projects === 'alle'), shared = n === 'frei' || (rule.projects === 'alle' && n !== 'versteckt') || !real.length;
        tried++;
        if (!may) refused(run, ['recht', 'unbekannt'], note);
        else if (shared) { assert.doesNotThrow(run, note); through++; }
        else if (method === 'viewing') assert.ok(!JSON.stringify(run()).includes(n), note); // Blicke fallen einzeln heraus
        else refused(run, ['fremd', 'ordner'], note);
      }
    }
  }
  assert.ok(tried > 5000 && through > 300, `${tried} versucht, ${through} erlaubt`);
});

/* ---------------------------------------------------------------- Schreibweisen */

const A = '/srv/alpha', G = '/srv/geheim', E = '/data/extra';
const open = (root: string, dir: string, st: State, o: { rule?: ShareRule; real?: Extra['real'] } = {}): string => (guard('newSession', [{ projectId: norm(root), cwd: dir, cols: 80, rows: 20 }], o.rule ?? some([root]), st, { terms: [], real: o.real })[0] as { cwd: string }).cwd;

test('Windows: Umwege über Rechnernamen, Gerätepfade und Datenströme zeigen keine Datei eines anderen Projekts', () => {
  const a = 'C:\\Projects\\alpha', st = (file: string): State => world([project(a), project('C:\\Projects\\geheim')], { assets: [asset('x', a, file)] }), seen = (f: string): number => scope(st(f), some([a], 'lesen')).assets.length;
  for (const f of ['C:/Projects\\alpha/x.md', 'c:\\projects\\ALPHA\\x.md', 'E:\\sonst\\x.md', '\\\\srv\\daten\\x.md']) assert.equal(seen(f), 1, f);
  for (const f of ['C:/Projects\\GEHEIM/x.md', '\\\\127.0.0.1\\c$\\Projects\\geheim\\x.md', '\\\\?\\UNC\\localhost\\C$\\Projects\\geheim\\x.md', '\\\\.\\C:\\Projects\\geheim\\x.md', '\\Projects\\geheim\\x.md', 'C:\\Projects\\geheim \\x.md', 'C:\\Projects\\geheim...\\x.md']) assert.equal(seen(f), 0, f);
  // Unter diesem Namen öffnet NTFS denselben Ordner. Dem Text sieht es niemand an, der Platte schon
  const odd = 'C:\\Projects\\geheim::$INDEX_ALLOCATION\\x.md', real = (p: string): string => p.replace('::$INDEX_ALLOCATION', '');
  refused(() => guardFile('asset', 'x', undefined, some([a], 'lesen'), st(odd), real), 'fremd');
});

const WSL = [['\\\\wsl.localhost', '\\\\wsl$'], ['\\\\wsl$', '\\\\wsl.localhost']] as const;
test('Windows: Ein Ordner in WSL, unter seinem zweiten Namen verlangt, wird genau dieser oder abgelehnt, nie ein anderer', () => {
  const wrong: string[] = [];
  for (const [one, two] of WSL) for (const rest of ['src', 'src\\tief']) {
    const a = `${one}\\Ubuntu\\home\\x\\alpha`;
    try { const got = open(a, `${two}\\Ubuntu\\home\\x\\alpha\\${rest}`, world([project(a)])); if (got !== `${a}\\${rest}`) wrong.push(`${two}…\\${rest} → ${got}`); } catch (e) { assert.ok(e instanceof Refused, String(e)); }
  }
  assert.deepEqual(wrong, []);
});

test('Windows: Eine Datei eines anderen Projekts in WSL bleibt zu, gleich unter welchem der beiden Namen', () => {
  const through: string[] = [];
  for (const [one, two] of [...WSL, [WSL[0][0], WSL[0][0]]]) {
    const a = `${one}\\Ubuntu\\home\\x\\alpha`, st = world([project(a), project(`${one}\\Ubuntu\\home\\x\\geheim`)], { assets: [asset('x', a, `${two}\\Ubuntu\\home\\x\\geheim\\plan.md`)] });
    try { guardFile('asset', 'x', undefined, some([a], 'lesen'), st, (p) => p); through.push(`${one} als ${two}`); } catch (e) { assert.ok(e instanceof Refused, String(e)); }
  }
  assert.deepEqual(through, []);
});

test('Umlaute: Beide Unicode-Formen führen zum selben Ergebnis, wo es verbietet, und nie in den gleichnamigen anderen Ordner', () => {
  const C = '/srv/B\u00fcro', D = '/srv/Bu\u0308ro', st = world([project(C), project(`${C}/geh\u00e4im`), project(G)], { assets: [asset('c', C, `${C}/x.md`), asset('d', C, `${D}/geha\u0308im/x.md`), asset('e', C, `${C}/geha\u0308im/x.md`)] });
  assert.equal(open(C, `${C}/Pl\u00e4ne`, st), `${C}/Pl\u00e4ne`); assert.equal(open(C, `${C}/Pla\u0308ne`, st), `${C}/Pla\u0308ne`);
  for (const d of [D, `${D}/x`, `${C}/geh\u00e4im`, `${C}/geha\u0308im`, `${C}/GEHA\u0308IM/x`]) refused(() => open(C, d, st), 'ordner', d.normalize('NFD'));
  assert.deepEqual(scope(st, some([C])).assets.map((a) => a.id), ['c']);
  // macOS nennt den Ordner, wie er auf der Platte steht, das Projekt vielleicht in der anderen Form
  const disk = (p: string): string => p.normalize('NFD');
  assert.equal(open(C, `${C}/x`, st, { real: disk }), `${C}/x`); refused(() => open(C, `${C}/geha\u0308im`, st, { real: disk }), 'ordner');
  assert.doesNotThrow(() => guardFile('asset', 'c', undefined, some([C], 'lesen'), st, disk));
});

test('Umlaute unter Linux: Eine Verknüpfung in den gleich aussehenden Ordner eines anderen Projekts bleibt zu', () => {
  const C = '/srv/B\u00fcro', D = '/srv/Bu\u0308ro', st = world([project(C), project(D)], { assets: [asset('x', C, `${C}/plan.md`)] });
  refused(() => guardFile('asset', 'x', undefined, some([C], 'lesen'), st, (p) => (p === `${C}/plan.md` ? `${D}/plan.md` : p)), 'fremd');
});

/* ---------------------------------------------------------------- Geprüft wird, was benutzt wird */

test('Weitere Ordner: Weitergereicht wird der Ordner, der geprüft wurde, nicht seine Schreibweise von drüben', () => {
  const st = world([project(A, { dirs: [E] }), project('/srv/versteckt', { hidden: true })]), set = (dirs: string[]): string[] => (guard('updateProject', [A, { dirs }], all(), st, { terms: [], real: (p) => p })[1] as { dirs: string[] }).dirs;
  assert.deepEqual(set([E, '/data/neu']), [E, '/data/neu']);
  // Als Text ist das /data/extra. Ist /data/link eine Verknüpfung nach /srv/versteckt/a, öffnet das System /srv/versteckt/extra, und genau danach fragt der Kern (System.spelling)
  for (const d of ['/data/link/../extra', '/data//extra/', '/data/./extra']) assert.deepEqual(set([d]), [E], d);
});

test('Geprüft wird der Pfad, den der Kern öffnet, nicht seine gesäuberte Fassung', () => {
  // Hinaus geht ein Pfad ohne Steuerzeichen und mit höchstens 1000 Zeichen. Der Kern öffnet ihn, wie er im Verlauf steht
  const secret = '/home/mensch/.ssh/id_ed25519', tried = (file: string): unknown => { const st = world([project(A), project(G)], { assets: [asset('x', A, file)] }); return guardFile('asset', 'x', undefined, some([A], 'lesen'), st, (p) => (p === file ? secret : p)); };
  const files = { gewöhnlich: `${A}/plan.md`, Steuerzeichen: `${A}/plan\x7f.md`, 'mehr als 1000 Zeichen': `${A}/${'tief/'.repeat(200)}plan.md` };
  assert.deepEqual(Object.entries(files).filter(([, f]) => { try { tried(f); return true; } catch (e) { assert.ok(e instanceof Refused, String(e)); return false; } }).map(([k]) => k), []);
});

test('Abschrift: Auch ein Dateiname, der nicht hinausgeht, wird geprüft, bevor der Kern die Datei liest', () => {
  const dir = `${A}/Besprechung`, st = (transcript: string): State => world([project(A), project(G)], { meetings: [meeting('m', A, dir, { transcript })] });
  // „Teil 1: Plan“ ist unter Linux und macOS ein gültiger Name, unter Windows nicht. Im Stand fehlt er darum, gelesen wird er trotzdem
  for (const f of ['x_transkript.md', 'Teil 1: Plan_transkript.md', 'Plan?_transkript.md']) refused(() => guard('meetingText', ['m'], some([A], 'lesen'), st(f), { terms: [], real: (p) => (p === `${dir}/${f}` ? `${G}/plan.md` : p) }), 'fremd', f);
  assert.doesNotThrow(() => guard('meetingText', ['m'], some([A], 'lesen'), st('Teil 1: Plan_transkript.md'), { terms: [], real: (p) => p }));
});

test('Aufnahme: Entfernt eine Gegenstelle die Verknüpfung in ihrem Projekt, bleibt die Aufnahme des anderen Projekts liegen', async () => {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-verknuepft-'))), at = (n: string): string => { const d = path.join(dir, n); fs.mkdirSync(d, { recursive: true }); return d; }, trashed: string[] = [];
  cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  // Bevor der Kern geladen ist: Die echten Sitzungen gehen den Test nichts an
  process.env.HOME = process.env.USERPROFILE = at('heim'); process.env.CLAUDE_CONFIG_DIR = at('claude');
  const out = path.join(import.meta.dirname, 'faelle-kern');
  await build({ entryPoints: ['src/kern/kern.ts', 'src/kern/indexer.ts'], outdir: out, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'warning', external: ['electron', 'node-pty', 'koffi'] });
  const { createKern } = createRequire(import.meta.url)(path.join(out, 'kern.js')) as typeof import('../src/kern/kern');
  const kern = createKern({ dir: at('daten'), version: '1', indexer: path.join(out, 'indexer.js'), terminalHost: () => { throw new Error('kein Terminal'); }, encrypt: () => '', decrypt: () => '', trash: async (f) => { trashed.push(f); }, thumb: async () => undefined, languages: () => ['de'], region: () => 'de-AT', attended: () => false, visible: () => false, resting: () => true, dials: false, on: {} });
  kern.start(); cleanup.push(() => kern.stop());
  const [frei, fremd] = (await Promise.all(['frei', 'fremd'].map((n) => kern.call('createProject', [{ name: n, root: at(n) }])))) as string[], own = path.join(kern.store.projectDir(fremd, 'fremd', 'Meetings'), 'Runde');
  fs.mkdirSync(own); fs.writeFileSync(path.join(own, 'a_mic.mp3'), 'ton');
  const id = kern.linkMeeting(frei, own), rule: ShareRule = { projects: 'auswahl', ids: [frei], level: 'arbeiten' }, mine = (): number => scope(kern.local(), rule).meetings.length;
  assert.equal(mine(), 1, 'verknüpft und freigegeben');
  await kern.call('removeMeeting', guard('removeMeeting', [id], rule, kern.local(), { terms: [] }));
  assert.deepEqual(trashed, [], 'die Aufnahme gehört dem Projekt fremd'); assert.equal(mine(), 0);
});

test('Arbeitsordner: Der frühere Ordner einer hierher verschobenen Sitzung verrät kein ausgeblendetes Projekt', () => {
  for (const { frei, versteckt, fremd } of Object.values(ROOTS)) {
    const st = world([project(frei), project(fremd), project(versteckt, { hidden: true })], { sessions: [session('s', frei, versteckt)] });
    assert.equal(scope(st, all()).sessions[0].cwd, frei, 'im Stand steht er nicht');
    assert.deepEqual(release('cwds', [norm(frei)], [frei, versteckt], some([frei]), st, { terms: [] }), [frei]);
    assert.deepEqual(release('cwds', [norm(frei)], [frei, versteckt], all(), st, { terms: [] }), [frei], 'in der Antwort auf cwds auch nicht');
    // Ausgeblendet, während die Antwort entstand
    const gone = { ...st, projects: st.projects.map((p) => (p.root === frei ? { ...p, hidden: true } : p)) };
    try { assert.deepEqual(release('cwds', [norm(frei)], [frei], all(), gone, { terms: [] }), []); } catch (e) { assert.ok(e instanceof Refused, String(e)); }
  }
});

test('Ablage: Ein Ordnername mit Leerzeichen am Ende bekommt eine Ablage, nicht mit jeder Datei eine neue', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ablage-')); cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = new Store({ dir, encrypt: (x) => x, decrypt: (x) => x, region: () => undefined }), at = (id: string): string => store.projectDir(id, 'a', 'Assets');
  assert.equal(at('/srv/a'), at('/srv/a')); assert.notEqual(at('/srv/a '), at('/srv/a')); assert.equal(at('/srv/a '), at('/srv/a '));
});

/* ---------------------------------------------------------------- Verknüpfungen aus Projekt und Ablage: für Gegenstellen überall zu, unter Windows wie anderswo */

const PLACES = [{ home: 'C:\\Users\\mensch', root: 'C:\\Projects', disk: 'E:\\Daten' }, { home: '/home/mensch', root: '/srv', disk: '/data' }].map((o) => { const p = (...x: string[]): string => x.join(o.home[0] === '/' ? '/' : '\\'); return { ...o, p, a: p(o.root, 'alpha'), b: p(o.root, 'beta'), data: p(o.home, 'Werkbank'), ssh: p(o.home, '.ssh', 'id_ed25519'), own: p(o.home, 'Werkbank', 'Projekte', 'alpha') }; });
/** Wohin die Platte führt: je Verweis der Anfang eines Pfads und sein Ziel, der erste passende gilt */
const leads = (p: (...x: string[]) => string, ...links: [string, string][]) => (file: string): string => { for (const [from, to] of links) if (file === from || file.startsWith(p(from, ''))) return to + file.slice(from.length); return file; };

test('Verknüpfungen: Aus Projekt und Ablage führt keine in einen Ordner ohne Projekt, mit jeder Regel, auf jedem Weg und auf jedem System', () => {
  const wrong: string[] = [];
  for (const { p, a, b, data, ssh, own, home, disk } of PLACES) {
    const put = p(own, 'Assets'), other = p(data, 'Projekte', 'beta', 'Assets'), away = p(disk, 'privat', 'y.md');
    const cases: [string, 'claude' | 'du', string, [string, string][], boolean][] = [
      ['Datei → Schlüssel', 'claude', p(a, 'x.md'), [[p(a, 'x.md'), ssh]], false], ['Datei → anderswo', 'claude', p(a, 'x.md'), [[p(a, 'x.md'), away]], false], ['Ordner → anderswo', 'claude', p(a, 'docs', 'tief', 'x.md'), [[p(a, 'docs'), p(disk, 'privat')]], false],
      ['Datei → Ablage', 'claude', p(a, 'x.md'), [[p(a, 'x.md'), p(put, 'x.md')]], false], ['Datei → Projekt', 'claude', p(a, 'x.md'), [[p(a, 'x.md'), p(a, 'y.md')]], true], ['Datei → freigegebenes Projekt', 'claude', p(a, 'x.md'), [[p(a, 'x.md'), p(b, 'y.md')]], true],
      ['Projekt verschoben', 'claude', p(a, 'x.md'), [[a, p(disk, 'alpha')]], true], ['Projekt verschoben, Datei → Schlüssel', 'claude', p(a, 'x.md'), [[p(a, 'x.md'), ssh], [a, p(disk, 'alpha')]], false],
      ['Abgelegt', 'du', p(put, 'x.md'), [], true], ['Abgelegt → Ablage', 'du', p(put, 'x.md'), [[p(put, 'x.md'), p(put, 'y.md')]], true], ['Abgelegt → Schlüssel', 'du', p(put, 'x.md'), [[p(put, 'x.md'), ssh]], false], ['Abgelegt → anderswo', 'du', p(put, 'x.md'), [[p(put, 'x.md'), away]], false],
      ['Abgelegt → andere Ablage', 'du', p(put, 'x.md'), [[p(put, 'x.md'), p(other, 'y.md')]], false], ['Datenordner verschoben', 'du', p(put, 'x.md'), [[data, p(disk, 'Werkbank')]], true], ['Datenordner verschoben, Abgelegt → Schlüssel', 'du', p(put, 'x.md'), [[p(put, 'x.md'), ssh], [data, p(disk, 'Werkbank')]], false],
    ];
    // Der Benutzerordner war selbst einmal ein Projekt, und ein verstecktes liegt anderswo: Beides ändert nichts daran
    for (const more of [[], [project(p(disk, 'versteckt'), { hidden: true })], [project(home, { hidden: true })]]) for (const rule of [some([a, b], 'lesen'), some([a, b]), all('lesen'), all()]) for (const [what, by, file, links, ok] of cases) {
      const st = world([project(a), project(b), ...more], { assets: [asset('x', a, file, { by })] }), real = leads(p, ...links);
      for (const [how, run] of Object.entries({ asset: () => guardFile('asset', 'x', undefined, rule, st, real), thumb: () => guardFile('thumb', 'x', undefined, rule, st, real), assetText: () => guard('assetText', ['x'], rule, st, { terms: [], real }) })) {
        let open = true; try { run(); } catch (e) { assert.ok(e instanceof Refused, String(e)); open = false; }
        if (open !== ok) wrong.push(`${home} ${what}, ${how}, ${rule.projects} ${rule.level}, ${more.length ? more[0].root : 'allein'}: ${open ? 'durchgelassen' : 'abgelehnt'}`);
      }
    }
  }
  assert.deepEqual(wrong, []);
});

test('Aufnahme: Wird ihr Ordner in der Ablage zur Verknüpfung, liest eine Gegenstelle dort nichts mehr', () => {
  const wrong: string[] = [];
  for (const { p, a, data, own, disk } of PLACES) {
    const dir = p(own, 'Meetings', 'Runde'), look = (links: [string, string][], linked = false): string[] => {
      const st = world([project(a)], { meetings: [meeting('m', a, dir, { transcript: 'x_transkript.md', linked })] }), real = leads(p, ...links), rule = some([a], 'lesen'), out: string[] = [];
      for (const [how, run] of Object.entries({ Ton: () => guardFile('meeting', 'm', 'a_mic.mp3', rule, st, real), Abschrift: () => guard('meetingText', ['m'], rule, st, { terms: [], real }) })) try { run(); out.push(how); } catch (e) { assert.ok(e instanceof Refused, String(e)); }
      return out;
    }, both = ['Ton', 'Abschrift'];
    assert.deepEqual(look([]), both); assert.deepEqual(look([[data, p(disk, 'Werkbank')]]), both, 'der ganze Datenordner darf verschoben sein'); assert.deepEqual(look([[dir, p(disk, 'Runde')]], true), both, 'den Ordner einer verknüpften hat der Mensch ausgesucht');
    // Eingelesen wird kein verknüpfter Ordner. Er kann aber danach einer werden, und der Stand nennt ihn bis zum nächsten Lesen
    for (const links of [[[dir, p(disk, 'privat')]], [[dir, p(disk, 'privat')], [data, p(disk, 'Werkbank')]]] as [string, string][][]) wrong.push(...look(links).map((x) => `${dir}: ${x}`));
  }
  assert.deepEqual(wrong, []);
});

test('Gesperrtes Projekt auf einem Laufwerk, das in ein freigegebenes führt: Auch unter dem anderen Namen bleibt es zu, ohne die Platte zu fragen', () => {
  for (const { p, a, b, disk } of PLACES) {
    const other = a.startsWith('/') ? '/mnt/z' : 'Z:\\', inner = p(a, 'Geheim'), file = p(inner, 'x.md'), assets = [asset('innen', a, file), asset('daneben', a, p(a, 'y.md'))], ask = (): never => assert.fail('fragt die Platte');
    for (const rule of [some([a, b], 'lesen'), all()]) {
      const sees = (ways?: string[], hidden = true): string[] => scope(world([project(a), project(b), project(other, { hidden, ...(ways ? { ways } : {}) })], { assets }), rule).assets.map((x) => x.id);
      assert.deepEqual([sees(), sees([inner])], [['innen', 'daneben'], ['daneben']], a);
      const st = world([project(a), project(b), project(other, { hidden: true, ways: [inner] })], { assets });
      assert.throws(() => guardFile('asset', 'innen', undefined, rule, st, ask), Refused);
      // Liegt der gesperrte Ordner anderswo, ändert er nichts; ist es genau der freigegebene, gilt, was der Mensch ausdrücklich freigegeben hat
      assert.deepEqual([sees([p(disk, 'weg')]), sees([a])], [['innen', 'daneben'], ['innen', 'daneben']]);
      const out = scope(world([project(a, { ways: [p(disk, 'privat')] }), project(b)]), rule).projects; assert.ok(out.length === 2 && !JSON.stringify(out).includes('privat'), 'wohin Ordner führen, bleibt auf diesem Rechner');
    }
  }
});

test('Vorschau: Wovon es keine gibt, wird für eine Gegenstelle nicht jedes Mal neu kopiert', async () => {
  // Der Dienst macht aus Videos keine Vorschau, und die Bildergalerie fragt bei jedem Öffnen nach allen
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ohne-')), file = path.join(dir, 'film.mp4'), copies: string[] = []; cleanup.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(file, 'film');
  const show = () => openFile({ assetPath: () => file, pasted: () => undefined, meetingDir: () => undefined, thumbDir: path.join(dir, 'vorschau'), thumb: async (f) => { copies.push(String(f)); return undefined; } }, 'thumb', 'film', '', () => {});
  for (let i = 0; i < 3; i++) assert.equal(await show(), undefined);
  assert.ok(copies.length <= 1, `${copies.length} Kopien für drei Anfragen nach derselben Datei`);
  // Ist die Datei eine andere geworden, darf es wieder versucht werden
  fs.writeFileSync(file, 'ein anderer film'); fs.utimesSync(file, new Date(), new Date(Date.now() + 5000)); const n = copies.length; await show(); assert.equal(copies.length, n + 1);
});

/* ---------------------------------------------------------------- Die Freigabe ändert sich, während etwas offen ist */

test('Offene Ansicht: Terminal, Datei, Aufnahme, App und Ablage enden mit der Freigabe, gleich ob Regel, Projekt oder Zuordnung wechselt', () => {
  const app = { id: '5000', projectId: A, port: 5000, url: 'http://localhost:5000/', title: '', process: 'node', pid: 1 }, terms = [{ id: 't', projectId: A, sessionId: 's' }];
  const base = world([project(A, { dirs: [E] }), project('/srv/beta'), project(G)], { sessions: [session('s', A)], assets: [asset('f', A, `${A}/unter/x.md`)], meetings: [meeting('m', A, `${E}/m`)], apps: [app] });
  const views: Record<string, (r: ShareRule, st: State) => unknown> = {
    terminal: (r, st) => guardTerm('t', r, st, { terms }), datei: (r, st) => guardFile('asset', 'f', undefined, r, st), aufnahme: (r, st) => guardFile('meeting', 'm', 'a_mic.mp3', r, st), app: (r, st) => guardTunnel(5000, r, st), ablage: (r, st) => guardUpload({ projectId: A, name: 'x' }, r, st),
  };
  const ends = (what: string, r: ShareRule, st: State, closed: string[]): void => { for (const [k, f] of Object.entries(views)) if (closed.includes(k)) refused(() => f(r, st), undefined, `${what}: ${k}`); else assert.doesNotThrow(() => f(r, st), `${what}: ${k}`); };
  const every = Object.keys(views), rule = some([A, '/srv/beta']);
  ends('offen', rule, base, []);
  ends('nur ansehen', { ...rule, level: 'lesen' }, base, ['app', 'ablage']);
  ends('Projekt abgewählt', some(['/srv/beta']), base, every); ends('keine', { ...rule, projects: 'keine' }, base, every);
  for (const r of [rule, all()]) ends('ausgeblendet', r, { ...base, projects: base.projects.map((p) => (p.id === A ? { ...p, hidden: true } : p)) }, every);
  ends('Projekt weg', rule, { ...base, projects: base.projects.slice(1) }, every);
  ends('Sitzung verschoben', rule, { ...base, sessions: [session('s', G)] }, ['terminal']); ends('Sitzung in ein freigegebenes verschoben', rule, { ...base, sessions: [session('s', '/srv/beta')] }, []);
  ends('Unterordner wird eigenes Projekt', rule, { ...base, projects: [...base.projects, project(`${A}/unter`)] }, ['datei']);
  ends('App gehört jetzt einem anderen', rule, { ...base, apps: [{ ...app, projectId: G }] }, ['app']); ends('Aufnahme entfernt', rule, { ...base, meetings: [] }, ['aufnahme']);
  // Dasselbe Regelobjekt, Schritt für Schritt geändert und zurück: Kein gemerktes Ergebnis überlebt
  for (const [level, closed] of [['lesen', ['app', 'ablage']], ['arbeiten', []], ['lesen', ['app', 'ablage']]] as const) { rule.level = level; ends(`umgestellt auf ${level}`, rule, base, [...closed]); }
});

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
async function until(what: string, ok: () => unknown, ms = 5000): Promise<void> { for (const end = Date.now() + ms; !ok(); await wait(5)) if (Date.now() > end) assert.fail('Nicht eingetreten: ' + what); }

test('Am Host: Datei, Tunnel, halbe Ablage und eine Antwort, die noch unterwegs ist, enden im selben Augenblick', { timeout: 40_000 }, async () => {
  const web = net.createServer((c) => { c.on('error', () => {}); c.write('Anfang'); }).listen(0, '127.0.0.1');
  await new Promise((r) => web.once('listening', r)); cleanup.push(() => web.close());
  const port = (web.address() as AddressInfo).port, app = { id: 'a', projectId: A, port, url: `http://localhost:${port}/`, title: '', process: 'node', pid: 1 };
  for (const [what, change] of [
    ['Regel', (o: { rule: ShareRule; host: Host; id: string }) => { o.rule.ids = []; o.host.ruleChanged(o.id); }],
    ['ausgeblendet', (o: { set(p: Partial<State>): void }) => o.set({ projects: [project(A, { hidden: true }), project(G)] })],
  ] as const) {
    let st = world([project(A), project(G)], { sessions: [session('s', A)], assets: [asset('f', A, `${A}/x.md`)], apps: [app] }), reply = (_: unknown): void => {}, torn = false, called = 0;
    const on = new Set<() => void>(), rule = some([A]), big: HostFile = { type: 'text/plain', size: 30e6, stream: () => Readable.from((function* () { for (let i = 0; i < 300; i++) yield Buffer.alloc(1e5, 'x'); })()) };
    const api: HostApi = {
      state: () => st, onState: (f) => { on.add(f); return () => { on.delete(f); }; }, onTermInfo: () => () => {}, onTermExit: () => () => {}, attach: () => () => {}, viewerGone: () => {}, folders: async () => ({ dir: '', parent: '', dirs: [] }),
      call: async (_v, m) => (m === 'terms' ? [] : (called++, new Promise((r) => { reply = r; }))), file: async () => big,
      receive: async (_p, _n, body) => { try { for await (const _ of body) { /* mehr kommt nicht */ } } catch (e) { torn = true; throw e; } return '/x'; },
    };
    const X = createIdentity(), Y = createIdentity(), q = line(), [c, s] = await Promise.all([secureClient(q.a, X, Y.id), secureServer(q.b, Y, () => true)]), host = new Host({ api, version: '1', name: () => 'Host', rule: () => rule, change: () => {} });
    host.serve(s);
    const h = http2.connect('https://werkbank', { createConnection: () => c.socket }); h.on('error', () => {}); cleanup.push(() => { h.destroy(); host.close(); });
    const seen = (p: string, o: object = {}, body?: string, end = true): { r: ClientHttp2Stream; status: number; text: string; shut: boolean } => {
      const r = h.request({ ':path': p, ...o }, { endStream: body === undefined }), out = { r, status: 0, text: '', shut: false };
      r.on('error', () => {}).on('response', (x) => { out.status = x[':status']!; }).once('close', () => { out.shut = true; }); if (body !== undefined) { r.write(body); if (end) r.end(); }
      return out;
    };
    const hello = seen('/hallo', { 'x-protokoll': '1' }); hello.r.resume(); await until('Begrüßung', () => hello.shut);
    const file = seen('/datei/asset/f'), tcp = seen(`/tcp/${port}`, { ':method': 'POST' }, '', false), put = seen(`/ablage?projekt=${encodeURIComponent(A)}&name=x.md`, { ':method': 'PUT', 'content-length': '1000' }, 'halb', false), ask = seen('/ruf/history', { ':method': 'POST' }, '["s"]');
    for (const x of [tcp, ask]) x.r.on('data', (d) => { x.text += d; });
    await until(`${what}: alles offen`, () => file.status === 200 && tcp.text === 'Anfang' && called === 1);
    change({ rule, host, id: X.id, set: (p) => { st = { ...st, ...p }; for (const f of on) f(); } });
    await until(`${what}: Datei, Tunnel und Ablage zu`, () => file.shut && tcp.shut && torn);
    reply({ turns: [{ role: 'du', text: 'PRIVAT', at: 1 }], before: 0 });
    await until(`${what}: Antwort`, () => ask.shut);
    assert.ok(ask.status === 404 || ask.status === 403 || ask.status === 0, `${what}: ${ask.status}`); assert.doesNotMatch(ask.text, /PRIVAT/);
    if (put.status) assert.ok(put.status >= 400, `${what}: ${put.status}`);
    for (const p of ['/datei/asset/f', '/terminal/t', `/tcp/${port}`]) { const x = seen(p, p.startsWith('/tcp') ? { ':method': 'POST' } : {}); x.r.resume(); await until(`${what}: ${p} neu`, () => x.shut || x.status); assert.ok(x.status >= 400, `${what}: ${p} ${x.status}`); }
  }
});

/* ---------------------------------------------------------------- An echten Dateien */

const posix = process.platform !== 'win32', disk = (name: string, f: () => unknown): unknown => test(name, { skip: !posix && 'nur Linux und macOS' }, async () => { await f(); });
const D = posix ? fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-faelle-'))) : '', real: Extra['real'] = (p) => fs.realpathSync.native(p);
cleanup.push(() => { if (D) fs.rmSync(D, { recursive: true, force: true }); });
const a = `${D}/alpha`, b = `${D}/beta`, g = `${D}/geheim`, x = `${D}/extra`;
if (posix) {
  for (const d of [`${a}/src`, b, g, x, `${D}/privat`]) fs.mkdirSync(d, { recursive: true });
  for (const f of [`${a}/src/gut.md`, `${b}/gut.md`, `${x}/gut.md`, `${g}/plan.md`, `${D}/privat/schluessel`]) fs.writeFileSync(f, f);
}

disk('Verknüpfungen: Ketten, tote Enden, Wege in ein anderes freigegebenes Projekt und in weitere Ordner', () => {
  for (const [to, at] of [['eins.md', 'zwei.md'], ['../privat/schluessel', 'eins.md'], ['src/gut.md', 'kette.md'], ['kette.md', 'kette2.md'], [`${b}/gut.md`, 'nachbar.md'], [`${x}/gut.md`, 'extra.md'], ['../privat/kommt-noch', 'tot.md'], ['../beta', 'beta'], ['../extra', 'mehr'], ['src/../../geheim/plan.md', 'umweg.md']]) fs.symlinkSync(to, `${a}/${at}`);
  const names = ['kette2.md', 'nachbar.md', 'extra.md', 'mehr/gut.md', 'zwei.md', 'umweg.md', 'tot.md'], st: State = { ...world([project(a, { dirs: [x] }), project(b), project(g)], { assets: names.map((n) => asset(n, a, `${a}/${n}`)) }) }, get = (id: string, rule: ShareRule): unknown => guardFile('asset', id, undefined, rule, st, real);
  const both = some([a, b], 'lesen'), one = some([a], 'lesen');
  for (const id of ['kette2.md', 'nachbar.md', 'extra.md', 'mehr/gut.md']) assert.doesNotThrow(() => get(id, both), id);
  for (const id of ['zwei.md', 'umweg.md']) refused(() => get(id, both), 'fremd', id);
  refused(() => get('nachbar.md', one), 'fremd', 'das Ziel ist nicht mehr freigegeben');
  // Solange das Ziel fehlt, gibt es nichts zu zeigen. Ist es da, gilt es
  fs.writeFileSync(`${D}/privat/kommt-noch`, 'x'); refused(() => get('tot.md', both), 'fremd');
  // Arbeiten geht nur im eigenen Projekt, auch wenn das andere ebenfalls frei ist: Sonst zählte die Sitzung dort
  refused(() => open(a, `${a}/beta`, st, { rule: some([a, b]), real }), 'ordner'); assert.equal(open(a, `${a}/mehr`, st, { real }), `${a}/mehr`);
  // Die Datei wird erst nach dem Freigeben zur Verknüpfung
  const late = { ...st, assets: [asset('spaet', a, `${a}/spaet.md`)] }; fs.writeFileSync(`${a}/spaet.md`, 'x');
  assert.doesNotThrow(() => guardFile('asset', 'spaet', undefined, one, late, real)); fs.rmSync(`${a}/spaet.md`); fs.symlinkSync(`${g}/plan.md`, `${a}/spaet.md`); refused(() => guardFile('asset', 'spaet', undefined, one, late, real), 'fremd');
});

disk('Weitere Ordner: Ein Weg mit „..“ über eine Verknüpfung holt keinen Ordner eines ausgeblendeten Projekts herein', () => {
  const hidden = `${D}/ausgeblendet`; for (const d of ['unter', 'extra']) fs.mkdirSync(`${hidden}/${d}`, { recursive: true });
  fs.symlinkSync(`${hidden}/unter`, `${D}/link`);
  const st = world([project(a, { dirs: [x] }), project(hidden, { hidden: true })]), [, o] = guard('updateProject', [a, { dirs: [`${D}/link/../extra`] }], all(), st, { terms: [], real }) as [string, { dirs: string[] }];
  assert.deepEqual(o.dirs.map((d) => real!(d)), [x]); // so löst ihn der Kern auf (System.spelling), bevor er ihn speichert
});

disk('Gelesen wird nie eine Datei, deren Name die Prüfung anders gesehen hat', async () => {
  const text = async (f: HostFile | undefined): Promise<string> => { let t = ''; if (f) for await (const d of f.stream()) t += d; f?.close?.(); return t; };
  const file = `${a}/plan\x7f.md`, dir = `${a}/Besprechung`, st = world([project(a), project(g)], { assets: [asset('x', a, file)] }), rule = some([a], 'lesen');
  fs.symlinkSync(`${g}/plan.md`, file);
  let got = '';
  // Genau die Schritte von Host und Kern: prüfen, öffnen und die offene Datei noch einmal prüfen
  try { const ask = (r: Extra['real']) => guardFile('asset', 'x', undefined, rule, st, r), f = ask(real); got = await text(await openFile({ assetPath: () => file, pasted: () => undefined, meetingDir: () => undefined, thumbDir: D, thumb: async () => undefined }, f.kind, f.id, '', (r) => void ask(r))); } catch (e) { assert.ok(e instanceof Refused, String(e)); }
  assert.equal(got, '', 'Inhalt einer Datei aus geheim');
  fs.mkdirSync(dir); fs.writeFileSync(`${dir}/a_mic.mp3`, 'ton'); fs.symlinkSync(`${g}/plan.md`, `${dir}/Teil 1: Plan_transkript.md`);
  const m = readMeeting(dir, a, false)!; assert.equal(m.transcript, 'Teil 1: Plan_transkript.md');
  refused(() => guard('meetingText', [m.id], rule, { ...st, meetings: [m] }, { terms: [], real }), 'fremd', 'Abschrift');
});

disk('Wettlauf: Wird der Ordner vor der Datei zur Verknüpfung nach draußen und wieder zurück, geht nichts von draußen hinaus', async () => {
  // In kernpaar.test.ts wechselt die Datei. Ihr sieht man das an (O_NOFOLLOW, ctime), dem Ordner davor nicht
  const home = `${a}/wechsel`, aside = `${D}/beiseite`, away = `${D}/draussen`, native = fs.realpathSync.native, leaks: string[] = [];
  for (const d of [home, away]) fs.mkdirSync(d, { recursive: true });
  for (const e of ['md', 'svg', 'png']) { fs.writeFileSync(`${home}/bild.${e}`, 'erlaubt'); fs.writeFileSync(`${away}/bild.${e}`, 'DRAUSSEN'); }
  let out = false;
  const swap = (): void => { if (!out) { fs.renameSync(home, aside); fs.symlinkSync(away, home); out = true; } }, undo = (): void => { if (out) { fs.rmSync(home); fs.renameSync(aside, home); out = false; } };
  const ways: Record<string, [string, () => Promise<string>]> = {}, st = world([project(a), project(g)], { assets: ['md', 'svg', 'png'].map((e) => asset(e, a, `${home}/bild.${e}`)) }), rule = some([a], 'lesen');
  const slow = async (f: string | Buffer): Promise<Buffer> => { if (typeof f !== 'string') return f; swap(); const d = fs.readFileSync(f); undo(); return d; };
  const get = async (kind: 'asset' | 'thumb', id: string, thumb: (f: string | Buffer) => Promise<Buffer>): Promise<string> => {
    const check = (r: Extra['real']): void => void guardFile(kind, id, undefined, rule, st, r); check(real);
    const f = await openFile({ assetPath: (x) => `${home}/bild.${x}`, pasted: () => undefined, meetingDir: () => undefined, thumbDir: `${D}/vorschau`, thumb }, kind, id, '', check); let t = '';
    if (f) for await (const d of f.stream()) t += d; f?.close?.(); return t;
  }, plain = async (f: string | Buffer): Promise<Buffer> => (typeof f === 'string' ? fs.readFileSync(f) : f);
  ways['Datei'] = [`${home}/bild.md`, () => get('asset', 'md', plain)]; ways['Vorschau als svg'] = [`${home}/bild.svg`, () => get('thumb', 'svg', plain)]; ways['Vorschau'] = [`${home}/bild.png`, () => get('thumb', 'png', plain)];
  ways['Text'] = [`${home}/bild.md`, () => { const check = (r: Extra['real']): void => void guardFile('asset', 'md', undefined, rule, st, r); check(real); return readText(`${home}/bild.md`, check); }];
  for (const [what, [file, run]] of Object.entries(ways)) for (let n = 1, looks = n; looks >= n; n++) {
    assert.ok(n < 20); looks = 0; fs.rmSync(`${D}/vorschau`, { recursive: true, force: true });
    // Nach dem n-ten Blick auf den Pfad liegt der andere Ordner da, vor dem nächsten wieder der erste
    fs.realpathSync.native = ((p: string) => { if (p !== file) return native(p); if (looks === n) undo(); const end = native(p); if (++looks === n) swap(); return end; }) as typeof native;
    let text = '';
    try { text = await run(); } catch { /* abgelehnt */ } finally { fs.realpathSync.native = native; undo(); }
    if (text.includes('DRAUSSEN')) leaks.push(`${what}, nach Blick ${n}`); else assert.ok(['', 'erlaubt'].includes(text), text);
  }
  fs.rmSync(`${D}/vorschau`, { recursive: true, force: true });
  if ((await get('thumb', 'png', slow)).includes('DRAUSSEN')) leaks.push('Vorschau, während sie entsteht');
  assert.deepEqual(leaks, []);
});

disk('Ablegen: Verknüpfungen ins Leere führen nicht hinaus', async () => {
  const dir = `${D}/ablegen`, out = `${D}/nebenan`, body = (t: string): Readable => Readable.from([Buffer.from(t)]); for (const d of [dir, out]) fs.mkdirSync(d);
  const run = path.dirname(await receiveMeeting(dir, 'Runde', 'a_mic.mp3', body('x')));
  fs.symlinkSync(`${out}/neu`, `${run}/videos`); fs.symlinkSync(`${out}/neu2`, `${dir}/x.md`); fs.symlinkSync(`${out}/neu3`, `${dir}/Leer`);
  for (const n of ['videos/v1.mp4', 'videos/tief/v1.mp4']) await assert.rejects(receiveMeeting(dir, 'Runde', n, body('x')), n);
  await assert.rejects(receiveMeeting(dir, 'Leer', 'a_mic.mp3', body('x')));
  assert.equal(await receiveInto(dir, 'x.md', body('x')), `${dir}/x (2).md`);
  assert.deepEqual(fs.readdirSync(out), []);
});

disk('Ablegen: Wird ein Unterordner der Aufnahme während des Empfangs zur Verknüpfung, landet draußen nichts', async () => {
  const dir = `${D}/ablegen2`, out = `${D}/nebenan2`, body = (t: string): Readable => Readable.from([Buffer.from(t)]); for (const d of [dir, out]) fs.mkdirSync(d);
  const run = path.dirname(await receiveMeeting(dir, 'Runde', 'a_mic.mp3', body('x')));
  // Wann genau er wechselt, entscheidet sonst der Zufall. Hier fällt der Tausch der Reihe nach vor jeden Schritt, der etwas anlegt
  const shots = `${run}/shots`, aside = `${run}/weg`, open = fs.createWriteStream, move = fs.renameSync, late: string[] = [];
  const swap = (): void => { move(shots, aside); fs.symlinkSync(out, shots); }, undo = (): void => { if (fs.existsSync(aside)) { fs.rmSync(shots); move(aside, shots); } };
  fs.mkdirSync(shots);
  for (const step of ['Öffnen', 'Umbenennen']) {
    if (step === 'Öffnen') fs.createWriteStream = ((...x: Parameters<typeof open>) => { swap(); return open(...x); }) as typeof open; else fs.renameSync = (from, to) => { swap(); move(from, to); };
    try { await receiveMeeting(dir, 'Runde', 'shots/1.png', body('ganz')); } catch { /* abgelehnt */ } finally { fs.createWriteStream = open; fs.renameSync = move; undo(); }
    late.push(...fs.readdirSync(out).map((f) => `Tausch vor dem ${step}: ${f}`)); for (const f of fs.readdirSync(out)) fs.rmSync(`${out}/${f}`);
  }
  assert.deepEqual(late, []);
});
