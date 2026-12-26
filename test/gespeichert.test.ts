/** Die zwei Dateien, an denen alles hängt, was ein Mensch angelegt hat: beschädigt, festgehalten, unlesbar oder ohne Platz auf der Platte. Kein Hub hier schaltet seine Verbindungen ein. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { Db } from '../src/kern/store';
import type { Trouble } from '../src/shared/types';

// ws ist CommonJS und holt sich node-Module mit require; das gebündelte ES-Modul hat keins. Deshalb erst setzen, dann laden.
(globalThis as any).require ??= createRequire(import.meta.url);
const { JsonFile, Unsaved } = await import('../src/kern/speicher');
const { Store } = await import('../src/kern/store');
const { Hub } = await import('../src/remote/hub');
const { createIdentity } = await import('../src/remote/identity');

const NOWHERE = 'http://127.0.0.1:9', cleanup: (() => unknown)[] = [];
after(async () => { for (const f of cleanup.reverse()) await f(); });
const folder = (): string => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-platte-')); cleanup.push(() => fs.rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d; };
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const until = async (what: string, ok: () => unknown, ms = 10_000): Promise<void> => { for (const end = Date.now() + ms; !ok(); await wait(10)) if (Date.now() > end) assert.fail('Nicht eingetreten: ' + what); };
const copies = (dir: string): string[] => fs.readdirSync(dir).filter((f) => f.includes('.defekt-'));
const key = (m: unknown): string => (typeof m === 'string' ? m : (m as { k: string }).k);
/** Solange f läuft, ist die Platte voll oder die Datei gesperrt */
async function broken(code: string, f: () => unknown): Promise<void> {
  const real = fs.writeFileSync;
  fs.writeFileSync = ((to: unknown, ...rest: [any, any]) => { if (typeof to === 'number') throw Object.assign(new Error(`${code}: write`), { code }); return (real as any)(to, ...rest); }) as typeof fs.writeFileSync;
  try { await f(); } finally { fs.writeFileSync = real; }
}

const store = (dir: string) => { const s = new Store({ dir, encrypt: (x) => x, decrypt: (x) => x, region: () => 'de-AT' }); cleanup.push(() => s.close()); return s; };
const peer = (name: string) => { const x = createIdentity(); return { id: x.id, cert: x.cert, theirName: name, name: '', color: '', proxy: NOWHERE, since: 1, lastSeen: 1, share: { projects: 'alle', ids: [], level: 'arbeiten' }, projects: [] }; };
function hub(dir: string) {
  const toasts: string[] = [], h = new Hub({ dir, cache: path.join(dir, 'cache'), version: '1', deviceName: 'PC', api: {} as any, encrypt: (t) => t, decrypt: (t) => t, on: { change() {}, termData() {}, termInfo() {}, termExit() {}, termSize() {}, recorded() {}, toast: (_k, m) => { toasts.push(key(m)); } } });
  cleanup.push(() => h.close());
  return { h, toasts, file: path.join(dir, 'remote.json') };
}

/* ---------------------------------------------------------------- Beschädigt */

const PROJECTS = { 'c:\\kasse': { name: 'Kasse, „neu“ {1}', root: 'C:\\Kasse', manual: true }, 'c:\\lager': { name: 'La\\ger "2"', root: 'C:\\Lager', dirs: ['D:\\a,b', 'E:\\]'], manual: true }, 'c:\\buero': { name: 'Büro', root: 'C:\\Büro', manual: true } };
const DB = { projects: PROJECTS, keep: { s1: true }, contacts: [{ id: 'k1', name: 'Anna' }, { id: 'k2', name: 'Ben' }], settings: { theme: 'dunkel' } };

