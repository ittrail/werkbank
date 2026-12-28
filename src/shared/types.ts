/** Gemeinsame Datentypen von Hauptprozess und Oberfläche. */
import type { Lang, Msg } from './i18n';

export type LiveStatus = 'starting' | 'busy' | 'idle' | 'waiting' | 'shell';

export interface Live {
  pid: number;
  status: LiveStatus;
  waitingFor?: string;
  /** hier = läuft in Werkbank, extern = z. B. im Windows Terminal */
  where: 'hier' | 'extern';
  startedAt: number;
  statusAt: number;
  memMB?: number;
}

export interface Session {
  id: string;
  projectId: string;
  cwd: string;
  /** Exakt der Name, den Claude Code dem Terminal-Tab gibt; ohne eigenen Namen der erste Prompt. */
  title: string;
  /** Exakt das Zeichen, das Claude Code vor den Tabnamen setzt (✳ bereit, ◐/◑ arbeitet). */
  icon: string;
  lastPrompt: string;
  lastActivity: number;
  createdAt: number;
  live?: Live;
  ptyId?: string;
  /** Braucht den Menschen: wartet auf eine Antwort oder ist fertig und noch nicht angesehen. */
  attention?: { reason: 'waiting' | 'done'; at: number };
  /** War offen, als der PC neu startete oder Werkbank abstürzte. */
  lost?: 'busy' | 'idle';
  /** Nie automatisch parken (z. B. weil ein Timer in der Sitzung läuft). */
  keep: boolean;
  /** Am Limit stehen geblieben und seither nicht weitergelaufen. at = seit wann, resets = wann es laut Claude neu beginnt; das kann schon vorbei sein. again = Dann macht sie von selbst weiter, der Mensch hat es eingeschaltet */
  limit?: { kind: Limit['kind']; resets: number; at: number; again?: number };
}

/** Uhrzeit und Tage gelten in der Ortszeit des Rechners, auf dem der Plan liegt */
export interface PlanInput {
  /** Fehlt = neu */
  id?: string;
  projectId: string;
  /** Leer = der Anfang des Auftrags */
  title: string;
  prompt: string;
  /** HH:MM */
  time: string;
  repeat: 'einmal' | 'taeglich' | 'werktags' | 'woechentlich';
  /** Bei woechentlich: 1 = Montag bis 7 = Sonntag */
  days?: number[];
  /** Bei einmal: JJJJ-MM-TT */
  date?: string;
  on: boolean;
}
/** why steht bei allem außer gestartet und verpasst */
export interface PlanRun { /** Wann er dran war */ at: number; result: 'gestartet' | 'ausgelassen' | 'verpasst' | 'fehlgeschlagen'; sessionId?: string; why?: Msg }
export interface Plan extends Required<PlanInput> {
  /** Nächster Zeitpunkt, 0 = keiner */
  next: number;
  /** Die letzten fünf Läufe, der neueste zuerst */
  runs: PlanRun[];
}

export interface Project {
  id: string;
  name: string;
  root: string;
  /** Weitere Ordner, deren Sitzungen zu diesem Projekt gehören. */
  dirs: string[];
  hue: number;
  mark: string;
  pinned: boolean;
  hidden: boolean;
  lastActivity: number;
  /** Wohin root und dirs auf der Platte führen, wo das woanders ist. Kommt nach, sobald jemand gekoppelt ist, und bleibt auf diesem Rechner: Damit erkennt share.ts ein gesperrtes Projekt, das über Z: in einem freigegebenen liegt */
  ways?: string[];
  /** Kennung der Gegenstelle, wenn das Projekt auf einem anderen PC liegt */
  peer?: string;
  /** Die Gegenstelle ist gerade nicht erreichbar: Liste und Namen stehen noch, öffnen lässt sich nichts */
  offline?: boolean;
  /** Nur bei entfernten Projekten: was die Gegenstelle erlaubt */
  level?: ShareLevel;
}

export type AssetKind = 'image' | 'pdf' | 'markdown' | 'html' | 'text' | 'table' | 'office' | 'video' | 'audio' | 'model' | 'other';

export interface Asset {
  id: string;
  projectId: string;
  name: string;
  /** Leer bei Bildern, die nur im Chatverlauf stecken. */
  path: string;
  kind: AssetKind;
  by: 'du' | 'claude';
  at: number;
  size: number;
  sessionId?: string;
}

export interface Link {
  id: string;
  projectId: string;
  url: string;
  title: string;
  pinned: boolean;
  manual: boolean;
  by: 'du' | 'claude';
  at: number;
  sessionId?: string;
}

export interface SitebinSite {
  id: string;
  projectId: string;
  name: string;
  url: string;
  domains: string[];
  isProtected: boolean;
  hasPassword: boolean;
  editUrl: string;
  at: number;
  manual: boolean;
}

