/** Suche in Claudes Antworten: der Index über erfundenen Verläufen, der Weg zur Stelle im Verlauf und was davon zu einer Gegenstelle hinausgeht. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { Answers, type Transcript } from '../src/kern/antworten';
import { readTurns } from '../src/kern/history';
import { guard, release } from '../src/remote/share';
import { merge, Refused, split } from '../src/remote/routes';
import { blank } from '../src/remote/sync';
import { excerpt, fold, MOST, PER_SESSION, wordsOf } from '../src/shared/suche';
import type { AnswerHit, ShareRule, State } from '../src/shared/types';

const OUT = path.join(import.meta.dirname, 'suche'), T0 = Date.parse('2026-05-04T08:00:00Z'), MIN = 60_000, DAY = 86_400_000;
before(async () => { await fs.promises.rm(OUT, { recursive: true, force: true }); fs.mkdirSync(OUT, { recursive: true }); });
after(() => fs.promises.rm(OUT, { recursive: true, force: true }));

const line = (o: object, at: number): string => JSON.stringify({ parentUuid: null, isSidechain: false, cwd: 'C:\\x', ...o, timestamp: new Date(at).toISOString() }) + '\n';
const says = (text: string, at: number, o: object = {}): string => line({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text }] }, ...o }, at), asks = (content: unknown, at: number, o: object = {}): string => line({ type: 'user', message: { role: 'user', content }, ...o }, at);
/** Ein Ordner mit Verläufen und einem Index darüber. put schreibt den Verlauf neu, add hängt an */
function place(name: string) {
  const dir = path.join(OUT, name), index = path.join(dir, 'index'), files = new Map<string, string>();
  fs.mkdirSync(index, { recursive: true });
  const file = (id: string): string => { const f = path.join(dir, `${id}.jsonl`); files.set(id, f); return f; }, list = (): Transcript[] => [...files].filter(([, f]) => fs.existsSync(f)).map(([id, file]) => ({ id, file, size: fs.statSync(file).size }));
  let a = new Answers(index);
  return {
    index, file, list, get a() { return a; }, put: (id: string, ...l: string[]) => fs.writeFileSync(file(id), l.join('')), add: (id: string, ...l: string[]) => fs.appendFileSync(file(id), l.join('')),
    read: () => a.run(list()), again: (save = true) => { if (save) a.close(); a = new Answers(index); }, find: (q: string, only?: string[]) => a.search(q, new Set(only ?? files.keys())),
  };
}
const texts = (h: AnswerHit[]): string[] => h.map((x) => x.text);

test('Verglichen wird ohne Groß und Klein, Umlaute und ß; der Ausschnitt zeigt das Original', () => {
  assert.equal(fold('  STÖRUNG in der\n\tStraße  À '), 'storung in der strasse a'); assert.deepEqual(wordsOf('Der  der Fehler'), ['der', 'fehler']); assert.deepEqual(wordsOf(' \n'), []);
  for (const q of ['störung', 'storung', 'STÖRUNGSMELD', 'meldung', 'strasse', 'Straße', 'strasse stör']) assert.equal(excerpt('Die Störungsmeldung aus der\nStraße 4', q), 'Die Störungsmeldung aus der Straße 4', q);
  assert.equal(excerpt('Die Störungsmeldung', 'störung fehlt'), undefined); assert.equal(excerpt('etwas', ''), undefined);
  const long = excerpt(`${'ßüß Wort '.repeat(80)}Fundstelle ${'danach '.repeat(80)}`, 'fundstelle')!;
  assert.match(long, /^… (Wort|ßüß) .*Fundstelle danach .* …$/); assert.ok(long.indexOf('Fundstelle') < 70 && long.length < 230);
  // Zerlegte Umlaute, wie macOS sie schreibt, und Zeichen aus zwei Hälften verschieben die Stelle nicht
  assert.match(excerpt('🙂'.repeat(50) + ' Gru\u0308n ist die Farbe ' + 'x'.repeat(300), 'grün')!, /Gru\u0308n ist die Farbe/);
});

