import test from 'node:test';
import assert from 'node:assert/strict';
import http2 from 'node:http2';
import tls from 'node:tls';
import { X509Certificate, createHash, randomBytes } from 'node:crypto';
import type { Duplex } from 'node:stream';
import { createIdentity, deviceId, idBytes, idFromBytes, isDeviceId, sameId, signFor, spkiOf, verifyFrom } from '../src/remote/identity';
import { secureClient, secureServer } from '../src/remote/tunnel';
import { closed, line, outcome, type Tap } from './leitung';

const A = createIdentity(), B = createIdentity(), M = createIdentity();
const both = async (tap?: Tap, ms = 5000) => {
  const l = line(tap), [c, s] = await Promise.all([outcome(secureClient(l.a, B, A.id, ms)), outcome(secureServer(l.b, A, (id) => id === B.id, ms))]);
  return { l, c, s };
};

test('Zertifikat und Kennung passen zusammen und halten einer fremden Prüfung stand', () => {
  const x = new X509Certificate(A.cert), spki = x.publicKey.export({ type: 'spki', format: 'der' });
  assert.ok(x.verify(x.publicKey) && !x.ca);
  assert.equal(x.publicKey.asymmetricKeyDetails?.namedCurve, 'prime256v1');
  assert.ok(Date.parse(x.validFrom) < Date.now() && /9999/.test(x.validTo), x.validTo);
  assert.equal(x.subject, 'CN=' + A.id);
  assert.match(A.id, /^[a-z2-7]{52}$/);
  assert.equal(deviceId(A.cert), A.id); assert.equal(deviceId(x.raw), A.id); assert.equal(deviceId(spki), A.id);
  assert.deepEqual(idBytes(A.id), createHash('sha256').update(spki).digest());
  assert.notEqual(A.id, B.id);
});

test('Kennung hat genau eine Schreibweise', () => {
  for (let i = 0; i < 200; i++) { const b = randomBytes(32), id = idFromBytes(b); assert.ok(isDeviceId(id)); assert.deepEqual(idBytes(id), b); }
  assert.equal(idFromBytes(Buffer.alloc(32)), 'a'.repeat(52)); assert.equal(idFromBytes(Buffer.alloc(32, 255)), '7'.repeat(51) + 'q');
  for (const bad of ['', 'a'.repeat(51), 'a'.repeat(51) + 'b', 'A'.repeat(52), 'a'.repeat(53), '1'.repeat(52), undefined]) { assert.ok(!isDeviceId(bad)); assert.throws(() => idBytes(bad!), { code: 'kennung' }); }
  assert.ok(sameId(A.id, A.id) && !sameId(A.id, B.id) && !sameId('', '') && !sameId('x', 'x'));
  for (const bad of ['', 'kein Zertifikat', randomBytes(91), Buffer.alloc(0)]) assert.throws(() => spkiOf(bad), { code: 'ausweis' });
});

test('Unterschrift gilt nur für ihren Schlüssel, Zweck und Inhalt', () => {
  const sig = signFor(A, 'anmeldung', ['proxy.example', 'zufall']), spki = spkiOf(A.cert);
  assert.equal(sig.length, 64);
  assert.ok(verifyFrom(spki, 'anmeldung', ['proxy.example', 'zufall'], sig) && verifyFrom(A.cert, 'anmeldung', ['proxy.example', 'zufall'], sig));
  assert.ok(!verifyFrom(spki, 'anderes', ['proxy.example', 'zufall'], sig));
  assert.ok(!verifyFrom(spki, 'anmeldung', ['proxy.examplez', 'ufall'], sig), 'verschobene Feldgrenze');
  assert.ok(!verifyFrom(spkiOf(B.cert), 'anmeldung', ['proxy.example', 'zufall'], sig));
  assert.ok(!verifyFrom(spki, 'anmeldung', ['proxy.example', 'zufall'], sig.subarray(1)) && !verifyFrom(randomBytes(91), 'anmeldung', '', sig));
});

