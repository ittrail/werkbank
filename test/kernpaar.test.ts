/** Zwei Kerne ohne Fenster, gekoppelt über den echten Proxy: So bedient eine Werkbank den Dienst auf einem anderen Rechner. Alles ist echt bis auf die Umgebung. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test as run, type TestContext } from 'node:test';
import { build } from 'esbuild';
import type { Kern } from '../src/kern/kern';
import { bare } from '../src/shared/peer';
import type { Result } from '../src/shared/api';
import type { ShareRule } from '../src/shared/types';
import { NODE } from './node';

const OUT = path.join(import.meta.dirname, 'kernpaar'), HOME = path.join(OUT, 'heim'), PROJECT = path.join(HOME, 'Projekte', 'Leitstand'), ID = '11111111-2222-4333-8444-666666666666', windows = process.platform === 'win32';
// Eigener Benutzerordner, bevor irgendetwas vom Kern geladen ist: Die echten Sitzungen gehen den Test nichts an
process.env.HOME = process.env.USERPROFILE = HOME;
delete process.env.CLAUDE_CONFIG_DIR;
(globalThis as any).require ??= createRequire(import.meta.url); // ws ist CommonJS
const { createKern } = await import('../src/kern/kern'), { nodeHost } = await import('../src/kern/node-host');
const { config } = await import('@proxy/config'), { startProxy } = await import('@proxy/server');

const ALL: ShareRule = { projects: 'alle', ids: [], level: 'arbeiten' }, NOTHING: ShareRule = { projects: 'keine', ids: [], level: 'lesen' }, SIZE = { cols: 101, rows: 31 };
const DATA = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');
/** Dateien, die Claude im Projekt geschrieben hat, und eine Aufnahme dort. Draußen liegt unter jedem dieser Namen das, was niemand sehen darf. */
const WRITTEN: Record<string, string> = { 'Notiz.md': 'Notiz aus dem Projekt', 'Skizze.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>', 'Foto.png': 'Foto aus dem Projekt', 'Leer.md': '' }, SECRET = 'GEHEIM von draußen', TALK = path.join(PROJECT, 'Runde'), OUTSIDE = path.join(HOME, 'privat');
const test = (name: string, f: (t: TestContext) => Promise<void>): unknown => run(name, { timeout: 90_000 }, f);
async function until<T>(what: string, f: () => T | Promise<T>, ms = 20_000): Promise<NonNullable<T>> { for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 40))) { const v = await f(); if (v) return v; if (Date.now() > end) assert.fail(`nicht eingetreten: ${what}`); } }

interface Side { kern: Kern; out: Map<string, string>; /** Zu jedem Stück, wie viel Verlauf danach noch kommt */ left: (number | undefined)[]; remotes: number; toasts: unknown[] }
/** Das Büro ist der Dienst: Er bedient andere und wählt selbst niemanden an */
function side(name: string): Side {
  const s: Side = { kern: undefined!, out: new Map(), left: [], remotes: 0, toasts: [] };
  s.kern = createKern({
    dir: path.join(OUT, name), version: '9.9.9', indexer: path.join(OUT, 'indexer.js'), terminalHost: () => nodeHost(path.join(OUT, 'terminal-host.js')),
    encrypt: (x) => 'probe:' + Buffer.from(x).toString('base64'), decrypt: (x) => Buffer.from(x.slice(6), 'base64').toString(), trash: (f) => fs.promises.rm(f, { recursive: true }), thumb: async (f) => { await new Promise((r) => setTimeout(r, 5)); return typeof f === 'string' ? fs.readFileSync(f) : f; },
    languages: () => ['de-AT'], region: () => 'de-AT', attended: () => false, visible: () => false, resting: () => true, ...(name === 'buero' ? { dials: false } : {}),
    on: { termData: (id, d, left) => { if (d !== '\x1bc') s.left.push(left); s.out.set(id, (d === '\x1bc' ? '' : s.out.get(id) ?? '') + d); }, toast: (_k, m) => { s.toasts.push(m); }, remote: () => { s.remotes++; } },
  });
  return s;
}

