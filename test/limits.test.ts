/** Limits des Abos: Einhängen in die Statuszeile, ohne dem Menschen seine zu nehmen; ein Konto ist eine Zeile; Altes gilt nicht als neu. */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { command, hasBash, hook, Limits, whoami } from '../src/kern/limits';
import { join } from '../src/shared/verbrauch';
import type { Account } from '../src/shared/types';

const D = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), "wb-limits für O'Neil ")));
after(() => fs.promises.rm(D, { recursive: true, force: true }));
const folder = (...p: string[]): string => { const d = path.join(D, ...p); fs.mkdirSync(d, { recursive: true }); return d; };
const put = (file: string, x: unknown): string => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof x === 'string' ? x : JSON.stringify(x)); return file; };
const NOW = Date.now(), S = (h: number): number => Math.floor(NOW / 1000) + h * 3600;
const said = (used: number, spent: number, o: object = {}): object => ({ session_id: 's1', cost: { total_api_duration_ms: spent }, rate_limits: { five_hour: { used_percentage: used, resets_at: S(3) }, seven_day: { used_percentage: 21, resets_at: S(60) } }, ...o });
const bash = process.platform === 'win32' ? [process.env.CLAUDE_CODE_GIT_BASH_PATH, 'C:/Program Files/Git/bin/bash.exe'].find((f) => f && fs.existsSync(f)) : '/bin/sh';
/** Der einzige Inhalt des Ordners */
const only = (d: string): string => { const l = fs.readdirSync(d); assert.ok(l.length === 1 && /^\d+\.json$/.test(l[0]), l.join()); return fs.readFileSync(path.join(d, l[0]), 'utf8'); };
const INPUT = JSON.stringify({ a: 'Ä "x" $HOME `id` \\n %PATH%', n: 1 });

test('Der Befehl legt die Eingabe unverändert ab und sagt nichts, auch bei Leerzeichen, Umlaut und Apostroph im Pfad', { skip: !bash }, () => {
  const d = folder('ab lage'), r = spawnSync(bash!, ['-c', command(d, true)], { input: INPUT, encoding: 'utf8' });
  assert.deepEqual([r.status, r.stdout, r.stderr], [0, '', '']); assert.equal(only(d), INPUT);
});
test('Eine eigene Statuszeile bekommt dieselbe Eingabe, und ihre Ausgabe kommt durch', { skip: !bash }, () => {
  const d = folder('eigene'), r = spawnSync(bash!, ['-c', command(d, true, 'tr a-z A-Z; echo " fertig"')], { input: '{"n":1,"b":"zwei"}', encoding: 'utf8' });
  assert.equal(r.stdout, '{"N":1,"B":"ZWEI"} fertig\n'); assert.equal(only(d), '{"n":1,"b":"zwei"}');
});
test('Dasselbe mit PowerShell, wenn es kein Git Bash gibt', { skip: process.platform !== 'win32' }, () => {
  const d = folder('power shell'), r = spawnSync('powershell', ['-NoProfile', '-Command', command(d, false)], { input: '{"rate":21.5}', encoding: 'utf8' });
  assert.deepEqual([r.status, r.stdout], [0, '']); assert.deepEqual(JSON.parse(only(d)), { rate: 21.5 });
});

test('PowerShell: Auch ein runder Apostroph im Pfad beendet den Text nicht', { skip: process.platform !== 'win32' }, () => {
  const d = folder('O\u2019Brien \u2018x\u201b'), r = spawnSync('powershell', ['-NoProfile', '-EncodedCommand', Buffer.from(command(d, false), 'utf16le').toString('base64')], { input: '{"rate":3}', encoding: 'utf8' });
  assert.deepEqual([r.status, r.stdout], [0, '']); assert.deepEqual(JSON.parse(only(d)), { rate: 3 });
});
test('Eine beschädigte Einstellungsdatei wird neu geschrieben; wo cmd.exe den Pfad zerlegte, wird nicht eingehängt', () => {
  const dir = folder('heil', 'limits'), o = { claudeDir: folder('heil', '.claude'), cwd: folder('heil', 'p'), args: [], bash: true }, [, file] = hook({ ...o, dir }), good = fs.readFileSync(file, 'utf8');
  fs.writeFileSync(file, Buffer.alloc(good.length)); hook({ ...o, dir }); assert.equal(fs.readFileSync(file, 'utf8'), good); assert.deepEqual(fs.readdirSync(dir + '-statuszeile'), [path.basename(file)]);
  for (const x of ['R&D', 'a^b', '100%', 'wow!']) assert.equal(hook({ ...o, dir: path.join(folder(x), 'limits') }).length, process.platform === 'win32' ? 0 : 2, x);
});

