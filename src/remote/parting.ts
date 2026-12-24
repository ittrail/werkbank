/**
 * Beweis einer Trennung (docs/VERBINDUNGEN.md, Abschnitt 2). Der Proxy richtet Trennungen aus, auch wenn die andere Seite gerade aus ist. Glaubte man ihm aufs Wort,
 * könnte er allein jede Kopplung aufheben. Darum unterschreibt, wer trennt; der Proxy hebt den Beweis auf und reicht ihn weiter, ohne ihn zu lesen.
 */
import { deviceId, signFor, spkiOf, verifyFrom } from './identity';
import type { Identity, Parting, PeerRecord } from './types';

/** Zweck der Unterschrift; unterschrieben wird [von, an, Kopplung, Zeitpunkt] */
const PURPOSE = 'werkbank-getrennt-1';

/** „Zeitpunkt.Kopplung.Schlüssel.Unterschrift“. Der Schlüssel ist dabei, weil manche Gegenstelle nur die Kennung kennt, und die ist seine Prüfsumme. */
export function provePart(me: Identity, p: Parting): string {
  const at = String(p.at);
  return [at, p.pairing, spkiOf(me.cert).toString('base64url'), signFor(me, PURPOSE, [me.id, p.id, p.pairing, at]).toString('base64url')].join('.');
}

/**
 * Hat from diese Kopplung mit me aufgehoben? Eine Trennung gilt nur für die Kopplung, die sie nennt: Sonst höbe eine alte, die der Proxy aufgehoben hat, auch die nächste auf.
 * Nennt eine der beiden Seiten keine Nummer, weil sie mit einer älteren Werkbank gekoppelt hat, muss der Zeitpunkt nach dem Beginn der Kopplung liegen. Geht dabei eine Uhr falsch, gilt im Zweifel nichts.
 */
export function provesPart(proof: string | undefined, from: Pick<PeerRecord, 'id' | 'since' | 'pairing'>, me: string): boolean {
  const [at, pairing, spki, sig, more] = (proof ?? '').split('.');
  if (!sig || more !== undefined || !/^\d{1,16}$/.test(at)) return false;
  const key = Buffer.from(spki, 'base64url');
  try { if (deviceId(key) !== from.id) return false; } catch { return false; }
  return (pairing && from.pairing ? pairing === from.pairing : Number(at) > from.since) && verifyFrom(key, PURPOSE, [from.id, me, pairing, at], Buffer.from(sig, 'base64url'));
}