test('Gefunden wird, was Claude dem Menschen sagt: keine Werkzeuge, kein Denken, keine Unteragenten, keine Fehlermeldung von Claude Code', async () => {
  const p = place('inhalt');
  p.put('a', asks('Suchwort in der Frage', T0), line({ type: 'assistant', message: { content: [{ type: 'thinking', thinking: 'Suchwort gedacht' }] } }, T0 + 1), line({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: { command: 'echo Suchwort' } }] } }, T0 + 2),
    asks([{ tool_use_id: 'x', type: 'tool_result', content: [{ type: 'text', text: 'Suchwort im Ergebnis' }] }], T0 + 3), says('Suchwort eines Agents', T0 + 4, { isSidechain: true }), says("You've hit your limit, Suchwort", T0 + 5, { isApiErrorMessage: true, error: 'rate_limit' }),
    says('Suchwort im Hinweis', T0 + 6, { isMeta: true }), says('Das Suchwort steht hier.', T0 + 7), '{"type":"ai-title","aiTitle":"Suchwort"}\n', says('Nichts davon.', T0 + 8));
  await p.read(); assert.deepEqual((await p.find('suchwort')).map((h) => [h.sessionId, h.text, h.at]), [['a', 'Das Suchwort steht hier.', T0 + 7]]);
  assert.deepEqual(await p.find(''), []); assert.deepEqual(await p.find('0 1 2'), [], 'die Zahlen vor jeder Zeile sind kein Text'); assert.deepEqual(await p.find('suchwort', ['b']), [], 'gesucht wird nur, wo gesucht werden darf');
  p.a.close();
});

test('Alle Wörter müssen vorkommen. Neueste zuerst, Wörtliches davor, höchstens drei je Sitzung', async () => {
  const p = place('reihe');
  p.put('alt', says('Der Proxy trennt die Leitung', T0), says('Leitung und Proxy', T0 + DAY)); p.put('neu', ...Array.from({ length: 9 }, (_, i) => says(`Proxy Nummer ${i}, dann die Leitung`, T0 + 2 * DAY + i * MIN)), says('Nur der Proxy', T0 + 3 * DAY)); p.put('uralt', says('proxy leitung wie gefragt', T0 - 90 * DAY));
  await p.read(); const h = await p.find('proxy leitung');
  assert.deepEqual(h.map((x) => [x.sessionId, (x.at - T0) / MIN]), [['neu', 2880 + 8], ['neu', 2880 + 7], ['neu', 2880 + 6], ['alt', 1440], ['alt', 0], ['uralt', -90 * 1440]]);
  assert.deepEqual(h.map((x) => !!x.exact), [false, false, false, false, false, true], 'drei Monate sind mehr als die Zugabe'); assert.equal(PER_SESSION, 3);
  p.add('alt', says('Zum Proxy Leitung prüfen', T0 + DAY + MIN)); await p.read(); assert.deepEqual((await p.find('Proxy  LEITUNG')).slice(0, 2).map((x) => [x.sessionId, x.exact]), [['alt', true], ['neu', undefined]], 'wörtlich zählt wie einen Monat jünger');
  p.a.close();
});

test('Nur Neues wird gelesen: angehängt, halbe Zeile, Neustart, Absturz zwischen Text und Stand', async () => {
  const p = place('zuwachs'), half = says('Zweite Antwort Kranich', T0 + MIN);
  p.put('a', says('Erste Antwort Kranich', T0)); p.add('a', half.slice(0, 40)); await p.read(); assert.deepEqual(texts(await p.find('kranich')), ['Erste Antwort Kranich']);
  p.add('a', half.slice(40)); await p.read(); assert.deepEqual(texts(await p.find('kranich')), ['Zweite Antwort Kranich', 'Erste Antwort Kranich']);
  const size = p.a.size; await p.read(); assert.equal(p.a.size, size, 'nichts doppelt'); p.again(); await p.read(); assert.equal(p.a.size, size); assert.equal((await p.find('kranich')).length, 2);
  // Der Text ist geschrieben, der Stand dazu nicht mehr: Beim nächsten Mal gilt der alte Stand, und das Stück wird noch einmal gelesen
  p.add('a', says('Dritte Antwort Kranich', T0 + 2 * MIN)); await p.read(); assert.ok(p.a.size > size); p.again(false); assert.equal(p.a.size, size); assert.equal((await p.find('kranich')).length, 2);
  await p.read(); assert.deepEqual(texts(await p.find('kranich')), ['Dritte Antwort Kranich', 'Zweite Antwort Kranich', 'Erste Antwort Kranich']);
  // Textdatei weg oder Stand unlesbar: von vorn statt falsch
  p.a.close(); fs.writeFileSync(path.join(p.index, 'antworten.json'), '{"version":1,"byt'); p.again(false); assert.equal(p.a.size, 0); await p.read(); assert.equal((await p.find('kranich')).length, 3);
  p.a.close(); fs.truncateSync(path.join(p.index, 'antworten.txt'), 10); p.again(false); assert.equal(p.a.size, 0); await p.read(); assert.equal((await p.find('kranich')).length, 3); p.a.close();
});

