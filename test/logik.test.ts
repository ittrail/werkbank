import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { isGenericName, iconFor, splitTitle, TitleScanner } from '../src/shared/title';
import { assignHues, findProject, isTempDir, markFor, prettyName, projectRootFor } from '../src/shared/projects';
import { findPaths, findUrls, isInternalFile, isNoiseUrl, isSitebinUrl, kindOf } from '../src/shared/mining';
import { score } from '../src/shared/fuzzy';
import { endings } from '../src/shared/ending';
import { promptText, readTurns } from '../src/kern/history';
import { posix } from '../src/kern/system/posix';
import { cleanEnv } from '../src/shared/env';
import { readMeeting, writeProtocol } from '../src/kern/meetings';
import { setLang } from '../src/shared/i18n';

setLang('de');

test('Tabtitel: auch über Blockgrenzen, letzter gewinnt, fremde Sequenzen stören nicht', () => {
  const s = new TitleScanner();
  assert.equal(s.push('abc\x1b]0;✳ Claude Code\x07def'), '✳ Claude Code');
  assert.equal(s.push('x\x1b]0;◐ Lang'), null);
  assert.equal(s.push('er Name\x1b'), null);
  assert.equal(s.push('\\rest'), '◐ Langer Name');
  assert.equal(s.push('\x1b]7501;?\x07\x1b]0;a\x07\x1b]2;b\x07'), 'b');
  assert.equal(s.push('\x1b]8;;https://x.at\x07Link\x1b]8;;\x07'), null);
});

test('Titel trennen: Zeichen und Name genau wie im Tab', () => {
  assert.deepEqual(splitTitle('✳ Störmeldungen gruppieren'), { icon: '✳', name: 'Störmeldungen gruppieren' });
  assert.deepEqual(splitTitle('◑ x'), { icon: '◑', name: 'x' });
  assert.deepEqual(splitTitle('C:\\WINDOWS\\system32\\cmd.exe'), { icon: '', name: 'C:\\WINDOWS\\system32\\cmd.exe' });
  assert.equal(iconFor('busy'), '◐'); assert.equal(iconFor('waiting'), '✳'); assert.equal(iconFor(undefined), '✳');
  assert.ok(isGenericName('Claude Code')); assert.ok(isGenericName('buero-4f')); assert.ok(!isGenericName('Rechte für Betriebsleiter'));
});

test('Projekte: Unterordner gehören zum Projekt, Sammelordner werden aufgelöst', () => {
  const roots = ['C:\\Projects', 'C:\\Projects\\_BergBahn'];
  assert.equal(projectRootFor('C:\\Projects\\seilbahn\\server\\src', roots), 'C:\\Projects\\seilbahn');
  assert.equal(projectRootFor('c:/projects/_bergbahn/1_AKTUELL/x', roots), 'C:\\Projects\\_BergBahn\\1_AKTUELL');
  assert.equal(projectRootFor('D:\\sonst\\wo', roots), 'D:\\sonst\\wo');
  assert.equal(projectRootFor('C:\\ProjectsAlt\\x', roots), 'C:\\ProjectsAlt\\x');
  const list = [{ id: 'a', root: 'C:\\Projects\\a', dirs: ['D:\\extra'] }, { id: 'b', root: 'C:\\Projects\\a\\unter', dirs: [] }];
  assert.equal(findProject('C:\\Projects\\a\\unter\\tief', list), 'b'); assert.equal(findProject('d:\\EXTRA\\x', list), 'a'); assert.equal(findProject('C:\\Projects\\ab', list), undefined);
  assert.equal(markFor('Seilbahn Leitstand'), 'SL'); assert.equal(markFor('werkbank'), 'WE'); assert.equal(prettyName('C:\\Projects\\_BergBahn'), 'BergBahn');
  assert.ok(isTempDir('C:\\Users\\x\\AppData\\Local\\Temp\\y')); assert.ok(!isTempDir('C:\\Projects\\temp'));
});

test('Funde: Pfade und Adressen aus Antworten', () => {
  assert.deepEqual(findPaths('Liegt in `C:\\Projects\\x\\Mein Plan.pdf` und C:/a/b.png.'), ['C:\\Projects\\x\\Mein Plan.pdf', 'C:\\a\\b.png']);
  assert.deepEqual(findUrls('Siehe [Doku **neu**](https://a.at/x#oben) und https://b.at/y.'), [{ url: 'https://a.at/x', title: 'Doku neu' }, { url: 'https://b.at/y', title: '' }]);
  assert.ok(isSitebinUrl('https://muster.sitebin.app/')); assert.ok(!isSitebinUrl('https://sitebin.app.boese.at/')); assert.ok(isNoiseUrl('https://app.sitebin.io/e/abc'));
  assert.equal(kindOf('a.PNG'), 'image'); assert.equal(kindOf('a.xyz'), 'other');
  assert.ok(isInternalFile('C:\\p\\node_modules\\a\\b.md')); assert.ok(!isInternalFile('C:\\p\\docs\\plan.md'));
});

