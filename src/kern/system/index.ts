/**
 * Alles, worin sich Windows, Linux und macOS unterscheiden, hinter einer Schnittstelle. Nur hier wird nach dem Betriebssystem gefragt;
 * Pfade beurteilt src/shared/projects.ts nach ihrer Schreibweise.
 */
export interface Proc {
  pid: number; ppid: number;
  /** Programmname ohne Ordner */
  name: string;
  /** Startzeit genau so, wie Claude Code sie auf diesem System als procStart in seine Statusdatei schreibt. '' = nicht lesbar */
  start: string;
  /** Dieselbe in Millisekunden seit 1970, zum Vergleichen untereinander. 0 = nicht lesbar */
  at: number;
  /** Befehlszeile, Programmdatei und Arbeitsordner: erst nach describe(), und nur, soweit dieses Konto sie lesen darf */
  cmd: string; exe: string; cwd: string;
}
export interface Listener { port: number; pid: number }
/** Was in ~/.claude/sessions/<pid>.json steht, soweit es sagt, welcher Prozess gemeint ist */
export interface SessionProc { pid: number; procStart?: unknown; pidDomain?: unknown }

export interface System {
  /** Alle Prozesse und die Ports, auf denen dieser PC lauscht, in einem Zug. Läuft alle vier Sekunden, darum sparsam und ohne den Hauptthread aufzuhalten. */
  look(): Promise<{ procs: Map<number, Proc>; ports: Listener[] }>;
  /** Ergänzt Startzeit, Befehlszeile, Programmdatei und Arbeitsordner, für alle genannten zugleich */
  describe(list: Iterable<Proc>): Promise<void>;
  /** Arbeitsordner eines einzelnen Prozesses, wo describe() ihn nicht mitliefert: Unter Windows steht er nur im Speicher des anderen Programms, darum nur gezielt fragen. '' = nicht lesbar */
  folder?(pid: number): string;
  /** Arbeitsspeicher je Claude-Prozess in MB */
  claudeMemory(): Promise<Map<number, number>>;
  /**
   * Beendet Claude-Sitzungen samt allem, was sie gestartet haben, und liefert die Nummern derer, die wirklich weg sind. Nur, wenn die Startzeit zu procStart passt:
   * Eine wiederverwendete Nummer darf nie den Falschen treffen. Ohne Startzeit geschieht nichts.
   */
  endClaude(items: SessionProc[]): Promise<number[]>;
  /** Läuft dieser Prozess noch? Unter Linux und macOS auch, ob es noch derselbe ist: Dort bleiben Statusdateien nach einem Absturz liegen, und kleine Nummern sind bald wieder vergeben. */
  running(s: SessionProc): boolean;
  findClaude(): string;
  /** Vorschläge für die Ordner, deren Unterordner Projekte sind */
  defaultRoots(): string[];
  /** Terminal ohne Claude. Mit Befehl bleibt es danach offen. name steht im Reiter, solange das Programm keinen Titel setzt. */
  shell(command?: string): { file: string; args: string[]; name: string };
  /** Was Terminals zusätzlich zur eigenen Umgebung brauchen, für cleanEnv(). Bis ready erfüllt ist, eine brauchbare Näherung. */
  env(): Record<string, string>;
  ready: Promise<void>;
  /** Programm für „docker ps“; '' = hier laufen keine Container */
  docker(procs: Map<number, Proc>): string;
  /** Unterordner für die Ordnerauswahl; '' = oberste Ebene: Laufwerke unter Windows, „/“ sonst */
  folders(dir: string): Promise<{ dir: string; parent: string; dirs: string[] }>;
  /** Löst Verknüpfungen auf und nennt die Schreibweise, die auf der Platte steht. Wirft, wenn es den Pfad nicht gibt. Damit prüft share.ts. */
  real(path: string): string;
  /** Dasselbe im Hintergrund, für Ordner auf Laufwerken, die gerade fehlen können */
  where(dir: string): Promise<string>;
  /** Kennzeichnet eine Datei als von einem anderen PC geholt, wie der Browser einen Download: Das System fragt dann nach, bevor es etwas daraus startet. Wirft nie. */
  quarantine(file: string): Promise<void>;
  /** Ordner so, wie Claude ihn später als cwd nennt: vor jeder neuen Projektkennung anwenden. Wirft nie. */
  spelling(dir: string): string;
}

let one: System | undefined;
/** Erst beim ersten Aufruf geladen: Die Systemaufrufe von Windows gibt es anderswo nicht. */
export const system = (): System => (one ??= process.platform === 'win32' ? (require('./windows') as typeof import('./windows')).windows : (require('./posix') as typeof import('./posix')).posix());
