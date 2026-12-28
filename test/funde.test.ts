/** Dateien, die eine Antwort nur beim Namen nennt oder ein Subagent schreibt: Was davon kommt in die Assets, und was nicht. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { before, test } from 'node:test';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { Finder, isResult } from '../src/kern/nachsehen';
import { Counter, type FromCounter } from '../src/kern/zaehler';
import type { Finds, FromIndexer } from '../src/kern/indexer';
import { findNames, isObjText, kindOf, readings } from '../src/shared/mining';

// Nicht im Ordner für Vorübergehendes: Was dort liegt, zählt nie
const OUT = path.join(import.meta.dirname, 'funde mit Leerzeichen'), HOME = path.join(OUT, 'heim'), HOUR = 3_600_000, windows = process.platform === 'win32';
const until = async <T>(what: string, f: () => T, ms = 20_000): Promise<NonNullable<T>> => { for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 40))) { const v = f(); if (v) return v; if (Date.now() > end) assert.fail(`nicht eingetreten: ${what}`); } };
before(async () => {
  await fs.promises.rm(OUT, { recursive: true, force: true }); fs.mkdirSync(HOME, { recursive: true });
  process.env.HOME = process.env.USERPROFILE = HOME; delete process.env.CLAUDE_CONFIG_DIR;
  await build({ entryPoints: ['kern', 'indexer', 'zaehler'].map((f) => `src/kern/${f}.ts`), outdir: OUT, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'warning', external: ['electron', 'node-pty', 'koffi'] });
});

/* ---------------------------------------------------------------- Namen in Texten */

test('Namen stehen in Antworten in Backticks, fett, in Tabellen, Links und Bäumen, auch mit Leerzeichen und Umlauten', () => {
  const win = 'C:\\Users\\x', at = (t: string, home = win): string[] => findNames(t, home);
  assert.deepEqual(at('Fertig: `teil.3mf`, `.stl` und **vorschau.png**.'), ['teil.3mf', 'vorschau.png']);
  assert.deepEqual(at('`teil.{3mf,stl, step}`, *.png, test_*.png, plan.mdx, plan.md_alt'), ['teil.3mf', 'teil.stl', 'teil.step']);
  assert.deepEqual(at('| Datei | Größe |\n| Übersicht Dach.png | 12 KB |\n```\nout\n└── b.md\n```'), ['Übersicht Dach.png', 'b.md']);
  assert.deepEqual(at('[vorschau.png](teil/vorschau.png) ![Bild](<neu/mein bild.png>) [a](neu/mein%20plan.md) ..\\daneben\\x.md'), ['teil/vorschau.png', 'neu/mein bild.png', 'neu/mein plan.md', '../daneben/x.md']);
  assert.deepEqual(at('teil.3mf/vorschau.png und README.md-Datei'), ['teil.3mf', 'vorschau.png', 'und README.md']);
  // Volle Pfade findet findPaths, Adressen sind keine Dateien
  assert.deepEqual(at('Liegt in C:\\Projects\\x\\a.png, a.png. In C:\\Projects\\x liegt noch b.png. https://a.at/c.png file:///C:/x/d.png /c/x/e.png ~/f.png'), ['liegt noch b.png']);
  assert.deepEqual(at('Liegt in /srv/x/a.png, src/b.md', '/home/x'), ['src/b.md']);
  const all = (t: string): string[] => at(t).flatMap(readings);
  for (const [t, name] of [['Ich habe Mein Plan (1).pdf erstellt', 'Mein Plan (1).pdf'], ['„Bericht Q3.xlsx“', 'Bericht Q3.xlsx'], ['siehe ‚x.csv‘', 'x.csv'], ['python bau.py --out=ziel.stl', 'ziel.stl'], ['_schräg.png_', 'schräg.png'], ['Datei:karte.svg', 'karte.svg'], ['./hier.md', 'hier.md']]) assert.ok(all(t).includes(name), `${t} → ${all(t)}`);
  assert.deepEqual(readings('habe Mein Plan.pdf'), ['habe Mein Plan.pdf', 'Mein Plan.pdf', 'Plan.pdf']);
});

test('Lange Texte halten das Suchen nach Namen nicht auf', () => {
  const t = performance.now();
  for (const s of [' /'.repeat(200_000), 'a b'.repeat(100_000), 'a'.repeat(400_000) + '.md', '.{'.repeat(100_000), 'a.md '.repeat(50_000), 'a.{md,'.repeat(80_000), 'https://'.repeat(60_000), '(((('.repeat(100_000) + 'a.md']) for (const home of ['C:\\x', '/home/x']) findNames(s, home);
  assert.ok(performance.now() - t < 3000, `${Math.round(performance.now() - t)} ms`);
});