test('Einhängen: Die nächstliegende eigene Statuszeile bleibt, mit allem, was dabeisteht. Bei --settings des Menschen gar nicht', () => {
  const claudeDir = folder('h', '.claude'), cwd = folder('h', 'projekt'), dir = folder('h', 'limits'), at = (args: string[] = [], b = true): any => { const x = hook({ dir, claudeDir, cwd, args, bash: b }); return x.length ? JSON.parse(fs.readFileSync(x[1], 'utf8')).statusLine : x; };
  assert.deepEqual(Object.keys(at()), ['type', 'command']); assert.match(at().command, /^cat > /); at(); assert.equal(fs.readdirSync(dir + '-statuszeile').length, 1, 'gleicher Inhalt, gleiche Datei'); assert.deepEqual(fs.readdirSync(dir), []);
  put(path.join(claudeDir, 'settings.json'), { statusLine: { type: 'command', command: 'benutzer.sh', padding: 2 } }); assert.match(at().command, /\nbenutzer\.sh\n/); assert.equal(at().padding, 2);
  put(path.join(cwd, '.claude', 'settings.json'), { statusLine: { type: 'command', command: 'projekt.sh' } }); assert.match(at().command, /\nprojekt\.sh\n/); assert.equal(at().padding, undefined);
  put(path.join(cwd, '.claude', 'settings.local.json'), '{kaputt'); assert.match(at().command, /\nprojekt\.sh\n/);
  assert.deepEqual(at([], false), [], 'mit PowerShell bekäme die eigene keine Eingabe mehr');
  assert.deepEqual(at(['--settings', 'x.json']), []); assert.deepEqual(at(['--settings=x.json']), []);
  assert.equal(fs.readFileSync(path.join(claudeDir, 'settings.json'), 'utf8').includes('limits'), false);
});
test('Git Bash wird gefunden, wo Claude es sucht', { skip: process.platform !== 'win32' }, () => {
  assert.equal(hasBash({}), false); const g = folder('git'); put(path.join(g, 'cmd', 'git.exe'), ''); put(path.join(g, 'bin', 'bash.exe'), ''); assert.equal(hasBash({ PATH: `C:\\nirgends;${path.join(g, 'cmd')}` }), true);
});

test('Konto: gleiche Anmeldung, gleiche Kennung; die Mailadresse steht nirgends', () => {
  const as = (n: string, oauthAccount: unknown): ReturnType<typeof whoami> => { const d = folder('konto', n, '.claude'); put(path.join(D, 'konto', n, '.claude.json'), { oauthAccount }); return whoami(d); };
  const a = { accountUuid: 'u1', organizationUuid: 'o1', emailAddress: 'wer@wo.at', planDisplayName: 'Claude Max' };
  const one = as('a', { ...a, organizationName: "wer@wo.at's Organization" }), two = as('b', { ...a, organizationName: 'Firma' });
  assert.equal(one.id, two.id); assert.deepEqual([one.name, one.plan, two.name], ['', 'Claude Max', 'Firma']); assert.ok(!JSON.stringify([one, two]).includes('wo.at')); assert.notEqual(as('c', { ...a, organizationUuid: 'o2' }).id, one.id);
  assert.notEqual(as('d', undefined).id, as('e', undefined).id, 'ohne Anmeldung ist jeder Rechner sein eigenes Konto');
});

test('Meldungen: Neues ersetzt, ein bloßes Neuzeichnen nicht; ein fehlendes Limit ist keines; es übersteht einen Neustart', () => {
  const cache = folder('m', 'cache'), claudeDir = folder('m', '.claude'); let n = 0; const l = new Limits(cache, claudeDir, () => { n++; }), say = (x: unknown): void => { put(path.join(l.dir, 'a.json'), x); l.read(NOW); }, used = (x = l): (number | string)[][] => x.accounts().map((a) => a.limits.map((y) => y.used));
  l.start(); l.stop(); assert.deepEqual(l.accounts(), []);
  say(said(40, 100)); assert.deepEqual(used(), [[40, 21]]); assert.deepEqual(l.accounts()[0].on, ['']); assert.deepEqual(fs.readdirSync(l.dir), []);
  say(said(55, 50, { session_id: 's2' })); assert.deepEqual(used(), [[55, 21]]); say(said(40, 100)); assert.deepEqual(used(), [[55, 21]], 'Sitzung 1 hat nur neu gezeichnet');
  say(said(2, 180)); assert.deepEqual(used(), [[2, 21]], 'nach einem Zurücksetzen darf es auch weniger sein');
  const before = n; for (const x of ['{halb', {}, { session_id: 'x' }, said(NaN, 1, { session_id: 'y', rate_limits: { five_hour: { used_percentage: 'viel', resets_at: S(1) } } }), said(9, 9, { session_id: 'z', rate_limits: { five_hour: { used_percentage: 9, resets_at: S(-1) } } })]) say(x); assert.equal(n, before); assert.deepEqual(used(), [[2, 21]]);
  say(said(0, 300, { rate_limits: { seven_day: { used_percentage: 22, resets_at: S(60) } } })); assert.deepEqual(used(), [[2, 22]]); assert.deepEqual(used(new Limits(cache, claudeDir, () => {})), [[2, 22]]);
});

test('Mehrere Rechner: ein Konto, eine Zeile, je Limit der jüngste Wert; Abgelaufenes fällt weg', () => {
  const a = (id: string, on: string, ...l: [kind: 'five_hour' | 'seven_day', used: number, at: number, resets?: number][]): Account => ({ id, name: on && 'Firma', plan: '', on: [on], limits: l.map(([kind, used, at, resets]) => ({ kind, used, at, resets: resets ?? NOW + 1e6 })) });
  assert.deepEqual(join([a('k', '', ['five_hour', 40, 1]), a('k', 'p1', ['five_hour', 60, 2], ['seven_day', 5, 2]), a('x', 'p2', ['five_hour', 90, 1]), a('alt', 'p3', ['five_hour', 99, 1, NOW - 1])], NOW).map((x) => [x.id, x.name, x.on, x.limits.map((y) => y.used)]),
    [['k', '', ['', 'p1'], [60, 5]], ['x', 'Firma', ['p2'], [90]]], 'wie das eigene Konto heißt, sagt nur der eigene PC');
  assert.deepEqual(join([a('k', '', ['five_hour', 40, 1]), a('k', 'p1', ['five_hour', 1000, 2, NOW + 41 * 86_400_000])], NOW)[0].limits.map((l) => l.used), [40], 'so spät beginnt kein Limit neu');
});