let proxy: Awaited<ReturnType<typeof startProxy>>, office: Side, laptop: Side, far = '';
const peer = (s: Side) => s.kern.mixed().remote.peers[0], both = () => peer(office)?.status === 'verbunden' && peer(laptop)?.status === 'verbunden';
before(async () => {
  await fs.promises.rm(OUT, { recursive: true, force: true });
  await build({ entryPoints: ['src/kern/indexer.ts', 'src/kern/terminal-host.ts'], outdir: OUT, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'warning', external: ['node-pty', 'koffi'] });
  const claude = path.join(HOME, '.claude'), pages = path.join(OUT, 'seiten'), timestamp = new Date().toISOString();
  for (const d of [PROJECT, pages, path.join(claude, 'sessions'), path.join(claude, 'projects', 'x')]) fs.mkdirSync(d, { recursive: true });
  fs.writeFileSync(path.join(HOME, '.zshrc'), ''); // sonst fragt zsh unter Linux beim ersten Start nach der Einrichtung und verschluckt das Getippte
  fs.writeFileSync(path.join(pages, 'koppeln.html'), '<!doctype html><title>Koppeln</title>');
  fs.writeFileSync(path.join(claude, 'projects', 'x', `${ID}.jsonl`), ['user', 'assistant'].map((type) => JSON.stringify({ parentUuid: null, cwd: PROJECT, sessionId: ID, type, message: { role: type, content: [{ type: 'text', text: type === 'user' ? 'Wie steht es?' : 'Alles bereit.' }] }, timestamp })).join('\n') + '\n');
  fs.mkdirSync(TALK, { recursive: true }); fs.mkdirSync(OUTSIDE);
  for (const [f, text] of Object.entries(WRITTEN)) { fs.writeFileSync(path.join(PROJECT, f), text); fs.writeFileSync(path.join(OUTSIDE, f), SECRET); }
  for (const f of ['runde_mic.mp3', 'transkript.md']) { fs.writeFileSync(path.join(TALK, f), `Runde ${f}`); fs.writeFileSync(path.join(OUTSIDE, f), SECRET); }
  fs.appendFileSync(path.join(claude, 'projects', 'x', `${ID}.jsonl`), JSON.stringify({ parentUuid: null, cwd: PROJECT, sessionId: ID, type: 'assistant', message: { role: 'assistant', content: Object.keys(WRITTEN).map((f, i) => ({ type: 'tool_use', id: `w${i}`, name: 'Write', input: { file_path: path.join(PROJECT, f), content: 'x' } })) }, timestamp }) + '\n');
  fs.writeFileSync(path.join(claude, 'history.jsonl'), JSON.stringify({ sessionId: ID, display: 'Wie steht es?', timestamp: Date.now() }) + '\n');
  proxy = await startProxy({ ...config({ PORT: '0', DATEN_ORDNER: path.join(OUT, 'proxy') }, pages), log: () => {} });
  // Der Datenordner des Büros liegt auf einer anderen Platte: Alles hier gilt auch dann
  fs.mkdirSync(path.join(OUT, 'platte', 'buero'), { recursive: true }); fs.symlinkSync(path.join(OUT, 'platte', 'buero'), path.join(OUT, 'buero'), 'junction');
  office = side('buero'); laptop = side('notebook');
  for (const [s, deviceName] of [[office, 'Büro'], [laptop, 'Notebook']] as const) {
    s.kern.start();
    // Erst der eigene Proxy, dann einschalten: Mit der Vorgabe wählte der Test den echten an
    const url = `http://127.0.0.1:${proxy.port}`, { enabled } = s.kern.hub.state();
    assert.deepEqual([enabled, await s.kern.call('remoteSetup', [{ deviceName, proxy: url }]), s.kern.hub.state().proxy], [false, { ok: true }, url]);
  }
});
after(async () => { await Promise.all([office?.kern.stop(), laptop?.kern.stop()]); await proxy?.close(); });