test('beide Seiten kennen einander, Daten laufen in beide Richtungen', async () => {
  const { l, c, s } = await both();
  assert.ok(c.ok && s.ok, JSON.stringify([c.code, s.code]));
  assert.equal(c.ok.peerId, A.id); assert.equal(s.ok.peerId, B.id);
  assert.equal(deviceId(c.ok.peerCert), A.id); assert.equal(deviceId(s.ok.peerCert), B.id);
  assert.equal(c.ok.socket.getProtocol(), 'TLSv1.3'); assert.equal(s.ok.socket.alpnProtocol, 'h2');
  s.ok.socket.on('data', (d) => s.ok!.socket.write(d));
  const echo = new Promise((r) => { c.ok!.socket.once('data', (d) => r(String(d))); });
  c.ok.socket.write('hallo');
  assert.equal(await echo, 'hallo', 'das Bestätigungsbyte darf nicht im Datenstrom auftauchen');
  c.ok.socket.end();
  await closed(c.ok.socket, s.ok.socket, l.a, l.b);
});

test('auf der Leitung steht nichts Lesbares, und keine Sitzung lässt sich wiederaufnehmen', async () => {
  const seen: Buffer[] = [], { c, s } = await both((x) => { seen.push(x); return x; });
  let session: Buffer | undefined; c.ok!.socket.on('session', (t) => { session = t; }).resume();
  await new Promise<void>((r) => { s.ok!.socket.write('GEHEIMNIS', () => setTimeout(r, 50)); });
  const all = Buffer.concat(seen);
  assert.ok(!all.includes('GEHEIMNIS') && !all.includes(B.id), 'Klartext oder Kennung des Anrufers mitlesbar');
  c.ok!.socket.destroy();
  // Selbst wer ein altes Ticket vorzeigt, bekommt einen vollen Aufbau mit Zertifikaten
  const l = line(), server = secureServer(l.b, A, (id) => id === B.id);
  const again = tls.connect({ socket: l.a, key: B.key, cert: B.cert, rejectUnauthorized: false, ALPNProtocols: ['h2'], session: session ?? c.ok!.socket.getSession() });
  await new Promise((r) => { again.once('secureConnect', r); });
  assert.equal(again.isSessionReused(), false); assert.equal((await server).socket.isSessionReused(), false);
  again.destroy();
});

test('falsche Kennung: der Client legt auf, bevor er etwas liest oder schreibt', async () => {
  const l = line(), [c, s] = await Promise.all([outcome(secureClient(l.a, B, M.id)), outcome(secureServer(l.b, A, () => true))]);
  assert.equal(c.code, 'falscheKennung');
  if (s.ok) { let got = 0; s.ok.socket.on('data', (d) => { got += d.length; }); await closed(s.ok.socket); assert.equal(got, 0); } else assert.equal(s.code, 'getrennt');
  await closed(l.a, l.b);
});

test('Proxy als Mittelsmann mit eigenem Zertifikat scheitert auf beiden Seiten', async () => {
  const left = line(), right = line();
  const [c, , , s] = await Promise.all([outcome(secureClient(left.a, B, A.id)), outcome(secureServer(left.b, M, () => true)), outcome(secureClient(right.a, M, A.id)), outcome(secureServer(right.b, A, (id) => id === B.id))]);
  assert.equal(c.code, 'falscheKennung'); assert.equal(s.code, 'abgelehnt');
  await closed(left.a, left.b, right.a, right.b);
});

test('Ablehnung kommt als Ablehnung an, nicht als Abriss', async () => {
  for (const accept of [() => false, () => { throw new Error('kaputt'); }, () => 'ja' as unknown as boolean]) {
    const l = line(), [c, s] = await Promise.all([outcome(secureClient(l.a, B, A.id)), outcome(secureServer(l.b, A, accept))]);
    assert.deepEqual([c.code, s.code], ['abgelehnt', 'abgelehnt']);
    await closed(l.a, l.b);
  }
});

