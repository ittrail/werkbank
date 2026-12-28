/** Das Gespräch im Verlauf: Wann ist eine Nachricht angekommen, und was ändert sich, wenn der Verlauf nachzieht? */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { earlier, joined, keysFor, markOf, overdue, revive, settle, threaded, type Mail } from '../src/renderer/gespraech';
import type { AgentRun, History, Turn } from '../src/shared/types';

const T0 = 1_800_000_000_000, du = (text: string, s: number, o: Partial<Turn> = {}): Turn => ({ role: 'du', text, at: T0 + s * 1000, ...o }), claude = (text: string, s: number, o: Partial<Turn> = {}): Turn => ({ role: 'claude', text, at: T0 + s * 1000, ...o });
const before = [du('Erste Frage', 0), claude('Erste Antwort', 5)];
let n = 0;
const mail = (text: string, o: Partial<Mail> = {}): Mail => ({ id: ++n, text, at: T0 + 10_000, after: markOf(before), state: 'wartet', ...o });
const hist = (...turns: Turn[]): History => ({ turns: [...before, ...turns], before: 0 }), left = (l: Mail[], h: History): string[] => settle(l, h).map((x) => x.text);

test('Eine Nachricht wartet, bis sie im Verlauf steht, auch wenn Claude den Leerraum verändert', () => {
  const m = [mail('Bitte  sortiere\n\n\tdie Liste\nnach Datum ')];
  assert.equal(settle(m, hist()), m, 'nichts Neues: dieselbe Liste');
  assert.equal(settle(m, hist(claude('Ich arbeite noch', 20))), m);
  assert.deepEqual(left(m, hist(du('Bitte sortiere\ndie Liste nach   Datum', 21))), []);
  assert.deepEqual(left([mail('Größe\u200b prüfen')], hist(du('Gro\u0308ße prüfen', 21))), [], 'zerlegte Umlaute und unsichtbare Zeichen');
});
test('Was vorher schon dastand, nimmt keine neue Nachricht auf', () => assert.deepEqual(left([mail('Erste Frage')], hist()), ['Erste Frage']));
test('Zwei gleiche hintereinander: Jede verschwindet mit ihrer eigenen Stelle, auch über mehrere Lesungen', () => {
  const two = [mail('weiter'), mail('weiter')], one = settle(two, hist(du('weiter', 20)));
  assert.deepEqual(one.map((x) => x.id), [two[1].id]);
  assert.equal(settle(one, hist(du('weiter', 20), claude('Mache ich', 25))), one, 'dieselbe Stelle zählt nicht noch einmal');
  assert.deepEqual(settle(one, hist(du('weiter', 20), claude('Mache ich', 25), du('weiter', 30))), []);
  assert.deepEqual(settle(two, hist(du('weiter', 20), du('weiter', 20))), [], 'beide mit derselben Zeit');
  assert.deepEqual(settle(one, hist(du('weiter', 20), du('weiter', 20))), [], 'die zweite kommt später dazu, mit derselben Zeit');
  assert.deepEqual(settle(two, hist(du('weiter\nweiter', 20))), [], 'beide als eine');
});
test('Kurze Texte gelten nur, wenn sie für sich dastehen', () => {
  assert.deepEqual(left([mail('ja')], hist(du('Mach es so, ja', 20))), ['ja']);
  assert.deepEqual(left([mail('ja')], hist(du('Jahrgang größer', 20), du('ja, bitte', 21))), ['ja']);
  assert.deepEqual(left([mail('ja')], hist(du('Mach es so\nja', 20))), []);
  assert.deepEqual(left([mail('ja'), mail('Mach es so\nja')], hist(du('Mach es so\n\nja', 20))), ['ja'], 'die ganze Nachricht geht vor');
});
test('Mehrere auf einmal, und eine hinter dem, was im Eingabefeld schon stand', () => {
  assert.deepEqual(left([mail('Nimm die Eiche'), mail('ja')], hist(du('Nimm die Eicheja', 20))), []);
  assert.deepEqual(left([mail('Und rechne die Beschläge dazu')], hist(du('Entwurf von vorhin Und rechne die Beschläge dazu', 20))), []);
  assert.deepEqual(left([mail('eins'), mail('zwei'), mail('drei')], hist(du('eins\nzwei', 20))), ['drei']);
});
test('Ein Bild nimmt Claude aus dem Text heraus', () => {
  assert.deepEqual(left([mail('"C:\\Bilder\\Mein Foto.png"')], hist(du('1 Bild eingefügt', 20, { images: 1 }))), []);
  assert.deepEqual(left([mail('Zeichne das nach "C:\\Bilder\\Foto.png"')], hist(du('Zeichne das nach', 20, { images: 1 }))), []);
  assert.deepEqual(left([mail('Ohne Bild')], hist(du('1 Bild eingefügt', 20, { images: 1 }))), ['Ohne Bild']);
});
test('Beginnt der geladene Teil erst später, gilt sie als angekommen; Eingefügtes und Unklares bleibt', () => {
  const later: History = { turns: [du('A', 100), claude('B', 101), du('C', 110)], before: 4711 }, l = [mail('Alt'), mail('Steht im Terminal', { state: 'eingefuegt' }), mail('Leitung weg', { state: 'unklar' })];
  assert.deepEqual(left(l, later), ['Steht im Terminal', 'Leitung weg']);
});
test('Nach einer Weile ohne Stelle im Verlauf: Befehle verschwinden, alles andere bleibt erhalten', () => {
  const l = overdue([mail('/model'), mail('!dir'), mail('Zähl nach'), mail('Im Feld', { state: 'eingefuegt' })]);
  assert.deepEqual(l.map((x) => [x.text, x.state]), [['Zähl nach', 'fehlt'], ['Im Feld', 'eingefuegt']]);
  assert.deepEqual(settle(l, hist(du('Zähl nach', 90))).map((x) => x.text), ['Im Feld'], 'kommt sie doch noch, geht sie');
  const same = [mail('Im Feld', { state: 'eingefuegt' })]; assert.equal(overdue(same), same);
});
test('Nach einem Neustart ist unklar, was gerade hinausging', () => {
  assert.deepEqual(revive([mail('a', { state: 'sendet' }), mail('b'), mail('c', { at: T0 - 9e7 }), mail('d', { state: 'fehlt', at: T0 - 9e8 })], T0 + 20_000).map((x) => [x.text, x.state]), [['a', 'unklar'], ['b', 'wartet'], ['d', 'fehlt']]);
});