test('Koppeln: einladen, beitreten, dieselben Ziffern, beide bestätigen', async () => {
  const id = await office.kern.call('createProject', [{ name: 'Leitstand', root: PROJECT }]);
  const inv = await office.kern.call('remoteInvite', [ALL]) as Result<{ link: string }>;
  assert.ok(inv.ok, JSON.stringify(inv));
  assert.deepEqual(await laptop.kern.call('remoteJoin', [inv.link, NOTHING]), { ok: true });
  const code = await until('Ziffern', () => office.kern.mixed().remote.pairing?.code);
  assert.match(code, /^\d{6}$/); assert.equal(await until('Ziffern drüben', () => laptop.kern.mixed().remote.pairing?.code), code);
  for (const s of [office, laptop]) s.kern.call('remoteConfirm', [true]);
  await until('verbunden', both);
  assert.ok(office.remotes > 1, 'der Dienst erfährt jede Änderung über remote');
  far = (await until('Projekt im Notebook', () => laptop.kern.mixed().projects.find((p) => p.peer && p.name === 'Leitstand'))).id;
  await new Promise((r) => setTimeout(r, 1000)); // so lange brauchte ein Anruf in die andere Richtung höchstens
  assert.deepEqual([peer(office).granted, (laptop.kern.hub as any).host.connected(office.kern.hub.state().deviceId)], [null, false], 'der Dienst wählt niemanden an');
  assert.ok(far.endsWith(`~${id}`)); assert.equal(office.kern.mixed().projects.some((p) => p.peer), false);
});

test('Verlauf lesen und ein Terminal drüben bedienen', async () => {
  const s = await until('Sitzung', () => laptop.kern.mixed().sessions.find((x) => x.projectId === far));
  const h = await laptop.kern.call('history', [s.id]) as { turns: { text: string }[] };
  assert.deepEqual(h.turns.map((x) => x.text), ['Wie steht es?', 'Alles bereit.']);
  const r = await laptop.kern.call('openShell', [{ projectId: far, cwd: PROJECT, ...SIZE }]) as { ok: boolean; ptyId: string };
  assert.ok(r.ok, JSON.stringify(r));
  await laptop.kern.call('viewing', [[r.ptyId], '']);
  await until('Eingabezeile', () => (laptop.out.get(r.ptyId)?.length ?? 0) > 1);
  void laptop.kern.call('write', [r.ptyId, windows ? 'echo ("fern" + (40+2))\r' : 'echo fern$((40+2))\r']);
  await until('Antwort', () => /fern42/.test(laptop.out.get(r.ptyId)!));
  // Wer es eben geöffnet hat, muss der Shell antworten. Beim nächsten Mal ist alles Bisherige Verlauf
  assert.ok(laptop.left.every((x) => x === undefined), String(laptop.left));
  laptop.left.length = 0; await laptop.kern.call('replay', [r.ptyId]); await until('noch einmal', () => laptop.left.includes(0)); assert.match(laptop.out.get(r.ptyId)!, /fern42/); assert.equal(typeof laptop.left[0], 'number');
  const t = office.kern.ptys.list()[0];
  assert.deepEqual([t.cols, t.rows, t.owner, t.watchers.length], [SIZE.cols, SIZE.rows, laptop.kern.hub.state().deviceId, 1]);
  void laptop.kern.call('closeTerm', [r.ptyId]);
  await until('beendet', () => office.kern.ptys.list().every((x) => x.exited));
});

