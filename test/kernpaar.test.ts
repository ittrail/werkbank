/** Zwei Kerne ohne Fenster, gekoppelt über den echten Proxy: So bedient eine Werkbank den Dienst auf einem anderen Rechner. Alles ist echt bis auf die Umgebung. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { after, before, test as run, type TestContext } from 'node:test';
import { build } from 'esbuild';
import { norm, projectRootFor } from '../src/shared/projects';
import type { Kern } from '../src/kern/kern';
import { bare } from '../src/shared/peer';
import type { Result } from '../src/shared/api';
import type { AnswerHit, FileList, History, ShareRule } from '../src/shared/types';
import type { FileKind } from '../src/remote/types';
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

interface Side { kern: Kern; out: Map<string, string>; /** Zu jedem Stück, wie viel Verlauf danach noch kommt */ left: (number | undefined)[]; whole: string[]; remotes: number; toasts: unknown[] }
/** Das Büro ist der Dienst: Er bedient andere und wählt selbst niemanden an */
function side(name: string): Side {
  const s: Side = { kern: undefined!, out: new Map(), left: [], whole: [], remotes: 0, toasts: [] };
  s.kern = createKern({
    dir: path.join(OUT, name), version: '9.9.9', indexer: path.join(OUT, 'indexer.js'), ...(name === 'buero' ? { counter: path.join(OUT, 'zaehler.js') } : {}), terminalHost: () => nodeHost(path.join(OUT, 'terminal-host.js')),
    encrypt: (x) => 'probe:' + Buffer.from(x).toString('base64'), decrypt: (x) => Buffer.from(x.slice(6), 'base64').toString(), trash: (f) => fs.promises.rm(f, { recursive: true }), thumb: async (f) => { await new Promise((r) => setTimeout(r, 5)); return typeof f === 'string' ? fs.readFileSync(f) : f; },
    languages: () => ['de-AT'], region: () => 'de-AT', attended: () => false, visible: () => false, resting: () => true, ...(name === 'buero' ? { dials: false } : {}),
    on: { termData: (id, d, left, whole) => { if (whole) { s.whole.push(d); return; } if (d !== '\x1bc') s.left.push(left); s.out.set(id, (d === '\x1bc' ? '' : s.out.get(id) ?? '') + d); }, toast: (_k, m) => { s.toasts.push(m); }, remote: () => { s.remotes++; } },
  });
  return s;
}

let proxy: Awaited<ReturnType<typeof startProxy>>, office: Side, laptop: Side, far = '';
const peer = (s: Side) => s.kern.mixed().remote.peers[0], both = () => peer(office)?.status === 'verbunden' && peer(laptop)?.status === 'verbunden';
before(async () => {
  await fs.promises.rm(OUT, { recursive: true, force: true });
  await build({ entryPoints: ['src/kern/indexer.ts', 'src/kern/zaehler.ts', 'src/kern/terminal-host.ts'], outdir: OUT, bundle: true, platform: 'node', format: 'cjs', target: 'node22', logLevel: 'warning', external: ['node-pty', 'koffi'] });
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
  laptop.left.length = 0; void laptop.kern.call('showTerm', [r.ptyId]); assert.deepEqual([laptop.whole, laptop.left], [[''], []], 'Ab hier gilt der Strom von drüben'); await until('noch einmal', () => laptop.left.includes(0)); assert.match(laptop.out.get(r.ptyId)!, /fern42/); assert.equal(typeof laptop.left[0], 'number');
  const t = office.kern.ptys.list()[0];
  assert.deepEqual([t.cols, t.rows, t.owner, t.watchers.length], [SIZE.cols, SIZE.rows, laptop.kern.hub.state().deviceId, 1]);
  void laptop.kern.call('closeTerm', [r.ptyId]);
  await until('beendet', () => office.kern.ptys.list().every((x) => x.exited));
});

