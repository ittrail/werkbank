/** Was das Programm beisteuert, in dem der Kern läuft: die Desktop-App oder der Dienst ohne Fenster. Die Begründungen stehen in docs/KERN.md. */
import type { TermExit, TermInfo } from '../shared/api';
import type { Msg } from '../shared/i18n';
import type { RecorderState, RemoteState, State } from '../shared/types';
import type { FromHost, ToHost } from './terminal-host';

export interface Umgebung {
  /** Datenordner, in der Desktop-App ~/Werkbank */
  dir: string;
  version: string;
  /** Gebündelte Datei des Hintergrund-Threads (src/kern/indexer.ts) */
  indexer: string;
  /** Gebündelte Datei der Threads, die Tokens zählen und in Antworten suchen (src/kern/zaehler.ts). Fehlt = Beides gibt es nicht */
  counter?: string;
  /** Startet einen Terminalprozess (src/kern/terminal-host.ts): in Electron mit utilityProcess, unter Node mit nodeHost() */
  terminalHost(): HostProcess;
  /** Geheimnisse, an dieses Konto gebunden. '' = geht nicht, dann gibt es keine Verbindungen und kein gespeichertes Passwort */
  encrypt(text: string): string;
  decrypt(blob: string): string;
  /** In den Papierkorb; gibt es keinen, an einen Ort, von dem man es zurückholen kann. Gelöscht wird hier nie */
  trash(path: string): Promise<void>;
  /** Vorschaubild als JPEG oder PNG, höchstens size Pixel breit und hoch. Bilder aus dem Chat kommen als Inhalt statt als Pfad, Dateien für Gegenstellen als Pfad einer Kopie, die danach verschwindet. undefined = keines */
  thumb(source: string | Buffer, size: number): Promise<Buffer | undefined>;
  /** Kann aus einer Datei mit dieser Endung (klein, ohne Punkt) ein Vorschaubild werden? Erst dann kopiert der Kern sie für eine Gegenstelle. Fehlt = Bilder, PDF, Video und Office */
  thumbs?(ext: string): boolean;
  /** Sprachen des Systems, beste zuerst */
  languages(): string[];
  /** Region des Systems, etwa de-AT, für Datum und Zahlen */
  region(): string | undefined;
  /** Schaut gerade ein Mensch hier auf dieses Programm (Fenster vorne)? Der Dienst: nie */
  attended(): boolean;
  /** Ist das Fenster zu sehen, wenn auch vielleicht nicht vorne? Dann parkt nichts, was darin offen ist. Der Dienst: nie */
  visible(): boolean;
  /** Schaut hier gerade niemand hin? Dann wird nach Apps und Speicher nur gesehen, solange eine Gegenstelle verbunden ist. Fenster verkleinert; der Dienst: immer */
  resting(): boolean;
  /** false = bedient andere, wählt selbst niemanden an: der Dienst, vor dem niemand sitzt, der etwas von drüben sehen wollte. Fehlt = wählt an */
  dials?: boolean;
  /** Steht in jedem Terminal, das dieser Kern startet. Der Dienst nennt darin seine Prozessnummer, damit ihn niemand aus einem seiner eigenen Terminals heraus beendet. Fehlt = nichts */
  terminalEnv?: Readonly<Record<string, string>>;
  /** Der Recorder der Desktop-App; der Dienst hat keinen */
  recorder?: { readonly state: RecorderState; /** Nimmt er gerade in diesen Ordner auf? */ recording(dir: string): boolean };
  /** Nur zum Messen in Tests: Abschnitte des Starts und was jede Runde kostet */
  trace?(kind: 'start' | 'push', text: string): void;
  on: KernEvents;
}

/** Ein Terminalprozess, egal wer ihn gestartet hat. UtilityProcess von Electron passt ohne Umweg */
export interface HostProcess {
  postMessage(m: ToHost): void;
  on(e: 'message', f: (m: FromHost) => void): unknown;
  once(e: 'exit', f: () => void): unknown;
  kill(): unknown;
}

/** Was die eigene Oberfläche erfährt. Jedes Programm nimmt nur, was es braucht: der Dienst remote und toast */
export interface KernEvents {
  /** Geänderte Teile des gemischten Standes */
  patch?(p: Partial<State>): void;
  /** left wie bei Api.onTermData */
  termData?(ptyId: string, data: string, left?: number, whole?: boolean): void;
  termExit?(e: TermExit): void;
  termInfo?(t: TermInfo): void;
  /** Jemand bestimmt die Größe dieses Terminals; mine = sie gehört wieder diesem Fenster */
  termSize?(e: { ptyId: string; cols: number; rows: number; mine: boolean; by: string }): void;
  toast?(kind: 'info' | 'error', text: Msg): void;
  /** Eine Aufnahme ist vollständig bei ihrer Gegenstelle angekommen */
  recorded?(meetingId: string, projectId: string): void;
  /** Verbindungen haben sich geändert: Kopplung, Gegenstellen, Proxy */
  remote?(r: RemoteState): void;
  /** Die Sprache steht fest oder hat gewechselt; t() antwortet ab jetzt in der neuen */
  language?(): void;
}
