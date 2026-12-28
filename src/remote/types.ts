/** Nahtstellen der Verbindungen zwischen Werkbanken. Der Bauplan mit den Begründungen steht in docs/VERBINDUNGEN.md. */
import type { Duplex } from 'node:stream';
import type { TLSSocket } from 'node:tls';
import type { Msg } from '../shared/i18n';
import type { PeerInfo, ShareRule, State } from '../shared/types';

/** Sprachregelung zwischen zwei Werkbanken; nur gleiche Hauptnummern verstehen sich. */
export const PROTOCOL = 1;

/* ---------------------------------------------------------------- Ausweis (identity.ts) */

export interface Identity {
  /** Prüfsumme (SHA-256) des öffentlichen Schlüssels, Base32 klein ohne Auffüllung, 52 Zeichen */
  id: string;
  /** Selbst ausgestelltes Zertifikat und Schlüssel (P-256), PEM. Der Schlüssel liegt nur verschlüsselt auf der Platte. */
  cert: string;
  key: string;
}

/* ---------------------------------------------------------------- Leitung (relay-client.ts, tunnel.ts) */

/** Eine rohe, noch unverschlüsselte Leitung zur Gegenstelle durch den Proxy. Ab hier gilt alles als mitgelesen, bis TLS steht. */
export interface Line { stream: Duplex; /** behauptete Kennung der Gegenstelle; erst TLS beweist sie */ peerId: string }

export interface Relay {
  readonly url: string;
  readonly status: 'verbunden' | 'verbindet' | 'offline';
  readonly error?: Msg;
  /** Welche Geräte der Proxy zu mir durchlassen darf. Ersetzt die vorige Liste; Entferntes gilt sofort als getrennt. partings = was dieser Proxy noch auszurichten hat. */
  allow(peerIds: string[], partings?: Parting[]): void;
  /** Leitung zu einem gekoppelten Gerät; scheitert mit RelayError, wenn es nicht da ist */
  dial(peerId: string): Promise<Line>;
  /** Öffnet eine Einladung unter dieser Nummer. Die Nummer ist kein Geheimnis. */
  openInvite(inviteId: string, expires: number): Promise<void>;
  closeInvite(inviteId: string): void;
  /** Leitung zu dem Gerät, das unter dieser Nummer einlädt */
  dialInvite(inviteId: string): Promise<Line>;
  close(): void;
}
export interface RelayEvents {
  status(): void;
  /** Eingehende Leitung; invite gesetzt, wenn sie über eine Einladung kommt */
  line(l: Line, invite?: string): void;
  /** Der Proxy meldet, dass ein gekoppeltes Gerät jetzt da oder weg ist */
  presence(peerId: string, online: boolean): void;
  /** Der Proxy sagt, die andere Seite habe die Verbindung aufgehoben, vielleicht schon, während dieser PC aus war. true = erledigt, er muss es nicht noch einmal sagen */
  removed(peerId: string, proof?: string): boolean;
  /** Wartet an diesem Proxy gerade jemand auf eine Gegenstelle? */
  wanted?(): boolean;
}
/** Eine Trennung, von der die andere Seite noch nichts weiß */
export interface Parting { id: string; /** Nummer der Kopplung wie in PeerRecord, '' = keine */ pairing: string; at: number }
export type RelayErrorCode = 'offline' | 'nichtGekoppelt' | 'einladungUnbekannt' | 'ueberlastet' | 'abgelehnt' | 'proxyWeg';
/** there = nur niemand abgehoben: Der Proxy hält das Gerät für da und meldet deshalb nicht, wenn es wirklich wiederkommt */
export class RelayError extends Error { constructor(public code: RelayErrorCode, readonly there = false) { super(code); } }

/** Fertig verschlüsselt, die Gegenstelle ist bewiesen. */
export interface Secure { socket: TLSSocket; peerId: string; peerCert: string }

/* ---------------------------------------------------------------- Was die eigene Werkbank anderen anbietet (host.ts) */

export interface TermSink { data(d: string): void; size(cols: number, rows: number): void; end(code: number): void; /** Beim Anhängen: Ab hier ist es kein Verlauf mehr. Ohne diesen Ruf ist es alles, was dabei gleich kommt. */ live?(): void; /** Marke der Frage, die mit allem Bisherigen zu sehen ist, '' = keine; siehe src/kern/fragen.ts */ asks?(mark: string): void }

/** Diese Eingabe gälte einer Frage, die ihr Absender nicht sieht. Geschrieben ist nichts */
export class NotShown extends Error { constructor() { super('andere Frage'); } }
/** q = Marke der Frage, die dort zuletzt zu sehen war, '' = keine. once: eine Antwort, die nur dieser Frage gilt; anderes darf auch hinein, wenn gerade nichts gefragt wird */
export interface Seen { q: string; once: boolean }