test('Auftrag drüben abschicken: Endet die Freigabe zwischen Einfügen und Enter, bleibt das Enter aus, und so steht es in der Antwort', async () => {
  const t = office.kern.ptys.spawn({ kind: 'claude', file: NODE, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: PROJECT, projectId: bare(far), sessionId: ID, ...SIZE }), out: string[] = [], write = office.kern.ptys.write;
  await until('Prozess', () => t.pid); const file = path.join(HOME, '.claude', 'sessions', `${t.pid}.json`), id = peer(office).id, sent = (): string[] => out.splice(0).map((d) => d.replace(/\x1b\[20[01]~/g, '|'));
  const says = (status: string): void => fs.writeFileSync(file, JSON.stringify({ pid: t.pid, sessionId: ID, cwd: PROJECT, status, startedAt: Date.now() })), submit = (x: string): Promise<unknown> => laptop.kern.call('submit', [far.slice(0, far.indexOf('~') + 1) + t.id, x]) as Promise<unknown>;
  office.kern.ptys.write = (i, d, v) => { if (i === t.id) out.push(d); write.call(office.kern.ptys, i, d, v); };
  try {
    says('waiting'); await assert.rejects(submit('x'), (e: any) => e.msg?.k === 'remote.errAsks'); assert.deepEqual(sent(), []);
    says('idle'); assert.equal(await submit('Bitte weiter'), 'sent'); assert.deepEqual(sent(), ['|Bitte weiter|', '\r']); assert.equal(t.owner, laptop.kern.hub.state().deviceId);
    const r = submit('noch etwas'); await until('eingefügt', () => out.length); office.kern.call('remoteUpdate', [id, { share: { ...ALL, level: 'lesen' } }]);
    assert.equal(await r, 'pasted'); assert.deepEqual(sent(), ['|noch etwas|']); await assert.rejects(submit('x')); assert.deepEqual(sent(), []);
  } finally { office.kern.call('remoteUpdate', [id, { share: ALL }]); office.kern.ptys.write = write; office.kern.call('closeTerm', [t.id]); fs.rmSync(file, { force: true }); }
  await until('beendet', () => t.exited); await until('wieder arbeiten', () => peer(laptop)?.granted?.level === 'arbeiten');
});

test('Sitzung drüben mit einer Nachricht wecken, die dort schon läuft: Sie kommt an, oder der Entwurf kommt zurück; steht sie schon im Eingabefeld, ist es kein Fehler', async () => {
  const t = office.kern.ptys.spawn({ kind: 'claude', file: NODE, args: ['-e', 'setInterval(() => {}, 1000)'], cwd: PROJECT, projectId: bare(far), sessionId: ID, ...SIZE }), out: string[] = [], write = office.kern.ptys.write;
  await until('Prozess', () => t.pid); const file = path.join(HOME, '.claude', 'sessions', `${t.pid}.json`), id = peer(office).id, tag = far.slice(0, far.indexOf('~') + 1), sent = (): string[] => out.splice(0).map((d) => d.replace(/\x1b\[20[01]~/g, '|'));
  const says = (status: string): void => fs.writeFileSync(file, JSON.stringify({ pid: t.pid, sessionId: ID, cwd: PROJECT, status, startedAt: Date.now() })), open = (prompt: string): Promise<any> => laptop.kern.call('openSession', [{ sessionId: tag + ID, prompt, ...SIZE }]) as Promise<any>;
  office.kern.ptys.write = (i, d, v) => { if (i === t.id) out.push(d); write.call(office.kern.ptys, i, d, v); };
  try {
    says('waiting'); let r = await open('x'); assert.deepEqual([r.ok, r.error?.k], [false, 'remote.errAsks']); assert.deepEqual(sent(), []);
    says('idle'); assert.deepEqual(await open('Bitte weiter'), { ok: true, ptyId: tag + t.id }); assert.deepEqual(sent(), ['|Bitte weiter|', '\r']); assert.equal(t.owner, laptop.kern.hub.state().deviceId);
    // Die Freigabe endet zwischen Einfügen und Enter: Der Text steht dort, ein zurückgegebener Entwurf ginge ein zweites Mal hinaus
    const p = open('noch etwas'); await until('eingefügt', () => out.length); office.kern.call('remoteUpdate', [id, { share: { ...ALL, level: 'lesen' } }]); assert.deepEqual(await p, { ok: true, ptyId: tag + t.id, pasted: true }); assert.deepEqual(sent(), ['|noch etwas|']);
    office.kern.call('remoteUpdate', [id, { share: ALL }]); await until('wieder arbeiten', () => peer(laptop)?.granted?.level === 'arbeiten');
    // Und endet sie, während die Nachricht noch auf den Start wartet, geht nichts hinaus
    fs.rmSync(file); t.startedAt = Date.now(); const q = open('zu spät'); await new Promise((f) => setTimeout(f, 500)); office.kern.call('remoteUpdate', [id, { share: { ...ALL, level: 'lesen' } }]); says('idle'); r = await q; assert.equal(r.ok, false); assert.deepEqual(sent(), []); await until('Stufe bekannt', () => peer(laptop)?.granted?.level === 'lesen');
  } finally { office.kern.call('remoteUpdate', [id, { share: ALL }]); office.kern.ptys.write = write; office.kern.call('closeTerm', [t.id]); fs.rmSync(file, { force: true }); }
  await until('beendet', () => t.exited); await until('wieder arbeiten', () => peer(laptop)?.granted?.level === 'arbeiten');
});

test('Terminal in einem Ordner, den es nicht gibt: Von drüben geht es nicht stattdessen im Benutzerordner auf, am eigenen PC schon', async () => {
  const o = { projectId: far, cwd: path.join(PROJECT, 'weg'), ...SIZE }, no = await laptop.kern.call('openShell', [o]) as { ok: boolean; error: { k: string } };
  assert.deepEqual([no.ok, no.error.k], [false, 'main.folderGone']); assert.ok(office.kern.ptys.list().every((x) => x.exited));
  const r = await office.kern.call('openShell', [{ ...o, projectId: bare(far) }]) as { ok: boolean; ptyId: string };
  assert.ok(r.ok); office.kern.call('closeTerm', [r.ptyId]); await until('beendet', () => office.kern.ptys.list().every((x) => x.exited));
});

test('Dateien: hinüber ablegen, von drüben ansehen, Ordner auswählen', async () => {
  const there = await laptop.kern.addImage(far, DATA);
  assert.ok(there.startsWith(path.join(OUT, 'buero'))); assert.ok(fs.readFileSync(there).equals(DATA));
  const a = await until('Asset im Notebook', () => laptop.kern.mixed().assets.find((x) => x.projectId === far && x.size === DATA.length));
  for (const kind of ['asset', 'thumb'] as const) {
    const f = await laptop.kern.hub.fileOf(kind, a.id), parts: Buffer[] = [];
    for await (const d of f.body) parts.push(d as Buffer);
    assert.ok(Buffer.concat(parts).equals(DATA), kind); assert.equal(f.type, 'image/png');
  }
  const f = await laptop.kern.call('folders', [{ projectId: far }, path.dirname(PROJECT)]) as { dirs: string[] };
  assert.deepEqual(f.dirs.map((d) => path.basename(d)), ['Leitstand']);
});

/** Was das Notebook bekommt, als Text. Eine Absage ist auch eine Antwort. */
async function got(kind: 'asset' | 'thumb' | 'meeting', id: string, rel?: string, range?: string): Promise<string> {
  const f = await laptop.kern.hub.fileOf(kind, id, rel, range), parts: Buffer[] = [];
  for await (const d of f.body) parts.push(d as Buffer);
  return Buffer.concat(parts).toString('utf8');
}
const asset = (name: string): Promise<string> => until(name, () => laptop.kern.mixed().assets.find((x) => x.projectId === far && x.name === name)).then((x) => x.id);
const thumbs = path.join(OUT, 'buero', 'cache', 'vorschau');

test('Ablage: Was dort eine Verknüpfung nach draußen ist, sieht nur der eigene PC', async (t) => {
  if (windows) return t.skip('Verknüpfungen auf Dateien darf unter Windows nur der Administrator anlegen');
  const link = path.join(office.kern.store.projectDir(bare(far), 'Leitstand', 'Assets'), 'Verweis.md');
  fs.symlinkSync(path.join(OUTSIDE, 'Notiz.md'), link); office.kern.refresh('finds');
  const id = await asset('Verweis.md');
  assert.equal(await office.kern.call('assetText', [bare(id)]), SECRET);
  await assert.rejects(got('asset', id)); await assert.rejects(got('thumb', id)); assert.equal(await laptop.kern.call('assetText', [id]), '');
  fs.rmSync(link); office.kern.refresh('finds');
});

test('Wettlauf: Tauscht jemand die Datei gegen eine Verknüpfung nach draußen, geht trotzdem nur hinaus, was geprüft wurde', async (t) => {
  if (windows) return t.skip('Verknüpfungen auf Dateien darf unter Windows nur der Administrator anlegen');
  assert.ok(office.kern.linkMeeting(bare(far), TALK));
  const talk = (await until('Aufnahme', () => laptop.kern.mixed().meetings.find((m) => m.projectId === far && m.name === 'Runde'))).id;
  const ways: [string, string, () => Promise<string>][] = [
    [path.join(PROJECT, 'Notiz.md'), WRITTEN['Notiz.md'], async () => got('asset', await asset('Notiz.md'))],
    [path.join(PROJECT, 'Skizze.svg'), WRITTEN['Skizze.svg'], async () => got('thumb', await asset('Skizze.svg'))],
    [path.join(PROJECT, 'Foto.png'), WRITTEN['Foto.png'], async () => got('thumb', await asset('Foto.png'))],
    [path.join(PROJECT, 'Notiz.md'), WRITTEN['Notiz.md'], async () => String(await laptop.kern.call('assetText', [await asset('Notiz.md')]))],
    [path.join(TALK, 'runde_mic.mp3'), 'Runde runde_mic.mp3', () => got('meeting', talk, 'runde_mic.mp3')],
    [path.join(TALK, 'transkript.md'), 'Runde transkript.md', async () => String(await laptop.kern.call('meetingText', [talk]))],
  ];
  const native = fs.realpathSync.native, leaks: string[] = [];
  for (const [i, [file, good, get]] of ways.entries()) for (const back of [false, true]) {
    const swap = (): void => { fs.renameSync(file, file + '.echt'); fs.symlinkSync(path.join(OUTSIDE, path.basename(file)), file); }, undo = (): void => { fs.rmSync(file); fs.renameSync(file + '.echt', file); };
    // Der Tausch fällt genau zwischen zwei Schritte: nach dem ersten Blick auf den Pfad, nach dem zweiten und so fort, bis keiner mehr kommt. Mit back liegt vor dem nächsten Blick alles wieder da wie zuvor.
    for (let n = 1, looks = n; looks >= n; n++) {
      assert.ok(n < 20); looks = 0; fs.rmSync(thumbs, { recursive: true, force: true });
      fs.realpathSync.native = ((p: string) => {
        if (p !== file) return native(p);
        if (back && looks === n) undo();
        const end = native(p);
        if (++looks === n) swap();
        return end;
      }) as typeof native;
      const text = await get().catch(() => 'abgelehnt'), how = `Weg ${i + 1}, Tausch nach Blick ${n}${back ? ' und zurück' : ''}`;
      fs.realpathSync.native = native;
      if (fs.existsSync(file + '.echt')) undo();
      if (text.includes('GEHEIM')) leaks.push(how); else if (looks < n) assert.equal(text, good, how); else assert.ok([good, '', 'abgelehnt'].includes(text), `${how}: ${text}`);
    }
  }
  assert.deepEqual(leaks, []);
});

test('Vorschau: Was die eigene Oberfläche über eine Verknüpfung nach draußen angelegt hat, bekommt keine Gegenstelle', async (t) => {
  if (windows) return t.skip('Verknüpfungen auf Dateien darf unter Windows nur der Administrator anlegen');
  const file = path.join(PROJECT, 'Foto.png'), id = await asset('Foto.png'), local = bare(id);
  fs.rmSync(thumbs, { recursive: true, force: true }); fs.utimesSync(file, 1000, 1000); fs.renameSync(file, file + '.echt'); fs.symlinkSync(path.join(OUTSIDE, 'Foto.png'), file);
  assert.ok(await office.kern.file('thumb', local));
  await assert.rejects(got('thumb', id));
  fs.rmSync(file); fs.renameSync(file + '.echt', file);
  assert.equal(await got('thumb', id), WRITTEN['Foto.png']);
});

test('Nach jeder Antwort ist die Datei wieder zu, auch ohne Inhalt, bei falschem Bereich und nach einem Abbruch', async (t) => {
  if (windows) return t.skip('/dev/fd gibt es unter Windows nicht');
  const open = (): number => fs.readdirSync('/dev/fd').length, big = path.join(PROJECT, 'Notiz.md');
  const [note, none] = [await asset('Notiz.md'), await asset('Leer.md')], before = open();
  for (let i = 0; i < 40; i++) {
    assert.equal(await got('asset', note, undefined, 'bytes=6-8'), 'aus'); assert.equal(await got('asset', note, undefined, 'bytes=999-'), ''); assert.equal(await got('asset', none), '');
  }
  fs.writeFileSync(big, Buffer.alloc(30 << 20, 97));
  for (let i = 0; i < 20; i++) { const f = await laptop.kern.hub.fileOf('asset', note); await new Promise((r) => f.body.once('readable', r)); f.body.destroy(); }
  fs.writeFileSync(big, WRITTEN['Notiz.md']);
  await until('alles wieder zu', () => open() <= before + 4);
});

test('Terminal, wo kein Ordner ist: Auch eine Datei, eine tote Verknüpfung und ein eben gelöschter Ordner öffnen von drüben nichts', async () => {
  const gone = path.join(PROJECT, 'eben-noch'), dead = path.join(PROJECT, 'tot'), started: string[] = []; fs.mkdirSync(gone); fs.rmdirSync(gone); fs.symlinkSync(path.join(PROJECT, 'nirgends'), dead, 'junction');
  for (const cwd of [gone, dead, path.join(dead, 'tief'), path.join(PROJECT, 'Notiz.md')]) {
    const r = await laptop.kern.call('openShell', [{ projectId: far, cwd, ...SIZE }]) as { ok: boolean; ptyId?: string };
    if (r.ok) { started.push(path.relative(PROJECT, cwd)); office.kern.call('closeTerm', [bare(r.ptyId!)]); }
  }
  fs.unlinkSync(dead); await until('beendet', () => office.kern.ptys.list().every((x) => x.exited));
  assert.deepEqual(started, []);
});

test('Hierher verschobene Sitzung: Fehlt ihr Ordner, nennt die Absage einer Gegenstelle nicht, wo das ausgeblendete Projekt lag', async () => {
  const hidden = path.join(HOME, 'Projekte', 'Ausgeblendet'), id = ID.replace(/6{12}$/, '777777777777'), log = path.join(HOME, '.claude', 'projects', 'x', `${id}.jsonl`); fs.mkdirSync(hidden);
  fs.writeFileSync(log, ['user', 'assistant'].map((type) => JSON.stringify({ parentUuid: null, cwd: hidden, sessionId: id, type, message: { role: type, content: [{ type: 'text', text: 'Hallo' }] }, timestamp: new Date().toISOString() })).join('\n') + '\n');
  fs.appendFileSync(path.join(HOME, '.claude', 'history.jsonl'), JSON.stringify({ sessionId: id, display: 'Hallo', timestamp: Date.now(), project: hidden }) + '\n');
  const p = await office.kern.call('createProject', [{ name: 'Ausgeblendet', root: hidden }]) as string;
  await until('Sitzung im Büro', () => office.kern.mixed().sessions.some((x) => x.id === id), 40_000);
  office.kern.call('moveSession', [id, bare(far)]); office.kern.call('updateProject', [p, { hidden: true }]);
  const s = await until('Sitzung im Notebook', () => laptop.kern.mixed().sessions.find((x) => bare(x.id) === id && x.projectId === far));
  assert.equal(s.cwd, PROJECT, 'im Stand steht der Ordner des Projekts');
  fs.rmdirSync(hidden);
  const no = await laptop.kern.call('openSession', [{ sessionId: s.id, ...SIZE }]) as { ok: boolean };
  assert.equal(no.ok, false); assert.doesNotMatch(JSON.stringify(no), /Ausgeblendet/);
});

test('Ausgeblendetes Projekt, das über eine Verknüpfung in einem freigegebenen liegt: Der Kern findet es heraus, und von drüben ist es zu', async () => {
  const inner = path.join(PROJECT, 'Innen'), link = path.join(HOME, 'Projekte', 'Verweis'), file = path.join(inner, 'Innen.md'), seen = () => laptop.kern.mixed().assets.find((x) => x.projectId === far && x.name === 'Innen.md');
  fs.mkdirSync(inner); fs.mkdirSync(link); fs.writeFileSync(file, 'von innen');
  fs.appendFileSync(path.join(HOME, '.claude', 'projects', 'x', `${ID}.jsonl`), JSON.stringify({ parentUuid: null, cwd: PROJECT, sessionId: ID, type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'innen', name: 'Write', input: { file_path: file, content: 'x' } }] }, timestamp: new Date().toISOString() }) + '\n');
  const { id: doc } = await until('Datei im Notebook', seen, 40_000); assert.equal(await got('asset', doc), 'von innen');
  // Beim Anlegen ist er noch ein Ordner: Für eine Verknüpfung nähme der Kern unter Linux und macOS gleich ihr Ziel
  const made = office.kern.call('createProject', [{ name: 'Verweis', root: link }]) as Promise<string>; fs.rmdirSync(link); fs.symlinkSync(inner, link, 'junction');
  const id = await made; await office.kern.call('updateProject', [id, { hidden: true }]);
  await until('aufgelöst', () => office.kern.local().projects.find((p) => p.id === id)?.ways?.length);
  await until('weg', () => !seen()); await assert.rejects(got('asset', doc)); assert.ok(office.kern.local().assets.some((x) => x.name === 'Innen.md'), 'hier steht sie noch');
  assert.doesNotMatch(JSON.stringify(laptop.kern.mixed().projects), /ways|Verweis/); fs.unlinkSync(link);
});