test('„.obj“ ist nur als Text mit Ecken ein Modell, nicht als Zwischendatei eines Compilers', () => {
  assert.equal(kindOf('Teil.OBJ'), 'model');
  for (const s of ['# Blender\nv 1 2 3', 'v 1.0 2.0 3.0\n', 'mtllib a.mtl\n', 'o Würfel\n', '\uFEFF\n# x']) assert.ok(isObjText(s), s);
  for (const s of ['', 'd\x86\x03\0\0\0', '\x7fELF\x02', '\0\0\uFFFF', 'version', 'object file', '# a\0b']) assert.ok(!isObjText(s), s);
  const d = path.join(OUT, 'obj'); fs.mkdirSync(d); fs.writeFileSync(path.join(d, 'a.obj'), '# x\nv 0 0 0\n'); fs.writeFileSync(path.join(d, 'b.obj'), Buffer.from([0x64, 0x86, 3, 0, 0, 0]));
  assert.deepEqual(['a.obj', 'b.obj', 'c.obj', 'c.stl'].map((f) => isResult(path.join(d, f))), [true, false, false, true]);
});

/* ---------------------------------------------------------------- Auf der Platte */

let n = 0;
/** Ein Projekt mit Dateien; age = vor so vielen Stunden zuletzt geändert. Die Sitzung begann vor zwei Stunden. Der Entstehungszeit wegen, die niemand stellen kann, sagt from, wann sie begann */
function project(files: Record<string, number>): { dir: string; at(f: string): string; put(f: string, age?: number): void; find(name: string, o?: { cwd?: string; dirs?: string[]; from?: number }): Promise<string[]>; finder: Finder } {
  const dir = path.join(OUT, `projekt ${++n}`), at = (f: string): string => path.join(dir, ...f.split('/')), finder = new Finder(HOME);
  const put = (f: string, age = 0): void => { fs.mkdirSync(path.dirname(at(f)), { recursive: true }); fs.writeFileSync(at(f), f); const t = new Date(Date.now() - age * HOUR); fs.utimesSync(at(f), t, t); };
  fs.mkdirSync(dir); for (const [f, age] of Object.entries(files)) put(f, age);
  return { dir, at, put, finder, find: async (name, o = {}) => { const r = await finder.find(name, { from: o.from ?? Date.now() - 2 * HOUR, to: Date.now() + HOUR }, o.cwd ?? dir, o.dirs ?? [dir]); finder.tidy(); return r.sort(); } };
}
/** Alles in diesem Test ist eben erst entstanden. Nach „jetzt“ begonnene Sitzungen sehen es nur noch, wenn es sich geändert hat */
const LATER = (): number => Date.now() + 60_000, AHEAD = -0.05;

test('Der Name genügt: Die Datei kommt mit ihren neuen Geschwistern, nicht mit Python- und FreeCAD-Datei', async () => {
  const p = project({ 'teil/teil.3mf': 0, 'teil/teil.stl': 0, 'teil/teil.step': 0, 'teil/teil.py': 0, 'teil/teil.FCStd': 0, 'teil/teil2.stl': 0, 'teil/vorschau.png': 0 }), three = ['3mf', 'step', 'stl'].map((e) => p.at(`teil/teil.${e}`));
  for (const name of ['teil.3mf', 'Fertig ist teil.stl', 'teil/teil.3mf', p.at('teil/teil.3mf')]) assert.deepEqual(await p.find(name), three, name);
  assert.deepEqual(await p.find('teil.stl', { cwd: p.at('teil') }), three); assert.deepEqual(await p.find('vorschau.png'), [p.at('teil/vorschau.png')]); assert.deepEqual(await p.find('fehlt.png'), []);
});

test('Nur Neues zählt: Alte Dateien und alte Geschwister bleiben, wo sie sind', async () => {
  const p = project({ 'plan.md': 0, 'a/teil.stl': AHEAD, 'a/teil.step': 0 });
  for (const name of ['plan.md', './plan.md', p.at('plan.md')]) assert.deepEqual(await p.find(name, { from: LATER() }), [], name);
  assert.deepEqual(await p.find('teil.stl', { from: LATER() }), [p.at('a/teil.stl')]);
  p.put('plan.md', AHEAD); assert.deepEqual(await p.find('plan.md', { from: LATER() }), [p.at('plan.md')], 'geändert zählt');
});