test('Suche: Wortanfang schlägt Wortmitte, Umlaute egal, jedes Wort muss passen', () => {
  assert.ok(score('leit', 'Seilbahn Leitstand') > score('bahn', 'Seilbahn Leitstand'));
  assert.ok(score('storung', 'Störung melden') > 0); assert.equal(score('leit xyz', 'Seilbahn Leitstand'), 0); assert.ok(score('sl', 'Seilbahn Leitstand') > 0); assert.equal(score('', 'x'), 0);
});

test('Verlauf: rückwärts lesen, Systemeinschübe weglassen, Älteres nachladen', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), 'v.jsonl');
  const line = (o: object) => '{"parentUuid":null,' + JSON.stringify(o).slice(1);
  const rows = ['{"type":"summary"}'];
  for (let i = 1; i <= 9; i++) {
    rows.push(line({ type: 'user', timestamp: `2026-01-0${i}T10:00:00Z`, message: { content: `Frage ${i} mit ä` } }));
    rows.push(line({ type: 'assistant', timestamp: `2026-01-0${i}T10:01:00Z`, message: { content: [{ type: 'tool_use' }, { type: 'text', text: `Antwort ${i}` }] } }));
    rows.push(line({ type: 'user', message: { content: [{ type: 'tool_result', content: 'x' }] } }));
  }
  rows.push(line({ type: 'user', isMeta: true, message: { content: 'versteckt' } }), '{"parentUuid":null,"type":"us');
  fs.writeFileSync(f, rows.join('\n'));
  const a = await readTurns(f, undefined, 4);
  assert.deepEqual(a.turns.map((t) => t.text), [6, 7, 8, 9].flatMap((i) => [`Frage ${i} mit ä`, `Antwort ${i}`])); assert.equal(a.turns[1].tools, 1); assert.ok(a.before > 0);
  const b = await readTurns(f, a.before, 40);
  assert.equal(b.turns[0].text, 'Frage 1 mit ä'); assert.equal(b.turns.at(-1)!.text, 'Antwort 5'); assert.equal(b.before, 0);
  fs.rmSync(path.dirname(f), { recursive: true });
});

test('Verlauf: Was man schickt, während Claude arbeitet, steht an seiner Stelle; was andere Sitzungen und Claude selbst einreihen, nirgends', async () => {
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), 'v.jsonl'), at = '2026-01-01T10:00:00Z', line = (o: object) => '{"parentUuid":null,' + JSON.stringify({ timestamp: at, ...o }).slice(1);
  const user = (content: unknown) => line({ type: 'user', message: { content } }), says = (text: string) => line({ type: 'assistant', message: { content: [{ type: 'tool_use' }, { type: 'text', text }] } });
  const queued = (prompt: unknown, a: object, o: object = {}) => line({ type: 'attachment', ...o, attachment: { type: 'queued_command', commandMode: 'prompt', prompt, ...a } }), human = { origin: { kind: 'human' } };
  const read = async (rows: string[], before?: number, want?: number) => { fs.writeFileSync(f, rows.join('\n') + '\n'); return readTurns(f, before, want); };
  const seen = async (row: string) => (await read([user('Fang an'), says('Mache ich'), row, says('Fertig')])).turns.slice(2, -1).map((t) => [t.role, t.text, t.images]);
  // Vom Menschen: heutige Form, die ältere ohne humanTurn, und mit Bild
  assert.deepEqual(await seen(queued('Nimm Blau', { ...human, humanTurn: true })), [['du', 'Nimm Blau', undefined]]);
  assert.deepEqual(await seen(queued('Nimm Rot', human)), [['du', 'Nimm Rot', undefined]]);
  assert.deepEqual(await seen(queued([{ type: 'text', text: 'So wie hier' }, { type: 'image', source: {} }], { ...human, humanTurn: true })), [['du', 'So wie hier', 1]]);
  // Nicht vom Menschen, oder es ist nicht zu erkennen
  assert.deepEqual(await seen(queued('Von nebenan', { origin: { kind: 'peer' }, isMeta: true })), []);
  assert.deepEqual(await seen(queued('Mach weiter', { origin: { kind: 'auto-continuation' } })), []);
  assert.deepEqual(await seen(queued('Lauf zu Ende', { commandMode: 'task-notification' })), []);
  assert.deepEqual(await seen(queued('Woher?', {})), []);
  assert.deepEqual(await seen(queued('Untersitzung', { ...human, humanTurn: true }, { isSidechain: true })), []);
  // Beim Zurückblättern zählt sie wie jede andere, und keine fehlt oder kommt doppelt
  const rows = [user('eins'), says('1'), queued('zwei', human), says('2'), user('drei'), says('3'), queued('vier', { ...human, humanTurn: true }), says('4')], a = await read(rows, undefined, 2), b = await read(rows, a.before, 2);
  assert.deepEqual([b, a].map((h) => h.turns.map((t) => t.text)), [['eins', '1', 'zwei', '2'], ['drei', '3', 'vier', '4']]);
  fs.rmSync(path.dirname(f), { recursive: true });
});