test('Gelöschte, neu geschriebene und umgezogene Verläufe', async () => {
  const p = place('weg');
  p.put('a', says('Kranich eins', T0), says('Kranich zwei', T0 + 1)); p.put('b', says('Kranich drei', T0 + 2)); await p.read(); assert.equal((await p.find('kranich')).length, 3);
  fs.rmSync(p.file('b')); assert.deepEqual(texts(await p.find('kranich')), ['Kranich zwei', 'Kranich eins'], 'ohne Verlauf kein Treffer, schon vor dem nächsten Lesen');
  p.put('a', says('Kranich neu', T0 + 3)); assert.deepEqual(await p.find('kranich eins'), [], 'wo jetzt etwas anderes steht, gibt es keinen falschen Ausschnitt'); await p.read(); assert.deepEqual(texts(await p.find('kranich')), ['Kranich neu']);
  const to = path.join(OUT, 'weg', 'anderswo.jsonl'); fs.renameSync(p.file('a'), to); await p.a.run([{ id: 'a', file: to, size: fs.statSync(to).size }]); assert.deepEqual(texts(await p.find('kranich', ['a'])), ['Kranich neu']);
  p.again(); assert.equal((await p.find('kranich')).length, 1); p.a.close();
});

test('Die neueste Frage gilt: Die ältere hört auf und liefert nichts', async () => {
  const p = place('abbruch'); p.put('a', ...Array.from({ length: 6000 }, (_, i) => says(`Antwort ${i} ${'mit etwas Text dahinter '.repeat(8)}`, T0 + i))); await p.read();
  let asked = 0; assert.deepEqual(await p.a.search('antwort dahinter kommtnichtvor', new Set(['a']), () => { asked++; return true; }), []); assert.equal((await p.find('antwort 5999')).length, 1); assert.ok(asked <= 1); p.a.close();
});

test('Viele Stücke: Ein seltenes Wort wird gefunden, wo immer es steht, und Häufiges bleibt nach Zeit gereiht', async () => {
  const p = place('viele'), filler = 'Der Bericht nennt Zahlen, Tabellen und die Namen der Stützen. '.repeat(6);
  for (let s = 0; s < 40; s++) p.put(`s${s}`, ...Array.from({ length: 80 }, (_, i) => says(`${filler}${s === 7 && i === 33 ? 'Hier das Zebrafell.' : ''} Ende ${s}`, T0 + s * DAY + i * MIN)));
  await p.read(); assert.ok(p.a.size > 1_000_000); assert.deepEqual((await p.find('zebrafell')).map((h) => [h.sessionId, h.at]), [['s7', T0 + 7 * DAY + 33 * MIN]]); assert.deepEqual(await p.find('zebrafellx'), []);
  const h = await p.find('bericht'), want = Array.from({ length: 40 }, (_, k) => 39 - k).flatMap((s) => [79, 78, 77].map((i) => T0 + s * DAY + i * MIN)).slice(0, MOST); assert.deepEqual(h.map((x) => x.at), want);
  assert.deepEqual((await p.find('zebrafell ende')).map((x) => x.sessionId), ['s7']); p.a.close();
});

test('Der Anker: history bis before enthält genau diese Antwort, auch weit vorne in einem großen Verlauf', async () => {
  const p = place('anker'), out: string[] = [], big = 'x'.repeat(300_000);
  for (let i = 0; i < 60; i++) { out.push(asks(`Frage ${i}`, T0 + i * MIN)); for (let k = 0; k < 3; k++) out.push(asks([{ tool_use_id: 't', type: 'tool_result', content: big }], T0 + i * MIN + 1 + k, { toolUseResult: 'x' })); out.push(says(`Antwort Nummer${i}ende`, T0 + i * MIN + 9)); }
  // Danach arbeitet Claude lange allein: Bis zur nächsten Nachricht wären es mehr Bytes, als ein Abschnitt liest
  out.push(says('Einsame Antwort', T0 + 100 * MIN)); for (let k = 0; k < 100; k++) out.push(asks([{ tool_use_id: 't', type: 'tool_result', content: big }], T0 + 101 * MIN, { toolUseResult: 'x' })); for (let k = 0; k < 9; k++) out.push(says(`Später ${k}`, T0 + 102 * MIN + k));
  p.put('a', ...out); await p.read();
  for (const q of ['nummer0ende', 'nummer31ende', 'nummer59ende', 'einsame', 'später 8']) {
    const [h] = await p.find(q), r = await readTurns(p.file('a'), h.before); assert.ok(r.turns.some((x) => x.role === 'claude' && x.at === h.at), q);
    if (/31/.test(q)) assert.deepEqual([r.turns.at(-1)!.at, r.turns.filter((x) => x.role === 'du').length], [h.at, 6], 'der Austausch ist ganz und endet vor der nächsten Nachricht');
  }
  p.a.close();
});

