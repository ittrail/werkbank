/** Einladungslink in der Oberfläche: Was sie als QR-Code zeichnet, muss ein Leser, der nichts von uns weiß, wieder genau so lesen. Ausgaben nennen nie den Link. */
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test } from 'node:test';
import decoder from 'jsqr';
import { createIdentity } from '../src/remote/identity';
import { createInvite, writeLink } from '../src/remote/pairing';
import { joinHost, qrImage, type QrImage } from '../src/renderer/link';

const read = ((decoder as any).default ?? decoder) as typeof decoder;
const CODE = randomBytes(48).toString('base64url'), PROXY = 'https://werkbank-proxy.ittrail.cloud', me = createIdentity();
const links = { kurz: createInvite(PROXY, me).link, 'mit Zugangscode': createInvite(PROXY, me, CODE).link, 'langer Proxy': createInvite(`https://${'werkstatt.'.repeat(9)}example.org:8443`, me, CODE).link };

/** Zeichnet den Pfad nach, wie ein Browser es täte, mit so vielen Bildpunkten je Modul. Krumme Werte ergeben Grau an den Kanten wie bei einer Kamera. */
function photo({ size, path }: QrImage, scale: number): { data: Uint8ClampedArray; side: number; dark: boolean[][] } {
  const dark = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  assert.match(path, /^(M\d+ \d+H\d+v1H\d+z)+$/);
  for (const [, x, y, to, back] of path.matchAll(/M(\d+) (\d+)H(\d+)v1H(\d+)z/g)) { assert.equal(x, back); for (let i = +x; i < +to; i++) dark[+y][i] = true; }
  const side = Math.round(size * scale), data = new Uint8ClampedArray(side * side * 4), FINE = 5;
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    let n = 0;
    for (let i = 0; i < FINE; i++) for (let j = 0; j < FINE; j++) if (dark[Math.floor((y + (i + .5) / FINE) / scale)]?.[Math.floor((x + (j + .5) / FINE) / scale)]) n++;
    const v = 241 - (226 * n) / FINE ** 2;
    data.set([v, v, v, 255], (y * side + x) * 4);
  }
  return { data, side, dark };
}

test('QR-Code: Ein fremder Leser liest genau den Link, kurz und in voller Länge, auch unscharf', () => {
  assert.equal(CODE.length, 64); assert.equal(links['mit Zugangscode'].length - links.kurz.length, 93, 'länger wird ein Link durch den Zugangscode nicht');
  for (const [name, link] of Object.entries(links)) {
    const q = qrImage(link);
    assert.ok(q.px >= 3 && q.size * q.px <= 300, `${name}: ${q.size} Module zu ${q.px} px`);
    for (const scale of [q.px, 2.6]) { const { data, side } = photo(q, scale); assert.ok(read(data, side, side, { inversionAttempts: 'dontInvert' })?.data === link, `${name}, ${scale} Bildpunkte je Modul`); }
  }
});

test('QR-Code: vier helle Module Rand, Fehlerkorrektur M', () => {
  for (const [name, link] of Object.entries(links)) {
    const { dark } = photo(qrImage(link), 1), n = dark.length, edge = (i: number): boolean => i < 4 || i >= n - 4;
    dark.forEach((row, y) => row.forEach((d, x) => { if (d) assert.ok(!edge(x) && !edge(y), `${name}: dunkel im Rand`); }));
    for (const [x, y] of [[4, 4], [n - 5, 4], [4, n - 5]]) assert.ok(dark[y][x], `${name}: Der Rand ist breiter als nötig`);
    // Die ersten zwei Bits der Formatangabe neben der Ecke oben links, ohne ihre feste Maske: 00 = M
    assert.deepEqual([dark[12][4], dark[12][5]].map((d, i) => d !== [true, false][i]), [false, false], name);
  }
});

test('Link einfügen: die Form stimmt mit und ohne Zugangscode, und Abgeschnittenes fällt auf', () => {
  const invite = createInvite(PROXY, me, CODE), app = writeLink(invite, 'werkbank'), host = new URL(PROXY).host;
  for (const [name, x] of Object.entries({ ...links, 'langer Proxy': links.kurz, app, umrandet: `  ${links.kurz}\n` })) assert.equal(joinHost(x), host, name);
  for (const x of ['', links.kurz.slice(0, -1), links.kurz + 'A', links.kurz + '~', links.kurz.replace('koppeln', 'kaufen'), links.kurz.replace('https', 'http')]) assert.equal(joinHost(x), '');
});
