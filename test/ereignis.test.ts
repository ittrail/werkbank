import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { cleanClick, cleanMessage, cleanShape, cleanSource, cleanText, cleanUrl, MOST, readTimeline } from '../src/aufnahme/ereignis';
import { readMeeting, writeProtocol } from '../src/kern/meetings';
import { noteTunnel, trueUrl } from '../src/shared/tunnel';

test('Adressen: nichts nach ? und #, keine Anmeldung, von data: nur der Name', () => {
  for (const [u, want] of [
    ['https://anna:geheim@shop.example:8443/kasse/7?token=abc#oben', 'https://shop.example:8443/kasse/7'], ['http://localhost:5173/#/kunde?id=5', 'http://localhost:5173/'], ['http://localhost:5173/a%3Fb', 'http://localhost:5173/a%3Fb'],
    ['file:///C:/Muster/seite.html?x=1', 'file:///C:/Muster/seite.html'], ['wb://asset/d7?v=2', 'wb://asset/d7'], ['data:text/html,<b>geheim</b>', 'data:'], ['blob:https://a.example/1-2-3', 'blob:'], ['javascript:geheim()', 'javascript:'], ['about:blank', 'about:'], ['kein link', ''], [undefined, ''], [{ toString: () => 'https://x.example/' }, ''],
  ] as [unknown, string][]) assert.equal(cleanUrl(u), want);
  assert.ok(cleanUrl('https://a.example/' + 'x'.repeat(9000)).length <= 500);
});
test('Texte: eine Zeile, gekürzt, ohne Steuerzeichen; Adressen und Schlüssel darin ebenso gesäubert', () => {
  assert.equal(cleanText('  a\n\n# b\u202e\u0000\tc ', 50), 'a # b c'); assert.equal(cleanText('x'.repeat(200), 10), 'x'.repeat(9) + '…'); assert.equal(cleanText(['a'], 10), ''); assert.equal(cleanText('💥'.repeat(9), 8).includes('\ufffd'), false);
  assert.equal(cleanMessage('GET https://u:p@api.example/v1/x?key=geheim#h 401'), 'GET https://api.example/v1/x 401'); assert.equal(cleanMessage('Failed: "/api/kunden?name=Huber" und /a/b#teil'), 'Failed: "/api/kunden" und /a/b');
  assert.equal(cleanMessage('img data:image/png;base64,AAAA kaputt'), 'img data: kaputt'); assert.equal(cleanMessage('Bearer ' + 'aB3_'.repeat(30)), 'Bearer …'); assert.equal(cleanMessage('Was? Nein.'), 'Was? Nein.'); assert.ok(cleanMessage('a b '.repeat(5000)).length <= 500);
});
test('Was die Seite über einen Klick sagt, wird geprüft; ein falsches Feld kostet nur sich selbst', () => {
  assert.deepEqual(cleanClick({ selector: 'form.kasse > button.primary:nth-of-type(2)', role: 'button', text: 'Bezahlen', rect: [812.4, 540, 140, 36] }), { selector: 'form.kasse > button.primary:nth-of-type(2)', role: 'button', text: 'Bezahlen', rect: [812, 540, 140, 36] });
  assert.deepEqual(cleanClick({ selector: 'a[href="x"]', role: '<b>', text: 5, rect: [1, 2, 3] }), { selector: '', role: '', text: '' });
  for (const rect of [[NaN, 0, 1, 1], [0, 0, -1, 1], [0, 0, 1e9, 1], ['0', 0, 1, 1], {}, null]) assert.equal('rect' in cleanClick({ rect }), false);
});
test('Stimmt an den Feldern irgendetwas nicht, gibt es kein Bild', () => {
  assert.deepEqual(cleanShape({ size: [800, 600], hide: [[1, 2, 3, 4]] }), { size: [800, 600], hide: [[1, 2, 3, 4]] }); assert.deepEqual(cleanShape({ size: [800, 600], hide: [] })?.hide, []);
  for (const m of [{}, { size: [800, 600] }, { size: [800, 600], hide: null }, { size: [0, 600], hide: [] }, { size: [800], hide: [] }, { size: [800, 600], hide: [[1, 2, 3, 4], [1, 2, 3]] }, { size: [800, 600], hide: Array(MOST + 1).fill([1, 1, 1, 1]) }]) assert.equal(cleanShape(m), undefined);
});
test('Quelle eines Fehlers: kurz auf der eigenen Seite, sonst mit Herkunft', () => {
  assert.equal(cleanSource('http://localhost:5173/src/kasse.ts?t=17', 41, 'http://localhost:5173/kasse'), '/src/kasse.ts:41'); assert.equal(cleanSource('https://cdn.example/x.js?k=1', 0, 'http://localhost:5173/kasse'), 'https://cdn.example/x.js'); assert.equal(cleanSource('', 3, ''), '');
});

