/**
 * Ausweis einer Installation: P-256-Schlüssel, selbst ausgestelltes Zertifikat und die Kennung daraus.
 * Braucht nur node:crypto und kein Electron, damit auch der Proxy diese Datei einbinden kann.
 */
import { X509Certificate, createHash, createHmac, createPublicKey, generateKeyPairSync, randomBytes, sign, timingSafeEqual, verify } from 'node:crypto';
import type { Identity } from './types';

export type IdentityErrorCode = 'ausweis' | 'kennung';
export class IdentityError extends Error { constructor(public code: IdentityErrorCode) { super(code); } }

type Part = string | Uint8Array;
/** Setzt Felder mit vorangestellter Länge aneinander. So kann nie ein Feld ins nächste rutschen und zwei verschiedene Inhalte dieselbe Prüfsumme ergeben. */
export const pack = (...parts: Part[]): Buffer => Buffer.concat(parts.flatMap((p) => {
  const b = typeof p === 'string' ? Buffer.from(p) : p, n = Buffer.alloc(4);
  n.writeUInt32BE(b.length);
  return [n, b];
}));

/* ---------------------------------------------------------------- Zugangscode eines Proxys */

/** 8 bis 64 sichtbare ASCII-Zeichen ohne Komma: überall gleich zu tippen, und in der Einstellung des Proxys trennt das Komma mehrere Codes. */
export const isAccessCode = (s: unknown): s is string => typeof s === 'string' && /^[!-+\--~]{8,64}$/.test(s);
/** Zeigt dem Proxy, dass die App den Code kennt, ohne ihn zu nennen. Host, Frage und Kennung stecken darin: Mitgelesen oder weitergereicht nützt er nichts. */
export const accessProof = (code: string, host: string, nonce: string, id: string): Buffer => createHmac('sha256', code).update(pack('werkbank-zugang-1', host, nonce, id)).digest();

/* ---------------------------------------------------------------- Kennung */

const ABC = 'abcdefghijklmnopqrstuvwxyz234567';
/** 52 Zeichen tragen 260 Bit, die letzten vier sind immer null. Nur diese Schreibweise gilt, sonst hätte ein Gerät mehrere Namen. */
export const isDeviceId = (s: unknown): s is string => typeof s === 'string' && /^[a-z2-7]{51}[aq]$/.test(s);

export function idFromBytes(b: Uint8Array): string {
  if (b.length !== 32) throw new IdentityError('kennung');
  let out = '', acc = 0, bits = 0;
  for (const x of b) { acc = (acc << 8 | x) & 0xfff; bits += 8; while (bits >= 5) { bits -= 5; out += ABC[acc >> bits & 31]; } }
  return out + ABC[acc << 5 - bits & 31];
}
export function idBytes(id: string): Buffer {
  if (!isDeviceId(id)) throw new IdentityError('kennung');
  const out = Buffer.alloc(32); let acc = 0, bits = 0, n = 0;
  for (const c of id) { acc = (acc << 5 | ABC.indexOf(c)) & 0xfff; bits += 5; if (bits >= 8) { bits -= 8; out[n++] = acc >> bits & 255; } }
  return out;
}
/** Zeitkonstant; Unlesbares ist nie gleich */
export const sameId = (a: string, b: string): boolean => isDeviceId(a) && isDeviceId(b) && timingSafeEqual(idBytes(a), idBytes(b));

const SPKI_P256 = Buffer.from('3059301306072a8648ce3d020106082a8648ce3d03010703420004', 'hex');
const isSpki = (b: Uint8Array): boolean => b.length === 91 && SPKI_P256.equals(b.subarray(0, SPKI_P256.length));
/** Öffentlicher Schlüssel (SPKI, DER) aus Zertifikat (PEM, DER, Objekt) oder SPKI. Nur P-256 in der einen üblichen Schreibweise, alles andere wirft. */
export function spkiOf(certOrSpki: Part | X509Certificate): Buffer {
  let b: Buffer;
  try {
    b = certOrSpki instanceof Uint8Array && isSpki(certOrSpki) ? Buffer.from(certOrSpki)
      : (certOrSpki instanceof X509Certificate ? certOrSpki : new X509Certificate(certOrSpki)).publicKey.export({ type: 'spki', format: 'der' });
  } catch { throw new IdentityError('ausweis'); }
  if (!isSpki(b)) throw new IdentityError('ausweis');
  return b;
}
export const deviceId = (certOrSpki: Part | X509Certificate): string => idFromBytes(createHash('sha256').update(spkiOf(certOrSpki)).digest());