test('Eine heile Datei bleibt, wie sie ist: keine Kopie, kein Hinweis, auch mit fremden Feldern und BOM', () => {
  for (const text of [JSON.stringify(DB), '\uFEFF' + JSON.stringify({ ...DB, neuesFeld: { x: 1 } }, null, 1), '{}', JSON.stringify({ lost: null, layout: null })]) {
    const dir = folder(); fs.writeFileSync(path.join(dir, 'werkbank.json'), text);
    const s = store(dir); assert.deepEqual([s.disk.copy, [...s.disk.lost], s.isNew, copies(dir)], ['', [], false, []], text.slice(0, 30));
    s.close(); if (text.includes('neuesFeld')) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(dir, 'werkbank.json'), 'utf8')).neuesFeld, { x: 1 }, 'was eine neuere Werkbank angelegt hat, bleibt');
  }
  assert.equal(store(folder()).isNew, true);
});

test('Ohne Rückfrage startet Claude nur bei dem, der es schon so hatte: neu und nach einem Schaden fragt es', () => {
  const file = (dir: string): string => path.join(dir, 'werkbank.json'), args = (dir: string): string => { const s = store(dir), a = s.settings.claudeArgs; s.save(); s.close(); return a; };
  const fresh = folder(); assert.deepEqual([args(fresh), args(fresh)], ['', ''], 'neu, und beim zweiten Start auch');
  // Bis 1.2.1 stand die Vorgabe nirgends: Eine Datei ohne den Eintrag ist von dort
  const old = folder(); fs.writeFileSync(file(old), JSON.stringify(DB)); assert.deepEqual([args(old), args(old)], ['--dangerously-skip-permissions', '--dangerously-skip-permissions']);
  for (const own of ['', '--model opus']) { const dir = folder(); fs.writeFileSync(file(dir), JSON.stringify({ ...DB, settings: { claudeArgs: own } })); assert.equal(args(dir), own); }
  const torn = folder(); fs.writeFileSync(file(torn), '{"projects":{},"settings":{"claudeArgs":""'); assert.deepEqual([args(torn), args(torn)], ['', ''], 'nach einem Schaden nicht von selbst freier als vorher');
});

test('Abgerissen an jeder Stelle: Was davor ganz war, ist noch da, und das Original liegt daneben', () => {
  const text = JSON.stringify(DB, null, 1), names = Object.keys(PROJECTS);
  for (let cut = 0; cut < text.length - 1; cut += 3) {
    const dir = folder(), file = path.join(dir, 'werkbank.json'), part = text.slice(0, cut); fs.writeFileSync(file, part);
    const s = new JsonFile<Pick<Db, 'projects' | 'keep' | 'contacts'>>(file, { projects: {}, keep: {}, contacts: [] }), got = Object.keys(s.data.projects);
    // Ganz ist ein Projekt, sobald seine Klammer zu ist
    const whole = names.filter((n) => { const at = part.indexOf(JSON.stringify(n)); return at >= 0 && part.indexOf('\n  }', at) >= 0; });
    assert.deepEqual(got, whole, `nach ${cut} Zeichen`);
    for (const n of got) assert.deepEqual(s.data.projects[n], PROJECTS[n as keyof typeof PROJECTS]);
    assert.equal(fs.readFileSync(path.join(dir, s.copy), 'utf8'), part); assert.deepEqual(copies(dir), [s.copy]);
    assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(file, 'utf8')).projects), whole, 'die neue Datei ist ganz'); s.close();
  }
});

test('Falscher Inhalt hält nichts auf, und beschädigt heißt, was nicht zu deuten war', () => {
  for (const text of ['', 'null', '[]', '5', '\0\0\0\0', '{"settings":null', '<html>', '{"projects":[]}', '{"projects":7,"keep":{"s":true}}']) {
    const dir = folder(); fs.writeFileSync(path.join(dir, 'werkbank.json'), text);
    const s = store(dir); assert.deepEqual([s.db.projects, s.db.settings, Array.isArray(s.db.contacts), copies(dir).length], [{}, s.disk.lost.has('settings') ? { claudeArgs: '' } : {}, true, 1], text); assert.ok(s.settings.fontSize);
    if (text.includes('"s"')) assert.deepEqual([s.db.keep, [...s.disk.lost]], [{ s: true }, ['projects']]);
  }
  // Ein leeres Feld ist nur leer: Nichts fehlt, also auch kein Hinweis
  const dir = folder(); fs.writeFileSync(path.join(dir, 'werkbank.json'), '{"settings":null,"projects":null}'); const s = store(dir); assert.deepEqual([s.db.settings, s.db.projects, copies(dir)], [{}, {}, []]);
});