const agent = (o: Partial<AgentRun> = {}): AgentRun => ({ id: 'a1', title: 'Zählen', type: 'Explore', model: '', at: T0, until: T0, state: 'laeuft', steps: 1, ...o });
test('Nachziehen: Unverändertes bleibt dasselbe Objekt, und ohne Neues auch der ganze Verlauf', () => {
  const old: History = { turns: [du('Ganz früh', -100), ...before, du('Zweite', 10), claude('Antwort', 15, { agents: [agent()] })], before: 99, now: { at: T0, tools: 1, agents: [] } }, copy = (h: unknown) => JSON.parse(JSON.stringify(h));
  const end: History = { ...copy({ turns: old.turns.slice(1), before: 500, now: old.now }) };
  assert.equal(joined(old, end), old);
  const more = joined(old, { ...copy(end), turns: [...copy(end.turns), du('Dritte', 30)], now: undefined });
  assert.deepEqual([more.turns.length, more.before, 'now' in more], [6, 99, false]);
  old.turns.forEach((x, i) => assert.equal(more.turns[i], x));
  const done = copy(end); done.turns.at(-1).agents[0].state = 'fertig'; const upd = joined(old, done);
  assert.deepEqual([upd.turns.map((x, i) => x === old.turns[i]), upd.turns.at(-1)!.agents![0].state], [[true, true, true, true, false], 'fertig']);
  assert.deepEqual(joined(old, { turns: [du('Viel später', 900)], before: 5000 }).turns.map((x) => x.text), ['Viel später'], 'sonst fehlte dazwischen etwas');
  assert.equal(joined(old, { turns: [], before: 0 }), old, 'eine leere Antwort räumt nichts weg');
});
test('Subagent: Der Auftrag steht vor jedem Abschnitt und doch nur einmal da, und nachgeladenes Früheres bleibt beim Nachziehen', () => {
  const brief = du('Zähl die Schrauben', 0), copy = (h: unknown) => JSON.parse(JSON.stringify(h)), said = (h: History): string[] => h.turns.map((x) => x.text), c = [1, 2, 3, 4, 5].map((n) => claude(`Teil ${n}`, n * 10));
  const last: History = { turns: [brief, c[2], c[3]], before: 700 }, all = earlier(last, copy({ turns: [brief, c[0], c[1]], before: 0 }));
  assert.deepEqual([said(all), all.before], [['Zähl die Schrauben', 'Teil 1', 'Teil 2', 'Teil 3', 'Teil 4'], 0]); assert.equal(all.turns[3], c[2]);
  assert.equal(threaded(all, copy(last)), all, 'ohne Neues derselbe Verlauf');
  // Das Fenster ist weitergerückt: Teil 3 kommt nicht mehr mit
  const next = threaded(all, copy({ turns: [brief, c[3], c[4]], before: 900 }));
  assert.deepEqual([said(next), next.before], [['Zähl die Schrauben', 'Teil 1', 'Teil 2', 'Teil 3', 'Teil 4', 'Teil 5'], 0]); assert.equal(next.turns[4], all.turns[4]); assert.equal(next.turns[0], all.turns[0]);
  assert.deepEqual(said(threaded({ turns: [brief], before: 0 }, copy({ turns: [brief, c[0]], before: 0 }))), ['Zähl die Schrauben', 'Teil 1']);
  // Ein älterer Kern stellt den Auftrag nicht voran: Dann fehlt auch nichts
  assert.deepEqual(said(earlier({ turns: [du('b', 5)], before: 9 }, { turns: [du('a', 1)], before: 0 })), ['a', 'b']);
});
test('Die Namen der Stellen bleiben, wenn davor Früheres dazukommt', () => {
  const l = [du('a', 1), du('b', 1), claude('c', 1)], k = keysFor(l);
  assert.equal(new Set(k).size, 3); assert.deepEqual(keysFor([du('früher', 0), ...l]).slice(1), k);
});