/* ---------------------------------------------------------------- Zertifikat */

/** Ein Stück ASN.1: Kennzahl, Länge, Inhalt */
function der(tag: number, ...parts: (Part | number[])[]): Buffer {
  const body = Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p) : Uint8Array.from(p)))), n = body.length;
  return Buffer.concat([Buffer.from(n < 128 ? [tag, n] : n < 256 ? [tag, 0x81, n] : [tag, 0x82, n >> 8, n & 255]), body]);
}
const SEQ = 0x30, OID = 6;
const oid = (hex: string): Buffer => der(OID, Buffer.from(hex, 'hex'));

export function createIdentity(): Identity {
  const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const spki = spkiOf(publicKey.export({ type: 'spki', format: 'der' })), id = deviceId(spki);
  const ecdsaSha256 = der(SEQ, oid('2a8648ce3d040302')), name = der(SEQ, der(0x31, der(SEQ, oid('550403'), der(0x0c, id))));
  const serial = randomBytes(16); serial[0] = serial[0] & 0x3f | 0x40; // positiv und ohne führende Null
  const critical = (what: string, value: Buffer): Buffer => der(SEQ, oid(what), der(1, [0xff]), der(4, value));
  const tbs = der(SEQ,
    der(0xa0, der(2, [2])), der(2, serial), ecdsaSha256, name,
    // Kein echtes Ablaufdatum: Es zählt allein der Schlüssel, und eine falsch gehende Uhr darf niemanden aussperren
    der(SEQ, der(0x17, '200101000000Z'), der(0x18, '99991231235959Z')), name, spki,
    der(0xa3, der(SEQ, critical('551d13', der(SEQ)), critical('551d0f', der(3, [7, 0x80]))))); // keine CA, nur unterschreiben
  const cert = new X509Certificate(der(SEQ, tbs, ecdsaSha256, der(3, [0], sign('sha256', tbs, privateKey))));
  if (!cert.verify(publicKey) || !cert.checkPrivateKey(privateKey) || deviceId(cert) !== id) throw new IdentityError('ausweis');
  return { id, cert: cert.toString(), key: privateKey.export({ type: 'pkcs8', format: 'pem' }) as string };
}

/* ---------------------------------------------------------------- Unterschriften außerhalb von TLS */

/**
 * Derselbe Schlüssel weist auch in TLS aus. Der Anfang trennt die Zwecke: TLS unterschreibt immer etwas, das mit 64 Leerzeichen beginnt,
 * ein Zertifikat beginnt mit 0x30, das hier mit der Länge von „werkbank-signatur-1“.
 */
const signed = (purpose: string, data: Part | Part[]): Buffer => pack('werkbank-signatur-1', purpose, ...(Array.isArray(data) ? data : [data]));

/** Unterschreibt Daten für genau einen Zweck, etwa signFor(me, 'proxy-anmeldung', [host, zufall]). 64 Byte. */
export const signFor = (me: Identity, purpose: string, data: Part | Part[]): Buffer => sign('sha256', signed(purpose, data), { key: me.key, dsaEncoding: 'ieee-p1363' });
/** Wirft nie; Unlesbares ist einfach falsch. Wer unterschrieben hat, sagt deviceId(spki). */
export function verifyFrom(spki: Part | X509Certificate, purpose: string, data: Part | Part[], signature: Uint8Array): boolean {
  try { return signature.length === 64 && verify('sha256', signed(purpose, data), { key: createPublicKey({ key: spkiOf(spki), format: 'der', type: 'spki' }), dsaEncoding: 'ieee-p1363' }, signature); } catch { return false; }
}