test('Verbindungen: Aus einer beschädigten Datei bleiben der eigene Ausweis und jede ganze Gegenstelle, und angewählt wird erst wieder, wenn ein Mensch es einschaltet', () => {
  const me = createIdentity(), all = [peer('Anna'), peer('Ben'), peer('Cleo')], identity = { id: me.id, cert: me.cert, key: me.key }, whole = JSON.stringify({ enabled: true, deviceName: 'Büro', proxy: NOWHERE, identity, peers: all, looks: {} }, null, 1);
  const read = (text: string) => { const dir = folder(); fs.writeFileSync(path.join(dir, 'remote.json'), text); const x = hub(dir); return { ...x, dir, s: x.h.state(), why: x.h.damage && key(x.h.damage), saved: () => JSON.parse(fs.readFileSync(x.file, 'utf8')) }; };
  const torn = read(whole.slice(0, whole.indexOf('"Cleo"')));
  assert.deepEqual([torn.s.enabled, torn.s.deviceName, torn.s.proxy, torn.s.peers.map((p) => p.name), torn.why], [false, 'Büro', NOWHERE, ['Anna', 'Ben'], 'remote.damagedPeers']);
  assert.deepEqual([torn.saved().identity, torn.saved().peers.length, copies(torn.dir).length], [identity, 2, 1], 'der Ausweis ist derselbe: Sonst müsste sich jede Gegenstelle neu koppeln');
  // Reißt sie erst hinter den Gegenstellen ab, fehlt für die Verbindungen nichts, und sie dürfen an bleiben
  const late = whole.slice(0, whole.lastIndexOf('"looks"')), dir = folder(); fs.writeFileSync(path.join(dir, 'remote.json'), late.replace('"enabled": true', '"enabled": false'));
  const l = hub(dir); assert.deepEqual([l.h.state().peers.length, key(l.h.damage)], [3, 'remote.damagedKept']);
  for (const [text, why, peers] of [
    ['', 'remote.damagedIdentity', 0], ['null', 'remote.damagedIdentity', 0], ['[]', 'remote.damagedIdentity', 0],
    [JSON.stringify({ enabled: true, proxy: NOWHERE, identity: {}, peers: all }), 'remote.damagedIdentity', 3],
    [JSON.stringify({ enabled: true, proxy: NOWHERE, identity: { ...identity, key: 5 }, peers: all }), 'remote.damagedIdentity', 3],
    [JSON.stringify({ enabled: true, proxy: NOWHERE, identity, peers: {} }), 'remote.damagedPeers', 0],
    [JSON.stringify({ enabled: true, proxy: NOWHERE, identity, peers: [all[0], null, { id: 5 }, 'x', all[1]] }), 'remote.damagedPeers', 2],
    [JSON.stringify({ enabled: true, proxy: 'kein Proxy', identity, peers: all }), 'remote.damagedPeers', 3],
    [JSON.stringify({ enabled: true, proxy: 7, identity, peers: all }), 'remote.damagedPeers', 3],
  ] as const) { const r = read(text); assert.deepEqual([r.why, r.s.peers.length, r.s.enabled, r.saved().enabled, copies(r.dir).length], [why, peers, false, false, 1], text.slice(0, 60)); }
  const ok = read(JSON.stringify({ enabled: false, proxy: NOWHERE, codes: null, identity: null })); assert.deepEqual([ok.why, copies(ok.dir)], [undefined, []]);
});