test('Subagents drüben: can sagt, dass es sie gibt, und ihr Verlauf kommt nur zu einer Sitzung, die freigegeben ist', async () => {
  assert.ok(['agenten', 'dateien'].every((x) => peer(laptop)?.can?.includes(x)));
  const dir = path.join(HOME, '.claude', 'projects', 'x', ID, 'subagents'), row = (type: string, text: string): string => JSON.stringify({ parentUuid: null, isSidechain: true, agentId: 'a1', type, message: { role: type, content: [{ type: 'text', text }] }, timestamp: '2026-01-01T10:00:00Z' });
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(path.join(dir, 'agent-a1.jsonl'), `${row('user', 'Zähl die Stützen')}\n${row('assistant', 'Sieben')}\n`); fs.writeFileSync(path.join(dir, 'agent-a1.meta.json'), '{}');
  const s = laptop.kern.mixed().sessions.find((x) => bare(x.id) === ID)!, h = await laptop.kern.call('agentHistory', [s.id, 'a1']) as History; assert.deepEqual(h.turns.map((x) => [x.role, x.text]), [['du', 'Zähl die Stützen'], ['claude', 'Sieben']]);
  assert.deepEqual(await laptop.kern.call('agentHistory', [s.id, 'gibt-es-nicht']), { turns: [], before: 0 }); assert.deepEqual((await laptop.kern.call('agentHistory', [s.id, '../agent-a1']) as History).turns, []);
});

test('Verbrauch und Limits von drüben: Das Notebook fragt, das Büro rechnet mit der Regel, die gerade gilt', async () => {
  const id = peer(office).id, there = peer(laptop).id, now = Date.now(), dir = path.join(HOME, '.claude', 'projects', 'x'), share = (o: Partial<ShareRule>): unknown => office.kern.call('remoteUpdate', [id, { share: { ...ALL, ...o } }]);
  const line = (key: string, cwd: string, out: number): string => JSON.stringify({ parentUuid: null, cwd, type: 'assistant', timestamp: new Date().toISOString(), message: { id: key, model: 'claude-opus-5-6', content: [], usage: { input_tokens: 1, output_tokens: out } } }) + '\n';
  fs.appendFileSync(path.join(dir, `${ID}.jsonl`), line('m1', PROJECT, 30)); fs.mkdirSync(path.join(dir, ID, 'subagents'), { recursive: true }); fs.writeFileSync(path.join(dir, ID, 'subagents', 'agent-1.jsonl'), line('m2', PROJECT, 12)); fs.writeFileSync(path.join(dir, 'sonst.jsonl'), line('m3', path.join(HOME, 'Projekte', 'Anderes'), 500));
  const usage = (s: Side, to: string): Promise<any> => s.kern.call('usage', [to, [now - 3_600_000 * 2, now + 3_600_000]]) as Promise<any>;
  await until('gezählt', async () => (await usage(office, '')).bars[0]?.[0] === 542); assert.equal((await usage(laptop, '')).bars[0][0], 0, 'das Notebook zählt hier selbst nichts');
  let u = await usage(laptop, there); assert.deepEqual([u.bars, u.ready], [[[542, 12, 3, 0, 0]], 1]); assert.deepEqual(u.projects.find((p: any) => p.id === far), { id: far, name: 'Leitstand', sum: [42, 12, 2, 0, 0] }); assert.ok(u.sessions.every((x: any) => x.id.startsWith(far.slice(0, far.indexOf('~') + 1))));
  const report = path.join(OUT, 'buero', 'cache', 'limits', 'probe.json'); fs.writeFileSync(report, JSON.stringify({ session_id: ID, cost: { total_api_duration_ms: 5 }, rate_limits: { seven_day: { used_percentage: 21, resets_at: Math.floor(now / 1000) + 9999 } } }));
  await until('Konto im Notebook', () => laptop.kern.mixed().accounts.length); assert.deepEqual(laptop.kern.mixed().accounts.map((a) => [a.on, a.limits.map((l) => [l.kind, l.used])]), [[[there], [['seven_day', 21]]]]); assert.equal(peer(laptop).granted!.limits, true);
  try {
    share({ projects: 'auswahl', ids: [bare(far)] }); await until('nur noch ein Projekt', () => peer(laptop).granted!.projects === 'auswahl'); await until('keine Limits mehr', () => !laptop.kern.mixed().accounts.length); assert.equal(peer(laptop).granted!.limits, false);
    u = await usage(laptop, there); assert.deepEqual([u.bars[0], u.projects.map((p: any) => p.id)], [[42, 12, 2, 0, 0], [far]]);
    // Ausgeblendet, und den Verlauf hat Claude Code schon gelöscht: Im Stand steht das Projekt nicht mehr, gezählt ist es noch, und hinaus darf es nicht
    share({}); await until('wieder alles', () => peer(laptop).granted!.projects === 'alle'); const id = (p: string): string => norm(projectRootFor(p, office.kern.store.settings.roots)), gone = path.join(HOME, 'Projekte', 'Versteckt'), key = id(gone), db = office.kern.store.db.projects;
    fs.mkdirSync(path.join(dir, 'weg', 'subagents'), { recursive: true }); fs.writeFileSync(path.join(dir, 'weg', 'subagents', 'agent-9.jsonl'), line('m9', gone, 1000));
    await until('auch das gezählt', async () => (await usage(laptop, there)).bars[0][0] === 1542, 15_000); assert.ok(!office.kern.mixed().projects.some((p) => p.id === key));
    db[key] = { hidden: true }; u = await usage(laptop, there); assert.equal(u.bars[0][0], id(path.join(HOME, 'Projekte', 'Anderes')) === key ? 42 : 542, 'liegt das andere im selben Projekt, fehlt es auch'); assert.equal((await usage(office, '')).bars[0][0], 1542); delete db[key];
  } finally { share({}); await until('wieder alles', () => peer(laptop).granted!.projects === 'alle' && laptop.kern.mixed().accounts.length); }
});