/** Der Hauptprozess aus Sicht der Gegenstellen. Prüft nichts: Das ist Aufgabe von share.ts und host.ts, bevor hier etwas ankommt. */
export interface HostApi {
  /** Ungefilterter lokaler Stand, ohne Gegenstellen */
  state(): State;
  /** Meldet jede Änderung am Stand */
  onState(fn: () => void): () => void;
  /** Ruft eine Methode der Api mit lokalen Kennungen auf. viewer unterscheidet die Gegenstellen, etwa bei Terminalgrößen. Bei write kann als Drittes Seen dabei sein; NotShown heißt dann, dass nichts geschrieben ist. */
  call(viewer: string, method: string, args: unknown[]): Promise<unknown>;
  /** Hängt sich an ein Terminal: erst der bisherige Inhalt, dann alles Neue. Liefert die Funktion zum Abhängen. */
  attach(viewer: string, ptyId: string, sink: TermSink): () => void;
  onTermInfo(fn: (t: import('../shared/api').TermInfo) => void): () => void;
  onTermExit(fn: (e: import('../shared/api').TermExit) => void): () => void;
  /** Datei zu einer wb-Adresse mit lokalen Kennungen; undefined = gibt es nicht. check wird gefragt, wenn feststeht, welche Datei offen ist. */
  file(kind: FileKind, id: string, rel: string | undefined, check: FileCheck): Promise<HostFile | undefined>;
  /** Legt eine Datei im Projekt ab und liefert ihren Pfad auf diesem PC. meeting = Unterordner der Aufnahme. */
  receive(projectId: string, name: string, body: NodeJS.ReadableStream, meeting?: string): Promise<string>;
  /** Unterordner, alphabetisch; dir '' = Laufwerke */
  folders(dir: string): Promise<{ dir: string; parent: string; dirs: string[] }>;
  /** Die Gegenstelle ist weg: ihre Terminalgrößen und Blicke vergessen */
  viewerGone(viewer: string): void;
}
/** Arten der wb-Adressen. file = irgendeine Datei im Ordner eines Projekts: id ist das Projekt, rel ihr voller Pfad */
export type FileKind = 'asset' | 'thumb' | 'meeting' | 'file';
/** Wer sie bekommt, ruft am Ende close, auch wenn er nichts gelesen hat: Dahinter kann ein offener Griff stehen. */
export interface HostFile { type: string; size: number; stream(start?: number, end?: number): NodeJS.ReadableStream; close?(): void }
/** Darf die Gegenstelle das sehen? Wirft, wenn nicht. real sagt, wo ein Pfad auf der Platte endet; für die verlangte Datei ist das die, die gerade offen ist. */
export type FileCheck = (real: (path: string) => string) => void;

/* ---------------------------------------------------------------- Gespeichertes (hub.ts) */

export interface PeerRecord {
  id: string;
  cert: string;
  /** Name, den sich die Gegenstelle gibt, und der, den ich ihr gebe ('' = keiner) */
  theirName: string;
  name: string;
  color: string;
  proxy: string;
  since: number;
  /** Nummer der Einladung, aus der diese Kopplung entstand: Beide Seiten kennen sie, und jede gibt es nur einmal. Fehlt, wenn eine ältere Werkbank gekoppelt hat. */
  pairing?: string;
  lastSeen: number;
  share: ShareRule;
  /** Zuletzt gesehene Projekte, damit sie offline blass in der Liste stehen */
  projects: State['projects'];
  /** Von der anderen Seite aufgehoben: bleibt mit Hinweis stehen, bis der Mensch es wegklickt */
  removedByThem?: boolean;
  /** Wie in PeerInfo, zuletzt so gemeldet */
  role?: 'client';
  system?: PeerInfo['system'];
}
/** remote.json im Datenordner. key ist mit dem Windows-Konto verschlüsselt. */
export interface RemoteFile { enabled: boolean; deviceName: string; proxy: string; identity: { id: string; cert: string; key: string } | null; peers: PeerRecord[] }
export const DEFAULT_PROXY = 'https://werkbank-proxy.ittrail.cloud';
/**
 * Zugangscode des Standardproxys für alle. Er gehört zum öffentlichen Proxy, den die IT-Trail GmbH betreibt, und ist kein Geheimnis. Der Proxy bleibt bis auf Weiteres online, kann aber
 * jederzeit offline gehen; eine Garantie für den Betrieb gibt es nicht. Wer unabhängig sein will, betreibt einen eigenen (Repo werkbank-proxy).
 * Er bekommt einen neuen Code, sobald Fremde den alten missbrauchen, und dann kommt nur noch hinein, wer Werkbank aktualisiert.
 * Darum wird er nie gespeichert, sonst bliebe der alte stehen, und kein anderer Proxy bekommt ihn zu sehen.
 */
export const PUBLIC_CODE = 'eDB0Z94iNTJ9ZlBjmPuSX6Xt';
/** Andere Angaben nur für Tests: Den echten wählt keiner an */
export interface Standard { proxy: string; code: string }
const STANDARD: Standard = { proxy: DEFAULT_PROXY, code: PUBLIC_CODE };
/** Der Code, wenn er ein eigener ist, sonst ''. proxy in der Schreibweise von normalizeProxy, auch unten */
export const ownCode = (proxy: string, code: string, std = STANDARD): string => (proxy === std.proxy && code === std.code ? '' : code);
/** Womit sich Werkbank dort anmeldet: mit dem eigenen Code, sonst am Standardproxy mit dem öffentlichen, sonst mit keinem ('') */
export const accessFor = (proxy: string, own: string, std = STANDARD): string => ownCode(proxy, own, std) || (proxy === std.proxy ? std.code : '');