test('Nur ansehen gilt sofort, und nach einem Neustart steht die Verbindung von selbst', async () => {
  const id = laptop.kern.hub.state().deviceId;
  office.kern.call('remoteUpdate', [id, { share: { ...ALL, level: 'lesen' } }]);
  await until('Recht drüben', () => peer(laptop)?.granted?.level === 'lesen');
  const no = await laptop.kern.call('openShell', [{ projectId: far, cwd: PROJECT, ...SIZE }]) as Result;
  assert.equal(no.ok, false); assert.equal(office.kern.ptys.list().filter((x) => !x.exited).length, 0);
  await office.kern.stop();
  await until('offline', () => peer(laptop)?.status !== 'verbunden');
  assert.ok(laptop.kern.mixed().projects.find((p) => p.id === far)?.offline);
  office = side('buero'); office.kern.start();
  await until('wieder verbunden', both, 40_000);
  assert.equal(peer(office)?.share.level, 'lesen');
});

test('Trennen wirkt auf beiden Seiten', async () => {
  laptop.kern.call('remoteRemove', [office.kern.hub.state().deviceId]);
  await until('weg', () => !peer(laptop) && !laptop.kern.mixed().projects.some((p) => p.peer));
  await until('drüben gemeldet', () => peer(office)?.status === 'getrennt');
});