test('Mehrere gleichnamige: die jüngste. Ein relativer Pfad gilt vom Ordner der Sitzung aus und sonst dort, wo er im Projekt passt', async () => {
  const p = project({ 'a/bild.png': 0, 'c/a/bild.png': 0, 'b/bild.png': 0 });
  assert.deepEqual(await p.find('bild.png'), [p.at('b/bild.png')]); assert.deepEqual(await p.find('a/bild.png'), [p.at('a/bild.png')]); assert.deepEqual(await p.find('a/bild.png', { cwd: p.at('c') }), [p.at('c/a/bild.png')]);
  assert.deepEqual(await p.find('../b/bild.png', { cwd: p.at('c') }), [p.at('b/bild.png')]); assert.deepEqual(await p.find('c/a/bild.png', { cwd: p.at('b') }), [p.at('c/a/bild.png')]);
  const old = project({ 'docs/plan.md': 0, 'neben/docs/plan.md': AHEAD }); assert.deepEqual(await old.find('docs/plan.md', { from: LATER() }), [], 'gemeint ist die alte'); assert.deepEqual(await old.find('plan.md', { from: LATER() }), [old.at('neben/docs/plan.md')]);
  assert.deepEqual(await p.find('x/bild.png'), []); assert.deepEqual(await p.find('../../heim/x.png'), []);
});

test('Leerzeichen, Klammern, Umlaute in beiden Schreibweisen; der längste Name gewinnt', async () => {
  const p = project({ 'Mein Plan (1).pdf': 0, 'Plan.pdf': 0, 'Mein Plan.pdf': 0, [`${'Übersicht'.normalize('NFD')}.png`]: 0, 'größe.csv': 0 });
  assert.deepEqual(await p.find('Ich habe Mein Plan (1).pdf'), [p.at('Mein Plan (1).pdf')]); assert.deepEqual(await p.find('ist Mein Plan.pdf'), [p.at('Mein Plan.pdf')]); assert.deepEqual(await p.find('dein Plan.pdf'), [p.at('Plan.pdf')]);
  assert.deepEqual((await p.find('Übersicht.png')).map((f) => f.normalize('NFC')), [p.at('Übersicht.png')]); assert.deepEqual(await p.find('größe.csv'.normalize('NFD')), [p.at('größe.csv')]);
  if (windows) assert.deepEqual(await p.find('GRÖSSE.csv'.replace('SS', 'ß')), [p.at('größe.csv')]);
});

test('Gebautes, Abhängigkeiten, Verknüpfungen und Claudes eigene Dateien zählen nicht, zusätzliche Ordner schon', async () => {
  const p = project({ 'node_modules/x/lies.md': 0, 'dist/a.html': 0, '.git/b.txt': 0, '.claude/worktrees/w/c.png': 0, 'CLAUDE.md': 0, 'ok/d.png': 0 }), q = project({ 'neben/e.png': 0, 'f.png': 0 });
  fs.symlinkSync(q.dir, p.at('hinaus'), 'junction');
  for (const f of ['lies.md', 'dist/a.html', 'a.html', 'b.txt', 'c.png', 'CLAUDE.md', 'e.png', q.at('f.png'), `../${path.basename(q.dir)}/f.png`]) assert.deepEqual(await p.find(f), [], f);
  const dirs = [p.dir, p.at('ok'), q.dir]; assert.deepEqual(await p.find('e.png', { dirs }), [q.at('neben/e.png')]); assert.deepEqual(await p.find('d.png', { dirs }), [p.at('ok/d.png')]); assert.deepEqual(await p.find(q.at('f.png'), { dirs }), [q.at('f.png')]);
});

test('Gelöscht, umbenannt, erst später fertig: Es gilt, was beim Nachsehen da ist', async () => {
  const p = project({ 'a/alt.png': 0 }); assert.deepEqual(await p.find('alt.png'), [p.at('a/alt.png')]);
  fs.renameSync(p.at('a/alt.png'), p.at('neu.png')); const again = new Finder(HOME), span = { from: Date.now() - HOUR, to: Date.now() + HOUR }; assert.deepEqual(await again.find('alt.png', span, p.dir, [p.dir]), []); assert.deepEqual(await again.find('neu.png', span, p.dir, [p.dir]), [p.at('neu.png')]);
  assert.deepEqual(await p.find('spaet/x.png'), []); p.put('spaet/x.png'); assert.deepEqual(await p.find('spaet/x.png'), [p.at('spaet/x.png')]);
  assert.deepEqual(await new Finder(HOME).find('x.png', span, p.dir, [path.join(p.dir, 'weg')]), []);
});

