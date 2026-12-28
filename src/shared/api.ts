import type { Recording } from './env';
import type { Msg } from './i18n';
import type { AnswerHit, Contact, FileList, History, Link, PeerSystem, PlanInput, Project, SearchHit, Settings, ShareRule, State, Trouble, Usage } from './types';

export interface Size { cols: number; rows: number }
export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: Msg };

export interface TermExit {
  ptyId: string; sessionId: string; code: number; early: boolean;
  /** Der andere PC zeigt es nicht mehr: Sein Projekt ist nicht mehr freigegeben, oder es ging unbemerkt zu Ende. Kommt es wieder, folgt sein ganzer Inhalt */
  away?: true;
}
export interface TermInfo { id: string; kind: 'claude' | 'shell'; sessionId: string; projectId: string; name: string; icon: string; exited: boolean }

/** Schnittstelle zwischen Oberfläche und Hauptprozess. Mehr kann die Oberfläche nicht. */
export interface Api {
  state(): Promise<State>;
  onPatch(fn: (p: Partial<State>) => void): void;
  /** left = so viel Verlauf folgt nach diesem Stück noch, undefined = es läuft. whole = das bisher Geschriebene nach showTerm; was davor ankam, steht schon darin */
  onTermData(fn: (ptyId: string, data: string, left?: number, whole?: boolean) => void): void;
  onTermExit(fn: (e: TermExit) => void): void;
  onTermInfo(fn: (t: TermInfo) => void): void;
  /** Jemand anderes bestimmt gerade die Größe dieses Terminals; mine = sie gehört wieder diesem Fenster */
  onTermSize(fn: (e: { ptyId: string; cols: number; rows: number; mine: boolean; by: string }) => void): void;
  onPreview(fn: (uid: number, jpg: string) => void): void;
  onToast(fn: (kind: 'info' | 'error', text: Msg) => void): void;
  onShortcut(fn: (name: string) => void): void;
  onOpenUrl(fn: (url: string, fromWebContents: number) => void): void;
  onOpenSession(fn: (sessionId: string) => void): void;
  onRecorded(fn: (meetingId: string, projectId: string) => void): void;

  /** Läuft sie schon, geht prompt hinaus wie bei submit. pasted: Er steht im Eingabefeld, abgeschickt ist er nicht. Bei ok: false ist er nirgends angekommen */
  openSession(o: { sessionId: string; prompt?: string } & Size): Promise<Result<{ ptyId: string; pasted?: true }>>;
  newSession(o: { projectId: string; cwd: string; prompt?: string } & Size): Promise<Result<{ ptyId: string; sessionId: string }>>;
  openShell(o: { projectId: string; cwd: string; command?: string } & Size): Promise<Result<{ ptyId: string }>>;
  park(sessionIds: string[]): Promise<number>;
  endExternal(sessionIds: string[]): Promise<string[]>;
  terms(): Promise<TermInfo[]>;
  write(ptyId: string, data: string): void;
  /** Schickt Claude einen Auftrag: einfügen und Enter. pasted = Er steht im Eingabefeld, ist aber nicht abgeschickt. Wirft es, ist nichts geschrieben. */
  submit(ptyId: string, text: string): Promise<'sent' | 'pasted'>;
  resize(ptyId: string, cols: number, rows: number): void;
  /**
   * Schickt das bisher Geschriebene als onTermData mit whole. Als Antwort auf einen Aufruf nähme es eine andere Leitung als die laufende Ausgabe und überholte sie, wenn das Fenster
   * beschäftigt ist: Dann stand etwas doppelt da oder fehlte.
   */
  showTerm(ptyId: string): void;
  replay(ptyId: string): Promise<string>;
  /** Vor replay fragen: true = Es läuft erst seit eben, und noch hat niemand hingesehen. Dann ist replay kein Verlauf, das Programm wartet noch auf Antworten des Terminals. */
  firstLook(ptyId: string): Promise<boolean>;
  /** Build des Windows auf diesem PC, 0 = ein anderes System */
  windowsBuild(): number;
  /** Betriebssystem dieses Fensters */
  system(): PeerSystem;
  /** Ob dieser PC aufnehmen kann, und wenn nicht, ob es an der Sitzung liegt */
  recording(): Recording;
  closeTerm(ptyId: string): void;
  /** Welche Terminals gerade zu sehen sind und welche Sitzung den Blick hat. */
  viewing(ptyIds: string[], sessionId: string): void;

  history(sessionId: string, before?: number): Promise<History>;
  /** Verlauf eines Subagents dieser Sitzung (Turn.agents). Der erste Eintrag ist immer sein Auftrag, auch in jedem früheren Abschnitt (before): Wer Abschnitte aneinanderhängt, lässt ihn dort weg, wo schon einer steht. Leer = Es gibt ihn nicht mehr */
  agentHistory(sessionId: string, agentId: string, before?: number): Promise<History>;
  search(q: string): Promise<SearchHit[]>;
  /** Sucht in Claudes Antworten, höchstens drei Treffer je Sitzung, neueste zuerst. Eine neue Frage bricht die laufende ab, und die liefert dann [] */
  searchAnswers(q: string): Promise<AnswerHit[]>;
  /** Tokens eines Rechners, '' = dieser. edges = Grenzen der Abschnitte, aufsteigend, 2 bis 400. Von anderen nur, was sie freigeben */
  usage(peerId: string, edges: number[]): Promise<Usage>;
  seen(sessionId: string): void;
  setKeep(sessionId: string, keep: boolean): void;
  /** „Weitermachen, sobald das Limit neu beginnt“, nur für eine Sitzung mit limit und nur für diesen einen Halt */
  setGoOn(sessionId: string, on: boolean): Promise<Result>;
  moveSession(sessionId: string, projectId: string): void;
  hideSession(sessionId: string): void;
  /** Holt das zuletzt Entfernte mit dieser Kennung zurück. */
  undo(id: string): void;
  dismissLost(): void;
  /** Hinweis auf eine beschädigte Datei gelesen */
  dismissTrouble(file: Trouble['file']): void;
  /** Zahl am Taskleistensymbol, fertig gezeichnet */
  badge(n: number, png: string): void;