test('Eingaben: Befehle lesbar, Einschübe weg, Bilder gezählt', () => {
  const t = (content: unknown) => promptText({ message: { content } });
  assert.equal(t('<command-name>/goal</command-name><command-args>bau das</command-args>'), '/goal bau das');
  assert.equal(t('<system-reminder>x</system-reminder>'), ''); assert.equal(t('hallo <system-reminder>x</system-reminder>'), 'hallo');
  assert.equal(t([{ type: 'image' }, { type: 'image' }]), '2 Bilder eingefügt'); assert.equal(t([{ type: 'image' }]), 'Ein Bild eingefügt'); assert.equal(t([{ type: 'tool_result' }]), '');
});

test('Linux: Ein Programm heißt nach seiner Datei, auch wenn Node 24 seinen Hauptfaden „MainThread“ nennt; eigene Namen bleiben', { skip: process.platform === 'darwin' && 'dort gibt es kein /proc' }, async (c) => {
  // Erfundenes /proc: Name, Programmdatei ('' = nicht zu lesen), offener Port
  const all: Record<number, [string, string, number?]> = { 900001: ['MainThread', '/usr/bin/node', 5173], 900002: ['MainThread', '/opt/node24/bin/node (deleted)', 5174], 900003: ['npm run dev', '/usr/bin/node'], 900004: ['a) R (b', '/usr/bin/x'], 900005: ['MainThread', ''], 900006: ['MainThread', '/home/a/.local/share/claude/versions/2.1.999'] };
  const none = (): never => { throw Object.assign(new Error('fehlt'), { code: 'ENOENT' }); }, of = (f: string): [string, string, number?] => all[Number(f.split('/')[2])] ?? none();
  const text = (f: string): string => {
    if (f === '/proc/net/tcp') return Object.entries(all).map(([pid, x], i) => (x[2] ? `   ${i}: 0100007F:${x[2].toString(16).toUpperCase().padStart(4, '0')} 00000000:0000 0A 00000000:00000000 00:00000000 00000000  1000        0 ${pid} 1 0 100 0 0 10 0\n` : '')).join('');
    if (f.endsWith('/stat')) return `${f.split('/')[2]} (${of(f)[0]}) S 1 ${'0 '.repeat(17)}777 0 0\n`;
    return f.endsWith('/status') ? (of(f), 'VmRSS:\t  204800 kB\n') : f.endsWith('/cmdline') ? of(f)[1] + '\0' : none();
  };
  const fake = (o: object, name: string, f: (p: string) => unknown): void => { const real = (o as Record<string, (...a: unknown[]) => unknown>)[name]; c.mock.method(o as never, name as never, ((p: string, ...a: unknown[]) => (String(p).startsWith('/proc') ? f(String(p)) : real.call(o, p, ...a))) as never); };
  const link = (f: string): string => (f.includes('/fd/') ? `socket:[${f.split('/')[2]}]` : f.endsWith('/exe') ? of(f)[1] || none() : none());
  fake(fs, 'readFileSync', text); fake(fs, 'readlinkSync', link); fake(fs, 'readdirSync', (f) => (of(f)[2] ? ['3'] : []));
  fake(fs.promises, 'readFile', async (f) => text(f)); fake(fs.promises, 'readlink', async (f) => link(f)); fake(fs.promises, 'readdir', async () => [...Object.keys(all), 'net', 'self']);
  const uid = Object.getOwnPropertyDescriptor(process, 'getuid'); Object.defineProperty(process, 'getuid', { value: () => 1000, configurable: true });
  try {
    const s = posix(), { procs, ports } = await s.look(), names = (): string[] => Object.keys(all).map((p) => procs.get(Number(p))!.name);
    assert.deepEqual(names(), ['node', 'node', 'npm run dev', 'a) R (b', 'MainThread', '2.1.999']);
    assert.deepEqual(ports.map((p) => [p.port, procs.get(p.pid)!.name]), [[5173, 'node'], [5174, 'node']]);
    await s.describe(procs.values()); assert.equal(names()[0], 'node');
    assert.deepEqual([...await s.claudeMemory()], [[900006, 200]], 'Claude ist an seiner Datei zu erkennen');
  } finally { if (uid) Object.defineProperty(process, 'getuid', uid); else delete (process as { getuid?: unknown }).getuid; }
});