test('Der Benutzerordner wird nicht durchsucht, nur angesehen', async () => {
  fs.mkdirSync(path.join(HOME, 'Bilder'), { recursive: true }); for (const f of ['oben.png', 'Bilder/tief.png']) fs.writeFileSync(path.join(HOME, f), '');
  const f = new Finder(HOME), span = { from: Date.now() - HOUR, to: Date.now() + HOUR }, at = (name: string): Promise<string[]> => f.find(name, span, HOME, [HOME]);
  assert.deepEqual(await at('oben.png'), [path.join(HOME, 'oben.png')]); assert.deepEqual(await at('tief.png'), []); assert.deepEqual(await at('Bilder/tief.png'), [path.join(HOME, 'Bilder', 'tief.png')]);
});

/* ---------------------------------------------------------------- Der Thread */

const line = (cwd: string, type: string, content: unknown, at = Date.now(), more: object = {}): string => JSON.stringify({ parentUuid: null, cwd, type, message: { role: type, content }, timestamp: new Date(at).toISOString(), ...more }) + '\n';
const says = (cwd: string, text: string, at?: number): string => line(cwd, 'assistant', [{ type: 'text', text }], at);
/** Der Indexer allein, wie ihn der Kern startet. dirs = Ordner des Projekts */
function thread(root: string, cacheFile: string, dirs: string[]): { finds: Map<string, Finds>; seen: string[][]; names(id: string): string[]; run(): void; asked: number; stop(): Promise<unknown> } {
  const w = new Worker(path.join(OUT, 'indexer.js'), { workerData: { root, cacheFile, step: 300 } });
  const t = { finds: new Map<string, Finds>(), seen: [] as string[][], asked: 0, names: (id: string) => Object.keys(t.finds.get(id)?.files ?? {}).map((f) => path.basename(f)).sort(), run: () => w.postMessage('run'), stop: () => w.terminate() };
  w.on('message', (m: FromIndexer) => { if (m.type === 'finds') { t.finds.set(m.id, m.finds); t.seen.push(t.names(m.id)); } else if (m.type === 'where') { t.asked++; w.postMessage({ type: 'dirs', id: m.id, dirs }); } });
  return t;
}
const cached = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return undefined; } };

