/**
 * Der Kern ohne Fenster: gebaut wie im Dienst, gestartet unter Node mit künstlicher Umgebung, eigenem Benutzerordner und leeren Daten.
 * Echt sind Terminals, Verlauf, Dateien und Prozesse. Läuft auf Windows, Linux und macOS.
 */
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { builtinModules, createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { after, before, test } from 'node:test';
import { build, type Metafile } from 'esbuild';
import type { Kern } from '../src/kern/kern';
import type { Umgebung } from '../src/kern/umgebung';
import type { FileList, State } from '../src/shared/types';
import { ROUTES } from '../src/remote/routes';
import { NODE } from './node';
import { meetingId } from '../src/shared/projects';

const OUT = path.join(import.meta.dirname, 'kern'), HOME = path.join(OUT, 'heim'), PROJECT = path.join(HOME, 'Projekte', 'Leitstand'), windows = process.platform === 'win32';
const ID = '11111111-2222-4333-8444-555555555555', PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
const until = async (what: string, f: () => unknown, ms = 20_000): Promise<void> => { for (const end = Date.now() + ms; !f();) { if (Date.now() > end) assert.fail(`nicht eingetreten: ${what}`); await new Promise((r) => setTimeout(r, 50)); } };
const alive = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e: any) { return e.code === 'EPERM'; } };

/** Wer nur den Kern braucht, bekommt genau diese vier Dateien */
let meta: Metafile;
before(async () => {
  await fs.promises.rm(OUT, { recursive: true, force: true });
  // Eigener Benutzerordner, bevor irgendetwas vom Kern geladen ist: Die echten Sitzungen gehen den Test nichts an
  process.env.HOME = process.env.USERPROFILE = HOME;
  delete process.env.CLAUDE_CONFIG_DIR;
  meta = (await build({
    entryPoints: ['kern', 'node-host', 'indexer', 'terminal-host'].map((f) => `src/kern/${f}.ts`), outdir: OUT, bundle: true, platform: 'node', format: 'cjs', target: 'node22',
    metafile: true, logLevel: 'warning', external: ['electron', 'node-pty', 'koffi'],
  })).metafile;
  const claude = path.join(HOME, '.claude'), at = new Date(Date.now() - 3_600_000).toISOString(), line = (type: string, content: unknown) => JSON.stringify({ parentUuid: null, cwd: PROJECT, sessionId: ID, type, message: { role: type, content }, timestamp: at });
  for (const d of [PROJECT, path.join(claude, 'sessions'), path.join(claude, 'projects', 'irgendwie')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(HOME, '.zshrc'), ''); // sonst fragt zsh unter Linux beim ersten Start nach der Einrichtung und verschluckt das Getippte
  fs.writeFileSync(path.join(PROJECT, 'Plan.pdf'), '%PDF-1.4');
  fs.writeFileSync(path.join(claude, 'projects', 'irgendwie', `${ID}.jsonl`), [
    line('user', [{ type: 'text', text: 'Zeichne den Plan' }, { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } }]),
    line('assistant', [{ type: 'tool_use', id: 'a', name: 'Write', input: { file_path: path.join(PROJECT, 'Plan.pdf'), content: 'x' } }]),
    line('assistant', [{ type: 'text', text: 'Der Plan liegt bereit, mehr steht unter https://plan.example.net/hilfe.' }]), '',
  ].join('\n'));
  fs.writeFileSync(path.join(claude, 'history.jsonl'), JSON.stringify({ sessionId: ID, display: 'Zeichne den Plan', timestamp: Date.parse(at), project: PROJECT }) + '\n');
});