test('Client ohne Zertifikat, TLS 1.2 und falsches ALPN kommen nicht hinein', async () => {
  const base = { rejectUnauthorized: false, ALPNProtocols: ['h2'] }, cert = { key: B.key, cert: B.cert };
  for (const [opts, codes] of [[{ ...base }, ['ohneAusweis']], [{ ...base, ...cert, maxVersion: 'TLSv1.2' }, ['tls']], [{ ...base, ...cert, ALPNProtocols: ['http/1.1'] }, ['tls', 'ohneAusweis']], [{ rejectUnauthorized: false, ...cert }, ['ohneAusweis']]] as [tls.ConnectionOptions, string[]][]) {
    const l = line(), s = outcome(secureServer(l.b, A, () => true)), c = tls.connect({ ...opts, socket: l.a });
    let got = Buffer.alloc(0); c.on('error', () => {}).on('data', (d) => { got = Buffer.concat([got, d as Buffer]); });
    assert.ok(codes.includes((await s).code!), `${JSON.stringify(Object.keys(opts))}: ${(await s).code}`);
    await closed(l.a, l.b); assert.ok(!got.includes(1), 'trotzdem zugestimmt');
  }
  const l = line(), server = tls.createServer({ key: A.key, cert: A.cert, maxVersion: 'TLSv1.2', ALPNProtocols: ['h2'], requestCert: true, rejectUnauthorized: false });
  server.on('tlsClientError', () => {}).emit('connection', l.b);
  assert.equal((await outcome(secureClient(l.a, B, A.id))).code, 'tls');
  await closed(l.a, l.b);
});

test('Zeitlimit, wenn drüben niemand antwortet; tote und stumme Leitungen', async () => {
  const quiet = line(), t = performance.now();
  assert.deepEqual([(await outcome(secureClient(quiet.a, B, A.id, 200))).code, performance.now() - t < 3000], ['zeit', true]);
  const quiet2 = line(); assert.equal((await outcome(secureServer(quiet2.b, A, () => true, 200))).code, 'zeit');
  // Aufbau fertig, aber der Server sagt nie ja: Der Client darf nicht glauben, er sei verbunden
  const mute = line(), server = tls.createServer({ key: A.key, cert: A.cert, ALPNProtocols: ['h2'], requestCert: true, rejectUnauthorized: false, minVersion: 'TLSv1.3' });
  server.emit('connection', mute.b);
  assert.equal((await outcome(secureClient(mute.a, B, A.id, 1500))).code, 'zeit');
  const dead = line(); dead.a.destroy(); assert.equal((await outcome(secureClient(dead.a, B, A.id))).code, 'getrennt');
  const err = line(), p = outcome(secureServer(err.b, A, () => true)); err.b.destroy(new Error('Netz weg')); assert.equal((await p).code, 'getrennt');
  const half = line(), q = outcome(secureServer(half.b, A, () => true)); half.a.end(); assert.equal((await q).code, 'getrennt');
  await closed(quiet.a, quiet2.b, mute.a, mute.b, err.b, half.b);
});

test('Müll und veränderte Bytes: an jeder Stelle bricht der Aufbau ab, nie steht eine falsche Leitung', async () => {
  const junk = line(), j = outcome(secureServer(junk.b, A, () => true)); junk.a.write('GET / HTTP/1.1\r\nHost: x\r\n\r\n'.repeat(100)); assert.ok(['tls', 'getrennt'].includes((await j).code!));
  const good = await both(), total = good.l.count(); good.c.ok!.socket.destroy();
  for (let k = 1; k <= total; k++) for (const where of [0, 0.1, 0.25, 0.4, 0.55, 0.7, 0.85, 1]) {
    const { l, c, s } = await both((x, _f, n) => { if (n !== k) return x; const y = Buffer.from(x); y[Math.floor((y.length - 1) * where)] ^= 1; return y; }, 1500);
    // Der Server kann fertig sein, bevor seine Zustimmung unterwegs beschädigt wird. Der Client darf es dann nicht sein.
    assert.ok(c.code, `Stück ${k}/${total}: Client hält die Leitung für echt`);
    if (s.ok) { s.ok.socket.resume(); assert.ok(k > 1); }
    await closed(l.a, l.b);
  }
});