test('Suche in Antworten: hier und drüben, mit dem Weg zur Stelle, und nur, was freigegeben ist', async () => {
  const ask = (s: Side, q: string): Promise<AnswerHit[]> => s.kern.call('searchAnswers', [q]) as Promise<AnswerHit[]>, id = peer(office).id;
  await until('im Index', async () => (await ask(office, 'alles BEREIT')).length); assert.equal(office.kern.mixed().answersReady, 1);
  const [h] = await ask(laptop, 'alles bereit'); assert.deepEqual([bare(h.sessionId), h.text, h.exact], [ID, 'Alles bereit.', true]); assert.ok(h.sessionId.startsWith('@'));
  const r = await laptop.kern.call('history', [h.sessionId, h.before]) as History; assert.ok(r.turns.some((x) => x.role === 'claude' && x.at === h.at));
  // Wer weitertippt, bekommt auf die alte Frage nichts mehr
  const [old, now] = await Promise.all([ask(office, 'alles'), ask(office, 'alles bereit')]); assert.deepEqual([old.length, now.length], [0, 1]);
  try { office.kern.call('remoteUpdate', [id, { share: { ...ALL, projects: 'auswahl', ids: ['gibt es nicht'] } }]); await until('nichts mehr freigegeben', () => peer(laptop).granted!.projects === 'auswahl'); assert.deepEqual(await ask(laptop, 'alles bereit'), []); assert.equal((await ask(office, 'alles bereit')).length, 1); }
  finally { office.kern.call('remoteUpdate', [id, { share: ALL }]); await until('wieder alles', () => peer(laptop).granted!.projects === 'alle' && laptop.kern.mixed().projects.some((p) => p.id === far)); }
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

test('Zwei Geräte an einer Sitzung: Eine Taste gilt nur der Frage, die ihr Gerät zeigt, nie der nächsten, die dort noch niemand gesehen hat', async () => {
  // Das Terminal malt, was man ihm schickt; seine Eingaben hält der Test fest
  const t = office.kern.ptys.spawn({ kind: 'claude', file: NODE, args: ['-e', 'process.stdin.setRawMode?.(true); process.stdin.on("data", (d) => process.stdout.write(String(d)))'], cwd: PROJECT, projectId: bare(far), sessionId: ID, ...SIZE }), out: string[] = [], write = office.kern.ptys.write;
  await until('Prozess', () => t.pid); const file = path.join(HOME, '.claude', 'sessions', `${t.pid}.json`), id = far.slice(0, far.indexOf('~') + 1) + t.id, sent = (): string[] => out.splice(0), pause = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
  let at = Date.now(); const says = (status: string): void => { at = Math.max(at + 1, Date.now()); fs.writeFileSync(file, JSON.stringify({ pid: t.pid, sessionId: ID, cwd: PROJECT, status, statusUpdatedAt: at, startedAt: t.startedAt })); };
  const farKey = (x: string): void => { void laptop.kern.call('write', [id, x]); }, hereKey = (x: string): void => { void office.kern.call('write', [t.id, x]); };
  const told = (): string[] => laptop.toasts.splice(0).map((m: any) => m.k), mark = (): string => (laptop.kern.hub as any).fars.values().next().value.client.readers.get(t.id)?.asks;
  office.kern.ptys.write = (i, d, v) => { if (i === t.id) { out.push(d); (office.kern.ptys as any).ev.typed(t, v ?? ''); } else write.call(office.kern.ptys, i, d, v); };
  // Gemalt wird am Zähler vorbei: Es ist die Ausgabe von Claude, keine Eingabe
  const ask = async (x: string): Promise<void> => { says('waiting'); (office.kern.ptys as any).take((office.kern.ptys as any).terms.get(t.id), x); };
  try {
    says('busy'); void laptop.kern.call('viewing', [[id], '']); await until('sieht zu', () => peer(office).watching === 1); told();
    // Solange nichts gefragt wird, tippt man wie immer
    farKey('a'); await until('getippt', () => out.length); assert.deepEqual(sent(), ['a']);
    // Eben aufgegangen: Wer da gerade tippt, hat die Frage nicht gelesen
    await ask('Frage 1'); farKey('1'); await until('gemeldet', () => laptop.toasts.length); assert.deepEqual([sent(), told()], [[], ['remote.errTypedAsked']]);
    const first = await until('Frage 1 steht da', mark); assert.match(laptop.out.get(id)!, /Frage 1$/); farKey('1'); await until('beantwortet', () => out.length); assert.deepEqual([sent(), mark()], [['1'], first], 'die eigene Taste entwertet nichts, sonst käme beim Tippen jedes zweite Zeichen zurück');
    // Dieses Fenster antwortet zuerst, und Claude fragt gleich weiter: Die späte Taste vom anderen Gerät gälte Frage 2
    await ask('Frage 2'); const second = await until('Frage 2 steht da', () => mark() !== first && mark()); hereKey('1'); assert.deepEqual(sent(), ['1']); farKey('1'); await until('gemeldet', () => laptop.toasts.length); assert.deepEqual([sent(), told()], [[], ['remote.errTypedAsked']]);
    await ask('Frage 3'); farKey('\r'); await until('gemeldet', () => laptop.toasts.length); assert.deepEqual([sent(), told()], [[], ['remote.errTypedAsked']]);
    // Und umgekehrt: Antwortet das andere Gerät, wartet dieses Fenster, bis die nächste Frage dasteht
    await until('Frage 3 steht da', () => mark() && mark() !== second); farKey('2'); await until('beantwortet', () => out.length); assert.deepEqual(sent(), ['2']); await ask('Frage 4'); hereKey('1'); assert.deepEqual(sent(), []); await pause(400); hereKey('1'); assert.deepEqual(sent(), ['1']);
    // Eben beantwortet, und Claude arbeitet: Die späte 1 stünde sonst am Anfang des nächsten Auftrags. Danach tippt man wieder wie immer
    says('busy'); farKey('1'); await until('gemeldet', () => laptop.toasts.length); assert.deepEqual([sent(), told()], [[], ['remote.errTypedAsked']]); await until('drüben fragt nichts mehr', () => mark() === ''); farKey('weiter'); await until('getippt', () => out.length); assert.deepEqual(sent(), ['weiter']);
    // Was das Terminal selbst antwortet, ist keine Eingabe
    await ask('Frage 5'); farKey('\x1b[I'); await until('durchgelassen', () => out.length); assert.deepEqual([sent(), told()], [['\x1b[I'], []]);
  } finally { void laptop.kern.call('viewing', [[], '']); office.kern.ptys.write = write; office.kern.call('closeTerm', [t.id]); fs.rmSync(file, { force: true }); }
  await until('beendet', () => t.exited);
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
async function got(kind: FileKind, id: string, rel?: string, range?: string): Promise<string> {
  const f = await laptop.kern.hub.fileOf(kind, id, rel, range), parts: Buffer[] = [];
  for await (const d of f.body) parts.push(d as Buffer);
  return Buffer.concat(parts).toString('utf8');
}
const asset = (name: string): Promise<string> => until(name, () => laptop.kern.mixed().assets.find((x) => x.projectId === far && x.name === name)).then((x) => x.id);
const thumbs = path.join(OUT, 'buero', 'cache', 'vorschau');

test('Ordner eines Projekts drüben: ansehen, lesen, öffnen. Verknüpfungen hinaus sind zu, und ein Programm öffnet er nicht', async () => {
  const at = (...p: string[]): string => path.join(PROJECT, 'ordner', ...p), list = async (dir: string) => await laptop.kern.call('listFiles', [far, dir]) as FileList, text = (f: string) => laptop.kern.call('fileText', [far, f]) as Promise<string>, told = laptop.toasts.length;
  fs.mkdirSync(at('tief'), { recursive: true }); for (const [f, d] of [['.env', 'A=1'], ['Seite ä#1.html', '<b>Hallo</b>'], ['start.bat', 'echo'], ['tief/teil.stl', 'solid x']]) fs.writeFileSync(at(...f.split('/')), d);
  fs.symlinkSync(OUTSIDE, at('raus'), 'junction'); fs.symlinkSync(at('tief'), at('drin'), 'junction');
  const l = await list(at()); assert.deepEqual(l.entries.map((e) => [e.name, e.folder, e.link]), [['drin', true, true], ['tief', true, undefined], ['raus', false, true], ['.env', false, undefined], ['Seite ä#1.html', false, undefined], ['start.bat', false, undefined]]);
  assert.deepEqual((await list('')).dir, PROJECT); assert.deepEqual((await list(at('drin'))).entries.map((e) => e.name), ['teil.stl']);
  assert.equal(await text(at('.env')), 'A=1'); assert.equal(await got('file', far, at('tief', 'teil.stl')), 'solid x'); assert.equal(await got('file', far, at('drin', 'teil.stl'), 'bytes=0-4'), 'solid'); assert.equal((await laptop.kern.hub.fileOf('file', far, at('Seite ä#1.html'))).type, 'text/plain; charset=utf-8');
  // Hinaus geht nichts, weder als Liste noch als Text oder Datei. Der Text wirft, sonst sähe die Datei leer aus
  for (const dir of [at('raus'), OUTSIDE, path.join(PROJECT, '..'), `${PROJECT}${path.sep}..${path.sep}privat`, HOME]) assert.deepEqual(await list(dir), { dir: '', entries: [], rest: 0 }, dir);
  for (const f of [at('raus', 'Notiz.md'), path.join(OUTSIDE, 'Notiz.md'), `${at()}${path.sep}..${path.sep}..${path.sep}privat${path.sep}Notiz.md`, at('fehlt.md'), at('tief')]) { await assert.rejects(text(f), f); await assert.rejects(got('file', far, f), f); }
  assert.equal(laptop.toasts.length, told, 'die Oberfläche zeigt es an Ort und Stelle');
  const copy = await laptop.kern.hub.openableFile(far, at('tief', 'teil.stl')); assert.ok(copy.startsWith(path.join(OUT, 'notebook')) && copy.endsWith('teil.stl')); assert.equal(fs.readFileSync(copy, 'utf8'), 'solid x'); assert.equal(await laptop.kern.hub.openableFile(far, at('tief', 'teil.stl')), copy, 'unverändert ist es dieselbe Kopie');
  fs.writeFileSync(at('tief', 'teil.stl'), 'solid neu'); assert.equal(fs.readFileSync(await laptop.kern.hub.openableFile(far, at('tief', 'teil.stl')), 'utf8'), 'solid neu');
  assert.equal(laptop.toasts.length, told); assert.equal(await laptop.kern.hub.openableFile(far, at('start.bat')), ''); assert.equal((laptop.toasts.at(-1) as { k: string }).k, 'remote.errRunnable'); assert.equal(await laptop.kern.hub.openableFile(far, at('raus', 'Notiz.md')), '');
  // HTML von drüben läuft nur im abgeschotteten Rahmen
  const page = await laptop.kern.call('localUrl', [far, `wb://file/${encodeURIComponent(far)}/${encodeURIComponent(at('Seite ä#1.html'))}`]) as string, r = await fetch(page); assert.match(page, /^http:\/\/127\.0\.0\.1:/); assert.equal(await r.text(), '<b>Hallo</b>'); assert.match(r.headers.get('content-security-policy')!, /sandbox allow-scripts/);
  assert.equal(await laptop.kern.call('localUrl', [far, `wb://file/${encodeURIComponent(far)}/${encodeURIComponent(at('.env'))}`]), '');
  // Tauscht jemand den Ordner davor gegen eine Verknüpfung nach draußen, geht nur hinaus, was geprüft wurde
  const file = at('tausch', 'Notiz.md'), dir = at('tausch'), native = fs.realpathSync.native; fs.mkdirSync(dir); fs.writeFileSync(file, 'gut'); let swaps = 0;
  for (const get of [() => text(file), () => got('file', far, file)]) for (const back of [false, true]) for (let n = 1, looks = n; looks >= n; n++) {
    assert.ok(n < 20); looks = 0;
    const undo = (): void => { if (fs.existsSync(dir + '.echt')) { fs.unlinkSync(dir); fs.renameSync(dir + '.echt', dir); } }, swap = (): void => { try { fs.renameSync(dir, dir + '.echt'); } catch { return; /* Windows: gerade offen */ } fs.symlinkSync(OUTSIDE, dir, 'junction'); swaps++; };
    fs.realpathSync.native = ((p: string) => { if (p !== file) return native(p); if (back && looks === n) undo(); const end = native(p); if (++looks === n) swap(); return end; }) as typeof native;
    const t = await get().catch(() => 'abgelehnt'); fs.realpathSync.native = native; undo(); assert.ok(['gut', 'abgelehnt'].includes(t), `Tausch nach Blick ${n}: ${t}`);
  }
  assert.ok(swaps > 4, `${swaps} Tausche`);
  for (const f of ['raus', 'drin']) fs.unlinkSync(at(f)); fs.rmSync(at(), { recursive: true });
});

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
  // Der Ordner eines Projekts zeigt auch .env: Nur ansehen reicht dafür nicht, für den Verlauf schon
  assert.deepEqual(await laptop.kern.call('listFiles', [far, '']), { dir: '', entries: [], rest: 0 }); await assert.rejects(laptop.kern.call('fileText', [far, path.join(PROJECT, 'Notiz.md')]) as Promise<string>); await assert.rejects(got('file', far, path.join(PROJECT, 'Notiz.md'))); assert.equal(await laptop.kern.hub.openableFile(far, path.join(PROJECT, 'Notiz.md')), '');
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