test('Eine Datei, die erst nach der Antwort fertig wird, kommt nach, auch nach einem Neustart; was nie kommt, wird vergessen', async () => {
  const p = project({ 'da.png': 0 }), root = path.join(OUT, 'verlauf 1'), cacheFile = path.join(OUT, 'zwischen 1', 'index.json'), file = path.join(root, 'x', 's1.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, line(p.dir, 'user', 'Los', Date.now() - HOUR) + says(p.dir, 'Es entstehen `da.png`, `spaeter.stl` und `nie.png`.'));
  let t = thread(root, cacheFile, [p.dir]);
  try {
    await until('was schon da ist', () => t.names('s1').includes('da.png')); assert.deepEqual(t.names('s1'), ['da.png']);
    p.put('spaeter.stl'); await until('das Spätere', () => t.names('s1').includes('spaeter.stl'));
    await until('gesichert', () => Object.keys(cached(cacheFile)?.open.s1 ?? {}).length === 1);
  } finally { await t.stop(); }
  // Seit gestern offen: Es wird noch einmal nachgesehen und dann vergessen
  const c = cached(cacheFile), [name] = Object.keys(c.open.s1); assert.match(name, /nie\.png$/); const old = Date.now() - 24 * HOUR; c.open.s1 = { 'nie.png': { at: old, next: 0 }, 'doch.png': { at: old, next: 0 } }; fs.writeFileSync(cacheFile, JSON.stringify(c)); p.put('doch.png');
  t = thread(root, cacheFile, [p.dir]);
  try { await until('was inzwischen da ist', () => t.names('s1').includes('doch.png')); await until('vergessen', () => cached(cacheFile) && !cached(cacheFile).open.s1); assert.deepEqual(t.names('s1'), ['da.png', 'doch.png', 'spaeter.stl']); } finally { await t.stop(); }
});

test('Umstieg von 1.3: Alte Funde bleiben stehen, bis neu gelesen ist, auch über einen Neustart hinweg', async () => {
  const p = project({ 'neu.png': 0 }), root = path.join(OUT, 'verlauf 2'), cacheFile = path.join(OUT, 'zwischen 2', 'index.json'), file = path.join(root, 'x', 's1.jsonl'), gone = path.join(root, 'x', 's2.jsonl');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.mkdirSync(path.dirname(cacheFile)); fs.writeFileSync(file, line(p.dir, 'user', 'Los', Date.now() - HOUR) + says(p.dir, 'Fertig ist neu.png.')); fs.writeFileSync(gone, line(p.dir, 'user', 'Los', Date.now() - HOUR));
  const st = fs.statSync(file), was = { offset: st.size, files: { [p.at('alt.md')]: { at: 1, wrote: true } }, urls: {}, sites: {}, images: [] }, meta = (id: string, f: string) => ({ id, file: f, size: 1, mtime: 1, cwd: p.dir, entry: 'cli', aiTitle: '', customTitle: '', firstTs: Date.now() - HOUR, lastTs: 1 });
  fs.writeFileSync(cacheFile, JSON.stringify({ version: 5, skip: {}, metas: { s1: meta('s1', file), s2: meta('s2', gone) }, finds: { s1: was, s2: was } }));
  // s2 lässt sich nicht lesen: ein Ordner statt einer Datei
  fs.rmSync(gone); fs.mkdirSync(gone);
  const t = thread(root, cacheFile, [p.dir]);
  try {
    await until('neu gelesen', () => t.names('s1').includes('neu.png')); assert.deepEqual(t.seen[0], ['alt.md'], 'zuerst das Alte'); assert.deepEqual(t.names('s1'), ['neu.png']); assert.deepEqual(t.names('s2'), ['alt.md']);
    await until('gesichert', () => cached(cacheFile)?.version === 6 && cached(cacheFile).finds.s1); assert.deepEqual(Object.keys(cached(cacheFile).stale), ['s2'], 'ein Neustart hat es noch');
  } finally { await t.stop(); }
});

test('Der erste Lauf sichert seinen Stand auch, während er pausenlos liest', async () => {
  const p = project({}), root = path.join(OUT, 'verlauf 4'), cacheFile = path.join(OUT, 'zwischen 4', 'index.json'), many = 320;
  fs.mkdirSync(path.join(root, 'x'), { recursive: true }); for (let i = 0; i < many; i++) fs.writeFileSync(path.join(root, 'x', `s${i}.jsonl`), line(p.dir, 'user', 'Los'));
  const began = Date.now(), t = thread(root, cacheFile, [p.dir]);
  try { await until('alle gelesen', () => t.finds.size === many, 60_000); if (Date.now() - began > 4500) assert.ok(fs.existsSync(cacheFile), 'nach drei Sekunden steht etwas auf der Platte'); } finally { await t.stop(); }
});

/* ---------------------------------------------------------------- Subagents */

test('Der Zähler merkt sich, was Subagents schreiben, nur Ergebnisse und jedes mit dem letzten Mal, auch nach einem Neustart', async () => {
  const root = path.join(OUT, 'verlauf 3'), dir = path.join(OUT, 'zwischen 3'), at = Date.parse('2026-12-24T10:15:00Z'), said: FromCounter[] = [], P = windows ? 'C:\\Projects\\x' : '/srv/x', f = (...x: string[]): string => path.join(P, ...x);
  const wrote = (file: string, when = at, name = 'Write'): string => line(P, 'assistant', [{ type: 'tool_use', name, input: { file_path: file } }], when, { message: { id: file + when, model: 'm', content: [{ type: 'tool_use', name, input: { file_path: file } }], usage: { output_tokens: 1 } } });
  const put = (rel: string, text: string): void => { const p = path.join(root, rel); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.appendFileSync(p, text); };
  put('p/s1.jsonl', wrote(f('haupt.md'))); put('p/s1/subagents/agent-1.jsonl', wrote(f('a.md')) + wrote(f('a.md'), at + 5, 'Edit') + wrote(f('a.md'), at + 3) + wrote(f('b.ts')) + wrote(f('node_modules', 'c.md')) + wrote(f('d.png'), at, 'Read'));
  put('p/s1/subagents/workflows/w/agent-2.jsonl', wrote(f('größe.csv'))); put('p/s2/subagents/agent-3.jsonl', wrote(f('ohne Sitzung.md')));
  const start = (): Counter => new Counter(root, dir, (m) => said.push(m)), last = () => said.filter((m) => m.type === 'written').at(-1)?.files;
  let c = start(); await c.run(c.list()); assert.deepEqual(said.filter((m) => m.type === 'written').reduce((o, m) => ({ ...o, ...m.files }), {}), { s1: { [f('a.md')]: at + 5, [f('größe.csv')]: at }, s2: { [f('ohne Sitzung.md')]: at } }); c.save();
  c = start(); put('p/s1/subagents/agent-1.jsonl', wrote(f('e.md'))); await c.run(c.list()); assert.deepEqual(last(), { s1: { [f('a.md')]: at + 5, [f('größe.csv')]: at, [f('e.md')]: at } });
  // Gelöschte Sitzung: Die Summen bleiben, die Dateien gehen
  c.save(); for (const x of ['s1', 's2']) fs.rmSync(path.join(root, 'p', x), { recursive: true }); c.forget(c.list()); c.save(); said.length = 0; c = start(); await c.run(c.list()); assert.deepEqual(Object.keys(last()!), ['s1']); assert.ok(c.counts.s2);
});

test('Im ganzen Kern: Ein Skript baut vier Dateien, die Antwort nennt drei beim Namen, und alle vier stehen im Projekt; dazu, was Subagents dort schreiben', async () => {
  const { createKern } = createRequire(import.meta.url)(path.join(OUT, 'kern.js')) as typeof import('../src/kern/kern'), P = path.join(OUT, 'Projects', '3d_models'), dir = path.join(P, 'batman-scheibe'), claude = path.join(HOME, '.claude', 'projects', 'x'), id = '33333333-2222-4333-8444-555555555555', begun = Date.now() - 60_000;
  fs.mkdirSync(dir, { recursive: true }); fs.mkdirSync(path.join(claude, id, 'subagents'), { recursive: true }); fs.mkdirSync(path.join(HOME, '.claude', 'sessions'), { recursive: true });
  for (const f of ['batman_scheibe.3mf', 'batman_scheibe.stl', 'batman_scheibe.step', 'batman_scheibe.py', 'batman_scheibe.FCStd', 'vorschau.png', 'nebenbei.png', 'Notiz.md']) fs.writeFileSync(path.join(dir, f), 'x');
  const outside = path.join(OUT, 'draußen.md'); fs.writeFileSync(outside, 'x');
  fs.writeFileSync(path.join(claude, `${id}.jsonl`), line(P, 'user', 'Bau die Scheibe', begun) + says(P, 'Fertig, liegt in `batman-scheibe`:\n\n| Datei | Zweck |\n|---|---|\n| `batman_scheibe.3mf` / `.stl` | zum Drucken |\n| **vorschau.png** | Ansicht |\n\nDas Modell baut `batman_scheibe.py`.'));
  fs.writeFileSync(path.join(claude, id, 'subagents', 'agent-1.jsonl'), [path.join(dir, 'Notiz.md'), outside].map((file_path) => line(P, 'assistant', [], begun, { isSidechain: true, message: { id: file_path, content: [{ type: 'tool_use', name: 'Write', input: { file_path } }], usage: { output_tokens: 1 } } })).join(''));
  fs.writeFileSync(path.join(HOME, '.claude', 'history.jsonl'), JSON.stringify({ sessionId: id, display: 'Bau die Scheibe', timestamp: begun, project: P }) + '\n');
  const kern = createKern({
    dir: path.join(OUT, 'daten'), version: '9.9.9', indexer: path.join(OUT, 'indexer.js'), counter: path.join(OUT, 'zaehler.js'), terminalHost: () => { throw new Error('kein Terminal'); }, encrypt: () => '', decrypt: () => '', trash: async () => {}, thumb: async () => undefined,
    languages: () => ['de'], region: () => 'de-AT', attended: () => false, visible: () => false, resting: () => true, dials: false, on: {},
  });
  try {
    kern.store.db.settings.roots = [path.dirname(P)]; kern.start(); const mine = (): string[] => kern.mixed().assets.map((a) => a.name).sort(), want = ['Notiz.md', 'batman_scheibe.3mf', 'batman_scheibe.step', 'batman_scheibe.stl', 'vorschau.png'];
    await until('alle da', () => mine().length >= want.length); await new Promise((r) => setTimeout(r, 1500)); assert.deepEqual(mine(), want);
    assert.equal(new Set(kern.mixed().assets.map((a) => a.projectId)).size, 1); assert.ok(kern.mixed().assets.every((a) => a.sessionId === id && a.by === 'claude'));
  } finally { await kern.stop(); }
});