test('Der Kern enthält kein Electron und nichts aus der Desktop-App', () => {
  // Die letzten beiden nimmt ws, wenn es sie gibt, und kommt auch ohne sie aus
  const known = ['koffi', 'node-pty', 'bufferutil', 'utf-8-validate'];
  for (const [file, o] of Object.entries(meta.outputs)) {
    const foreign = o.imports.filter((i) => i.external && !builtinModules.includes(i.path.replace(/^node:/, ''))).map((i) => i.path);
    assert.deepEqual(foreign.filter((x) => !known.includes(x)), [], file);
  }
  assert.deepEqual(Object.keys(meta.inputs).filter((f) => /src\/(main|renderer)\/|node_modules\/electron/.test(f)), []);
  for (const f of fs.readdirSync(OUT).filter((x) => x.endsWith('.js'))) assert.doesNotMatch(fs.readFileSync(path.join(OUT, f), 'utf8'), /require\(["']electron/);
});

const need = createRequire(import.meta.url);
type Seen = { patches: Partial<State>[]; out: Map<string, string>; toasts: unknown[]; trashed: string[]; exits: string[]; order: string[]; sizes: [string, number, number, boolean][]; whole: [string, number | undefined, number][] };
function make(dir: string, more: Partial<Umgebung> = {}): { kern: Kern; seen: Seen } {
  const { createKern } = need(path.join(OUT, 'kern.js')) as typeof import('../src/kern/kern'), { nodeHost } = need(path.join(OUT, 'node-host.js')) as typeof import('../src/kern/node-host');
  const seen: Seen = { patches: [], out: new Map(), toasts: [], trashed: [], exits: [], order: [], sizes: [], whole: [] };
  const u: Umgebung = {
    dir, version: '9.9.9', indexer: path.join(OUT, 'indexer.js'), terminalHost: () => nodeHost(path.join(OUT, 'terminal-host.js')),
    encrypt: (x) => 'probe:' + Buffer.from(x).toString('base64'), decrypt: (x) => (x.startsWith('probe:') ? Buffer.from(x.slice(6), 'base64').toString() : ''),
    trash: async (f) => { await fs.promises.rm(f, { recursive: true }); seen.trashed.push(f); }, thumb: async () => PNG,
    languages: () => ['en-GB'], region: () => 'en-GB', attended: () => false, visible: () => false, resting: () => true,
    trace: (kind, text) => { if (kind === 'start') seen.order.push(text); },
    on: { patch: (p) => { seen.patches.push(p); }, termData: (id, d, left, whole) => { if (whole) seen.whole.push([d, left, seen.sizes.length]); else seen.out.set(id, (seen.out.get(id) ?? '') + d); }, termExit: (e) => { seen.exits.push(e.ptyId); }, termSize: (e) => { seen.sizes.push([e.ptyId, e.cols, e.rows, e.mine]); }, toast: (_k, m) => { seen.toasts.push(m); }, language: () => { seen.order.push('Sprache'); } },
  };
  return { kern: createKern({ ...u, ...more }), seen };
}

let kern: Kern, seen: Seen, project = '';
const DATA = path.join(OUT, 'daten'), SIZE = { cols: 100, rows: 30 };
after(async () => { await kern?.stop(); });

test('Er startet in einem leeren Ordner: Sprache, Sitzungen, Stand, dann erst das Fenster', async () => {
  ({ kern, seen } = make(DATA));
  kern.start(() => { seen.order.push('Fenster'); });
  assert.deepEqual(seen.order, ['Sprache', 'Sitzungen gelesen', 'Stand gebaut', 'Fenster']);
  assert.deepEqual(kern.mixed().settings.dataDir, DATA); assert.equal(kern.mixed().recorder.running, false);
  assert.deepEqual(seen.patches[0].sessions, kern.local().sessions); // das Erste, was eine Oberfläche erfährt, ist der ganze Stand
  await until('Sitzung aus dem Verlauf', () => kern.mixed().sessions.some((s) => s.id === ID));
  const s = kern.mixed().sessions[0];
  assert.equal(s.title, 'Zeichne den Plan'); assert.equal(s.cwd, PROJECT);
  const h = await kern.call('history', [ID]) as { turns: { role: string; text: string }[] };
  assert.deepEqual(h.turns.map((x) => x.role), ['du', 'claude']); assert.match(h.turns[1].text, /liegt bereit/);
  assert.equal((await kern.call('search', ['zeichne plan']) as unknown[]).length, 1);
});

test('Projekt anlegen, Funde und Dateien', async () => {
  project = await kern.call('createProject', [{ name: 'Leitstand', root: PROJECT }]) as string;
  assert.equal(kern.mixed().projects.find((p) => p.id === project)?.name, 'Leitstand');
  await until('Funde', () => kern.mixed().assets.length >= 2 && kern.mixed().links.length);
  const plan = kern.mixed().assets.find((a) => a.name === 'Plan.pdf')!, chat = kern.mixed().assets.find((a) => !a.path)!;
  assert.equal(plan.path, path.join(PROJECT, 'Plan.pdf')); assert.equal(plan.projectId, project); assert.equal(kern.mixed().links[0].url, 'https://plan.example.net/hilfe');
  assert.equal(await kern.call('assetText', [plan.id]), '%PDF-1.4');
  assert.deepEqual([(await kern.file('asset', chat.id))?.size, (await kern.file('thumb', chat.id))?.type, await kern.file('asset', 'gibt-es-nicht')], [PNG.length, 'image/png', undefined]);

  const pasted = await kern.addImage(project, PNG);
  assert.ok(fs.readFileSync(pasted).equals(PNG)); assert.match(path.basename(pasted), /^Pasted /); // Name in der Sprache des Systems
  await until('eingefügtes Bild', () => kern.mixed().assets.some((a) => a.path === pasted));
  kern.call('hideAsset', [kern.mixed().assets.find((a) => a.path === pasted)!.id]);
  await until('Bild im Papierkorb', () => seen.trashed.includes(pasted) && !kern.mixed().assets.some((a) => a.path === pasted));

  const f = await kern.call('folders', [{}, path.dirname(PROJECT)]) as { dirs: string[] };
  assert.deepEqual(f.dirs.map((d) => path.basename(d)), ['Leitstand']);
});

test('Mitten in der Arbeit Geschicktes zählt zu Verlauf und Funden, auch in Verläufen, die eine ältere Fassung schon gelesen hat', async () => {
  const id = '77777777-2222-4333-8444-555555555555', file = path.join(HOME, '.claude', 'projects', 'irgendwie', `${id}.jsonl`), dir = path.join(OUT, 'daten-alt'), at = new Date(Date.now() - 1_800_000).toISOString();
  const line = (o: object): string => JSON.stringify({ parentUuid: null, cwd: PROJECT, sessionId: id, timestamp: at, ...o }), queued = (prompt: unknown, a: object): string => line({ type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', prompt, ...a } });
  const picture = { type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG.toString('base64') } };
  fs.writeFileSync(file, [line({ type: 'user', message: { role: 'user', content: 'Fang an, siehe https://alt.example.net/a' } }),
    queued([{ type: 'text', text: 'Dazu noch https://neu.example.net/b' }, picture], { origin: { kind: 'human' }, humanTurn: true }),
    queued('Anderswo: https://peer.example.net/c', { origin: { kind: 'peer' }, isMeta: true }), queued('Lauf fertig: https://meldung.example.net/d', { commandMode: 'task-notification' }), line({ type: 'ai-title', aiTitle: 'Dach' }), ''].join('\n'));
  fs.appendFileSync(path.join(HOME, '.claude', 'history.jsonl'), JSON.stringify({ sessionId: id, display: 'Fang an', timestamp: Date.parse(at), project: PROJECT }) + '\n');
  // Der Zwischenstand der vorigen Fassung: bis zum Ende gelesen, ohne die Nachricht von mittendrin
  const st = fs.statSync(file), url = 'https://alt.example.net/a'; fs.mkdirSync(path.join(dir, 'cache'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'cache', 'index.json'), JSON.stringify({ version: 4, skip: {}, metas: { [id]: { id, file, size: st.size, mtime: st.mtimeMs, cwd: PROJECT, entry: 'cli', aiTitle: 'Dach', customTitle: '', firstTs: Date.parse(at), lastTs: Date.parse(at) } },
    finds: { [id]: { offset: st.size, files: {}, urls: { [url]: { at: Date.parse(at), title: '', by: 'du' } }, sites: {}, images: [] } } }));
  const { kern: other } = make(dir);
  try {
    other.start(() => {}); const mine = (): string[] => other.mixed().links.map((l) => l.url).filter((x) => !x.includes('plan.')).sort();
    await until('alte Funde sind gleich da', () => mine().includes(url));
    await until('Link von mittendrin', () => mine().length > 1); assert.deepEqual(mine(), [url, 'https://neu.example.net/b']);
    await until('Bild von mittendrin', () => other.mixed().assets.filter((a) => !a.path).length === 2);
    for (const a of other.mixed().assets.filter((x) => !x.path)) assert.deepEqual((await other.file('asset', a.id))?.size, PNG.length);
    const h = await other.call('history', [id]) as { turns: { text: string; images?: number }[] }; assert.deepEqual(h.turns.map((x) => [x.text, x.images]), [['Fang an, siehe https://alt.example.net/a', undefined], ['Dazu noch https://neu.example.net/b', 1]]);
  } finally { await other.stop(); fs.rmSync(file); }
});

test('Ein neuer Auftrag steht gleich da und ist zu finden, auch wenn Claude davor eine Sperrdatei anlegt', async () => {
  const claude = path.join(HOME, '.claude'), file = path.join(claude, 'history.jsonl'), lock = file + '.lock', last = (): string | undefined => kern.mixed().sessions.find((s) => s.id === ID)?.lastPrompt;
  for (const text of ['Male das Dach rot', 'Jetzt noch die Fenster']) {
    // So schreibt Claude: Sperre, kurz danach der Auftrag, Sperre weg
    fs.mkdirSync(lock); await new Promise((r) => setTimeout(r, 150));
    fs.appendFileSync(file, JSON.stringify({ sessionId: ID, display: text, timestamp: Date.now(), project: PROJECT }) + '\n'); fs.rmdirSync(lock);
    await until(`„${text}“ als letzter Auftrag`, () => last() === text, 5000);
    assert.equal((await kern.call('search', [text]) as unknown[]).length, 1);
  }
});

test('Verknüpfte Aufnahmen: Jeder Eintrag steht für sich, und entfernt wird nie das Original statt der Verknüpfung', async () => {
  const [a, b, c] = await Promise.all(['Anna', 'Berta', 'Clara'].map((n) => { fs.mkdirSync(path.join(OUT, n)); return kern.call('createProject', [{ name: n, root: path.join(OUT, n) }]) as Promise<string>; }));
  const meets = kern.store.projectDir(a, 'Anna', 'Meetings'), dir = path.join(meets, 'Runde'), at = (id: string): string[] => kern.mixed().meetings.filter((m) => m.projectId === id).map((m) => m.id);
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'a_mic.mp3'), 'ton'); kern.refresh('finds');
  await until('Aufnahme', () => at(a).length);
  assert.deepEqual(at(a), [meetingId(dir)], 'die eigene heißt wie seit jeher nach ihrem Ordner');
  const inB = kern.linkMeeting(b, dir), inC = kern.linkMeeting(c, dir);
  assert.deepEqual([at(b), at(c), new Set([at(a)[0], inB, inC]).size], [[inB], [inC], 3]);
  assert.equal(kern.linkMeeting(b, dir), inB); assert.equal(kern.linkMeeting(a, dir), at(a)[0]); assert.deepEqual([at(a).length, at(b).length], [1, 1], 'nichts steht doppelt da');
  const r = await kern.call('renameMeeting', [inB, 'Runde 2']) as { ok: true; id: string };
  assert.deepEqual([at(b), at(a)], [[r.id], [meetingId(path.join(meets, 'Runde 2'))]]); assert.equal(at(c).length, 1);
  // Was „Verknüpfung lösen“ am eigenen PC auslöst
  assert.equal(await kern.call('removeMeeting', [r.id]), true);
  assert.deepEqual([at(a).length, at(b).length, at(c).length], [1, 0, 1]); assert.deepEqual([seen.trashed.filter((f) => f.startsWith(meets)), fs.existsSync(path.join(meets, 'Runde 2'))], [[], true]);
  assert.equal(await kern.call('removeMeeting', at(a)), true);
  assert.deepEqual([at(a), at(c), seen.trashed.at(-1)], [[], [], path.join(meets, 'Runde 2')]);
});

test('Weitere Ordner: Ein gespeicherter bleibt, wie er ist, auch wenn er seither woandershin zeigt', async () => {
  const [d, other] = ['extra', 'anderswo'].map((n) => { fs.mkdirSync(path.join(OUT, n)); return fs.realpathSync.native(path.join(OUT, n)); }), id = kern.mixed().projects.find((p) => p.name === 'Anna')!.id, dirs = (): string[] => kern.mixed().projects.find((p) => p.id === id)!.dirs;
  kern.call('updateProject', [id, { dirs: [d] }]); await until('gespeichert', () => dirs().length);
  fs.rmdirSync(d); fs.symlinkSync(other, d, 'junction');
  kern.call('updateProject', [id, { name: 'Anna B', dirs: [d] }]); await until('umbenannt', () => kern.mixed().projects.some((p) => p.name === 'Anna B'));
  assert.deepEqual(dirs(), [d]);
});

test('Terminal: öffnen, tippen, lesen, Größe, schließen', async () => {
  const r = await kern.call('openShell', [{ projectId: project, cwd: PROJECT, ...SIZE }]) as { ok: boolean; ptyId: string };
  assert.ok(r.ok, JSON.stringify(r));
  await until('Prozess', () => kern.ptys.get(r.ptyId)?.pid);
  await until('Eingabezeile', () => (seen.out.get(r.ptyId)?.length ?? 0) > 1);
  kern.call('write', [r.ptyId, windows ? 'echo ("kern" + (40+2)); (Get-Location).Path\r' : 'echo kern$((40+2)); pwd\r']);
  await until('Antwort der Shell', () => /kern42/.test(seen.out.get(r.ptyId)!) && seen.out.get(r.ptyId)!.split('kern42').pop()!.includes('Leitstand'));
  assert.match(await kern.call('replay', [r.ptyId]) as string, /kern42/);
  // Der Erste, der gleich hinsieht, antwortet dem Programm; für alle danach und für jeden, der spät kommt, ist es Verlauf
  const t = kern.ptys.get(r.ptyId)!, look = () => kern.call('firstLook', [r.ptyId]); t.startedAt = Date.now(); assert.deepEqual([await look(), await look(), await kern.call('firstLook', ['gibt es nicht'])], [true, false, false]);
  // Dasselbe als eigenes Stück in der Reihe der laufenden Ausgabe, noch während des Aufrufs und nach der Größe
  (t as { looked?: boolean }).looked = false; seen.sizes.length = 0; const text = kern.ptys.replay(r.ptyId); void kern.call('showTerm', [r.ptyId]); void kern.call('showTerm', [r.ptyId]); assert.deepEqual(seen.whole, [[text, undefined, 1], [text, 0, 2]]);
  const old = await kern.call('openShell', [{ projectId: project, cwd: PROJECT, ...SIZE }]) as { ptyId: string }; await until('Prozess', () => kern.ptys.get(old.ptyId)?.pid);
  kern.ptys.get(old.ptyId)!.startedAt -= 11_000; assert.equal(await kern.call('firstLook', [old.ptyId]), false); kern.call('closeTerm', [old.ptyId]); seen.exits.length = 0;
  kern.call('resize', [r.ptyId, 71, 23]);
  assert.deepEqual([kern.ptys.get(r.ptyId)!.cols, kern.ptys.get(r.ptyId)!.rows], [71, 23]);
  // Wer den Verlauf holt, erfährt vorher, für welche Größe er gezeichnet ist und ob es die eigene ist
  for (const [viewer, mine] of [['', true], ['drüben', false]] as const) {
    if (viewer) kern.ptys.claim(r.ptyId, viewer, 71, 23);
    seen.sizes.length = 0; const before = await Promise.resolve(kern.call('replay', [r.ptyId])).then(() => [...seen.sizes]);
    assert.deepEqual(before, [[r.ptyId, 71, 23, mine]]);
  }
  kern.ptys.viewerGone('drüben');
  if (!windows) { kern.call('write', [r.ptyId, 'stty size\r']); await until('Größe kommt an', () => /23 71/.test(seen.out.get(r.ptyId)!)); }
  assert.equal((await kern.ending()).lines.length, 1); assert.deepEqual(kern.working(), []);
  const { pid } = kern.ptys.get(r.ptyId)!;
  kern.call('closeTerm', [r.ptyId]);
  assert.deepEqual(seen.exits, [r.ptyId]);
  await until('Shell beendet', () => !alive(pid));
});

test('Auftrag abschicken: nie ein Enter auf eine offene Frage', async () => {
  const at = path.join(HOME, '.claude', 'sessions'), real = Date.now, out: [string, string][] = [], ESC = '\x1b';
  const open = async (kind: 'claude' | 'shell') => { const t = kern.ptys.spawn({ kind, file: NODE, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: PROJECT, projectId: project, sessionId: kind === 'claude' ? '99999999-2222-4333-8444-555555555555' : '', ...SIZE }); await until('Prozess', () => t.pid); return t; };
  const t = await open('claude'), sh = await open('shell'), file = path.join(at, `${t.pid}.json`), other = path.join(at, `${process.pid}.json`), says = (status: string): void => fs.writeFileSync(file, JSON.stringify({ pid: t.pid, sessionId: t.sessionId, cwd: PROJECT, status, startedAt: real() }));
  // Hier zählt, was der Kern schreibt, nicht, was ein Programm daraus macht
  const write = kern.ptys.write; kern.ptys.write = (id, d) => { out.push([id, d]); };
  const submit = (x: string, id = t.id): Promise<unknown> => kern.call('submit', [id, x]) as Promise<unknown>, wrote = (): string[] => out.splice(0).map(([, d]) => d);
  const no = (x: Promise<unknown>, k: string): Promise<void> => assert.rejects(x, (e: any) => (e.msg?.k ?? e.reason) === k);
  const pasted = (): Promise<void> => until('eingefügt', () => out.length);
  try {
    // Noch keine Angabe: Vielleicht fragt Claude gerade, ob es dem Ordner trauen darf
    await no(submit('x'), 'remote.errAsks'); for (const s of ['waiting', 'starting', 'was es noch nicht gibt']) { says(s); await no(submit('x'), 'remote.errAsks'); await no(submit(''), 'remote.errAsks'); }
    await no(submit('x', sh.id), 'fremd'); await no(submit('x', 'weg'), 'fremd'); assert.deepEqual(wrote(), []);
    for (const s of ['idle', 'busy', 'shell']) { says(s); const from = real(); assert.equal(await submit('Bitte weiter'), 'sent'); assert.ok(real() - from >= 290); assert.deepEqual(wrote(), [`${ESC}[200~Bitte weiter${ESC}[201~`, '\r']); }
    assert.equal(await submit(''), 'sent'); assert.deepEqual(wrote(), ['\r']);
    // Ein ESC im Text beendete das Einfügen, und was folgt, wäre getippt
    await submit(`a\r\nb\rc\n\td${ESC}[201~\r1\x03\x9b\x7fé`); assert.deepEqual(wrote(), [`${ESC}[200~a\nb\nc\n\td[201~\n1é${ESC}[201~`, '\r']);
    // Die Frage geht auf, während der Text schon im Feld steht; und einmal liegt der PC dazwischen im Schlaf
    says('busy'); let r = submit('x'); await pasted(); says('waiting'); assert.equal(await r, 'pasted'); assert.equal(wrote().length, 1);
    says('idle'); r = submit('x'); await pasted(); fs.rmSync(file); assert.equal(await r, 'pasted'); assert.equal(wrote().length, 1);
    says('idle'); r = submit('x'); await pasted(); Date.now = () => real() + 60_000; assert.equal(await r, 'pasted'); Date.now = real; assert.equal(wrote().length, 1);
    // Zwei zugleich: nacheinander, jeder mit seinem Enter. Ein abgelehnter hält den nächsten nicht auf
    assert.deepEqual(await Promise.all([submit('A'), submit('B')]), ['sent', 'sent']); assert.deepEqual(wrote().map((d) => d.replace(/\x1b\[20[01]~/g, '')), ['A', '\r', 'B', '\r']);
    // Hat ein Hilfsprogramm Claude gestartet, steht dessen Angabe unter einer anderen Nummer. Dieselbe Sitzung in einem älteren Prozess ist ein anderes Claude
    fs.rmSync(file); for (const [startedAt, goes] of [[t.startedAt - 60_000, false], [t.startedAt + 1000, true]] as const) {
      fs.writeFileSync(other, JSON.stringify({ pid: process.pid, sessionId: t.sessionId, cwd: PROJECT, status: 'idle', startedAt })); await until('bemerkt', () => { const l = kern.local().sessions.find((s) => s.id === t.sessionId)?.live; return l?.pid === process.pid && l.startedAt === startedAt; });
      if (goes) assert.equal(await submit(''), 'sent'); else await no(submit(''), 'remote.errAsks'); assert.equal(wrote().length, goes ? 1 : 0);
    }
    fs.rmSync(other);
    says('waiting'); const [a, b] = [submit('A'), submit('B')]; await no(a, 'remote.errAsks'); says('idle'); await Promise.allSettled([b]); wrote(); assert.equal(await submit('C'), 'sent'); wrote();
  } finally { Date.now = real; kern.ptys.write = write; for (const x of [t, sh]) kern.call('closeTerm', [x.id]); for (const f of [file, other]) fs.rmSync(f, { force: true }); await until('beide beendet', () => t.exited && sh.exited); }
  await no(submit('x'), 'fremd');
});

test('Eine Nachricht an eine Sitzung, die schon läuft, geht denselben Weg wie ein Auftrag: Sie ist angekommen, oder der Fehler sagt es', async () => {
  const id = '99999999-3333-4333-8444-555555555555', at = path.join(HOME, '.claude', 'sessions'), out: string[] = [], write = kern.ptys.write, wrote = (): string[] => out.splice(0).map((d) => d.replace(/\x1b\[20[01]~/g, '|'));
  const begin = (): ReturnType<typeof kern.ptys.spawn> => kern.ptys.spawn({ kind: 'claude', file: NODE, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: PROJECT, projectId: project, sessionId: id, ...SIZE });
  const t = begin(); await until('Prozess', () => t.pid); const file = path.join(at, `${t.pid}.json`), says = (status: string): void => fs.writeFileSync(file, JSON.stringify({ pid: t.pid, sessionId: id, cwd: PROJECT, status, startedAt: Date.now() }));
  kern.ptys.write = (_id, d) => { out.push(d); }; const open = (prompt?: string): Promise<any> => kern.call('openSession', [{ sessionId: id, prompt, ...SIZE }]) as Promise<any>, there = { ok: true, ptyId: t.id };
  try {
    // Eben erst gestartet: Vielleicht fragt Claude noch, ob es dem Ordner trauen darf. Der Text wartet, bis es bereit ist, und kommt dann einmal
    const early = open('früh'); await new Promise((r) => setTimeout(r, 700)); assert.deepEqual(wrote(), []); says('idle'); assert.deepEqual(await early, there); assert.deepEqual(wrote(), ['|früh|', '\r']);
    for (const s of ['idle', 'busy']) { says(s); assert.deepEqual(await open('Bitte weiter'), there); assert.deepEqual(wrote(), ['|Bitte weiter|', '\r']); }
    assert.deepEqual(await open(), there); assert.deepEqual(wrote(), [], 'ohne Text nur das Terminal, kein Enter');
    says('waiting'); let r = await open('x'); assert.deepEqual([r.ok, r.error?.k], [false, 'remote.errAsks']); assert.deepEqual(wrote(), []);
    says('busy'); const late = open('x'); await until('eingefügt', () => out.length); says('waiting'); assert.deepEqual(await late, { ...there, pasted: true }); assert.deepEqual(wrote(), ['|x|']);
    // Schon lange da und immer noch keine Angabe: Darauf wartet niemand mehr
    fs.rmSync(file); t.startedAt = Date.now() - 60_000; const from = Date.now(); r = await open('x'); assert.deepEqual([r.ok, r.error?.k, Date.now() - from < 2000], [false, 'remote.errAsks', true]); assert.deepEqual(wrote(), []);
    // Endet sie, während der Text wartet, hat ihn niemand bekommen
    t.startedAt = Date.now(); const gone = open('x'); await new Promise((r) => setTimeout(r, 300)); kern.call('closeTerm', [t.id]); r = await gone; assert.equal(r.ok, false); assert.deepEqual(wrote(), []);
  } finally { kern.ptys.write = write; kern.call('closeTerm', [t.id]); fs.rmSync(file, { force: true }); await until('beendet', () => t.exited); }
});

test('Zwei Geräte wecken dieselbe Sitzung im selben Augenblick, jedes mit seiner Nachricht: Beide kommen an, jede einmal, die erste zuerst', async () => {
  // Ein Claude zum Ansehen: Erst nach einer Weile ist es bereit, und es schreibt mit, womit es gestartet wurde und was es zu lesen bekommt.
  const dir = path.join(OUT, 'attrappe'), log = path.join(dir, 'gelesen.txt'), js = path.join(dir, 'claude.mjs'), exe = path.join(dir, windows ? 'claude.cmd' : 'claude'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(js, `import fs from 'node:fs'; const a = process.argv.slice(2), f = ${JSON.stringify(path.join(HOME, '.claude', 'sessions'))} + '/' + process.pid + '.json', log = (x) => fs.appendFileSync(${JSON.stringify(log)}, x); log('START ' + a.slice(2).join(' ') + '\\n');
process.stdin.setRawMode(true); process.stdin.on('data', (d) => log(String(d))); setTimeout(() => fs.writeFileSync(f, JSON.stringify({ pid: process.pid, sessionId: a[1], cwd: process.cwd(), status: 'idle', startedAt: Date.now() })), 1500);`);
  fs.writeFileSync(exe, windows ? `@"${NODE}" "${js}" %*\r\n` : `#!/bin/sh\nexec "${NODE}" "${js}" "$@"\n`, { mode: 0o755 });
  const { claudePath, claudeArgs } = kern.local().settings, read = (): string => { try { return fs.readFileSync(log, 'utf8'); } catch { return ''; } }, times = (x: string): number => read().split(x).length - 1; kern.call('saveSettings', [{ claudePath: exe, claudeArgs: '' }]);
  try {
    for (const first of ['kurz-eins', `lang-eins ${'z'.repeat(7000)}`]) {
      fs.rmSync(log, { force: true }); const wake = (prompt: string): Promise<any> => kern.call('openSession', [{ sessionId: ID, prompt, ...SIZE }]) as Promise<any>;
      const [a, b] = await Promise.all([wake(first), new Promise((r) => setTimeout(r, 100)).then(() => wake('und zwei'))]); assert.ok(a.ok && b.ok, JSON.stringify([a, b])); assert.equal(a.ptyId, b.ptyId);
      // Die Attrappe schreibt 7000 Zeichen einzeln mit: Auf einem ausgelasteten PC kam die zweite Nachricht erst nach 42 s an, verloren ging nie eine
      await until('beide da', () => times('und zwei') && times('eins'), 120_000); await new Promise((r) => setTimeout(r, 1500));
      assert.deepEqual([times('START'), times('eins'), times('und zwei'), read().indexOf('eins') < read().indexOf('und zwei')], [1, 1, 1, true], read().slice(0, 300));
      kern.call('closeTerm', [a.ptyId]); await kern.ptys.settled(ID); for (const f of fs.readdirSync(path.join(HOME, '.claude', 'sessions'))) fs.rmSync(path.join(HOME, '.claude', 'sessions', f), { force: true }); await until('schläft', () => !kern.local().sessions.find((s) => s.id === ID)?.live);
    }
  } finally { kern.call('saveSettings', [{ claudePath, claudeArgs }]); }
});

test('Zeitplan und Weitermachen nach dem Limit: Der Kern startet zur Zeit eine gewöhnliche Sitzung und weckt eine geparkte mit der Bitte weiterzumachen', async () => {
  const dir = path.join(OUT, 'attrappe-plan'), log = path.join(dir, 'gelesen.txt'), js = path.join(dir, 'claude.mjs'), exe = path.join(dir, windows ? 'claude.cmd' : 'claude'), at = path.join(HOME, '.claude', 'sessions'); fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(js, `import fs from 'node:fs'; const a = process.argv.slice(2); fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([a[0], a[1], a.at(-1)]) + '\\n'); process.stdin.resume();
fs.writeFileSync(${JSON.stringify(at)} + '/' + process.pid + '.json', JSON.stringify({ pid: process.pid, sessionId: a[1], cwd: process.cwd(), status: 'busy', startedAt: Date.now() }));`);
  fs.writeFileSync(exe, windows ? `@"${NODE}" "${js}" %*\r\n` : `#!/bin/sh\nexec "${NODE}" "${js}" "$@"\n`, { mode: 0o755 });
  const { claudePath, claudeArgs } = kern.local().settings, started = (): string[][] => { try { return fs.readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)); } catch { return []; } }, plan = () => kern.mixed().plans[0], open: string[] = [];
  const stopped = '77777777-2222-4333-8444-555555555555', of = () => kern.local().sessions.find((s) => s.id === stopped), long = Math.floor(Date.now() / 1000) * 1000 - 3 * 3_600_000, line = (type: string, text: string, o = {}): string => JSON.stringify({ parentUuid: null, cwd: PROJECT, sessionId: stopped, type, message: { role: type, content: [{ type: 'text', text }] }, ...o, timestamp: new Date(long).toISOString() }) + '\n';
  kern.call('saveSettings', [{ claudePath: exe, claudeArgs: '' }]);
  try {
    const input = { projectId: project, title: 'Morgens', prompt: 'Lies die Zahlen und fass sie zusammen', time: '07:30', repeat: 'taeglich', on: true }, no = await kern.call('savePlan', [{ ...input, time: '' }]) as any; assert.deepEqual([no.ok, no.error.k], [false, 'plan.noTime']);
    const { id } = await kern.call('savePlan', [input]) as any; await until('Plan im Stand', () => plan()); assert.ok(plan().next > Date.now()); assert.match(fs.readFileSync(path.join(kern.store.dir, 'werkbank.json'), 'utf8'), /fass sie zusammen/);
    kern.store.db.plans[id].next = Date.now() - 1000; await until('gestartet', () => { void kern.planner.tick(); return plan().runs.length; }); const run = plan().runs[0]; open.push(run.sessionId!); assert.equal(run.result, 'gestartet');
    await until('Claude läuft', () => started().length); assert.deepEqual(started(), [['--session-id', run.sessionId, input.prompt]]); await until('Sitzung im Projekt', () => kern.local().sessions.some((s) => s.id === run.sessionId && s.projectId === project && s.live?.status === 'busy'));
    kern.call('removePlan', [id]); await until('Plan weg', () => !plan()); kern.call('undo', [id]); await until('Plan wieder da', () => plan()); await kern.call('setPlan', [id, false]);

    fs.writeFileSync(path.join(HOME, '.claude', 'projects', 'irgendwie', `${stopped}.jsonl`), line('user', 'Rechne alles durch') + line('assistant', 'Limit erreicht', { isApiErrorMessage: true, error: 'rate_limit', quotaLimits: { status: 'rejected', resetsAt: long / 1000 + 3600, rateLimitType: 'five_hour' } }));
    fs.appendFileSync(path.join(HOME, '.claude', 'history.jsonl'), JSON.stringify({ sessionId: stopped, display: 'Rechne alles durch', timestamp: long, project: PROJECT }) + '\n');
    kern.model.refreshLive(); await until('steht am Limit', () => of()?.limit, 30_000); assert.deepEqual(JSON.parse(JSON.stringify(of()!.limit)), { at: long, resets: long + 3_600_000, kind: 'five_hour' });
    assert.deepEqual(await kern.call('setGoOn', [stopped, true]), { ok: true }); await until('eingeschaltet', () => of()?.limit?.again); assert.equal(started().length, 1);
    kern.store.db.goOn[stopped].due = 0; await until('geweckt', () => { void kern.planner.tick(); return started().length > 1; }); open.push(stopped); assert.deepEqual(started()[1], ['--resume', stopped, 'Please continue.']); await until('arbeitet wieder', () => of()?.live?.status === 'busy' && !of()?.limit); assert.equal(of()!.attention, undefined);
  } finally {
    for (const s of open) { const t = kern.ptys.bySession(s); if (t) { kern.call('closeTerm', [t.id]); await kern.ptys.settled(s); } }
    for (const f of fs.readdirSync(at)) fs.rmSync(path.join(at, f), { force: true }); kern.call('saveSettings', [{ claudePath, claudeArgs }]);
  }
});

test('Eine Sitzung aus einem fremden Terminal bleibt nach ihrem Ende da, auch wenn sie noch keinen Titel hat', async () => {
  const id = '66666666-7777-4888-8999-000000000000', claude = path.join(HOME, '.claude'), file = path.join(claude, 'sessions', `${process.pid}.json`), at = new Date().toISOString(), of = () => kern.local().sessions.find((s) => s.id === id);
  const line = (type: string, text: string) => JSON.stringify({ parentUuid: null, cwd: PROJECT, sessionId: id, type, message: { role: type, content: [{ type: 'text', text }] }, timestamp: at });
  try {
    fs.writeFileSync(file, JSON.stringify({ pid: process.pid, sessionId: id, cwd: PROJECT, status: 'idle', startedAt: Date.now() })); await until('läuft', () => of()?.live?.where === 'extern');
    fs.writeFileSync(path.join(claude, 'projects', 'irgendwie', `${id}.jsonl`), [line('user', 'Kurze Frage'), line('assistant', 'Siehe https://kurz.example.net/antwort.'), ''].join('\n'));
    await until('im Index', () => kern.mixed().links.some((l) => /kurz\.example/.test(l.url)));
    fs.rmSync(file); await until('beendet', () => !of()?.live);
    assert.ok(of(), 'sie steht noch in der Liste'); assert.equal((await kern.call('history', [id]) as { turns: unknown[] }).turns.length, 2);
  } finally { fs.rmSync(file, { force: true }); }
});

test('Dateien des Projekts: Ordner ansehen, Text lesen, alles andere über wb://file, und nichts außerhalb', async () => {
  const at = (...p: string[]): string => path.join(PROJECT, 'ansehen', ...p), list = async (dir: string, id = project) => await kern.call('listFiles', [id, dir]) as FileList, text = (f: string) => kern.call('fileText', [project, f]) as Promise<string>;
  const out = path.join(HOME, 'draussen'); fs.mkdirSync(at('Bilder'), { recursive: true }); fs.mkdirSync(at('.git')); fs.mkdirSync(out); fs.writeFileSync(path.join(out, 'x.md'), 'draußen');
  const files: Record<string, string | Buffer> = { 'Teil 10.stl': 'solid', 'teil 2.STL': 'solid', '.env': 'A=1', 'seite.html': '<script>1</script>', 'über.md': 'Grüß dich', 'leer.txt': '', 'ps.txt': Buffer.from('\ufeffGröße', 'utf16le'), 'excel.csv': Buffer.from('Stütze;Größe', 'latin1'), 'gross.log': '1234567€'.repeat(250_000) };
  for (const [f, d] of Object.entries(files)) fs.writeFileSync(at(f), d);
  fs.symlinkSync(out, at('Verweis'), 'junction'); fs.utimesSync(at('.env'), 1_700_000_000, 1_700_000_000);
  const l = await list(at()); assert.deepEqual([l.dir, l.rest], [at(), 0]);
  assert.deepEqual(l.entries.map((e) => e.name), ['.git', 'Bilder', 'Verweis', '.env', 'excel.csv', 'gross.log', 'leer.txt', 'ps.txt', 'seite.html', 'teil 2.STL', 'Teil 10.stl', 'über.md']);
  assert.deepEqual(l.entries.filter((e) => e.folder || e.name === '.env'), [...['.git', 'Bilder'].map((name) => ({ name, folder: true, size: 0, at: l.entries.find((e) => e.name === name)!.at })), { name: 'Verweis', folder: true, size: 0, at: l.entries[2].at, link: true }, { name: '.env', folder: false, size: 3, at: 1_700_000_000_000 }]);
  assert.equal((await list('')).dir, PROJECT); assert.ok((await list('')).entries.some((e) => e.name === 'ansehen' && e.folder)); assert.deepEqual((await list(at('Verweis'))).entries.map((e) => e.name), ['x.md'], 'am eigenen PC darf man einer Verknüpfung folgen');
  for (const [dir, id] of [[HOME], [path.join(PROJECT, '..')], [PROJECT + '2'], [at('..', '..', '..')], [at('gibt-es-nicht')], [at('.env')], ['ansehen'], [PROJECT, 'gibt-es-nicht'], [PROJECT, '']]) assert.deepEqual(await list(dir!, id), { dir: '', entries: [], rest: 0 }, `${dir} ${id}`);
  assert.deepEqual([await text(at('über.md')), await text(at('leer.txt')), await text(at('ps.txt')), await text(at('excel.csv'))], ['Grüß dich', '', 'Größe', 'Stütze;Größe']);
  const big = await text(at('gross.log')); assert.equal(Buffer.byteLength(big), 1_500_000); assert.ok(!big.includes('\ufffd'));
  for (const f of ['', at(), at('fehlt.md'), path.join(out, 'x.md'), at('..', '..', '..', 'draussen', 'x.md'), 'über.md']) await assert.rejects(text(f), `${f} ist kein leerer Text`);
  const wb = async (f: string, id = project) => (await kern.file('file', id, f))?.type;
  assert.deepEqual([await wb(at('teil 2.STL')), await wb(at('seite.html')), await wb(at('.env')), await wb(at('über.md'))], ['model/stl', 'text/plain; charset=utf-8', 'application/octet-stream', 'text/plain; charset=utf-8']);
  for (const [f, id] of [[path.join(out, 'x.md')], [at('fehlt')], [at('Bilder')], [''], [at('über.md'), 'gibt-es-nicht']]) assert.equal(await wb(f!, id), undefined, f);
  assert.deepEqual([kern.projectFile(project, at('a', '..', 'b.md')), kern.projectFile(project, out), kern.projectFile('', at())], [at('b.md'), '', '']);
  // Mehr als 5000 Einträge: Der Rest wird gezählt
  for (let i = 0; i < 5003; i++) fs.writeFileSync(at('Bilder', `${i}.txt`), ''); const many = await list(at('Bilder')); assert.deepEqual([many.entries.length, many.rest, many.entries[4999].name], [5000, 3, '4999.txt']);
  fs.unlinkSync(at('Verweis')); fs.rmSync(at(), { recursive: true });
});

test('Was ein Fenster braucht, kennt er nicht, und was Gegenstellen dürfen, kann er alles', () => {
  for (const m of ['pickFolder', 'clipboardText', 'recorderStart', 'openAsset', 'openFile', 'gibtEsNicht', 'constructor']) assert.throws(() => kern.call(m, []), /Unbekannter Aufruf/);
  const can = new Set([...kern.methods.asks, ...kern.methods.tells]);
  assert.deepEqual(Object.entries(ROUTES).filter(([k, r]) => 'right' in r && !can.has(k)).map(([k]) => k), []);
});

test('Terminals des Dienstes sind an einer Variable zu erkennen, die der Desktop-App nicht, und Geerbtes zählt nie', async () => {
  const sent: any[] = [], was = process.env.WERKBANK_SERVICE_PID, terminalHost = (): any => { let end = (): void => {}; const h: any = { postMessage: (m: any) => { sent.push(m); if (m.op === 'kill') end(); }, on: () => h, once: (_e: string, f: () => void) => { end = f; return h; }, kill() {} }; return h; };
  process.env.WERKBANK_SERVICE_PID = '1'; // gestartet aus dem Terminal eines Dienstes
  try {
    for (const [name, terminalEnv] of [['dienst', { WERKBANK_SERVICE_PID: '4711' }], ['desktop', undefined]] as const) {
      const { kern: k } = make(path.join(OUT, `daten-${name}`), { terminalHost, terminalEnv }), o = { cwd: PROJECT, projectId: '', sessionId: '', ...SIZE };
      for (const kind of ['shell', 'claude'] as const) k.ptys.spawn({ kind, file: 'x', args: [], ...o });
      const env = sent.splice(0).filter((m) => m.op === 'spawn').map((m) => m.env); assert.deepEqual(env.map((e) => e.WERKBANK_SERVICE_PID), [terminalEnv?.WERKBANK_SERVICE_PID, terminalEnv?.WERKBANK_SERVICE_PID], name); assert.ok(env.every((e) => e.TERM)); await k.stop();
    }
  } finally { if (was === undefined) delete process.env.WERKBANK_SERVICE_PID; else process.env.WERKBANK_SERVICE_PID = was; }
});

test('Shells, die mit einem Fehler endeten, bleiben nicht für immer im Speicher: geschlossen gehen sie gleich, sonst nach einer Stunde, aber nie, während jemand hinsieht', async () => {
  const hosts: ((m: unknown) => void)[] = [], terminalHost = (): any => { const h: any = { postMessage() {}, on: (_e: string, f: (m: unknown) => void) => { hosts.push(f); return h; }, once: () => h, kill() {} }; return h; };
  const { kern: k } = make(path.join(OUT, 'daten-speicher'), { terminalHost }), H = 3_600_000, there = (id: string): boolean => k.ptys.list().some((x) => x.id === id);
  /** Eine Shell, die „Fehler“ sagt und endet. seen: wer gerade hinsieht, '' = dieses Fenster */
  const ended = (code: number, ...seen: string[]): string => {
    const t = k.ptys.spawn({ kind: 'shell', file: 'x', args: [], cwd: PROJECT, projectId: '', sessionId: '', ...SIZE }), say = hosts.at(-1)!; k.ptys.setVisible(t.id, false); for (const v of seen) k.ptys.setVisible(t.id, true, v);
    say({ ev: 'data', data: 'Fehler' }); say({ ev: 'exit', code }); return t.id;
  };
  try {
    const now = Date.now(), closed = ended(1), late = ended(1), here = ended(1, ''), far = ended(1, 'gegenstelle'), both = ended(1, '', 'gegenstelle'), good = ended(0);
    k.call('closeTerm', [closed]); assert.ok(!there(closed), 'geschlossen heißt weg'); k.call('closeTerm', [both]);
    k.ptys.tidy(now + 5000); assert.ok([late, here, far, both, good].every(there)); k.ptys.tidy(now + 120_000); assert.ok([late, here, far, both].every(there) && !there(good));
    k.ptys.tidy(now + H - 60_000); assert.ok(there(late)); k.ptys.tidy(now + H + 60_000); assert.deepEqual([late, here, far, both].map(there), [false, true, true, true]); assert.equal(k.ptys.replay(here), 'Fehler');
    // Sieht der letzte weg, geht es
    k.ptys.setVisible(here, false); k.ptys.setVisible(both, false); k.ptys.tidy(now + H + 60_000); assert.deepEqual([here, far, both].map(there), [false, true, true]);
    k.ptys.viewerGone('gegenstelle'); k.ptys.tidy(now + 120_000); assert.deepEqual([far, both].map(there), [true, false], 'geschlossen wartet nicht mehr'); k.ptys.tidy(now + H + 60_000); assert.ok(!there(far));
  } finally { await k.stop(); }
});

test('Einstellungen, Kontakte und Passwörter überstehen Ende und Neustart', async () => {
  kern.call('saveSettings', [{ parkAfterMinutes: 7, language: 'de', dataDir: '/woanders' }]);
  kern.call('saveContact', [{ id: '', projectId: project, name: 'Probe Person', role: '', company: '', email: '', phone: '', note: '' }]);
  kern.call('saveSite', [{ projectId: project, name: 'Probe', url: 'probe.sitebin.app', password: 'streng-geheim' }]);
  const open = await kern.call('openShell', [{ projectId: project, cwd: PROJECT, ...SIZE }]) as { ptyId: string };
  await until('Prozess', () => kern.ptys.get(open.ptyId)?.pid);
  const { pid } = kern.ptys.get(open.ptyId)!;
  await kern.stop();
  await until('Terminal endet mit dem Kern', () => !alive(pid), 5000);
  assert.equal((await kern.call('openShell', [{ projectId: project, cwd: PROJECT, ...SIZE }]) as { ok: boolean }).ok, false); // danach startet nichts mehr
  assert.equal(JSON.parse(fs.readFileSync(path.join(DATA, 'cache', 'offen.json'), 'utf8')).clean, true);
  assert.doesNotMatch(fs.readFileSync(path.join(DATA, 'werkbank.json'), 'utf8'), /streng-geheim|woanders/);

  const again = make(DATA);
  again.kern.start();
  try {
    const s = again.kern.mixed(), site = s.sitebin.find((x) => x.name === 'Probe')!;
    assert.deepEqual([s.settings.parkAfterMinutes, s.settings.language, s.settings.dataDir], [7, 'de', DATA]);
    assert.deepEqual([s.contacts[0]?.name, s.projects.find((p) => p.id === project)?.name], ['Probe Person', 'Leitstand']);
    assert.equal(await again.kern.call('sitePassword', [site.id]), 'streng-geheim');
  } finally { await again.kern.stop(); }
});

/** Ein eigener Prozess mit Kern und offenem Terminal, wie der Dienst einer ist. `ready`: erst zurück, wenn die Shell antwortet */
async function service(dir: string, ready = false): Promise<{ p: ReturnType<typeof spawn>; shell: number; over: Promise<number | null> }> {
  const script = path.join(OUT, 'lauf.js');
  fs.writeFileSync(script, `
const path = require('node:path'), { createKern } = require('./kern.js'), { nodeHost } = require('./node-host.js'), at = (f) => path.join(__dirname, f);
const kern = createKern({ dir: process.argv[2], version: '9.9.9', indexer: at('indexer.js'), terminalHost: () => nodeHost(at('terminal-host.js')), encrypt: () => '', decrypt: () => '', trash: async () => {}, thumb: async () => undefined,
  languages: () => ['de-AT'], region: () => undefined, attended: () => false, visible: () => false, resting: () => true, on: { termData: (_id, d) => { out += d; } } });
let out = '', asked = process.argv[3] !== 'bereit';
kern.start();
const wait = setInterval(() => { const x = kern.ptys.list()[0]; if (!x?.pid) return; if (!asked && out) { asked = true; out = ''; kern.call('write', [x.id, 'echo be"rei"t\\r']); }
  if (process.argv[3] !== 'bereit' || /bereit/.test(out)) { clearInterval(wait); console.log(x.pid); } }, 50);
kern.call('openShell', [{ projectId: 'x', cwd: __dirname, cols: 80, rows: 24 }]);
process.stdin.once('data', () => { process.stdin.destroy(); void kern.stop(); });
`);
  const p = spawn(process.execPath, [script, dir, ...(ready ? ['bereit'] : [])], { stdio: ['pipe', 'pipe', 'inherit'] }), over = new Promise<number | null>((r) => p.once('exit', (code) => r(code)));
  const shell = await new Promise<number>((ok, no) => { createInterface({ input: p.stdout! }).once('line', (l) => ok(Number(l))); void over.then(() => no(new Error('gleich wieder beendet'))); });
  return { p, shell, over };
}

test('Nach stop() hält nichts den Prozess am Leben', async () => {
  const s = await service(path.join(OUT, 'daten-ende')), t0 = Date.now();
  s.p.stdin!.write('stop\n');
  const code = await Promise.race([s.over, new Promise((r) => setTimeout(() => r('läuft noch'), 12_000))]);
  assert.equal(code, 0);
  await until(`Shell beendet, ${Date.now() - t0} ms nach stop`, () => !alive(s.shell), 2000); // Windows meldet das Ende einen Augenblick, bevor der Prozess weg ist
});

test('Ein Programm, das das Auflegen überhört, wird hart beendet, ehe sich sein Terminal abmeldet', async () => {
  const deaf = path.join(OUT, 'taub.js'), mark = path.join(OUT, 'taub.txt');
  fs.writeFileSync(deaf, `process.on('SIGHUP', () => {}); require('node:fs').writeFileSync(${JSON.stringify(mark)}, ''); setInterval(() => {}, 1000);`);
  const host = spawn(process.execPath, [path.join(OUT, 'terminal-host.js')], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'] }); let pid = 0, end = false;
  try {
    host.on('message', (m: { ev: string; pid?: number }) => { if (m.ev === 'started') pid = m.pid!; if (m.ev === 'exit') end = true; });
    host.send({ op: 'spawn', file: NODE, args: [deaf], cwd: OUT, env: { ...process.env }, cols: 80, rows: 24 });
    await until('Programm läuft', () => pid && fs.existsSync(mark)); assert.ok(alive(pid));
    host.send({ op: 'kill' });
    await until('Terminal meldet sich ab', () => end);
    await until('Programm beendet', () => !alive(pid), 500); // unter Windows kommt node-pty den vier Sekunden manchmal zuvor
  } finally { host.kill('SIGKILL'); if (pid && alive(pid)) process.kill(pid, 'SIGKILL'); }
});

test('Ist die Shell zu Ende, beendet ihr Terminal nichts mehr über deren Nummer: Windows kann sie längst einem anderen Prozess gegeben haben', { skip: !windows && 'Nur unter Windows räumt node-pty über Nummern auf' }, async () => {
  // node-pty fragt beim Schließen einen Hilfsprozess, wer noch an der Konsole hängt. stumm: Er kam zu spät, dann nimmt es fünf Sekunden später die Nummer der Shell
  const spy = path.join(OUT, 'spaeher.cjs'); fs.writeFileSync(spy, `const cp = require('node:child_process'), { EventEmitter } = require('node:events'), fork = cp.fork, kill = process.kill;
    cp.fork = (f, a, ...r) => { if (!/conpty_console_list_agent/.test(f)) return fork(f, a, ...r); const e = new EventEmitter(); e.kill = () => {}; if (process.env.SPAEHER_REST) setTimeout(() => e.emit('message', { consoleProcessList: [Number(a[0]), Number(process.env.SPAEHER_REST)] }), 1500); return e; };
    process.kill = (p, s) => { process.send({ ev: 'kill', pid: p }); return kill.call(process, p, s); };`);
  const rest = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }), one = async (extra: Record<string, string>): Promise<{ pid: number; killed: number[] }> => {
    const host = spawn(process.execPath, ['--require', spy, path.join(OUT, 'terminal-host.js')], { stdio: ['ignore', 'ignore', 'inherit', 'ipc'], env: { ...process.env, ...extra } }), killed: number[] = []; let pid = 0, text = '', end = false, gone = false;
    try {
      host.on('exit', () => { gone = true; }); host.on('message', (m: { ev: string; pid?: number; data?: string }) => { if (m.ev === 'started') pid = m.pid!; if (m.ev === 'data') text += m.data; if (m.ev === 'exit') end = true; if (m.ev === 'kill' && !alive(pid)) killed.push(m.pid!); });
      host.send({ op: 'spawn', file: 'cmd.exe', args: ['/d', '/k', 'echo bereit'], cwd: OUT, env: { ...process.env }, cols: 80, rows: 24 }); await until('Shell bereit', () => text.includes('bereit')); assert.ok(alive(pid));
      host.send({ op: 'kill' }); await until('Shell zu Ende', () => end && !alive(pid)); await until('Terminalprozess fort', () => gone); return { pid, killed };
    } finally { host.kill('SIGKILL'); if (pid && alive(pid)) process.kill(pid, 'SIGKILL'); }
  };
  try {
    const [mute, told] = await Promise.all([one({}), one({ SPAEHER_REST: String(rest.pid) })]);
    assert.ok(!mute.killed.includes(mute.pid), 'nicht fünf Sekunden später blind'); assert.ok(!told.killed.includes(told.pid)); assert.deepEqual(told.killed, [rest.pid], 'was noch an der Konsole hing, schon');
  } finally { rest.kill(); }
});

test('Stirbt der Kern, endet auch sein Terminal', async () => {
  // Erst wenn die Shell antwortet: Unter Windows nimmt Node den Terminalprozess beim Abschuss sofort mit. Eine Shell, die da noch startet, verpasst das Ende ihrer Konsole und bleibt (docs/KERN.md, „Zwei Laufzeiten“)
  const s = await service(path.join(OUT, 'daten-absturz'), true);
  assert.ok(alive(s.shell));
  s.p.kill('SIGKILL'); await s.over;
  await until('Shell beendet', () => !alive(s.shell), 12_000);
});
