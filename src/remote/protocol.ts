/**
 * Sprache zwischen Werkbank und Proxy. Beide Seiten benutzen diese Datei, damit sie nicht auseinanderlaufen (docs/VERBINDUNGEN.md, Abschnitt 2).
 * Steuerverbindung: JSON in Textnachrichten. Leitung: erst die Textnachricht GO, danach nur noch Binäres.
 * Keine Seite glaubt der anderen: Was hier nicht genau passt, gibt es nicht.
 */
export const RELAY_PROTOCOL = 1;
export const PATHS = { control: '/geraet', line: '/leitung/', pair: '/koppeln', health: '/gesund' } as const;
/** Zweck der Unterschrift bei der Anmeldung; unterschrieben wird [host, nonce, id]. Ohne den Hostnamen könnte ein fremder Proxy sie beim echten einlösen. */
export const LOGIN_PURPOSE = 'proxy-anmeldung';
/** Erste Nachricht auf einer Leitung: Beide Enden sind da. */
export const GO = 'los';
export const BEAT = 25_000;
/** So lange ohne Lebenszeichen gilt eine Verbindung als tot */
export const DEAD = 90_000;
export const MAX_ALLOW = 1000;
/** So viele Trennungen passen mit ihren Beweisen neben eine volle Liste in eine Nachricht */
export const MAX_PARTINGS = 100;
export const MAX_CONTROL = 96 * 1024;
/** So groß schneidet die App ihre Stücke; der Proxy lässt etwas mehr durch */
export const CHUNK = 64 * 1024;
export const MAX_FRAME = 128 * 1024;
export const MAX_INVITE_MS = 60 * 60_000;
/**
 * In so viele Pakete und Teile darf eine Nachricht zerfallen. Jedes noch so kleine Paket belegt rund 500 Byte Speicher, bis die Nachricht ganz da ist:
 * Mit der Vorgabe von ws (262.144) wurden aus 90 KB in Krümeln 45 MB, je Verbindung.
 */
export const PIECES = { maxBufferedChunks: 2048, maxFragments: 64 } as const;

/** Gründe, mit denen der Proxy eine Verbindung schließt. 1000 heißt: ordentlich zu Ende. */
export const CLOSE = { ending: 4000, replaced: 4001, denied: 4002, version: 4003, limit: 4004, protocol: 4005, notPicked: 4006, broken: 4007, /** Zugangscode fehlt oder stimmt nicht */ access: 4008 } as const;

export type RefusalCode = 'offline' | 'nichtGekoppelt' | 'einladungUnbekannt' | 'ueberlastet' | 'abgelehnt';
export type ToProxy =
  | { t: 'anmeldung'; v: number; id: string; /** wie die App den Proxy nennt */ host: string; /** öffentlicher Schlüssel, SPKI in DER, base64url */ spki: string; sig: string; /** Beweis für den Zugangscode, siehe accessProof; fehlt, wenn die App keinen hat */ zugang?: string }
  /** getrennt = Beweise für Geräte, die jetzt nicht mehr auf der Liste stehen (parting.ts). Der Proxy reicht sie weiter, ohne sie zu lesen; ein älterer übergeht sie. */
  | { t: 'erlaubt'; ids: string[]; getrennt?: Record<string, string> }
  | { t: 'quittung'; id: string }
  | { t: 'waehlen'; n: number; id: string }
  | { t: 'einladungWaehlen'; n: number; invite: string }
  /** ttl statt Uhrzeit, weil die Uhren der beiden nicht gleich gehen */
  | { t: 'einladung'; n: number; invite: string; ttl: number }
  | { t: 'einladungZu'; invite: string };
export type FromProxy =
  | { t: 'frage'; v: number; nonce: string }
  | { t: 'willkommen' }
  /** alle, die gerade da sind; Antwort auf „erlaubt“ */
  | { t: 'da'; ids: string[] }
  | { t: 'anwesend'; id: string; da: boolean }
  /** Ohne gültigen Beweis ist das nur eine Behauptung */
  | { t: 'getrennt'; id: string; beweis?: string }
  | { t: 'leitung'; n: number; id: string; key: string }
  | { t: 'anruf'; id: string; key: string; invite?: string }
  | { t: 'ok'; n: number }
  | { t: 'fehler'; n: number; code: RefusalCode };

