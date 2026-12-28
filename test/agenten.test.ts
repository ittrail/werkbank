/** Subagents und Assets im Verlauf: src/kern/agenten.ts und history.ts. Alle Verläufe sind erfunden. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { agentFile } from '../src/kern/agenten';
import { assetFinder, readTurns, type Around } from '../src/kern/history';
import type { Asset, History } from '../src/shared/types';

const T0 = Date.parse('2026-03-01T10:00:00Z'), iso = (s: number): string => new Date(T0 + s * 1000).toISOString();
const row = (s: number, o: object): string => '{"parentUuid":null,' + JSON.stringify({ ...o, timestamp: iso(s) }).slice(1);
const asks = (s: number, text: string, o: object = {}): string => row(s, { type: 'user', message: { content: text }, ...o });
const says = (s: number, text: string, o: object = {}): string => row(s, { type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text }], stop_reason: 'end_turn' }, ...o });
const uses = (s: number, name: string, id: string, input: object = {}, o: object = {}): string => row(s, { type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'tool_use', id, name, input }], stop_reason: null }, ...o });
const gives = (s: number, id: string, result: object | string = {}, o: object = {}): string => row(s, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'x', ...o }] }, toolUseResult: result });
const note = (id: string, status: string, n: number): string => `<task-notification>\n<task-id>${id}</task-id>\n<status>${status}</status>\n<result>Fertig, siehe <status>killed</status></result>\n<usage><tool_uses>${n}</tool_uses></usage>\n</task-notification>`;
const tells = (s: number, id: string, status = 'completed', n = 0): string => row(s, { type: 'user', origin: { kind: 'task-notification' }, message: { content: note(id, status, n) } });
const queues = (s: number, id: string, status = 'completed', n = 0): string => row(s, { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'task-notification', prompt: note(id, status, n) } });
const side = { isSidechain: true, agentId: 'x' };

function session(): { file: string; write(rows: string[]): void; agent(id: string, rows: string[], meta?: object, at?: string): string; drop(): void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-')), file = path.join(dir, 's1.jsonl'), home = path.join(dir, 's1', 'subagents');
  return {
    file, write: (rows) => fs.writeFileSync(file, rows.join('\n') + '\n'), drop: () => fs.rmSync(dir, { recursive: true }),
    agent: (id, rows, meta = {}, at = '') => { const f = path.join(home, at, `agent-${id}.jsonl`); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, rows.join('\n') + '\n'); fs.writeFileSync(f.replace('.jsonl', '.meta.json'), JSON.stringify(meta)); return f; },
  };
}
const worked = (from: number, steps: number, end = true, model = 'claude-sonnet-5-6'): string[] => [asks(from, 'Sieh nach', side), ...Array.from({ length: steps }, (_, i) => row(from + i + 1, { type: 'assistant', ...side, message: { model, content: [{ type: 'tool_use', id: `w${i}`, name: 'Read', input: {} }], stop_reason: null } })), ...(end ? [row(from + steps + 1, { type: 'assistant', ...side, message: { model, content: [{ type: 'text', text: 'Gesehen' }], stop_reason: 'end_turn' } })] : [])];
const agents = (h: History): (string | number)[][] => h.turns.flatMap((x, i) => (x.agents ?? []).map((a) => [i, a.id, a.state, a.steps]));

test('Subagents stehen an der nächsten Antwort, mit Titel, Art, Modell, Schritten und Ende', async () => {
  const s = session();
  s.agent('a1', worked(3, 4), { agentType: 'Explore', description: 'aus der meta.json', toolUseId: 't1', finished: true });
  s.agent('a2', worked(4, 2), { agentType: 'general-purpose', description: 'Zählt Meldungen', toolUseId: 't2' });
  s.write([
    asks(0, 'Prüf die Stützen'), uses(1, 'Agent', 't1', { description: 'Sucht Stütze 4', subagent_type: 'Explore', prompt: 'x' }), uses(1, 'Agent', 't2', {}), uses(2, 'Bash', 't3'), gives(3, 't1', { agentId: 'a1', status: 'async_launched' }), gives(3, 't2', { agentId: 'a2', status: 'completed', totalToolUseCount: 2 }), gives(3, 't3'),
    says(5, 'Zwei sind unterwegs'), uses(6, 'Read', 't4'), gives(6, 't4'), says(20, 'Fertig'),
  ]);
  const h = await readTurns(s.file, undefined);
  assert.deepEqual(h.turns.map((x) => [x.text, x.tools, x.agents?.length]), [['Prüf die Stützen', undefined, undefined], ['Zwei sind unterwegs', 3, 2], ['Fertig', 1, undefined]]); assert.equal(h.now, undefined);
  assert.deepEqual(h.turns[1].agents, [
    { id: 'a1', title: 'Sucht Stütze 4', type: 'Explore', model: 'claude-sonnet-5-6', at: T0 + 1000, until: T0 + 8000, state: 'fertig', steps: 4 },
    { id: 'a2', title: 'Zählt Meldungen', type: 'general-purpose', model: 'claude-sonnet-5-6', at: T0 + 1000, until: T0 + 7000, state: 'fertig', steps: 2 },
  ]);
  s.drop();
});

test('Skills: Nur wer einen eigenen Verlauf hat, steht da. Ein angehaltener Subagent, dessen Ergebnis bloß ein Satz ist, auch', async () => {
  const s = session(); s.agent('sk', worked(2, 1), { agentType: 'general-purpose', description: '/pruefen', toolUseId: 't2', finished: true }); s.agent('halt', worked(2, 1, false), { toolUseId: 't3' }); s.agent('irr', worked(2, 1), { toolUseId: 't1', finished: true });
  s.write([asks(0, 'Los'), uses(1, 'Skill', 't1', { skill: 'x' }), gives(1, 't1', { success: true, commandName: 'x' }), uses(1, 'Skill', 't2', { skill: 'pruefen' }), gives(5, 't2', { status: 'forked', agentId: 'sk', result: 'Gut' }), uses(5, 'Agent', 't3', { description: 'Sucht' }), gives(6, 't3', 'Error: [Request interrupted by user]', { is_error: true }), says(7, 'Da')]);
  assert.deepEqual(agents(await readTurns(s.file, undefined)), [[1, 'sk', 'fertig', 1], [1, 'halt', 'abgebrochen', 1]]);
  s.drop();
});

test('Zustand: Meldung, meta.json, laufende Sitzung, und was ältere Fassungen von Claude nicht vermerken', async () => {
  const s = session(), ids = ['mfertig', 'mangehalten', 'manhang', 'fertig', 'alt', 'ab', 'weiter', 'offen'];
  const until: Record<string, string[]> = { alt: worked(3, 1), weiter: worked(30, 2, false) };
  for (const id of ids) s.agent(id, until[id] ?? worked(3, 1, false), { toolUseId: id, ...(id === 'fertig' ? { finished: true } : {}) });
  s.write([asks(0, 'Los'), ...ids.flatMap((id) => [uses(1, 'Agent', id, { description: id }), ...(id === 'offen' ? [] : [gives(2, id, { agentId: id, status: 'async_launched' })])]), says(3, 'Unterwegs'), tells(5, 'mfertig'), tells(5, 'mangehalten', 'killed'), queues(5, 'manhang'), tells(6, 'weiter'), says(7, 'Weiter')]);
  const states = async (live?: Around['live']): Promise<Record<string, string>> => Object.fromEntries((await readTurns(s.file, undefined, 6, { live })).turns[1].agents!.map((a) => [a.id, a.state]));
  const known = { mfertig: 'fertig', mangehalten: 'abgebrochen', manhang: 'fertig', fertig: 'fertig' };
  assert.deepEqual(await states(), { ...known, alt: 'fertig', ab: 'abgebrochen', weiter: 'fertig', offen: 'abgebrochen' }, 'die Sitzung läuft nicht');
  assert.deepEqual(await states({ since: T0, busy: true }), { ...known, alt: 'laeuft', ab: 'laeuft', weiter: 'laeuft', offen: 'laeuft' }, 'sie läuft; „offen“ hat noch kein Ergebnis und ist nur an der meta.json zu erkennen, „weiter“ bekam nach seiner Meldung einen neuen Auftrag');
  assert.deepEqual(await states({ since: T0 + 20_000, busy: true }), { ...known, alt: 'fertig', ab: 'abgebrochen', weiter: 'laeuft', offen: 'abgebrochen' }, 'was vor dem Neustart zuletzt etwas tat, läuft nicht mehr');
  s.drop();
});

test('Schritte großer Verläufe: Ein Aufruf zählt nur kurz mit, danach geht es dort weiter, wo er war, auch wenn die Datei wächst', async () => {
  const s = session(), big = 'y'.repeat(1_000_000), rows: string[] = [asks(1, 'Sieh nach', side)];
  for (let i = 0; i < 40; i++) rows.push(uses(2 + i, 'Read', `r${i}`, {}, side), row(2 + i, { type: 'user', ...side, message: { content: [{ type: 'tool_result', tool_use_id: `r${i}`, content: big + ' {"type":"tool_use"} ' }] } }));
  const f = s.agent('gross', rows, { toolUseId: 't1' }), count = async (): Promise<number> => (await readTurns(s.file, undefined)).turns[1].agents![0].steps;
  s.write([asks(0, 'Los'), uses(1, 'Agent', 't1', {}), gives(1, 't1', { agentId: 'gross', status: 'async_launched' }), says(2, 'Unterwegs'), tells(60, 'gross', 'completed', 39)]);
  assert.ok((await count()) >= 39, 'die Zahl aus der Meldung gilt, bis gezählt ist');
  for (let i = 0; i < 100 && (await count()) !== 40; i++) await new Promise((r) => { setTimeout(r, 50); });
  assert.equal(await count(), 40);
  fs.appendFileSync(f, uses(70, 'Read', 'n1', {}, side) + '\n' + uses(71, 'Read', 'n2', {}, side) + '\n' + uses(72, 'Read', 'halb').slice(0, 60));
  for (let i = 0; i < 100 && (await count()) !== 42; i++) await new Promise((r) => { setTimeout(r, 50); });
  const a = (await readTurns(s.file, undefined)).turns[1].agents![0]; assert.deepEqual([a.steps, a.until, a.model], [42, T0 + 71_000, 'claude-opus-5-5']);
  s.drop();
});

test('Workflow: alle seine Subagents mit den Namen aus dem Tagebuch, nach einer Fortsetzung jeder bei seinem Aufruf', async () => {
  const s = session(), at = 'workflows/wf_1', log = (type: string, agentId: string, label = ''): string => JSON.stringify({ type, agentId, label });
  for (const [id, from] of [['w1', 2], ['w2', 3], ['w3', 22]] as const) s.agent(id, worked(from, 1, id !== 'w2'), { agentType: 'workflow-subagent' }, at);
  fs.writeFileSync(path.join(path.dirname(s.file), 's1', 'subagents', at, 'journal.jsonl'), [JSON.stringify({ type: 'launched' }), log('started', 'w1', 'Liest'), log('started', 'w2', 'Prüft'), log('result', 'w1'), log('started', 'w3', 'Schreibt'), log('result', 'w3')].join('\n') + '\n');
  const flow = (sec: number, use: string, task: string): string[] => [uses(sec, 'Workflow', use), gives(sec, use, { status: 'async_launched', runId: 'wf_1', taskId: task })];
  s.write([asks(0, 'Los'), ...flow(1, 't1', 'wa'), says(5, 'Eins'), tells(9, 'wa', 'killed'), asks(20, 'Weiter'), ...flow(21, 't2', 'wb'), says(25, 'Zwei')]);
  const h = await readTurns(s.file, undefined, 6, { live: { since: T0, busy: false } });
  assert.deepEqual(agents(h), [[1, 'w1', 'fertig', 1], [1, 'w2', 'abgebrochen', 1], [3, 'w3', 'fertig', 1]]); assert.deepEqual(h.turns[1].agents!.map((a) => [a.title, a.type]), [['Liest', 'workflow-subagent'], ['Prüft', 'workflow-subagent']]);
  s.drop();
});

test('now: was seit der letzten Antwort geschieht, nur am Ende. Kommt mitten darin eine Nachricht, bleiben die Subagents bei der nächsten Antwort', async () => {
  const s = session(), live = { since: T0, busy: true }; s.agent('a1', worked(3, 1, false), { toolUseId: 't1' });
  const spawn = [uses(2, 'Agent', 't1', { description: 'Sucht' }), gives(2, 't1', { agentId: 'a1', status: 'async_launched' }), uses(3, 'Bash', 't2')], begin = [asks(0, 'Los'), says(1, 'Gern'), ...spawn];
  s.write(begin); let h = await readTurns(s.file, undefined, 6, { live });
  assert.deepEqual([h.turns.length, h.now?.at, h.now?.tools, h.now?.agents.map((a) => [a.id, a.state])], [2, T0 + 1000, 2, [['a1', 'laeuft']]]);
  s.write([...begin, asks(4, 'Und Stütze 7?')]); h = await readTurns(s.file, undefined, 6, { live }); assert.deepEqual([h.now?.at, h.now?.tools, h.now?.agents.length], [T0 + 4000, 0, 1]);
  s.write([...begin, asks(4, 'Und Stütze 7?'), says(5, 'Auch')]); h = await readTurns(s.file, undefined, 6, { live }); assert.deepEqual(agents(h), [[3, 'a1', 'laeuft', 1]]); assert.equal(h.now?.tools, 0);
  assert.equal((await readTurns(s.file, undefined, 6, { live: { ...live, busy: false } })).now, undefined);
  // Liegt die Nachricht am Anfang des nächsten Abschnitts, hält der frühere die Subagents fest
  const late = await readTurns(s.file, undefined, 1), early = await readTurns(s.file, late.before, 1); assert.deepEqual(late.turns.map((x) => x.text), ['Und Stütze 7?', 'Auch']); assert.deepEqual(agents(early), [[1, 'a1', 'abgebrochen', 1]]); assert.equal(early.now, undefined);
  s.write([asks(0, 'Los')]); assert.deepEqual((await readTurns(s.file, undefined, 6, { live })).now, { at: T0, tools: 0, agents: [] });
  s.drop();
});

test('Ein Abschnitt, der der Menge wegen aufhört, trennt keine Antwort von ihren Schritten und Subagents', async () => {
  const s = session(), rows = [asks(0, 'Arbeite alles ab')], fat = 'z'.repeat(1_500_000);
  for (let i = 0; i < 40; i++) { const at = 10 * (i + 1); s.agent(`a${i}`, worked(at, 1), { toolUseId: `t${i}`, finished: true }); rows.push(uses(at, 'Agent', `t${i}`), gives(at, `t${i}`, { agentId: `a${i}`, status: 'async_launched' }), uses(at + 1, 'Read', `r${i}`), row(at + 2, { type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: `r${i}`, content: fat }] } }), uses(at + 3, 'Bash', `b${i}`), says(at + 4, `Schritt ${i}`)); }
  s.write(rows); const all: History[] = []; let before: number | undefined;
  do { const h: History = await readTurns(s.file, before); all.unshift(h); before = h.before; } while (before);
  const turns = all.flatMap((h) => h.turns); assert.ok(all.length > 1);
  assert.deepEqual(turns.map((x) => [x.text, x.tools, x.agents?.map((a) => a.id).join()]), [['Arbeite alles ab', undefined, undefined], ...Array.from({ length: 40 }, (_, i) => [`Schritt ${i}`, 3, `a${i}`])]);
  s.drop();
});

test('Verlauf eines Subagents: Der Auftrag steht vorne, dann Nachrichten seines Auftraggebers, Antworten und seine eigenen Subagents', async () => {
  const s = session(); s.agent('kind', worked(6, 2), { toolUseId: 'k1', finished: true });
  const f = s.agent('a1', [
    asks(1, 'Prüfe <b>alles</b>', { ...side, isMeta: true }), asks(2, '<system-reminder>x</system-reminder>', { ...side, isMeta: true }), uses(3, 'Agent', 'k1', { description: 'Hilft' }, side), gives(4, 'k1', { agentId: 'kind', status: 'async_launched' }), says(5, 'Hilfe ist unterwegs', side),
    asks(6, 'The coordinator sent a message while you were working:\nNimm auch Stütze 9\n\nAddress this before completing your current task.', { ...side, isMeta: true, origin: { kind: 'coordinator' } }), row(7, { type: 'attachment', ...side, attachment: { type: 'queued_command', origin: { kind: 'coordinator' }, prompt: 'Und 10' } }),
    asks(8, 'Von nebenan', { ...side, isMeta: true, origin: { kind: 'peer' } }), queues(8, 'kind'), says(9, 'Fertig', side),
  ], { toolUseId: 't1' });
  s.write([asks(0, 'Los')]);
  const h = await readTurns(f, undefined, 30, { session: s.file });
  assert.deepEqual(h.turns.map((x) => [x.role, x.text]), [['du', 'Prüfe <b>alles</b>'], ['claude', 'Hilfe ist unterwegs'], ['du', 'Nimm auch Stütze 9'], ['du', 'Und 10'], ['claude', 'Fertig']]); assert.deepEqual(agents(h), [[1, 'kind', 'fertig', 2]]); assert.equal(h.before, 0);
  // Passt nicht alles in einen Abschnitt, beginnt trotzdem jeder mit dem Auftrag
  const end = await readTurns(f, undefined, 1, { session: s.file }), start = await readTurns(f, end.before, 9, { session: s.file });
  assert.deepEqual([start, end].map((x) => x.turns.map((t) => t.text)), [['Prüfe <b>alles</b>', 'Hilfe ist unterwegs', 'Nimm auch Stütze 9'], ['Prüfe <b>alles</b>', 'Und 10', 'Fertig']]); assert.equal(start.before, 0);
  s.drop();
});

test('Fork: Das kopierte Gespräch davor zählt nicht, weder als Verlauf noch als Schritte, und er selbst ist nicht sein eigener Subagent', async () => {
  const s = session(), copied = [asks(0, 'Alte Frage'), uses(1, 'Bash', 'b1'), gives(1, 'b1'), says(2, 'Alte Antwort')], own = uses(3, 'Agent', 't1', { description: 'Zweig' });
  const f = s.agent('gabel', ['{"type":"fork-context-ref","agentId":"gabel"}', ...copied, own, row(4, { type: 'user', ...side, message: { content: [{ type: 'tool_result', tool_use_id: 't1', content: 'x' }, { type: 'text', text: '<fork-boilerplate>\nDu bist ein Zweig\n</fork-boilerplate>\n\nYour directive: Zähl die Meldungen' }] } }), uses(5, 'Read', 'r1', {}, side), says(6, 'Sieben', side)], { toolUseId: 't1', isFork: true, agentType: 'fork', finished: true });
  s.write([...copied, own, gives(4, 't1', { agentId: 'gabel', status: 'async_launched' }), says(5, 'Läuft')]);
  assert.deepEqual(agents(await readTurns(s.file, undefined)), [[2, 'gabel', 'fertig', 1]]);
  const h = await readTurns(f, undefined, 30, { session: s.file }); assert.deepEqual(h.turns.map((x) => [x.role, x.text, x.tools, x.agents]), [['du', 'Zähl die Meldungen', undefined, undefined], ['claude', 'Sieben', 1, undefined]]);
  s.drop();
});

test('Datei eines Subagents: nur mit sauberer Kennung und nur aus dem Ordner dieser Sitzung, auch über eine Verknüpfung nicht hinaus', async () => {
  const s = session(), f = s.agent('a1', worked(1, 1)), w = s.agent('w1', worked(1, 1), {}, 'workflows/wf_1'), dir = path.dirname(s.file);
  s.write([asks(0, 'Los')]); fs.mkdirSync(path.join(dir, 's2', 'subagents'), { recursive: true }); fs.writeFileSync(path.join(dir, 's2', 'subagents', 'agent-fremd.jsonl'), asks(0, 'Geheim')); fs.writeFileSync(path.join(dir, 'agent-daneben.jsonl'), asks(0, 'Geheim'));
  assert.equal(await agentFile(s.file, 'a1'), f); assert.equal(await agentFile(s.file, 'w1'), w);
  for (const id of ['', '.', '..', '../agent-daneben', '..\\agent-daneben', 'fremd', '../../s2/subagents/agent-fremd', 'a1.meta', 'a1\0', 'C:', 'a'.repeat(65), 'gibtesnicht']) assert.equal(await agentFile(s.file, id), undefined, id);
  fs.symlinkSync(path.join(dir, 's2', 'subagents'), path.join(dir, 's1', 'subagents', 'hinaus'), 'junction'); assert.equal(await agentFile(s.file, 'fremd'), undefined, 'Verknüpfung in den Ordner einer anderen Sitzung');
  fs.mkdirSync(path.join(dir, 's3')); fs.symlinkSync(path.join(dir, 's2', 'subagents'), path.join(dir, 's3', 'subagents'), 'junction'); assert.equal(await agentFile(path.join(dir, 's3.jsonl'), 'fremd'), undefined, 'der ganze Ordner ist eine');
  s.drop();
});

test('Assets: was die Antwort nennt, nach Pfad oder Name, dann was davor geschrieben wurde; bei dir nur Bilder', async () => {
  const posix = process.platform !== 'win32', root = posix ? '/home/a/p' : 'C:\\p', at = (...p: string[]): string => [root, ...p].join(posix ? '/' : '\\'), home = posix ? '/home/a' : 'C:\\Users\\a';
  const A = (id: string, sessionId: string, ...p: string[]): Asset => ({ id, projectId: 'p', name: p.at(-1)!, path: at(...p), kind: /png$/.test(id) ? 'image' : 'other', by: 'claude', at: 1, size: 1, sessionId });
  const list = [A('plan', 's1', 'docs', 'Plan.md'), A('bild.png', 's1', 'Assets', 'bild 1.png'), A('teil', 's1', 'cad', 'teil.stl'), A('hier', 's1', 'a', 'index.html'), A('dort', 's2', 'b', 'index.html'), A('l1', 's1', 'x', 'LIES.md'), A('l2', 's1', 'y', 'LIES.md'), { ...A('chat', 's1', 'x'), path: '' }], finder = assetFinder(list, 's1', home), find = (text: string, wrote?: string[], at = 0): string[] => finder(text, at, wrote);
  assert.deepEqual(find(`Steht in ${at('docs', 'Plan.md')}.`, []), ['plan']); assert.deepEqual(find('Siehe `docs/plan.md`, „teil.stl“ und **bild 1.png**.', []).sort(), ['bild.png', 'plan', 'teil']); assert.deepEqual(find('andere/plan.md', []), []);
  assert.deepEqual(find('index.html', []), ['hier'], 'der Name dieser Sitzung geht vor'); assert.deepEqual(find('b/index.html', []), ['dort']); assert.deepEqual(find('LIES.md', []), [], 'zweideutig'); assert.deepEqual(find('LIES.md in y/LIES.md', []), ['l2']);
  // Nur beim Namen genannt, gelten Assets anderer Sitzungen erst, wenn sie später noch einmal genannt wurden; ein voller Pfad gilt immer. Von zweien ist es das, dessen letzte Nennung nicht schon vorbei war
  assert.deepEqual(find('b/index.html', [], 2), []); assert.deepEqual(find(at('b', 'index.html'), [], 2), ['dort']);
  const later = list.map((a) => (a.id === 'dort' || a.id === 'l2' ? { ...a, at: 7 } : a)), then = assetFinder(later, 's1', home); assert.deepEqual([then('b/index.html', 2, []), then('LIES.md', 2, []), then('LIES.md', 9, [])], [['dort'], ['l2'], []]);
  assert.deepEqual(find('Ich habe Bild 1.png und ../docs/Plan.md erneuert, teil.{stl,step} auch', []).sort(), ['bild.png', 'plan', 'teil'], 'mitten im Satz, von einem Unterordner aus, mehrere Endungen');
  assert.deepEqual(assetFinder([A('uml', 's1', 'U\u0308bersicht.pdf')], 's1', home)('\u00dcbersicht.pdf', 0, []), ['uml']);
  assert.deepEqual(find('Das Teil ist teil.stl', [at('docs', 'Plan.md'), at('cad', 'teil.stl'), at('src', 'x.ts'), '']), ['teil', 'plan']); assert.deepEqual(find('Fertig', [at('docs', 'Plan.md')]), ['plan']);
  assert.deepEqual(find(`Wie in ${at('Assets', 'bild 1.png')} und ${at('docs', 'Plan.md')}`), ['bild.png']);
  const t = performance.now(); find('a.'.repeat(200_000) + ' ' + 'b'.repeat(400_000) + '.md', []); assert.ok(performance.now() - t < 1500, 'ein langer Text ohne Leerzeichen hält nichts auf');

  const s = session(), asked: string[] = [], around: Around = { assets: (text, _at, wrote) => { asked.push(`${text}|${wrote?.join() ?? '-'}`); return wrote ? Array.from({ length: 20 }, (_, i) => `f${i}`) : ['f1']; }, pasted: (off, n) => (n ? undefined : `p${off}`) };
  s.write([asks(0, 'Hallo'), says(1, 'Ja'), row(2, { type: 'user', message: { content: [{ type: 'text', text: 'So' }, { type: 'image' }, { type: 'image' }] } }), uses(3, 'Write', 'w1', { file_path: '/p/a.md' }), uses(3, 'NotebookEdit', 'w2', { notebook_path: '/p/b.ipynb' }), uses(3, 'Read', 'w3', { file_path: '/p/c.md' }), says(4, 'Da'), says(5, 'Und')]);
  const h = await readTurns(s.file, undefined, 6, around), off = fs.readFileSync(s.file, 'utf8').indexOf('\n', fs.readFileSync(s.file, 'utf8').indexOf('\n') + 1) + 1;
  assert.deepEqual(h.turns[2].assets, [`p${off}`, 'f1']); assert.equal(h.turns[4 - 1].assets?.length, 12); assert.deepEqual(asked.slice(-3), ['So|-', 'Da|/p/a.md,/p/b.ipynb', 'Und|']);
  s.drop();
});