  /** Legt einen Zeitplan an oder ändert ihn. ok: false nennt, was daran nicht stimmt */
  savePlan(p: PlanInput): Promise<Result<{ id: string }>>;
  /** Schaltet ihn ein oder aus */
  setPlan(id: string, on: boolean): Promise<Result>;
  /** Mit undo(id) kommt er zurück */
  removePlan(id: string): void;

  createProject(o: { name: string; root: string }): Promise<string>;
  updateProject(id: string, p: Partial<Pick<Project, 'name' | 'dirs' | 'hue' | 'pinned' | 'hidden'>>): void;
  cwds(projectId: string): Promise<string[]>;
  pickFolder(start?: string): Promise<string>;

  pickAssets(projectId: string): Promise<number>;
  addAssets(projectId: string, paths: string[]): Promise<string[]>;
  pasteImage(projectId: string): Promise<string>;
  clipboardText(): Promise<string>;
  assetText(id: string): Promise<string>;
  /** Pfad des Assets. Mit Sitzung: ein Pfad, den der Agent dieser Sitzung lesen kann, notfalls eine Kopie auf seinem PC. */
  assetFile(id: string, forSessionId?: string): Promise<string>;
  /** Ordner im Projekt, nur zum Ansehen. dir = voller Pfad, '' = Hauptordner. Außerhalb der Ordner des Projekts ist die Antwort leer */
  listFiles(projectId: string, dir: string): Promise<FileList>;
  /** Text einer Datei im Projekt, höchstens die ersten 1,5 MB. Bilder, Ton und alles andere kommen über wb://file/<Projekt>/<Pfad> */
  fileText(projectId: string, path: string): Promise<string>;
  /** Öffnet sie im Standardprogramm; von einem anderen PC eine Kopie, und nie etwas, das sich ausführen lässt */
  openFile(projectId: string, path: string): void;
  hideAsset(id: string): void;
  openAsset(id: string): void;
  revealAsset(id: string): void;

  saveLink(l: Partial<Link> & { projectId: string; url: string }): void;
  pinLink(id: string, pinned: boolean): void;
  removeLink(id: string): void;

  saveSite(s: { id?: string; projectId: string; name: string; url: string; password?: string }): void;
  removeSite(id: string): void;
  sitePassword(id: string): Promise<string>;
  copySitePassword(id: string): Promise<boolean>;
  unlockSite(id: string, webContentsId: number): Promise<boolean>;

  saveContact(c: Contact): void;
  removeContact(id: string): void;

  linkMeeting(projectId: string): Promise<string>;
  removeMeeting(id: string): Promise<boolean>;
  meetingProtocol(id: string): Promise<string>;
  meetingText(id: string): Promise<string>;
  revealMeeting(id: string): void;
  renameMeeting(id: string, name: string): Promise<Result<{ id: string }>>;

  recorderOpen(): void;
  recorderClose(): void;
  recorderStart(projectId: string): void;
  recorderCmd(cmd: 'stop' | 'add_region' | 'screenshot' | 'attention' | 'devices'): void;
  recorderRemoveRegion(uid: number): void;
  recorderEditShot(id: string): void;

  saveSettings(p: Partial<Settings>): void;
  loadLayout(): Promise<unknown>;
  saveLayout(l: unknown): void;
  copy(text: string): void;
  openExternal(url: string): void;
  revealPath(p: string): void;
  setTheme(dark: boolean): void;
  pathOf(file: File): string;

  /** Verbindungen zu anderen Werkbanken ein- oder ausschalten; aus = nichts geht nach außen */
  remoteEnable(on: boolean): void;
  /** code = Zugangscode des Proxys, '' entfernt ihn */
  remoteSetup(p: { deviceName?: string; proxy?: string; code?: string }): Promise<Result>;
  /** Legt eine Einladung an. Der Link steht danach in state.remote.pairing. */
  remoteInvite(share: ShareRule): Promise<Result<{ link: string }>>;
  /** Tritt mit einem Link bei */
  remoteJoin(link: string, share: ShareRule): Promise<Result>;
  /** Antwort auf den Zahlenvergleich */
  remoteConfirm(same: boolean): void;
  remoteCancelPairing(): void;
  remoteUpdate(peerId: string, p: { name?: string; color?: string; share?: ShareRule }): void;
  /** Hebt die Verbindung für beide Seiten auf, sofort und auch, wenn die andere gerade offline ist */
  remoteRemove(peerId: string): void;
  /** Ein Magic Link wurde angeklickt, während Werkbank lief oder um sie zu starten */
  onJoinLink(fn: (link: string) => void): void;
  /** Adresse, unter der eine Web-App des Projekts von diesem PC aus erreichbar ist; öffnet bei entfernten Projekten den Tunnel */
  localUrl(projectId: string, url: string): Promise<string>;
  /** Unterordner auf dem PC des Projekts oder der Gegenstelle, für die Ordnerauswahl dort */
  folders(target: { projectId?: string; peerId?: string }, dir: string): Promise<{ dir: string; parent: string; dirs: string[] }>;
}