export interface Contact {
  id: string;
  projectId: string;
  name: string;
  role: string;
  company: string;
  email: string;
  phone: string;
  note: string;
}

export interface RunningApp {
  id: string;
  projectId: string;
  port: number;
  url: string;
  title: string;
  process: string;
  pid: number;
  sessionId?: string;
  /** Terminal in Werkbank, aus dem sie gestartet wurde: Sie endet mit ihm */
  ptyId?: string;
}

export interface StartScript {
  projectId: string;
  dir: string;
  name: string;
  command: string;
}

export interface Meeting {
  id: string;
  projectId: string;
  name: string;
  dir: string;
  at: number;
  durationS: number;
  audio: { kind: string; file: string; offsetS: number }[];
  videos: { id: string; file: string; startS: number; stopS: number; width: number; height: number }[];
  shots: { id: string; file: string; annotated: string; t: number; description: string }[];
  attention: { start: number; end: number }[];
  transcript: string;
  linked: boolean;
}

export interface RecorderOptions {
  loopback: string;
  mic: string;
  format: 'mp3' | 'wav';
  aec: boolean;
  noise: boolean;
  inputLog: boolean;
  cursor: boolean;
  fps: number;
  /** Der Recorder ohne Python (docs/RECORDER.md). Fehlt = der bisherige */
  neu?: boolean;
  /** Nur ohne Python: Klicks und Konsolenfehler aus dem eingebauten Browser festhalten. Fehlt = an */
  timeline?: boolean;
}

export interface RecorderState {
  /** Es ist der ohne Python: Manche Einstellung des bisherigen gibt es dort nicht */
  neu?: boolean;
  running: boolean;
  recording: boolean;
  starting: boolean;
  /** Der Videoprozess ist geladen: Ein Bereich nimmt ab jetzt sofort auf */
  videoReady: boolean;
  projectId: string;
  error: string;
  loopbacks: string[];
  mics: string[];
  defaultLoopback: string;
  defaultMic: string;
  hotkeysBusy: string[];
  dir: string;
  t: number;
  levelSystem: number;
  levelMic: number;
  attentionSince: number | null;
  inputs: { mouse: number; keyboard: number; touch: number };
  regions: { uid: number; rect: [number, number, number, number]; state: string; startS: number | null }[];
  shots: { id: string; t: number; description: string; marks: number }[];
  attention: { start: number; end: number | null }[];
}

export interface Settings {
  claudePath: string;
  claudeArgs: string;
  parkAfterMinutes: number;
  roots: string[];
  theme: 'auto' | 'tag' | 'nacht';
  fontSize: number;
  /** Wie sich Werkbank meldet, wenn eine Sitzung dich braucht und du woanders bist */
  notify: 'aus' | 'symbol' | 'meldung';
  autostart: boolean;
  /** auto = wie Windows */
  language: 'auto' | Lang;
  /** Region von Windows, etwa de-AT: Sie bestimmt Datum und Zahlen, wenn sie zur Sprache passt. Nur lesen. */
  region?: string;
  dataDir: string;
  recorder: RecorderOptions;
}

export interface State {
  projects: Project[];
  sessions: Session[];
  assets: Asset[];
  links: Link[];
  sitebin: SitebinSite[];
  contacts: Contact[];
  apps: RunningApp[];
  scripts: StartScript[];
  meetings: Meeting[];
  /** Zeitpläne, der nächste zuerst */
  plans: Plan[];
  recorder: RecorderState;
  settings: Settings;
  remote: RemoteState;
  /** Claude-Konten mit gültigen Limits, das dieses PCs zuerst */
  accounts: Account[];
  /** Wann die als „lost“ markierten Sitzungen zuletzt liefen, 0 = keine */
  lostAt: number;
  /** Fortschritt des Verlaufs-Index: 0..1, 1 = fertig */
  indexing: number;
  /** So weit sind Claudes Antworten für die Suche gelesen, 0 bis 1. Nur vom eigenen Rechner, reist nicht */
  answersReady: number;
  /** Was mit den gespeicherten Dateien dieses Rechners nicht stimmt; leer = alles gut. Geht nie an Gegenstellen */
  troubles: Trouble[];
}

/**
 * damaged = beim Start beschädigt gefunden: Was noch lesbar war, gilt, das Original liegt als copy daneben im Datenordner. Bleibt stehen, bis es jemand wegklickt.
 * unsaved = Änderungen stehen nur im Speicher, weitere Versuche laufen. Verschwindet von selbst.
 */
export interface Trouble { file: 'werkbank.json' | 'remote.json'; kind: 'damaged' | 'unsaved'; text: Msg; at: number; /** Nur der Dateiname */ copy?: string }