type Check = (v: unknown) => boolean;
const like = (re: RegExp): Check => (v) => typeof v === 'string' && re.test(v);
const id = like(/^[a-z2-7]{51}[aq]$/), secret = like(/^[A-Za-z0-9_-]{43}$/), invite = like(/^[A-Za-z0-9_-]{16,64}$/), blob = like(/^[A-Za-z0-9_-]{16,400}$/);
const count: Check = (v) => Number.isSafeInteger(v) && (v as number) >= 0;
const ids: Check = (v) => Array.isArray(v) && v.length <= MAX_ALLOW && v.every(id);
const proof = like(/^[A-Za-z0-9_.-]{16,300}$/);
const proofs: Check = (v) => { if (v === undefined) return true; const all = v && typeof v === 'object' ? Object.entries(v) : []; return all.length > 0 && all.length <= MAX_PARTINGS && all.every(([k, x]) => id(k) && proof(x)); };
const code: Check = (v) => ['offline', 'nichtGekoppelt', 'einladungUnbekannt', 'ueberlastet', 'abgelehnt'].includes(v as string);
export const isInviteId = invite as (v: unknown) => v is string, isProof = proof as (v: unknown) => v is string;

type Shapes = Record<string, Record<string, Check>>;
const TO_PROXY: Shapes = {
  anmeldung: { v: count, id, host: like(/^[^\s\x00-\x1f]{1,260}$/), spki: blob, sig: blob, zugang: (v) => v === undefined || secret(v) },
  erlaubt: { ids, getrennt: proofs }, quittung: { id }, waehlen: { n: count, id }, einladungWaehlen: { n: count, invite }, einladung: { n: count, invite, ttl: count }, einladungZu: { invite },
};
const FROM_PROXY: Shapes = {
  frage: { v: count, nonce: secret }, willkommen: {}, da: { ids }, anwesend: { id, da: (v) => typeof v === 'boolean' }, getrennt: { id, beweis: (v) => v === undefined || proof(v) },
  leitung: { n: count, id, key: secret }, anruf: { id, key: secret, invite: (v) => v === undefined || invite(v) }, ok: { n: count }, fehler: { n: count, code },
};
/** Übernimmt nur bekannte Felder; alles Übrige fällt weg. */
function read(shapes: Shapes, text: string): unknown {
  let m: Record<string, unknown>;
  try { m = JSON.parse(text); } catch { return undefined; }
  const t = m && typeof m === 'object' ? m.t : undefined;
  if (typeof t !== 'string' || !Object.hasOwn(shapes, t)) return undefined;
  const out: Record<string, unknown> = { t };
  for (const [k, ok] of Object.entries(shapes[t])) { if (!ok(m[k])) return undefined; if (m[k] !== undefined) out[k] = m[k]; }
  return out;
}
export const readToProxy = (text: string): ToProxy | undefined => read(TO_PROXY, text) as ToProxy | undefined;
export const readFromProxy = (text: string): FromProxy | undefined => read(FROM_PROXY, text) as FromProxy | undefined;

/**
 * Macht aus dem, was ein Mensch eintippt, die Adresse eines Proxys: „werkbank-proxy.example.at“ → „https://werkbank-proxy.example.at“.
 * Unverschlüsselt nur auf dem eigenen PC. undefined = keine Adresse.
 */
export function normalizeProxy(input: string): string | undefined {
  const s = input.trim(), full = /^[a-z][a-z0-9+.-]*:\/\//i.test(s) ? s : 'https://' + s;
  if (!s || s.length > 300 || /\s/.test(s)) return undefined;
  try {
    const u = new URL(full), local = /^(localhost|127(\.\d+){3}|\[::1\])$/.test(u.hostname);
    if (!/^(https?|wss?):$/.test(u.protocol) || !u.hostname || u.username || u.password) return undefined;
    // Ohne Angabe läuft auf dem eigenen PC kaum je TLS
    const plain = local && (full !== s || /^(http|ws):$/.test(u.protocol));
    return new URL(`${plain ? 'http' : 'https'}://${u.host}`).origin;
  } catch { return undefined; }
}