/* ---------------------------------------------------------------- Verbindungen */

const state: State = { ...blank(), projects: ['alpha', 'geheim', 'versteckt'].map((n) => ({ id: n, name: n, root: `C:\\${n}`, dirs: [], hue: 1, mark: 'x', pinned: false, hidden: n === 'versteckt', lastActivity: 1 })), sessions: ['alpha', 'geheim', 'versteckt'].map((n) => ({ id: `s-${n}`, projectId: n, cwd: `C:\\${n}`, title: n, icon: '', lastPrompt: '', lastActivity: 1, createdAt: 1, keep: false })) };
const hit = (sessionId: string, at = 5, o: Partial<AnswerHit> = {}): AnswerHit => ({ sessionId, text: `Ausschnitt ${sessionId}`, at, before: 99, ...o });

test('Zu einer Gegenstelle gehen nur Treffer aus freigegebenen Projekten, auch wenn sie nur ansehen darf', () => {
  const all = state.sessions.map((s) => ({ ...hit(s.id), file: 'C:\\geheim\\x.jsonl' })), see = (rule: ShareRule): string[] => (release('searchAnswers', guard('searchAnswers', ['wort'], rule, state, { terms: [] }), all, rule, state, { terms: [] }) as AnswerHit[]).map((h) => { assert.deepEqual(Object.keys(h).sort(), ['at', 'before', 'sessionId', 'text']); return h.sessionId; });
  assert.deepEqual(see({ projects: 'auswahl', ids: ['alpha'], level: 'lesen' }), ['s-alpha']); assert.deepEqual(see({ projects: 'alle', ids: [], level: 'lesen' }), ['s-alpha', 's-geheim'], 'Ausgeblendetes nie');
  assert.deepEqual(see({ projects: 'auswahl', ids: ['alpha', 'versteckt'], level: 'arbeiten' }), ['s-alpha']); assert.throws(() => see({ projects: 'keine', ids: [], level: 'lesen' }), Refused);
  assert.throws(() => guard('searchAnswers', ['x'.repeat(1001)], { projects: 'alle', ids: [], level: 'lesen' }, state, { terms: [] }), Refused);
});

test('Treffer mehrerer Rechner stehen in einer Reihe; Unsinn von drüben und eine ältere Werkbank stören nicht', () => {
  assert.deepEqual(split('searchAnswers', ['wort'], ['aaaaaaaaaa']).map((c) => [c.peer, c.args]), [['', ['wort']], ['aaaaaaaaaa', ['wort']]]);
  const far = (value: unknown) => ({ peer: 'aaaaaaaaaa', value }), mine = { peer: '', value: [hit('a', 50), hit('b', 10)] }, ids = (...r: { peer: string; value: unknown }[]): string[] => (merge('searchAnswers', r) as AnswerHit[]).map((h) => h.sessionId);
  assert.deepEqual(ids(mine, far([hit('x', 30), hit('y', 5, { exact: true })])), ['@aaaaaaaaaa~y', 'a', '@aaaaaaaaaa~x', 'b']); assert.deepEqual(ids(mine), ['a', 'b'], 'antwortet jemand mit 404, fehlt er in der Liste');
  assert.deepEqual(ids(mine, far('Unsinn'), far([{ text: 'ohne Sitzung' }, 5, { ...hit('z', 20), before: -3 }])), ['a', '@aaaaaaaaaa~z', 'b']);
  assert.equal((merge('searchAnswers', [mine, far(Array.from({ length: 500 }, (_, i) => hit(`v${i}`, 1000 + i)))]) as unknown[]).length, MOST);
});