test('Ist kein Platz für die reparierte Datei, bleibt das beschädigte Original an seinem Ort, bis es geht', async () => {
  const dir = folder(), file = path.join(dir, 'werkbank.json'), torn = JSON.stringify(DB).slice(0, 200); fs.writeFileSync(file, torn);
  let s!: InstanceType<typeof Store>;
  await broken('ENOSPC', async () => { s = store(dir); assert.equal(s.db.projects['c:\\kasse'].name, PROJECTS['c:\\kasse'].name); assert.equal(s.disk.trouble?.kind, 'unsaved'); assert.deepEqual([fs.readFileSync(file, 'utf8'), copies(dir), fs.readdirSync(dir)], [torn, [], ['werkbank.json']]); });
  await until('nachgeholt', () => !s.disk.trouble); assert.equal(fs.readFileSync(path.join(dir, s.disk.copy), 'utf8'), torn); assert.ok(JSON.parse(fs.readFileSync(file, 'utf8')).projects['c:\\kasse']);
});

test('Lässt sich eine Datei gar nicht lesen, startet Werkbank nicht mit leerem Bestand: Der erste Klick schriebe darüber', () => {
  const dir = folder(); fs.mkdirSync(path.join(dir, 'werkbank.json')); // ein Ordner an ihrer Stelle, so scheitert das Lesen auf jedem System
  assert.throws(() => store(dir), (e: any) => e.msg?.k === 'main.unreadable'); assert.deepEqual(fs.readdirSync(dir), ['werkbank.json']);
  const d2 = folder(); fs.mkdirSync(path.join(d2, 'remote.json')); assert.throws(() => hub(d2), (e: any) => e.msg?.k === 'main.unreadable');
});

test('Hält beim Start jemand eine Datei fest, sagt der Fehler, welche, und ob ein späterer Versuch hilft: Davon hängt ab, ob der Aufseher den Dienst wieder startet', () => {
  const real = fs.readFileSync, windows = process.platform === 'win32', dir = folder(), of = (name: string): string => path.join(dir, name); for (const n of ['werkbank.json', 'remote.json']) fs.writeFileSync(of(n), '{}');
  /** So oft scheitert das Lesen dieser Datei, bevor es geht */
  const held = (name: string, code: string, times: number, f: () => unknown): any => {
    fs.readFileSync = ((p: unknown, ...rest: [any]) => { if (p === of(name) && times-- > 0) throw Object.assign(new Error(`${code}: open`), { code }); return (real as any)(p, ...rest); }) as typeof fs.readFileSync;
    try { f(); } catch (e) { return e; } finally { fs.readFileSync = real; } return undefined;
  };
  for (const [name, open, codes] of [['werkbank.json', store, ['EBUSY', 'EMFILE', 'ENFILE', 'EAGAIN', 'EIO', 'ESTALE', 'ETIMEDOUT', 'ENOMEM']], ['remote.json', hub, ['EBUSY']]] as const) for (const code of codes) {
    const e = held(name, code, Infinity, () => open(dir)); assert.deepEqual([key(e?.msg), e?.msg.p.file, e?.file, e?.code, e?.passing], ['main.unreadable', of(name), of(name), code, true], `${name} ${code}`);
  }
  // Unter Windows sieht eine Sperre durch den Virenschutz aus wie fehlende Rechte, sonst sind es welche. Ein Ordner an ihrer Stelle vergeht nie
  for (const [code, passing] of [['EPERM', windows], ['EACCES', windows], ['UNKNOWN', windows], ['EISDIR', false], ['ELOOP', false]] as const) { const e = held('werkbank.json', code, Infinity, () => store(dir)); assert.deepEqual([e?.code, e?.passing], [code, passing], code); }
  assert.equal(held('werkbank.json', 'EIO', 3, () => store(dir)), undefined, 'kurz festgehalten: merkt niemand');
});

/* ---------------------------------------------------------------- Kein Platz, festgehalten */