test('Leitung reißt an jeder Stelle des Aufbaus: beide Seiten geben auf und räumen auf', async () => {
  const good = await both(), total = good.l.count(); good.c.ok!.socket.destroy();
  for (let k = 1; k <= total; k++) {
    const { l, c, s } = await both((x, _f, n) => (n === k ? null : x));
    assert.equal(c.code, 'getrennt', `Stück ${k}`); if (s.ok) await closed(s.ok.socket); else assert.equal(s.code, 'getrennt', `Stück ${k}`);
    await closed(l.a, l.b);
  }
});

/** Schreibt, so schnell es geht, höchstens 32 MB, und zählt, was abgenommen wurde. Bleibt es stehen, puffert niemand grenzenlos. */
async function flood(to: Duplex, block: Buffer, ms = 400): Promise<number> {
  let taken = 0, stop = false; const max = 32 * 1024 * 1024;
  const push = (): void => { if (!stop && !to.destroyed && taken < max) to.write(block, (e) => { if (!e) { taken += block.length; push(); } }); };
  to.on('error', () => {}); push(); await new Promise((r) => setTimeout(r, ms)); stop = true; return taken;
}

test('Flut von der Gegenseite, und hier liest niemand: Sie bleibt stehen, statt den Speicher zu füllen', { timeout: 30_000 }, async () => {
  const block = Buffer.alloc(64 * 1024, 7), few = 1024 * 1024;
  for (const way of ['zum Server', 'zum Client'] as const) {
    const { l, c, s } = await both(), n = await flood(way === 'zum Server' ? c.ok!.socket : s.ok!.socket, block);
    assert.ok(n < few, `${way}: ${n} Bytes angenommen`); c.ok!.socket.destroy(); s.ok!.socket.destroy(); await closed(l.a, l.b);
  }
  // Während des Aufbaus: ein angeblich 16 MB großes ClientHello, Stück für Stück
  const hello = line(), h = outcome(secureServer(hello.b, A, () => true, 3000)), part = Buffer.concat([Buffer.from('1603014000', 'hex'), Buffer.from('01ffffff', 'hex'), Buffer.alloc(0x4000 - 4, 3)]);
  const n = await flood(hello.a, part); assert.ok((await h).code, 'kein Tunnel'); assert.ok(n < few, `Aufbau: ${n} Bytes angenommen`); await closed(hello.a, hello.b);
  // Ein böser Server sagt nie ja, sondern flutet sofort: Das erste Byte entscheidet, der Rest bleibt draußen
  const evil = line(), server = tls.createServer({ key: M.key, cert: M.cert, ALPNProtocols: ['h2'], requestCert: true, rejectUnauthorized: false, minVersion: 'TLSv1.3' });
  const got = new Promise<number>((r) => { server.once('secureConnection', (x) => { void flood(x, block).then(r); }); }); server.on('tlsClientError', () => {}).emit('connection', evil.b);
  assert.equal((await outcome(secureClient(evil.a, B, M.id))).code, 'abgelehnt'); assert.ok(await got < few); await closed(evil.a, evil.b);
});

test('die Gegenseite nimmt nichts ab: Abgelehnte und Schweigende halten keine Leitung offen', { timeout: 30_000 }, async () => {
  for (const yes of [false, true]) {
    const l = line(), c = tls.connect({ socket: l.a, key: B.key, cert: B.cert, rejectUnauthorized: false, ALPNProtocols: ['h2'] }); c.on('error', () => {});
    // Ab dem fertigen Aufbau klemmt die Leitung: Was der Server schreibt, wird nie mehr abgenommen
    const s = await outcome(secureServer(l.b, A, () => { l.b._write = () => {}; return yes; }, 1500));
    if (!yes) assert.equal(s.code, 'abgelehnt');
    else if (s.ok) { assert.ok(await flood(s.ok.socket, Buffer.alloc(64 * 1024, 7)) < 1024 * 1024); s.ok.socket.destroy(); } // Node hält das Ja für geschrieben, sobald TLS frei ist
    else assert.equal(s.code, 'zeit'); // Electron wartet, bis die Leitung es abgenommen hat
    await closed(l.a, l.b);
  }
});

