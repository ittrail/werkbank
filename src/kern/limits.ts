/**
 * Limits des Abos. Claude Code gibt sie nur seiner Statuszeile, darum bekommt jede Sitzung, die die Werkbank startet, eine mit: Sie legt das JSON in einen Ordner und zeigt nichts an.
 * Die Einstellungen des Menschen bleiben unberührt, und eine eigene Statuszeile läuft weiter. Geht etwas schief, fehlen nur die Limits. Siehe docs/VERBRAUCH.md.
 */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Account, Limit } from '../shared/types';
import { join, LATEST } from '../shared/verbrauch';
import { replaceFile } from './schreiben';

const json = (file: string): any => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\ufeff/, '')); } catch { return undefined; } };
const isFile = (f: string | undefined): f is string => { try { return !!f && fs.statSync(f).isFile(); } catch { return false; } };

/** Führt Claude die Statuszeile mit Git Bash aus? Unter Windows nimmt es sonst PowerShell. Liegt das hier daneben, bleibt sie leer. */
export function hasBash(env: NodeJS.ProcessEnv = process.env): boolean {
  if (process.platform !== 'win32') return true;
  const of = (...p: (string | undefined)[]): string | undefined => (p[0] ? path.join(...(p as string[])) : undefined);
  return [env.CLAUDE_CODE_GIT_BASH_PATH, ...[env.ProgramFiles, env['ProgramFiles(x86)'], of(env.LOCALAPPDATA, 'Programs')].map((d) => of(d, 'Git', 'bin', 'bash.exe')),
    ...(env.PATH ?? env.Path ?? '').split(';').filter((d) => isFile(of(d, 'git.exe'))).map((d) => of(d, '..', 'bin', 'bash.exe'))].some(isFile);
}

/** Befehl, der seine Eingabe in den Ordner legt, ganz oder gar nicht, benannt nach seinem Prozess. own = Statuszeile des Menschen, bekommt dieselbe Eingabe */
export function command(dir: string, bash: boolean, own?: string): string {
  if (bash) {
    const f = `'${dir.replaceAll('\\', '/').replaceAll("'", "'\\''")}/'$$`, put = `${f}.tmp && mv -f ${f}.tmp ${f}.json`;
    return own ? `j=$(cat); printf '%s' "$j" > ${put}; printf '%s' "$j" | {\n${own}\n}` : `cat > ${put}`;
  }
  // Für PowerShell sind auch die runden Apostrophe welche
  return `$f = '${path.join(dir, '_').slice(0, -1).replace(/['\u2018-\u201b]/g, '$&$&')}' + $PID; [IO.File]::WriteAllText("$f.tmp", [Console]::In.ReadToEnd()); Move-Item -Force -LiteralPath "$f.tmp" "$f.json"`;
}

/**
 * Was eine neue Sitzung zusätzlich mitbekommt. Leer = nicht einhängen. Als Datei, nicht als Text auf der Befehlszeile: Mit npm installiert ist Claude eine claude.cmd, und an den
 * Anführungszeichen scheitert dort cmd.exe. Benannt nach dem Inhalt, darum bleibt es bei wenigen, und keine verschwindet unter einer laufenden Sitzung.
 */
export function hook(o: { dir: string; claudeDir: string; cwd: string; args: readonly string[]; bash?: boolean }): string[] {
  // Eine claude.cmd liest cmd.exe, und das zerlegt an diesen Zeichen auch einen Pfad. Lieber keine Limits als eine Sitzung, die nicht startet
  if (o.args.some((a) => a === '--settings' || a.startsWith('--settings=')) || (process.platform === 'win32' && /[&^%!|<>]/.test(o.dir))) return [];
  // Dieselbe Reihenfolge wie bei Claude. Was auf der Befehlszeile steht, geht all dem vor, darum muss die eigene hier mit hinein
  const own = [path.join(o.cwd, '.claude', 'settings.local.json'), path.join(o.cwd, '.claude', 'settings.json'), path.join(o.claudeDir, 'settings.json')].map((f) => json(f)?.statusLine).find((x) => x !== undefined && x !== null);
  const bash = o.bash ?? hasBash();
  if (own && (!bash || own.type !== 'command' || typeof own.command !== 'string')) return [];
  const text = JSON.stringify({ statusLine: { ...own, type: 'command', command: command(o.dir, bash, own?.command) } }), into = o.dir + '-statuszeile', file = path.join(into, createHash('sha256').update(text).digest('hex').slice(0, 16) + '.json');
  let there = ''; try { there = fs.readFileSync(file, 'utf8'); } catch { /* noch nicht da */ }
  if (there !== text) { fs.mkdirSync(into, { recursive: true }); replaceFile(file, text); }
  return ['--settings', file];
}

