import fs from 'node:fs';
import path from 'node:path';
import type { Contact, Link, RecorderOptions, Settings, Trouble } from '../shared/types';
import type { PlanDb } from './planer';
import { JsonFile } from './speicher';
import { system } from './system';
import type { Umgebung } from './umgebung';

/** Wem ein Ordner unter „Projekte“ gehört. Nur ein Zeilenende fällt weg, falls jemand die Datei von Hand gespeichert hat: Unter Linux darf ein Ordnername mit einem Leerzeichen enden. */
export const ownerOf = (dir: string): string => fs.readFileSync(path.join(dir, '.projekt'), 'utf8').replace(/\r?\n$/, '');

/** Alles, was der Mensch selbst angelegt oder entschieden hat. Gefundenes steht im Index-Cache und ist jederzeit neu aufbaubar. */
export interface Db extends PlanDb {
  projects: Record<string, { name?: string; root?: string; dirs?: string[]; hue?: number; pinned?: boolean; hidden?: boolean; manual?: boolean }>;
  sessionProject: Record<string, string>;
  keep: Record<string, boolean>;
  hiddenSessions: Record<string, boolean>;
  /** Zugeteilte Farbe je Projekt; eine selbst gewählte steht in projects */
  hues: Record<string, number>;
  attention: Record<string, { reason: 'waiting' | 'done'; at: number; /** Werkbank hat die Sitzung selbst geparkt: bleibt stehen, bis du sie angesehen hast */ sticky?: boolean }>;
  lost: { at: number; ids: Record<string, 'busy' | 'idle'> } | null;
  contacts: Contact[];
  links: Link[];
  linkPins: Record<string, boolean>;
  linkHidden: Record<string, boolean>;
  assetHidden: Record<string, boolean>;
  sites: Record<string, { projectId?: string; name?: string; url?: string; manual?: boolean; hidden?: boolean; password?: string; passwordAt?: number }>;
  meetingLinks: { projectId: string; dir: string }[];
  settings: Partial<Settings>;
  layout: unknown;
  /** Dateien, die beim Start beschädigt waren, bis der Hinweis gelesen ist */
  damaged: Trouble[];
  window?: { x: number; y: number; width: number; height: number; maximized: boolean };
}

const EMPTY: Db = {
  projects: {}, sessionProject: {}, keep: {}, hiddenSessions: {}, hues: {}, attention: {}, lost: null, contacts: [], links: [], linkPins: {}, linkHidden: {},
  assetHidden: {}, sites: {}, meetingLinks: [], plans: {}, goOn: {}, settings: {}, layout: null, damaged: [],
};

export const DEFAULT_RECORDER: RecorderOptions = { loopback: '', mic: '', format: 'mp3', aec: true, noise: true, inputLog: false, cursor: true, fps: 10 };

export class Store {
  readonly dir: string;
  readonly disk: JsonFile<Db>;

  constructor(private u: Pick<Umgebung, 'dir' | 'encrypt' | 'decrypt' | 'region'>) {
    this.dir = u.dir;
    fs.mkdirSync(this.dir, { recursive: true });
    this.disk = new JsonFile(path.join(this.dir, 'werkbank.json'), EMPTY);
    // Neu fragt Claude nach, bevor es etwas tut. Nach einem Schaden auch: Was vorher galt, weiß dann niemand mehr
    if (this.isNew || this.disk.lost.has('settings')) this.db.settings.claudeArgs ??= '';
  }

  get db(): Db { return this.disk.data; }
  get isNew(): boolean { return this.disk.isNew; }
  get openFile(): string { return path.join(this.dir, 'cache', 'offen.json'); }
  get cacheFile(): string { return path.join(this.dir, 'cache', 'index.json'); }

  /** Vorgaben, die auf der Platte nachsehen. Der Stand braucht sie für jede Sitzung, darum ein paar Sekunden lang gemerkt */
  private found = { at: 0, claudePath: '', roots: [] as string[] };
  private get defaults(): { claudePath: string; roots: string[] } {
    if (Date.now() - this.found.at > 5000) this.found = { at: Date.now(), claudePath: system().findClaude(), roots: system().defaultRoots() };
    return this.found;
  }

  get settings(): Settings {
    const s = this.db.settings;
    return {
      claudePath: s.claudePath || this.defaults.claudePath,
      claudeArgs: s.claudeArgs ?? '--dangerously-skip-permissions', // Fehlt der Eintrag, ist die Datei von 1.2.1 oder früher. Dort war das die Vorgabe, und dabei bleibt es
      parkAfterMinutes: s.parkAfterMinutes ?? 30,
      roots: s.roots ?? this.defaults.roots,
      theme: s.theme ?? 'auto',
      fontSize: s.fontSize ?? 14,
      notify: s.notify ?? 'symbol',
      autostart: s.autostart ?? false,
      language: s.language ?? 'auto',
      region: this.u.region(),
      dataDir: this.dir,
      recorder: { ...DEFAULT_RECORDER, ...s.recorder },
    };
  }

  /** Was nebenbei anfällt: gleich danach, wirft nie */
  save(): void { this.disk.save(); }
  /** Was ein Mensch geändert hat: sofort. Wirft Unsaved, wenn es nicht auf die Platte geht */
  keep<V>(value?: V): V { this.disk.save(); return this.disk.keep(value); }
  close(): void { this.disk.save(); this.disk.close(); }

  /** Ablage eines Projekts; der Ordnername bleibt lesbar, damit man ihn auch im Explorer findet. */
  projectDir(projectId: string, name: string, sub: 'Assets' | 'Meetings'): string {
    const safe = name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/[. ]+$/, '') || 'Projekt';
    // Zwei Projekte können gleich heißen; .projekt hält fest, wem der Ordner gehört
    for (let n = 1; ; n++) {
      const base = path.join(this.dir, 'Projekte', n > 1 ? `${safe} (${n})` : safe), owner = path.join(base, '.projekt');
      if (fs.existsSync(owner) ? ownerOf(base) !== projectId : fs.existsSync(base)) continue;
      fs.mkdirSync(path.join(base, sub), { recursive: true });
      // Ein Ordner ohne Besitzer bliebe für immer liegen, und das Projekt bekäme beim nächsten Mal einen zweiten
      try { fs.writeFileSync(owner, projectId); } catch (e) { fs.rmSync(owner, { force: true }); fs.rmdirSync(path.join(base, sub)); fs.rmdirSync(base); throw e; }
      return path.join(base, sub);
    }
  }

  encrypt(text: string): string { return this.u.encrypt(text); }
  decrypt(blob: string | undefined): string { return blob ? this.u.decrypt(blob) : ''; }
}