test('Umgebung: Claude im Terminal darf sich nicht für eine Untersitzung halten', () => {
  const e = cleanEnv({ PATH: 'p', CLAUDECODE: '1', CLAUDE_CODE_SSE_PORT: '1', WT_SESSION: 'x', ELECTRON_RUN_AS_NODE: '1', WERKBANK_TEST: '1', CLAUDE_CONFIG_DIR: 'bleibt' });
  assert.equal(e.PATH, 'p'); assert.equal(e.CLAUDE_CONFIG_DIR, 'bleibt');
  for (const k of ['CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'WT_SESSION', 'ELECTRON_RUN_AS_NODE', 'WERKBANK_TEST']) assert.ok(!(k in e), k);
  // Was das Konto in einer Login-Shell hätte, geht vor; der Dienst oder das Terminal, aus dem Werkbank gestartet wurde, bleibt draußen
  const d = cleanEnv({ PATH: '/bin', TMUX: 'x', TERM_PROGRAM: 'x', NOTIFY_SOCKET: '/run/x', XPC_SERVICE_NAME: 'x', INVOCATION_ID: 'x', LANG: 'de_AT.UTF-8' }, { PATH: '/opt/x:/bin', CLAUDECODE: '1' });
  assert.deepEqual(d, { PATH: '/opt/x:/bin', LANG: 'de_AT.UTF-8', TERM: 'xterm-256color', COLORTERM: 'truecolor' });
});

test('Meeting nur aus Screenshots ergibt ein brauchbares Protokoll', () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-m-'));
  fs.mkdirSync(path.join(d, 'screenshots'));
  fs.writeFileSync(path.join(d, 'screenshots', 'shot-001.png'), 'x');
  fs.writeFileSync(path.join(d, 'session.json'), JSON.stringify({ t0_epoch: 1767348000, duration_s: 60, audio: [], videos: [], screenshots: [{ id: 's1', file: 'screenshots/shot-001.png', t: 7, description: 'Knopf fehlt' }] }));
  fs.writeFileSync(path.join(d, 'attention.json'), JSON.stringify({ intervals: [{ start: 5, end: 9 }] }));
  const m = readMeeting(d, 'p', false);
  assert.ok(m); assert.equal(m.audio.length, 0); assert.equal(m.shots.length, 1); assert.equal(m.attention.length, 1);
  const text = fs.readFileSync(writeProtocol(m), 'utf8');
  assert.match(text, /Knopf fehlt \*\*\[wichtig\]\*\*/); assert.match(text, /keinen Ton/); assert.ok(text.includes(path.join(d, 'screenshots', 'shot-001.png')));
  try {
    setLang('en');
    const same = writeProtocol({ ...m, videos: [{ id: 'v', file: 'v.mp4', startS: 1, stopS: 2, width: 1920, height: 1080 }] });
    assert.equal(path.basename(same), 'PROTOKOLL.md', 'der Name einer vorhandenen Datei bleibt'); assert.match(fs.readFileSync(same, 'utf8'), /Recorded: Friday, 2 January 2026[^]*Contents: 1 video, 1 screenshot[^]*1920 × 1080[^]*Knopf fehlt \*\*\[important\]\*\*/);
    fs.rmSync(same); assert.equal(path.basename(writeProtocol(m)), 'MEETING.md');
    fs.writeFileSync(path.join(d, 'x_transcript.md'), 'x'); assert.equal(readMeeting(d, 'p', false)?.transcript, 'x_transcript.md');
  } finally { setLang('de'); }
  fs.rmSync(d, { recursive: true });
});

test('gleichzeitig benutzte Projekte haben verschiedene Farben, und die Farbe bleibt', () => {
  const list = Array.from({ length: 40 }, (_, i) => ({ id: `c:\\projects\\p${i}`, hue: 0, lastActivity: 1000 - i })), saved: Record<string, number> = {};
  assert.equal(assignHues(list, {}, saved), true);
  for (let i = 0; i + 12 <= list.length; i++) assert.equal(new Set(list.slice(i, i + 12).map((p) => p.hue)).size, 12, `ab Platz ${i}`);
  const before = list.map((p) => p.hue);
  for (const p of list) { p.hue = 0; p.lastActivity = Math.random(); }
  assert.equal(assignHues(list, { [list[3].id]: { hue: 7 } }, saved), false);
  assert.deepEqual(list.map((p) => p.hue), before.map((h, i) => (i === 3 ? 7 : h)));
});

test('Beenden: nennt genau das, was verloren geht, und ruhende Sitzungen nicht', () => {
  const T = (id: string, o: object) => ({ id, kind: 'claude' as const, name: id, project: 'P', draft: false, status: 'idle' as const, ...o });
  assert.deepEqual(endings([T('ruht', {})], []), { busy: 0, lines: [] });
  // Der Titel einer leeren Shell sagt nichts, unter keinem System
  for (const name of ['zsh', 'bash', 'ich@rechner: ~/x', 'PowerShell', '/bin/zsh']) assert.ok(!endings([T('s', { kind: 'shell', name, status: undefined })], []).lines[0].includes(name === 'PowerShell' ? '„' : name), name);
  const open = [
    T('s', { kind: 'shell', name: 'C:\\Windows\\powershell.exe', status: undefined }), T('dev', { kind: 'shell', name: 'npm run dev', status: undefined }), T('ruht', {}),
    T('frage', { status: 'waiting', draft: true }), T('server', {}), T('arbeit', { status: 'busy' }), T('startet', { status: undefined }),
  ], apps = [{ title: 'Shop', port: 5173, ptyId: 'dev' }, { title: 'Doku', port: 4000, ptyId: 'server' }, { title: 'Fremd', port: 1, ptyId: undefined }], r = endings(open, apps);
  assert.equal(r.busy, 2);
  assert.deepEqual(r.lines, ['„arbeit“ (P) arbeitet noch', '„startet“ (P) arbeitet noch', '„frage“ (P) wartet auf dich, enthält angefangenen Text', '„server“ (P) betreibt Doku auf Port 4000', 'Terminal (P) ist offen', 'Terminal „npm run dev“ (P) betreibt Shop auf Port 5173']);
  try {
    setLang('en');
    assert.deepEqual(endings(open, apps).lines, ['“arbeit” (P) is still working', '“startet” (P) is still working', '“frage” (P) is waiting for you, has unsent text', '“server” (P) is running Doku on port 4000', 'Terminal (P) is open', 'Terminal “npm run dev” (P) is running Shop on port 5173']);
    assert.deepEqual(endings([T('', { status: 'busy' })], [{ title: 'A', port: 1, ptyId: '' }, { title: 'B', port: 2, ptyId: '' }]).lines, ['“New session” (P) is still working, is running A on port 1 and B on port 2']);
  } finally { setLang('de'); }
});

// Nur mit Node: Damit läuft der Paketbau. Electron behandelt Archive als Ordner und kann sie danach nicht löschen
test('Protokolle im fertigen Paket fallen auf, auch im Archiv', { skip: 'electron' in process.versions }, async () => {
  const load = createRequire(path.join(process.cwd(), 'package.json')), { logsIn } = load('./scripts/probe-paket.cjs'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-paket-')), pack = path.join(dir, 'paket');
  const put = (...f: string[]) => { const p = path.join(dir, ...f); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, 'x'); };
  try {
    put('paket', 'Werkbank.exe'); put('paket', 'resources', 'recorder', 'dialog.py'); put('app', 'dist', 'main.js'); put('app', 'node_modules', 'log', 'index.js');
    const archive = (name: string) => load('@electron/asar').createPackage(path.join(dir, 'app'), path.join(pack, 'resources', name)); await archive('app.asar');
    assert.deepEqual(logsIn(pack), []);
    put('paket', 'debug.log'); put('paket', 'resources', 'recorder', 'fehler.log.1'); put('app', 'node_modules', 'x', 'npm-debug.log'); await archive('zweites.asar');
    assert.deepEqual(logsIn(pack).map((f: string) => path.basename(f.replaceAll('\\', '/'))).sort(), ['debug.log', 'fehler.log.1', 'npm-debug.log']);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