/* ------------------------------------------------------------ Verbrauch, siehe docs/VERBRAUCH.md */

/** Ausgabe, davon von Agents, neue Eingabe, aus dem Zwischenspeicher gelesen, dorthin geschrieben */
export type Tokens = [out: number, agents: number, input: number, read: number, write: number];

export interface Limit {
  kind: 'five_hour' | 'seven_day';
  /** Verbraucht in Prozent */
  used: number;
  /** Wann es neu beginnt; danach gilt der Wert nicht mehr */
  resets: number;
  /** Wann Claude ihn gemeldet hat */
  at: number;
}
/** Ein Claude-Konto. Dasselbe Konto auf mehreren Rechnern ist ein Eintrag; das des eigenen PCs steht vorne */
export interface Account {
  /** Prüfsumme, sagt nichts über das Konto */
  id: string;
  /** Name der Organisation; leer, wenn eine Mailadresse darin steckt */
  name: string;
  /** Tarif, etwa „Claude Max“ */
  plan: string;
  limits: Limit[];
  /** Kennungen der Gegenstellen, auf denen es benutzt wird; '' = dieser PC */
  on: string[];
}

/** Verbrauch eines Rechners in einem Zeitraum, das Größte zuerst */
export interface Usage {
  /** Älteste gezählte Stunde, 0 = noch keine */
  since: number;
  /** So viel der Verläufe ist gelesen, 0..1 */
  ready: number;
  /** Eine Summe je gefragtem Abschnitt */
  bars: Tokens[];
  /** Kennung '' = gehört zu keinem Projekt. Alle zusammen ergeben die Gesamtsumme */
  projects: { id: string; name: string; sum: Tokens }[];
  /** Höchstens 100, und nur solche, die noch in der Liste stehen */
  sessions: { id: string; projectId: string; title: string; sum: Tokens }[];
  models: { model: string; sum: Tokens }[];
}

export interface Turn {
  role: 'du' | 'claude';
  text: string;
  at: number;
  /** Anzahl Werkzeugaufrufe zwischen dieser und der vorigen Antwort */
  tools?: number;
  images?: number;
  /** Subagents, die Claude zwischen der vorigen und dieser Antwort gestartet hat, in dieser Reihenfolge */
  agents?: AgentRun[];
  /** Kennungen von Assets, die zu dieser Stelle gehören: was Claude seit der vorigen Antwort geschrieben oder in dieser genannt hat; bei dir die Bilder deiner Nachricht. Höchstens 12 */
  assets?: string[];
}

/** Ein Subagent im Verlauf. id gilt nur zusammen mit der Sitzung, siehe agentHistory */
export interface AgentRun {
  id: string;
  /** Womit Claude ihn beauftragt hat, in wenigen Wörtern; '' = nicht bekannt */
  title: string;
  /** Art, etwa „Explore“ oder „general-purpose“; '' = nicht bekannt */
  type: string;
  /** Modellkennung wie in Usage.models; '' = noch keine Antwort */
  model: string;
  at: number;
  /** Wann er zuletzt etwas getan hat */
  until: number;
  state: 'laeuft' | 'fertig' | 'abgebrochen';
  /** Werkzeugaufrufe insgesamt */
  steps: number;
}

export interface History {
  turns: Turn[];
  /** Byte-Position, ab der noch Älteres nachgeladen werden kann (0 = Anfang erreicht) */
  before: number;
  /** Was seit der letzten Antwort geschieht, solange noch keine neue dasteht. Nur am Ende des Verlaufs. at = Zeit der letzten Antwort oder deiner Nachricht danach. Es steht auch da, wenn die Sitzung mitten darin endete: Ob sie noch arbeitet, sagt Session.live */
  now?: { at: number; tools: number; agents: AgentRun[] };
}

/** Eintrag eines Ordners im Projekt. at = zuletzt geändert */
export interface FileEntry { name: string; folder: boolean; size: number; at: number; /** Verknüpfung: folgt ihr nicht von selbst */ link?: true }
/** Ein Ordner im Projekt. dir '' = Der Ordner gehört nicht dazu oder ist weg. rest = so viele Einträge stehen nicht in der Liste */
export interface FileList { dir: string; entries: FileEntry[]; rest: number }

export interface SearchHit {
  sessionId: string;
  text: string;
  at: number;
}
/** Eine Antwort von Claude, in der alle gesuchten Wörter vorkommen. text = Ausschnitt mit der Fundstelle */
export interface AnswerHit extends SearchHit {
  /** history(sessionId, before) liefert den Abschnitt, in dem sie steht: die Zeile mit role 'claude' und demselben at */
  before: number;
  /** Die Wörter stehen genau so hintereinander da */
  exact?: true;
}