/** Wer gerade angemeldet ist. Die Mailadresse bleibt hier: Persönliche Organisationen heißen „name@firma.at's Organization“ */
export function whoami(claudeDir: string): Omit<Account, 'limits' | 'on'> {
  const a = json(process.env.CLAUDE_CONFIG_DIR ? path.join(claudeDir, '.claude.json') : path.join(path.dirname(claudeDir), '.claude.json'))?.oauthAccount, text = (x: unknown): string => (typeof x === 'string' && !x.includes('@') ? x.slice(0, 100) : '');
  const key = typeof a?.accountUuid === 'string' ? `${a.accountUuid} ${a.organizationUuid ?? ''}` : `${os.hostname()} ${claudeDir}`;
  return { id: createHash('sha256').update(key).digest('hex').slice(0, 32), name: text(a?.organizationName), plan: text(a?.planDisplayName) };
}

const KINDS = ['five_hour', 'seven_day'] as const;
export class Limits {
  readonly dir: string;
  private list: Account[] = [];
  /** Arbeitszeit bei Anthropic je Sitzung: Nur wenn sie wächst, ist auch der gemeldete Verbrauch neu. Sonst zeichnet Claude seine Statuszeile bloß noch einmal mit dem alten */
  private spent = new Map<string, number>();
  private watcher?: fs.FSWatcher;

  constructor(cache: string, private claudeDir: string, private changed: () => void) {
    this.dir = path.join(cache, 'limits');
    const old = json(this.file);
    if (Array.isArray(old)) try { this.list = join(old); } catch { /* unlesbar: Die nächste Antwort bringt neue */ }
  }
  private get file(): string { return this.dir + '.json'; }

  start(): void {
    try {
      fs.mkdirSync(this.dir, { recursive: true });
      for (const f of fs.readdirSync(this.dir)) fs.rmSync(path.join(this.dir, f), { force: true }); // Reste vom letzten Mal, ihre Zeit kennt niemand mehr
      this.watcher = fs.watch(this.dir, () => this.read());
      this.watcher.on('error', () => {});
    } catch (e) { console.error('Limits:', e); }
  }
  stop(): void { this.watcher?.close(); }

  hook(cwd: string, args: readonly string[]): string[] { try { return hook({ dir: this.dir, claudeDir: this.claudeDir, cwd, args }); } catch { return []; } }

  /** Alle Konten dieses PCs mit gültigen Werten, das angemeldete zuerst */
  accounts(): Account[] { return join(this.list); }

  read(now = Date.now()): void {
    let names: string[] = [], news = false;
    try { names = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')); } catch { return; }
    for (const n of names) {
      const file = path.join(this.dir, n), j = json(file);
      try { fs.rmSync(file, { force: true }); } catch { /* wird gerade ersetzt */ }
      if (j && this.take(j, now)) news = true;
    }
    if (!news) return;
    try { replaceFile(this.file, JSON.stringify(this.list)); } catch (e) { console.error('Limits:', e); }
    this.changed();
  }

  private take(j: any, at: number): boolean {
    const id = String(j.session_id ?? ''), spent = Number(j.cost?.total_api_duration_ms ?? NaN);
    if (this.spent.get(id) === spent) return false;
    this.spent.set(id, spent);
    if (this.spent.size > 500) this.spent.delete(this.spent.keys().next().value!);
    const limits = KINDS.flatMap((kind): Limit[] => {
      const x = j.rate_limits?.[kind], used = Number(x?.used_percentage ?? NaN), resets = Number(x?.resets_at ?? NaN) * 1000;
      return used >= 0 && resets > at && resets < at + LATEST ? [{ kind, used: Math.min(used, 1000), resets, at }] : [];
    });
    if (!limits.length) return false;
    const me = whoami(this.claudeDir), was = this.list[0], same = was?.id === me.id && limits.every((l) => was.limits.some((x) => x.kind === l.kind && x.used === l.used && x.resets === l.resets && at - x.at < 60_000));
    this.list = join([{ ...me, limits, on: [''] }, ...this.list], at);
    return !same; // Bei laufender Arbeit antwortet Claude im Sekundentakt, und die Prozente bleiben gleich
  }
}