test('nach dem Aufbau veränderte Bytes beenden die Leitung, ohne dass Falsches ankommt', async () => {
  let evil = false; const { l, c, s } = await both((x) => { if (!evil) return x; const y = Buffer.from(x); y[y.length - 1] ^= 1; return y; });
  let got = ''; s.ok!.socket.on('data', (d) => { got += d; });
  c.ok!.socket.write('gut'); await new Promise((r) => { s.ok!.socket.once('data', r); });
  evil = true; c.ok!.socket.write('böse');
  await closed(l.a, l.b, c.ok!.socket, s.ok!.socket);
  assert.equal(got, 'gut');
});

test('HTTP/2 im Tunnel: großer Strom, Rückstau, daneben bleibt Kleines schnell', { timeout: 60_000 }, async () => {
  const { l, c, s } = await both(), SIZE = 24 * 1024 * 1024, block = randomBytes(64 * 1024); let made = 0;
  const server = http2.performServerHandshake(s.ok!.socket);
  server.on('stream', (st, h) => {
    if (h[':path'] === '/klein') { st.respond({ ':status': 200 }); return void st.end('ok'); }
    st.respond({ ':status': 200 });
    const push = (): void => { while (made < SIZE) { made += block.length; if (!st.write(block)) return void st.once('drain', push); } st.end(); };
    push();
  });
  const client = http2.connect('https://werkbank', { createConnection: () => c.ok!.socket });
  const get = (path: string) => { const r = client.request({ ':path': path }); r.end(); return r; };
  const big = get('/gross'), sum = createHash('sha256'), want = createHash('sha256'); let got = 0, most = 0;
  await new Promise((r) => { big.once('response', r); });
  await new Promise((r) => setTimeout(r, 300)); // niemand liest: Der Absender muss stehen bleiben
  assert.ok(made < 2 * 1024 * 1024, `trotz Rückstau ${made} Bytes erzeugt`);
  let small = ''; for await (const d of get('/klein')) small += d;
  assert.equal(small, 'ok');
  for await (const d of big) { got += d.length; sum.update(d); most = Math.max(most, l.waiting()); if (got % (4 * 1024 * 1024) < d.length) await new Promise((r) => setTimeout(r, 5)); }
  for (let i = 0; i < SIZE; i += block.length) want.update(block);
  assert.equal(got, SIZE); assert.equal(sum.digest('hex'), want.digest('hex')); assert.ok(most < 1024 * 1024, `${most} Bytes in der Leitung gestaut`);
  await new Promise<void>((r) => { client.close(r); });
  await closed(l.a, l.b);
});

test('HTTP/2 sofort nach dem Aufbau, oft hintereinander: Das Ja des Servers kommt ihm nie in die Quere', async () => {
  for (let i = 0; i < 25; i++) { // Wer den Socket zu früh herausgibt, stürzt hier mit dem ganzen Prozess ab, nicht mit einem Fehler
    const l = line(), up = secureServer(l.b, A, () => true).then((s) => http2.performServerHandshake(s.socket).on('stream', (st) => { st.respond({ ':status': 200 }); st.end(Buffer.alloc(200_000, 1)); }));
    const c = await secureClient(l.a, B, A.id).then((x) => http2.connect('https://werkbank', { createConnection: () => x.socket })); await up;
    let n = 0; const r = c.request({ ':path': '/' }); r.end(); for await (const d of r) n += d.length;
    assert.equal(n, 200_000); await new Promise<void>((x) => { c.close(x); }); await closed(l.a, l.b);
  }
});

test('reißt die Leitung unter HTTP/2, enden Anfragen auf beiden Seiten', async () => {
  const { l, c, s } = await both(), server = http2.performServerHandshake(s.ok!.socket), client = http2.connect('https://werkbank', { createConnection: () => c.ok!.socket });
  client.on('error', () => {}); server.on('error', () => {});
  const open = new Promise<http2.ServerHttp2Stream>((r) => { server.on('stream', (st) => { st.on('error', () => {}); st.respond({ ':status': 200 }); st.write('x'); r(st); }); });
  const req = client.request({ ':path': '/stand' }); req.on('error', () => {}).resume();
  const st = await open;
  l.a.destroy();
  await closed(req, st, client, server, l.a, l.b);
});