/* ------------------------------------------------------------ Verbindungen zu anderen Werkbanken */

/** lesen = ansehen; arbeiten = Agents und Terminals bedienen, also alles, was dieses Windows-Konto kann */
export type ShareLevel = 'lesen' | 'arbeiten';
/** Was eine Gegenstelle von diesem PC sieht. „alle“ schließt Projekte ein, die es noch gar nicht gibt. */
export interface ShareRule { projects: 'alle' | 'auswahl' | 'keine'; ids: string[]; level: ShareLevel; /** Sieht die Limits meines Claude-Kontos. Fehlt = nur bei „alle“ */ limits?: boolean }

export type PeerSystem = 'win32' | 'linux' | 'darwin';
export interface PeerInfo {
  /** Kennung des Geräts: Prüfsumme seines öffentlichen Schlüssels */
  id: string;
  /** Selbst vergebener Name, sonst der, den sich die Gegenstelle gibt */
  name: string;
  /** '' = keine eigene Farbe, sonst #rrggbb */
  color: string;
  /** client = App ohne eigene Projekte, etwa auf einem Handy: Sie benutzt diesen PC, und umgekehrt gibt es nichts zu sehen. Fehlt = Werkbank. Das sagt das Gerät über sich selbst; Rechte hängen nie daran. */
  role?: 'client';
  /** Betriebssystem, wie es das Gerät zuletzt genannt hat, wie process.platform. Fehlt = noch nie verbunden */
  system?: PeerSystem;
  /** versionen = eine Seite ist zu alt; getrennt = die andere Seite hat die Verbindung aufgehoben */
  status: 'verbunden' | 'verbindet' | 'offline' | 'versionen' | 'getrennt';
  /** Der Proxy sagt, die andere Seite habe getrennt, und kann es nicht belegen. Die Verbindung bleibt eingetragen und kommt von selbst wieder, falls es nicht stimmt. */
  saidRemoved?: true;
  since: number;
  lastSeen: number;
  /** Proxy, über den diese Verbindung läuft */
  proxy: string;
  /** Warum ihr Proxy nicht erreichbar ist, wenn es ein anderer ist als der eingestellte */
  proxyError?: Msg;
  share: ShareRule;
  /** Was sie mir zeigt; null, solange unbekannt */
  granted: { projects: ShareRule['projects']; level: ShareLevel; /** Zeigt sie mir die Limits ihres Claude-Kontos? Fehlt = Sie kennt das noch nicht und zählt auch keinen Verbrauch */ limits?: boolean } | null;
  /** Sieht oder bedient gerade etwas auf diesem PC */
  watching: number;
  /** Was ihre Werkbank über den Anfang hinaus kann, wie „can“ in docs/VERBINDUNGEN.md: plan = Zeitpläne und Weitermachen nach dem Limit. Fehlt = nicht verbunden oder zu alt */
  can?: string[];
}

/** Eine Kopplung, die gerade läuft */
export interface Pairing {
  role: 'eingeladen' | 'beigetreten';
  step: 'wartet' | 'verbindet' | 'bestaetigen' | 'warteAufAndere';
  /** Nur beim Einladen */
  link?: string;
  expires?: number;
  /** Im Link steckt dein eigener Zugangscode für diesen Proxy, und wer ihn hat, behält ihn */
  ownCode?: true;
  peerName?: string;
  /** Sechs Ziffern, die auf beiden Seiten gleich sein müssen */
  code?: string;
  share: ShareRule;
}

/**
 * Wie die letzte Kopplung ausging: peerId oder error. Meldungen flackern vorbei und kommen nicht doppelt; wer eine Kopplung ohne Oberfläche begleitet, liest es hier ab.
 * Steht da, bis die nächste beginnt, und nur im Speicher. Eine Einladung, die niemand öffnet, endet nicht von selbst: Sie bleibt „wartet“, und expires ist vorbei.
 */
export interface PairingEnd {
  role: Pairing['role'];
  at: number;
  /** Gelungen: Kennung des neuen Geräts, zu finden in peers */
  peerId?: string;
  /** Nicht zustande gekommen */
  error?: Msg;
}

export interface RemoteState {
  enabled: boolean;
  deviceName: string;
  deviceId: string;
  /** Proxy für neue Einladungen */
  proxy: string;
  proxyStatus: 'aus' | 'verbunden' | 'verbindet' | 'offline';
  /** Für diesen Proxy ist ein Zugangscode gespeichert. Der Code selbst bleibt im Hauptprozess. */
  proxyCode: boolean;
  /** Warum der Proxy nicht erreichbar ist */
  proxyError?: Msg;
  peers: PeerInfo[];
  pairing: Pairing | null;
  pairingEnd?: PairingEnd;
}