test('Volle Platte: Wer etwas ändert, erfährt es, die Änderung gilt trotzdem und wird nachgeholt', async () => {
  const dir = folder(), file = path.join(dir, 'werkbank.json'), s = store(dir), told: [boolean, Trouble['kind'] | undefined][] = [];
  s.disk.onTrouble = (t) => { told.push([t, s.disk.trouble?.kind]); };
  s.db.keep.alt = true; s.keep(); const before = fs.readFileSync(file, 'utf8');
  await broken('ENOSPC', async () => {
    s.db.keep.neu = true;
    assert.throws(() => s.keep('Ergebnis'), (e) => e instanceof Unsaved && e.value === 'Ergebnis' && key(e.msg) === 'main.diskFull');
    assert.deepEqual([fs.readFileSync(file, 'utf8'), fs.readdirSync(dir)], [before, ['werkbank.json']], 'die alte Datei ist heil, kein halber Rest daneben');
    await wait(50); assert.deepEqual(told, [[true, 'unsaved']], 'einmal, und mit dem Wissen, dass es schon als Antwort kam');
    s.db.keep.noch = true; assert.throws(() => s.keep(), Unsaved, 'auch die nächste Änderung sagt es'); await wait(700); assert.equal(told.length, 1);
  });
  await until('nachgeholt', () => told.length === 2); assert.deepEqual([told[1], s.disk.trouble, JSON.parse(fs.readFileSync(file, 'utf8')).keep], [[false, undefined], undefined, { alt: true, neu: true, noch: true }]);
  // Im Hintergrund ändert niemand etwas, der gerade darauf wartet: Dort wird es zur Meldung
  await broken('ENOSPC', async () => { s.save(); await until('gemeldet', () => told.length === 3); assert.deepEqual(told[2], [false, 'unsaved']); }); await until('wieder gut', () => told.length === 4);
});

test('Hält jemand die Datei kurz fest, merkt es niemand; hört es nicht auf, schon', async () => {
  const dir = folder(), s = store(dir), told: unknown[] = []; s.disk.onTrouble = () => { told.push(s.disk.trouble?.text); };
  const real = fs.renameSync; let left = 2; fs.renameSync = (a, b) => { if (left-- > 0) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' }); real(a, b); };
  try {
    s.db.keep.a = true; assert.equal(s.keep('gut'), 'gut'); left = Infinity; s.save(); await wait(900); assert.deepEqual([told, s.disk.trouble], [[], undefined]);
    assert.throws(() => s.keep(), (e: any) => e instanceof Unsaved && key(e.msg) === 'main.notSaved');
  } finally { fs.renameSync = real; }
});

test('Verbindungen bei voller Platte: Name, Freigabe und Trennen melden es, und eine Kopplung beginnt erst gar nicht', async () => {
  const dir = folder(), a = peer('Anna'), b = peer('Ben'), me = createIdentity(); fs.writeFileSync(path.join(dir, 'remote.json'), JSON.stringify({ enabled: false, deviceName: 'Alt', proxy: NOWHERE, identity: { id: me.id, cert: me.cert, key: me.key }, peers: [a, b] }));
  const { h, file, toasts } = hub(dir), before = fs.readFileSync(file, 'utf8'), saved = () => JSON.parse(fs.readFileSync(file, 'utf8'));
  await broken('ENOSPC', async () => {
    const r = await h.setup({ deviceName: 'Neu' }); assert.equal(r.ok, false); assert.equal(key((r as { error: unknown }).error), 'main.diskFull');
    assert.throws(() => h.update(a.id, { share: { projects: 'keine', ids: [], level: 'lesen' } }), Unsaved); assert.throws(() => h.remove(b.id), Unsaved);
    assert.deepEqual([h.state().deviceName, h.state().peers.map((p) => [p.name, p.share.projects])], ['Neu', [['Anna', 'keine']]], 'es gilt schon'); assert.equal(fs.readFileSync(file, 'utf8'), before);
  });
  await until('nachgeholt', () => !h.disk.trouble); assert.deepEqual([saved().deviceName, saved().peers.map((p: any) => [p.id, p.share.projects])], ['Neu', [[a.id, 'keine']]]); assert.deepEqual(toasts, []);
});

test('Eine Aufnahme schreibt Maus und Tastatur nur mit, wenn jemand es eingeschaltet hat', () => {
  const dir = folder(); assert.equal(store(dir).settings.recorder.inputLog, false);
  const old = folder(); fs.writeFileSync(path.join(old, 'werkbank.json'), '{"settings":{"recorder":{"inputLog":true,"fps":5}}}');
  const r = store(old).settings.recorder; assert.deepEqual([r.inputLog, r.fps, r.cursor], [true, 5, true]);
});
