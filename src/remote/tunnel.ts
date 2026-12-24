/**
 * TLS 1.3 über eine beliebige Leitung, mit festgenagelter Gegenstelle. Der Proxy dazwischen gilt als Gegner:
 * Wer am anderen Ende sitzt, sagt allein der Schlüssel in seinem Zertifikat. Namen, Aussteller und Laufzeiten darin zählen nicht.
 */
import { constants } from 'node:crypto';
import type { Duplex } from 'node:stream';
import tls, { type TLSSocket } from 'node:tls';
import { deviceId, sameId } from './identity';
import type { Identity, Secure } from './types';

/** falscheKennung: am anderen Ende sitzt jemand anderes. abgelehnt: eine Seite will die andere nicht (mehr). ohneAusweis: kein brauchbares Zertifikat. */
export type TunnelErrorCode = 'falscheKennung' | 'abgelehnt' | 'ohneAusweis' | 'getrennt' | 'zeit' | 'tls';
export class TunnelError extends Error { constructor(public code: TunnelErrorCode, cause?: unknown) { super(code, { cause }); } }

/** Bei TLS 1.3 ist der Client fertig, bevor der Server sein Zertifikat gesehen hat. Deshalb sagt der Server als Erstes mit einem Byte, ob er zustimmt. */
const YES = 1, NO = 0;
const TIMEOUT = 15_000, LINGER = 2000, MAX_CERT = 4096;
const noop = (): void => {};

const options = (me: Identity) => ({
  key: me.key, cert: me.cert, minVersion: 'TLSv1.3', maxVersion: 'TLSv1.3', ALPNProtocols: ['h2'],
  rejectUnauthorized: false, // selbst ausgestellt; who() prüft statt der Kette den Schlüssel
  secureOptions: constants.SSL_OP_NO_TICKET, // dazu hat jede Leitung ihren eigenen Kontext: Es gibt nichts, was sich wiederaufnehmen ließe
} as const);

function who(s: TLSSocket): { peerId: string; peerCert: string } | undefined {
  if (s.getProtocol() !== 'TLSv1.3' || s.alpnProtocol !== 'h2' || s.isSessionReused()) return undefined;
  try { const c = s.getPeerX509Certificate(); return c && c.raw.length <= MAX_CERT ? { peerId: deviceId(c), peerCert: c.toString() } : undefined; } catch { return undefined; }
}

type Fail = (code: TunnelErrorCode, cause?: unknown) => void;
/** Gemeinsamer Rahmen: Zeitlimit, Abriss und Aufräumen. start baut TLS auf und meldet das Ergebnis genau einmal. */
function open(stream: Duplex, ms: number, start: (ok: (s: Secure) => void, fail: Fail, refuse: (s: TLSSocket, code: TunnelErrorCode) => void) => void): Promise<Secure> {
  return new Promise((resolve, reject) => {
    let done = false;
    // Nach dem letzten Byte noch lesen lassen, was schon da ist: Eine Absage kommt oft im selben Atemzug wie das Ende der Leitung
    const gone = (): void => { setImmediate(() => fail('getrennt')); };
    const settle = (): boolean => { if (done) return false; done = true; clearTimeout(timer); stream.off('end', gone).off('close', gone); return true; };
    const fail: Fail = (code, cause) => { if (settle()) { stream.destroy(); reject(new TunnelError(code, cause)); } };
    const timer = setTimeout(() => fail('zeit'), ms);
    stream.on('error', noop).once('end', gone).once('close', gone); // Ein Abriss ist nie ein Absturz; wer die Leitung benutzt, hört 'close'
    if (stream.destroyed || stream.readableEnded) return fail('getrennt');
    try {
      start(
        (s) => { if (settle()) resolve(s); else s.socket.destroy(); },
        fail,
        (s, code) => {
          if (!settle()) return;
          s.resume().end(Buffer.of(NO));
          const t = setTimeout(() => { s.destroy(); stream.destroy(); }, LINGER); // Der andere legt auf, sobald er es gelesen hat; sonst wir
          s.once('close', () => clearTimeout(t));
          reject(new TunnelError(code));
        });
    } catch (e) { fail('tls', e); }
  });
}
function own(s: TLSSocket, stream: Duplex): TLSSocket {
  s.allowHalfOpen = false; // sonst erbt TLS das von der rohen Leitung, und eine halb geschlossene bliebe für immer liegen
  // Node meldet verfälschte Bytes nach dem Aufbau nur und lässt die Leitung stumm stehen
  return s.on('error', () => s.destroy()).once('close', () => stream.destroy());
}
const reason = (e: NodeJS.ErrnoException): TunnelErrorCode => (/^(ERR_(SSL|TLS|OSSL)|EPROTO)/.test(e.code ?? '') ? 'tls' : 'getrennt');

/** Wählt an. Löst erst auf, wenn die Gegenstelle bewiesen ist **und** sie zugestimmt hat. */
export function secureClient(stream: Duplex, me: Identity, expectedPeerId: string, ms = TIMEOUT): Promise<Secure> {
  return open(stream, ms, (ok, fail) => {
    const s = own(tls.connect({ ...options(me), socket: stream, checkServerIdentity: () => undefined }), stream);
    s.on('error', (e) => fail(reason(e), e));
    s.once('secureConnect', () => {
      const peer = who(s);
      if (!peer) return fail('ohneAusweis');
      if (!sameId(peer.peerId, expectedPeerId)) return fail('falscheKennung');
      const answer = (): void => {
        const b = s.read(1) as Buffer | null; // genau ein Byte: Was danach kommt, gehört schon dem Nächsten
        if (!b) return;
        s.off('readable', answer);
        if (b[0] === YES) ok({ socket: s, ...peer }); else fail('abgelehnt');
      };
      s.on('readable', answer);
    });
  });
}

/** Nimmt an. accept entscheidet anhand der bewiesenen Kennung; wirft es, gilt das als Nein. */
export function secureServer(stream: Duplex, me: Identity, accept: (peerId: string) => boolean, ms = TIMEOUT): Promise<Secure> {
  return open(stream, ms, (ok, fail, refuse) => {
    const server = tls.createServer({ ...options(me), requestCert: true, handshakeTimeout: ms });
    server.once('tlsClientError', (e) => fail(reason(e), e));
    server.once('secureConnection', (s) => {
      own(s, stream);
      const peer = who(s);
      if (!peer) return refuse(s, 'ohneAusweis');
      let yes = false;
      try { yes = accept(peer.peerId) === true; } catch { /* Nein */ }
      if (!yes) return refuse(s, 'abgelehnt');
      // Erst weitergeben, wenn TLS wieder frei ist: node:http2 schreibt am Socket vorbei, und zwei Schreibvorgänge zugleich reißen den ganzen Prozess um
      s.write(Buffer.of(YES), (e) => (e ? fail('getrennt', e) : ok({ socket: s, ...peer })));
    });
    server.emit('connection', stream);
  });
}
