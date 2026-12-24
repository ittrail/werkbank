import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { createIdentity, idBytes, pack } from '../src/remote/identity';
import { MAX_WRONG, cleanName, createInvite, inviteOver, readLink, runInviter, runJoiner, writeLink, type Invitation, type Invite, type PairOptions, type PairUi } from '../src/remote/pairing';
import { secureClient, secureServer } from '../src/remote/tunnel';
import type { Identity, Secure } from '../src/remote/types';
import { closed, line, outcome, type Pair, type Tap } from './leitung';

const A = createIdentity(), B = createIdentity(), M = createIdentity(), PROXY = 'https://proxy.example';
type Answer = boolean | Promise<boolean>;
/** Der Mensch vor dem Bildschirm: merkt sich, was er sieht, und antwortet */
const human = (answer: Answer = true): PairUi & { seen: string[]; name: string } => { const h = { seen: [] as string[], name: '', code(c: string, n: string) { h.seen.push(c); h.name = n; }, confirmed: () => Promise.resolve(answer) }; return h; };
const never = new Promise<boolean>(() => {});

/** Tunnel wie beim Koppeln: Der Einladende lässt jeden herein, der Beitretende prüft gegen die Kennung aus dem Link. */
async function tunnel(server: Identity, client: Identity, tap?: Tap): Promise<{ l: Pair; s: Secure; c: Secure }> {
  const l = line(tap), [c, s] = await Promise.all([secureClient(l.a, client, server.id), secureServer(l.b, server, () => true)]);
  return { l, c, s };
}
async function pair(o: { invite?: Invite; invitation?: Invitation; a?: Answer; b?: Answer; tap?: Tap; oa?: PairOptions; ob?: PairOptions; joiner?: Identity } = {}) {
  const invite = o.invite ?? createInvite(PROXY, A), me = o.joiner ?? B, l = line(o.tap), ha = human(o.a), hb = human(o.b);
  const [ra, rb] = await Promise.all([
    outcome(secureServer(l.b, A, () => true, 5000).then((s) => runInviter(s, A, 'Büro', invite, ha, o.oa))),
    outcome(secureClient(l.a, me, A.id, 5000).then((c) => runJoiner(c, me, 'Laptop', o.invitation ?? readLink(invite.link, me.id), hb, o.ob))),
  ]);
  await closed(l.a, l.b);
  return { a: ra, b: rb, ha, hb, invite, count: l.count() };
}

/* Das Protokoll ein zweites Mal, unabhängig von pairing.ts: So hält der Test das Format fest und kann böse Gegenstellen spielen. */
const L = 'werkbank-kopplung-1', JOIN = 1, INVITE = 2, REVEAL = 3, YES = 4, STORE = 5, DONE = 6, NO = 7;
const hmac = (secret: Buffer, role: string, a: Identity, b: Identity) => createHmac('sha256', secret).update(pack(L, role, idBytes(a.id), idBytes(b.id))).digest();
const commit = (a: Identity, b: Identity, r: Buffer) => createHash('sha256').update(pack(L, 'zufall', idBytes(a.id), idBytes(b.id), r)).digest();
const digits = (a: Identity, b: Identity, ra: Buffer, rb: Buffer) => String(BigInt('0x' + createHash('sha256').update(pack(L, 'code', idBytes(a.id), idBytes(b.id), ra, rb)).digest('hex')) % 1_000_000n).padStart(6, '0');
const frame = (type: number, ...p: Uint8Array[]) => { const b = Buffer.concat(p); return Buffer.concat([Buffer.from([type, b.length >> 8, b.length & 255]), b]); };
/** Liest Nachrichten einzeln; undefined = Leitung zu */
function reader(s: Secure): () => Promise<{ type: number; body: Buffer } | undefined> {
  const it = s.socket[Symbol.asyncIterator](); let buf = Buffer.alloc(0);
  return async () => {
    while (buf.length < 3 || buf.length < 3 + buf.readUInt16BE(1)) { const r = await it.next().catch(() => ({ done: true, value: undefined })); if (r.done) return undefined; buf = Buffer.concat([buf, r.value as Buffer]); }
    const n = 3 + buf.readUInt16BE(1), m = { type: buf[0], body: Buffer.from(buf.subarray(3, n)) }; buf = buf.subarray(n); return m;
  };
}