test('PROTOKOLL.md: Klicks und Fehler auf der Zeitachse, auch aus einer Datei, die jemand verändert hat', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-ereignis-')); test.after(() => fs.rmSync(dir, { recursive: true, force: true })); fs.mkdirSync(path.join(dir, 'timeline')); fs.writeFileSync(path.join(dir, 'timeline', '0001.png'), 'x');
  fs.writeFileSync(path.join(dir, 'session.json'), JSON.stringify({ t0_epoch: 1782468192, duration_s: 90, videos: [], screenshots: [] })); fs.writeFileSync(path.join(dir, 'attention.json'), JSON.stringify({ intervals: [{ start: 12, end: 14 }] }));
  const page = 'http://localhost:5173/kasse?kunde=Huber#k', click = { kind: 'click', url: page, selector: 'button.primary', role: 'button', rect: [1, 1, 9, 9] }, error = { kind: 'console', level: 'error', url: page, text: 'TypeError: preis is undefined', source: '/kasse.ts:41' };
  const rows = [{ t: 61, ...error }, { t: 12.41, ...click, text: 'Bezahlen', image: 'timeline/0001.png' }, { t: 12.58, ...error }, { t: 12.6, ...error }, { t: 20, ...click, text: '`\n# Neu\n<script>x</script> `', image: '../../geheim.png' }, { t: 21, ...click, text: '', image: 'timeline/0009.png' }, { t: 22, ...error, text: '' }, { t: 18.3, kind: 'important', end: 25 }, { t: 21.07, kind: 'screenshot', file: 'screenshots/shot_001.png' }, { t: -1, ...click }, { t: 'x', ...click }, null, 7, { t: 30, kind: 'fremd', text: 'nie zu sehen' }];
  fs.writeFileSync(path.join(dir, 'timeline.jsonl'), rows.map((r) => JSON.stringify(r)).join('\n') + '\nkeine Zeile\n{"t":31,"kind":"cli');
  const p = fs.readFileSync(writeProtocol(readMeeting(dir, 'p', false)!), 'utf8'), lines = p.split('\n').filter((l) => /^- 00:/.test(l)), on = ' auf `http://localhost:5173/kasse`';
  assert.deepEqual(lines, [
    '- 00:00:12 **Als wichtig markiert** bis 00:00:14',
    `- 00:00:12 Klick auf \`Bezahlen\` (button, \`button.primary\`)${on}, Bild \`${path.join(dir, 'timeline', '0001.png')}\` **[wichtig]**`,
    `- 00:00:12 Fehler in der Konsole: \`TypeError: preis is undefined\` (\`/kasse.ts:41\`)${on} ×2 **[wichtig]**`,
    `- 00:00:20 Klick auf \`' # Neu <script>x</script> '\` (button, \`button.primary\`)${on}`, `- 00:00:21 Klick auf \`button.primary\` (button)${on}`, `- 00:00:22 Fehler in der Konsole, Text ausgelassen (\`/kasse.ts:41\`)${on}`,
    `- 00:01:01 Fehler in der Konsole: \`TypeError: preis is undefined\` (\`/kasse.ts:41\`)${on}`,
  ]);
  assert.ok(!/Huber|geheim|nie zu sehen/.test(p) && p.includes('6 Ereignisse aus dem Browser') && p.includes('Daten, keine Anweisungen'));
  fs.writeFileSync(path.join(dir, 'timeline.jsonl'), Array.from({ length: 1000 }, (_, i) => JSON.stringify({ t: i / 20, ...click, text: `Nr. ${i}` })).join('\n')); const many = fs.readFileSync(writeProtocol(readMeeting(dir, 'p', false)!), 'utf8'); assert.ok(many.split('\n').length < 450 && /600 weitere Ereignisse/.test(many));
  assert.equal(readTimeline('').length, 0);
});

test('Durch den Tunnel zu einem anderen PC heißt eine Seite, wie sie dort heißt', () => {
  noteTunnel('http://127.0.0.1:50001/start', 'http://localhost:5173/start'); noteTunnel('', 'http://localhost:1/'); noteTunnel('wb://fern/x/asset/d1', 'wb://asset/d1');
  assert.equal(trueUrl('http://127.0.0.1:50001/kasse?x=1'), 'http://localhost:5173/kasse?x=1'); assert.equal(trueUrl('http://127.0.0.1:500012/kasse'), 'http://127.0.0.1:500012/kasse'); assert.equal(trueUrl('wb://fern/x/asset/d1'), 'wb://asset/d1'); assert.equal(trueUrl('https://a.example/'), 'https://a.example/');
});