/* ---------------------------------------------------------------- Link */

test('Link: beide Formen führen zum selben Inhalt, das Geheimnis steht nur hinter #', () => {
  const i = createInvite('proxy.example/', A), url = new URL(i.link);
  assert.equal(url.origin + url.pathname, PROXY + '/koppeln'); assert.equal(url.hash.length, 109);
  assert.match(writeLink(i, 'werkbank'), /^werkbank:\/\/koppeln\/proxy\.example#[\w-]{108}$/);
  for (const link of [i.link, writeLink(i, 'werkbank'), new URL(writeLink(i, 'werkbank')).href])
    assert.deepEqual(readLink(link, B.id), { proxy: PROXY, inviteId: i.inviteId, secret: i.secret, peerId: A.id });
  assert.ok(i.expires - Date.now() > 14 * 60_000 && i.expires - Date.now() <= 15 * 60_000);
  const local = createInvite('http://127.0.0.1:8080', A);
  assert.equal(readLink(writeLink(local, 'werkbank'), B.id).proxy, 'http://127.0.0.1:8080');
  assert.notEqual(createInvite(PROXY, A).inviteId, i.inviteId);
});

test('Link übersteht, was Chat und Mail mit ihm machen', () => {
  const i = createInvite(PROXY, A), k = i.link, cut = (n: number, by: string) => k.slice(0, n) + by + k.slice(n);
  for (const s of [` ${k}\r\n`, `<${k}>`, `"${k}",`, `${k}.`, `${k})!`, `**${k}**`, `_${k}_`, `Hallo, hier der Link:\n${k}\n\nViele Grüße`, cut(76, '\r\n'), cut(76, '\n   '), cut(12, '\n'), cut(90, '\u200b'), `\ufeff${k}`,
    k.replace('#', '%23'), k.replace('koppeln#', 'koppeln/#'), `Siehe #allgemein, ${k}`, `[Link](${k})`, `<a href="${k}">`]) assert.equal(readLink(s, B.id).inviteId, i.inviteId, JSON.stringify(s));
});

test('Link: genaue Gründe, wenn er nicht geht', () => {
  const i = createInvite(PROXY, A), data = i.link.split('#')[1], v2 = Buffer.from(data, 'base64url'); v2[0] = 2;
  const code = (s: string, want: string, me = B.id) => assert.throws(() => readLink(s, me), (e: Error & { code: string }) => { assert.equal(e.code, want, s); assert.equal(e.message, want); return true; });
  code(i.link, 'eigene', A.id);
  code(`${PROXY}/koppeln#${v2.toString('base64url')}`, 'zuNeu'); code(`${PROXY}/koppeln#${v2.toString('base64url', 0, 60)}`, 'zuNeu');
  for (const s of ['', 'hallo', PROXY, `${PROXY}/koppeln`, `${PROXY}/koppeln#`, i.link.slice(0, -1), i.link + 'x', `${PROXY}/anderes#${data}`, `${PROXY}/koppeln#AA${data.slice(2)}`, `ftp://proxy.example/koppeln#${data}`, `${PROXY}/koppeln#!${data}`, '#'.repeat(30_000)]) code(s, 'kaputt');
  assert.throws(() => createInvite('kein proxy', A), { code: 'kaputt' });
});

test('Zugangscode im Link: kommt mit, übersteht Chat und Mail, und Abgeschnittenes fällt auf', () => {
  const code = 'Werkstatt-7319!', i = createInvite(PROXY, A, code), k = i.link, tail = k.split('~')[1], read = (s: string) => readLink(s, B.id);
  assert.equal(createInvite(PROXY, A).link.includes('~'), false, 'ohne Code sieht der Link aus wie immer');
  for (const s of [k, writeLink(i, 'werkbank'), ` <${k}> `, `${k}.`, `${k} Bis gleich!`, `(${k})`, k.replace(/(.{70})/g, '$1\n'), `${k}\nUnd noch etwas`, `[Link](${k})`]) { const r = read(s); assert.deepEqual([r.code, r.inviteId], [code, i.inviteId], s); }
  for (const c of ['12345678', '~'.repeat(64), 'a_b-c_d-']) assert.equal(read(createInvite(PROXY, A, c).link).code, c);
  assert.equal(read(k.split('~')[0]).code, undefined, 'der Teil davor gilt auch allein');
  assert.equal(read(`${k.split('~')[0]} ~ 15 Minuten gültig`).code, undefined);
  for (const s of [k.slice(0, -1), k.slice(0, -6), k.replace('~' + tail, '~' + tail.slice(0, 4)), k.slice(0, -3) + (k.at(-3) === 'A' ? 'B' : 'A') + k.slice(-2), k.split('~')[0] + '~__________________']) assert.throws(() => read(s), { code: 'kaputt' }, s);
});

test('Namen: eine Zeile, begrenzt, ohne Unsichtbares und Richtungswechsel', () => {
  assert.equal(cleanName('  Büro \r\n PC\t2 '), 'Büro PC 2');
  assert.equal(cleanName('a\u202egnp.exe\u2066\u200b\u0000\u001b[31m'), 'agnp.exe [31m');
  assert.equal([...cleanName('😀'.repeat(100))].length, 40); assert.equal(cleanName('x'.repeat(39) + ' y'), 'x'.repeat(39));
  assert.ok(cleanName('Z' + '\u0301\u0302\u0303\u0304\u0305'.repeat(50)).length <= 5);
  assert.equal(cleanName('\ud800'), ''); assert.equal(cleanName('\u3164'), '');
  for (const x of [undefined, null, 5, {}, ['x']]) assert.equal(cleanName(x), '');
});

/* ---------------------------------------------------------------- Ablauf */

test('Kopplung gelingt: gleiche Ziffern, beide kennen einander, die Einladung ist verbraucht', async () => {
  const r = await pair();
  assert.deepEqual(r.a.ok, { peerId: B.id, peerCert: B.cert, peerName: 'Laptop' });
  assert.deepEqual(r.b.ok, { peerId: A.id, peerCert: A.cert, peerName: 'Büro' });
  assert.match(r.ha.seen[0], /^\d{6}$/); assert.deepEqual(r.ha.seen, r.hb.seen); assert.equal(r.ha.seen.length, 1);
  assert.deepEqual([r.ha.name, r.hb.name, inviteOver(r.invite)], ['Laptop', 'Büro', 'verbraucht']);
  const again = await pair({ invite: r.invite, joiner: M });
  assert.deepEqual([again.a.code, again.b.code, again.ha.seen.length], ['verbraucht', 'verbraucht', 0]);
});

test('abgelaufen: auch der richtige Beweis zählt nicht mehr, und die andere Seite erfährt den Grund', async () => {
  const invite = createInvite(PROXY, A); invite.expires = Date.now() - 1;
  const r = await pair({ invite });
  assert.deepEqual([r.a.code, r.b.code, invite.spent, r.hb.seen.length], ['abgelaufen', 'abgelaufen', false, 0]);
});

test('falsches Geheimnis: vier Versuche verzeiht die Einladung, der fünfte entwertet sie', async () => {
  const wrong = (i: Invite): Invitation => ({ ...i, secret: randomBytes(32) }), invite = createInvite(PROXY, A), other = createInvite(PROXY, A);
  for (let n = 1; n <= MAX_WRONG; n++) {
    const r = await pair({ invite, invitation: wrong(invite), joiner: M });
    assert.deepEqual([r.a.code, r.b.code, invite.wrong, r.ha.seen.length], ['beweisFalsch', 'beweisFalsch', n, 0]);
    if (n < MAX_WRONG) { await pair({ invite: other, invitation: wrong(other), joiner: M }); assert.equal(inviteOver(invite), undefined); }
  }
  assert.equal(inviteOver(invite), 'verbraucht'); assert.equal((await pair({ invite })).a.code, 'verbraucht');
  assert.ok((await pair({ invite: other })).a.ok, 'nach vier falschen gilt der richtige noch');
});

test('zwei gültige Beitritte zugleich: genau einer kommt durch', async () => {
  const invite = createInvite(PROXY, A), r = await Promise.all([pair({ invite }), pair({ invite, joiner: M })]);
  assert.equal(r.filter((x) => x.a.ok && x.b.ok).length, 1); assert.equal(r.filter((x) => x.a.code === 'verbraucht' && x.b.code === 'verbraucht').length, 1);
});

test('nein, abbrechen und Zeitlimit auf jeder Seite: nirgends bleibt etwas zurück', async () => {
  const soon = () => { const c = new AbortController(); setTimeout(() => c.abort(), 60); return { signal: c.signal }; };
  for (const [o, a, b] of [
    [{ a: false, b: never }, 'codeUngleich', 'codeUngleich'], [{ a: never, b: false }, 'codeUngleich', 'codeUngleich'], [{ a: true, b: false }, 'codeUngleich', 'codeUngleich'], [{ a: false, b: true }, 'codeUngleich', 'codeUngleich'],
    [{ a: never, oa: soon() }, 'abgebrochen', 'abgesagt'], [{ b: never, ob: soon() }, 'abgesagt', 'abgebrochen'], [{ a: never, ob: soon() }, 'abgesagt', 'abgebrochen'],
    [{ a: never, oa: { human: 80 } }, 'zeit', 'zeit'], [{ b: never, ob: { human: 80 } }, 'zeit', 'zeit'],
    [{ oa: { signal: AbortSignal.abort() } }, 'abgebrochen', 'abgesagt'],
  ] as [Parameters<typeof pair>[0], string, string][]) { const r = await pair(o); assert.deepEqual([r.a.code, r.b.code], [a, b], JSON.stringify(o)); }
});

test('wer nur dasitzt und schweigt, fliegt nach dem Zeitlimit hinaus und verbraucht nichts', async () => {
  const invite = createInvite(PROXY, A), t = await tunnel(A, M); t.c.socket.resume();
  assert.equal((await outcome(runInviter(t.s, A, 'Büro', invite, human(), { step: 80 }))).code, 'zeit');
  assert.equal(inviteOver(invite), undefined); await closed(t.l.a, t.l.b);
  const u = await tunnel(M, B); u.s.socket.resume();
  assert.equal((await outcome(runJoiner(u.c, B, 'Laptop', createInvite(PROXY, M), human(), { step: 80 }))).code, 'zeit'); await closed(u.l.a, u.l.b);
});

/* ---------------------------------------------------------------- Angriffe */

test('Mittelsmann kennt den Link und hat ihn für B gegen seinen eigenen getauscht: Die Ziffern verraten ihn', async () => {
  let same = 0;
  for (let n = 0; n < 8; n++) {
    const real = createInvite(PROXY, A), fake = createInvite(PROXY, M), left = await tunnel(M, B), right = await tunnel(A, M);
    const hb = human(false), ha = human(false), hm1 = human(), hm2 = human();
    const r = await Promise.all([
      outcome(runJoiner(left.c, B, 'Laptop', readLink(fake.link, B.id), hb)), outcome(runInviter(left.s, M, 'Büro', fake, hm1)),
      outcome(runJoiner(right.c, M, 'Laptop', readLink(real.link, M.id), hm2)), outcome(runInviter(right.s, A, 'Büro', real, ha)),
    ]);
    assert.ok(r.every((x) => x.code === 'codeUngleich'), JSON.stringify(r)); assert.deepEqual([ha.name, hb.name], ['Laptop', 'Büro'], 'Namen kann er fälschen, die Ziffern nicht');
    if (ha.seen[0] === hb.seen[0]) same++;
  }
  assert.equal(same, 0);
});

test('Ziffern nachträglich angleichen: Eine getauschte Zufallszahl fliegt auf, bevor A etwas anzeigt', async () => {
  const invite = createInvite(PROXY, A), t = await tunnel(A, M), read = reader(t.c), ha = human(), target = '123';
  const a = outcome(runInviter(t.s, A, 'Büro', invite, ha, { step: 3000 }));
  t.c.socket.write(frame(JOIN, hmac(invite.secret, 'beitritt', A, M), commit(A, M, randomBytes(32)), Buffer.from('Laptop')));
  const m = await read(); assert.equal(m?.type, INVITE); const randA = m!.body.subarray(32, 64);
  // Mit ZufallA in der Hand fände er mühelos eine Zahl, die passende Ziffern ergibt. Hier reichen drei, das Prinzip ist dasselbe.
  let r = randomBytes(32), tries = 0; while (!digits(A, M, randA, r).endsWith(target)) { r = randomBytes(32); assert.ok(++tries < 100_000); }
  t.c.socket.write(Buffer.concat([frame(REVEAL, r), frame(YES)]));
  assert.equal((await a).code, 'beweisFalsch'); assert.deepEqual(ha.seen, []); assert.equal((await read())?.type, NO);
  assert.ok(invite.spent, 'er hat genau einen Versuch'); await closed(t.l.a, t.l.b);
});

test('als Einladender muss sich der Mittelsmann festlegen, bevor er ZufallB sieht', async () => {
  const fake = createInvite(PROXY, M), t = await tunnel(M, B), read = reader(t.s), hb = human();
  const b = outcome(runJoiner(t.c, B, 'Laptop', fake, hb)), hello = await read();
  assert.deepEqual(hello!.body.subarray(0, 32), hmac(fake.secret, 'beitritt', M, B)); assert.equal(hello!.body.length, 64 + 6);
  const early = await Promise.race([read(), new Promise((r) => setTimeout(r, 80, 'still'))]); assert.equal(early, 'still', 'B deckt erst auf, wenn ZufallA da ist');
  t.s.socket.destroy(); assert.equal((await b).code, 'getrennt');
});

test('B speichert nie auf Zuruf: SPEICHERN ohne eigenes Ja ist ein Bruch, und ohne Aufdeckung geht nichts', async () => {
  const fake = createInvite(PROXY, M), t = await tunnel(M, B), read = reader(t.s), hb = human(never);
  const b = outcome(runJoiner(t.c, B, 'Laptop', fake, hb, { human: 3000 })), hello = (await read())!, randA = randomBytes(32);
  t.s.socket.write(frame(INVITE, hmac(fake.secret, 'einladung', M, B), randA, Buffer.from('Büro')));
  const shown = (await read())!; assert.equal(shown.type, REVEAL); assert.deepEqual(commit(M, B, shown.body), hello.body.subarray(32, 64));
  t.s.socket.write(frame(STORE));
  assert.equal((await b).code, 'protokoll'); assert.deepEqual(hb.seen, [digits(M, B, randA, shown.body)]); await closed(t.l.a, t.l.b);
});

test('mitgeschnittene Beweise nützen niemandem: anderer Schlüssel, andere Rolle, doppelt, ganze Leitung', async () => {
  const invite = createInvite(PROXY, A), send = async (...msgs: Buffer[]) => {
    const t = await tunnel(A, M), a = outcome(runInviter(t.s, A, 'Büro', invite, human())); t.c.socket.resume().write(Buffer.concat(msgs)); const r = await a; await closed(t.l.a, t.l.b); return r.code;
  };
  const c = commit(A, B, randomBytes(32)), name = Buffer.from('Laptop');
  assert.equal(await send(frame(JOIN, hmac(invite.secret, 'beitritt', A, B), c, name)), 'beweisFalsch', 'Beweis von B unter dem Schlüssel von M');
  assert.equal(await send(frame(JOIN, hmac(invite.secret, 'einladung', A, M), c, name)), 'beweisFalsch', 'zurückgeworfener Beweis des Einladenden');
  assert.equal(await send(frame(JOIN, hmac(invite.secret, 'beitritt', M, A), c, name)), 'beweisFalsch', 'vertauschte Seiten');
  assert.equal(invite.wrong, 3);
  const join = frame(JOIN, hmac(invite.secret, 'beitritt', A, M), commit(A, M, randomBytes(32)), name);
  assert.equal(await send(join, join), 'protokoll');

  const fresh = createInvite(PROXY, A), sent: Buffer[] = [];
  assert.ok((await pair({ invite: fresh, tap: (x, from) => { if (from === 'a') sent.push(Buffer.from(x)); return x; } })).a.ok);
  fresh.spent = false; // selbst wenn die Einladung noch offen wäre
  const l = line(), s = outcome(secureServer(l.b, A, () => true, 2000)); l.a.on('error', () => {}).resume(); for (const x of sent) l.a.write(x);
  assert.ok((await s).code, 'wiederholte Bytes ergeben keinen Tunnel'); await closed(l.a, l.b);
});

test('riesige, kaputte und unerwartete Nachrichten beenden die Kopplung auf beiden Seiten sofort', async () => {
  const invite = () => createInvite(PROXY, A), big = Buffer.concat([Buffer.from([JOIN, 0xff, 0xff]), Buffer.alloc(70_000, 65)]);
  const join = (i: Invite, name: Uint8Array) => frame(JOIN, hmac(i.secret, 'beitritt', A, M), commit(A, M, Buffer.alloc(32)), name);
  for (const make of [() => big, () => Buffer.alloc(5000, 9), () => frame(JOIN), () => frame(JOIN, Buffer.alloc(63)), () => frame(JOIN, Buffer.alloc(300)), () => frame(0), () => frame(DONE), () => frame(YES), () => frame(REVEAL, Buffer.alloc(32)),
    (i: Invite) => join(i, Buffer.from([0xff, 0xfe, 0xc3])), (i: Invite) => Buffer.concat([join(i, Buffer.from('x')), frame(REVEAL, Buffer.alloc(31))]), (i: Invite) => Buffer.concat([join(i, Buffer.from('x')), frame(REVEAL, Buffer.alloc(32)), frame(YES, Buffer.of(1))]), (i: Invite) => Buffer.concat([join(i, Buffer.from('x')), frame(REVEAL, Buffer.alloc(32)), frame(YES), frame(DONE), frame(DONE), frame(DONE)])]) {
    const i = invite(), t = await tunnel(A, M), a = outcome(runInviter(t.s, A, 'Büro', i, human(never), { step: 3000 }));
    t.c.socket.resume().write(make(i));
    assert.equal((await a).code, 'protokoll', make.toString()); await closed(t.l.a, t.l.b);
  }
  for (const make of [() => big, () => frame(INVITE), () => frame(STORE), () => frame(INVITE, Buffer.alloc(300)), (i: Invite) => frame(INVITE, hmac(i.secret, 'einladung', M, B), Buffer.alloc(32), Buffer.from([0xc0]))]) {
    const i = createInvite(PROXY, M), t = await tunnel(M, B), b = outcome(runJoiner(t.c, B, 'Laptop', i, human(), { step: 3000 }));
    t.s.socket.resume().write(make(i));
    assert.equal((await b).code, 'protokoll', make.toString()); await closed(t.l.a, t.l.b);
  }
  // Ein Name voller Steuerzeichen ist gültig, wird aber gesäubert; ein leerer wird zur Kurzkennung
  for (const [raw, want] of [['\u202eevil\n', 'evil'], ['\u200b', M.id.slice(0, 10)]]) {
    const i = invite(), t = await tunnel(A, M), h = human(false), a = outcome(runInviter(t.s, A, 'Büro', i, h));
    t.c.socket.resume().write(Buffer.concat([join(i, Buffer.from(raw)), frame(REVEAL, Buffer.alloc(32))]));
    assert.equal((await a).code, 'codeUngleich'); assert.equal(h.name, want); await closed(t.l.a, t.l.b);
  }
});

/** Was auch passiert: Speichert eine Seite, weiß die andere davon oder hält es für möglich. */
function consistent(r: Awaited<ReturnType<typeof pair>>, where: string): 'beide' | 'offen' | 'keine' {
  if (r.b.ok) assert.ok(r.a.ok, `${where}: nur B hat gespeichert, und A weiß es nicht`);
  if (r.a.ok && !r.b.ok) assert.ok(r.a.ok.pending, `${where}: A hält die Kopplung für fertig, B hat nichts`);
  if (r.b.ok) assert.equal(r.b.ok.pending, undefined);
  return r.a.ok?.pending ? 'offen' : r.a.ok ? 'beide' : 'keine';
}

test('Leitung reißt an jeder Stelle: keine halbe Kopplung ohne Kennzeichen', async () => {
  const total = (await pair()).count, seen = new Set<string>();
  for (let k = 1; k <= total; k++) {
    const r = await pair({ tap: (x, _f, n) => (n === k ? null : x) }), how = consistent(r, `Stück ${k}/${total}`);
    seen.add(how + (how === 'offen' ? (r.b.ok ? '+B' : '-B') : ''));
    if (how === 'keine') assert.ok(!r.b.ok);
  }
  assert.ok(seen.has('keine') && seen.has('offen+B') && seen.has('offen-B'), `nicht alle Fälle getroffen: ${[...seen]}`);
});

test('veränderte Bytes an jeder Stelle: keine Kopplung mit falschem Inhalt', async () => {
  const total = (await pair()).count;
  for (let k = 1; k <= total; k++) {
    const r = await pair({ tap: (x, _f, n) => { if (n !== k) return x; const y = Buffer.from(x); y[y.length >> 1] ^= 4; return y; }, oa: { step: 2000 }, ob: { step: 2000 } });
    consistent(r, `Stück ${k}/${total}`);
    if (r.ha.seen.length && r.hb.seen.length) assert.deepEqual(r.ha.seen, r.hb.seen);
    if (r.a.ok) assert.equal(r.a.ok.peerId, B.id);
  }
});

test('nach einem Abriss kurz vor Schluss klärt die nächste normale Verbindung, was gilt', async () => {
  const total = (await pair()).count;
  for (let k = 1; k <= total; k++) {
    const r = await pair({ tap: (x, _f, n) => (n === k ? null : x) });
    if (!r.a.ok?.pending) continue;
    const l = line(), [a, b] = await Promise.all([outcome(secureClient(l.a, A, B.id)), outcome(secureServer(l.b, B, (id) => id === r.b.ok?.peerId))]);
    if (r.b.ok) { assert.ok(a.ok && b.ok); a.ok.socket.destroy(); } else assert.deepEqual([a.code, b.code], ['abgelehnt', 'abgelehnt']); // A weiß es jetzt sicher und räumt auf
    await closed(l.a, l.b);
  }
});

test('Fehler tragen nur ihren Code, nie Geheimnis, Kennung oder Ziffern', async () => {
  const invite = createInvite(PROXY, A), t = await tunnel(A, M);
  const e = await runInviter(t.s, A, 'Büro', invite, human(false), { step: 50 }).catch((x) => x);
  assert.equal(e.message, 'zeit'); assert.deepEqual(Object.keys(e), ['code']);
  t.c.socket.destroy(); await closed(t.l.a, t.l.b);
});
