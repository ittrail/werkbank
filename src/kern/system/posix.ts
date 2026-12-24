/**
 * Linux und macOS. Linux nennt alles unter /proc, macOS über ps und lsof. Läuft in Containern und neben Prozessen, die dieses Konto nicht lesen darf:
 * Was fehlt, bleibt leer, und nichts davon wirft.
 */
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { resolved } from '../../shared/projects';
import type { Listener, Proc, SessionProc, System } from './index';

const mac = process.platform === 'darwin', wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const proc = (pid: number, ppid: number, name: string, start: string, at: number, exe = ''): Proc => ({ pid, ppid, name, start, at, cmd: '', exe, cwd: '' });
const attempt = <T>(f: () => T, none: T): T => { try { return f(); } catch { return none; } };
const usable = (file: string): boolean => attempt(() => { fs.accessSync(file, fs.constants.X_OK); return fs.statSync(file).isFile(); }, false);

/** Lesen in Scheiben: Nach ein paar Millisekunden kommt erst wieder alles andere dran. */
function slices(): () => Promise<void> | undefined {
  let since = performance.now();
  return () => (performance.now() - since < 4 ? undefined : new Promise((r) => setImmediate(() => { since = performance.now(); r(); })));
}

/* ---------------------------------------------------------------- Linux: /proc */

/** Linux nennt einen Prozess wie seinen Hauptfaden, und den nennt Node ab 24 „MainThread“, solange sich das Programm nicht selbst einen Titel gibt. Dann zählt die Programmdatei */
const nameFor = (pid: number, name: string): string => (name === 'MainThread' && path.basename(attempt(() => fs.readlinkSync(`/proc/${pid}/exe`), '').replace(/ \(deleted\)$/, ''))) || name;
/** /proc/<pid>/stat. Der Name steht in Klammern und darf selbst Klammern und Leerzeichen enthalten. */
function stat(pid: number | 'self'): Proc | undefined {
  try {
    const s = fs.readFileSync(`/proc/${pid}/stat`, 'utf8'), a = s.indexOf('('), z = s.lastIndexOf(')'), f = s.slice(z + 2).split(' '), id = Number(s.slice(0, a));
    if (f[0] === 'Z' || f[0] === 'X') return dead(id);
    return proc(id, Number(f[1]), nameFor(id, s.slice(a + 1, z)), f[19], epoch() + Number(f[19]) * TICK);
  } catch { return undefined; }
}
/** Ein Zombie läuft nicht mehr, nur seine Nummer ist noch nicht abgeholt: ohne Startzeit, damit er nie für den gesuchten Prozess gehalten wird */
const dead = (pid: number): Proc => proc(pid, 0, '', '', 0);
const TICK = 10; // USER_HZ ist auf allen Plattformen, auf denen Node läuft, 100
let offset: number | undefined;
/** Wann die Uhr der Startzeiten bei null stand. An diesem Prozess abgelesen, denn /proc/uptime und btime gehören in manchen Containern dem Container und die Startzeiten dem Wirt. */
function epoch(): number {
  if (offset === undefined) { offset = 0; const own = stat('self'); offset = own ? Date.now() - process.uptime() * 1000 - Number(own.start) * TICK : 0; }
  return offset;
}

async function linuxProcs(only?: number[]): Promise<Map<number, Proc>> {
  const out = new Map<number, Proc>(), next = slices(), pids = only ?? (await fs.promises.readdir('/proc').catch(() => [])).filter((n) => /^\d+$/.test(n)).map(Number);
  for (const pid of pids) { const p = stat(pid); if (p && (only || p.start)) out.set(pid, p); await next(); }
  return out;
}

/** Socket-Nummer → Prozess. Dafür müssen alle offenen Dateien aller eigenen Prozesse durchgesehen werden, darum nur, wenn ein neuer Port auftaucht. pid 0 = nicht zu finden, erst nach einer Weile wieder fragen */
const sockets = new Map<string, { pid: number; start: string; at: number }>();
async function linuxPorts(procs: Map<number, Proc>): Promise<Listener[]> {
  const open: { port: number; inode: string }[] = [], me = process.getuid!();
  for (const f of ['tcp', 'tcp6']) {
    const table = await fs.promises.readFile(`/proc/net/${f}`, 'latin1').catch(() => ''); // ohne IPv6 fehlt die zweite
    for (const m of table.matchAll(/^\s*\d+: [0-9A-F]+:([0-9A-F]{4}) [0-9A-F]+:0000 0A \S+ \S+ \S+ +(\d+) +\d+ (\d+)/gm)) if (me === 0 || Number(m[2]) === me) open.push({ port: parseInt(m[1], 16), inode: m[3] });
  }
  const live = new Set(open.map((o) => o.inode)), now = Date.now();
  for (const [i, s] of sockets) if (!live.has(i) || (s.pid ? procs.get(s.pid)?.start !== s.start : now - s.at > 60_000)) sockets.delete(i);
  const missing = new Set([...live].filter((i) => !sockets.has(i))), next = slices();
  // Älteste zuerst: Kinder erben offene Sockets, gehören tun sie dem, der sie geöffnet hat. systemd hält Ports nur für andere
  if (missing.size) for (const p of [...procs.values()].filter((x) => !(x.pid === 1 && /^(systemd|init)$/.test(x.name))).sort((a, b) => a.at - b.at)) {
    for (const fd of attempt(() => fs.readdirSync(`/proc/${p.pid}/fd`), [])) {
      const i = attempt(() => /^socket:\[(\d+)\]$/.exec(fs.readlinkSync(`/proc/${p.pid}/fd/${fd}`))?.[1], undefined);
      if (i && missing.delete(i)) sockets.set(i, { pid: p.pid, start: p.start, at: now });
      await next();
    }
    if (!missing.size) break;
    await next();
  }
  for (const i of missing) sockets.set(i, { pid: 0, start: '', at: now });
  return open.flatMap(({ port, inode }) => { const s = sockets.get(inode); return s?.pid ? [{ port, pid: s.pid }] : []; });
}

async function linuxDescribe(list: Proc[]): Promise<void> {
  await Promise.all(list.map(async (p) => {
    // Nicht im Hauptthread: Bei einem Prozess, der gerade auf Speicher wartet, hängt das Lesen der Befehlszeile
    const args = (await fs.promises.readFile(`/proc/${p.pid}/cmdline`, 'utf8').catch(() => '')).split('\0').filter(Boolean), link = (n: string): Promise<string> => fs.promises.readlink(`/proc/${p.pid}/${n}`).catch(() => '');
    p.cmd = args.map((a) => (/\s/.test(a) && args.length > 1 ? `"${a}"` : a)).join(' ');
    [p.exe, p.cwd] = (await Promise.all([link('exe'), link('cwd')])).map((f) => f.replace(/ \(deleted\)$/, ''));
  }));
}

/* ---------------------------------------------------------------- macOS: ps und lsof */

/** Ausgabe eines Hilfsprogramms; undefined = es lief nicht. Ein Fehlercode zählt nicht: ps und lsof melden so auch, dass eine der Nummern fehlt. */
const run = (file: string, args: string[], ms = 10_000): Promise<string | undefined> => new Promise((ok) => {
  // Mit fester Sprache und Zeitzone: Claude hält die Startzeit genau so fest, in Weltzeit und auf Englisch. Ohne UTF-8 schrieben beide statt „ü“ dessen Bytes
  execFile(file, args, { env: { LC_CTYPE: 'UTF-8', TZ: 'UTC' }, timeout: ms, maxBuffer: 64 * 2 ** 20 }, (e, out) => ok(e && (e.killed || typeof e.code !== 'number') ? undefined : out));
});
const oneSpace = (s: string): string => s.trim().replace(/\s+/g, ' ');
const rss = new Map<number, number>();

async function macProcs(only?: number[]): Promise<Map<number, Proc> | undefined> {
  if (only && !only.length) return new Map();
  const text = await run('/bin/ps', [...(only ? ['-p', only.join()] : ['-ax']), '-ww', '-o', 'pid=,ppid=,stat=,rss=,lstart=,comm=']);
  if (text === undefined) return undefined;
  const out = new Map<number, Proc>();
  if (!only) rss.clear();
  for (const m of text.matchAll(/^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\d+)\s+(\w{3}\s+\w{3}\s+\d+\s+[\d:]{8}\s+\d{4})\s+(.*)$/gm)) {
    if (m[3][0] === 'Z') { if (only) out.set(Number(m[1]), dead(Number(m[1]))); continue; }
    const start = oneSpace(m[5]), comm = m[6].trim();
    out.set(Number(m[1]), proc(Number(m[1]), Number(m[2]), comm.split('/').pop()!, start, Date.parse(start + ' UTC') || 0, comm.startsWith('/') ? comm : ''));
    rss.set(Number(m[1]), Number(m[4]));
  }
  return out;
}
/** Ausgabe von lsof -F: eine Zeile je Feld, p = Prozess, n = Name; ein Backslash darin steht doppelt */
function* fields(text = ''): Generator<{ pid: number; name: string }> {
  let pid = 0;
  for (const l of text.split('\n')) if (l[0] === 'p') pid = Number(l.slice(1)); else if (l[0] === 'n') yield { pid, name: l.slice(1).replace(/\\([\\nt])/g, (_m, c) => (c === 'n' ? '\n' : c === 't' ? '\t' : c)) };
}
async function macPorts(): Promise<Listener[]> {
  const seen = new Map<string, Listener>();
  for (const { pid, name } of fields(await run('/usr/sbin/lsof', ['-nP', '-iTCP', '-sTCP:LISTEN', '-Fpn']))) { const port = Number(/:(\d+)$/.exec(name)?.[1]); if (port) seen.set(`${port}/${pid}`, { port, pid }); }
  return [...seen.values()];
}
/** Befehlszeile und Ordner ändern sich nicht mehr, sobald ein Programm läuft: je Prozess nur einmal fragen */
const known = new Map<string, Pick<Proc, 'cmd' | 'cwd'>>(), nameOf = (p: Proc): string => `${p.pid} ${p.start} ${p.name}`;
async function macDescribe(list: Proc[]): Promise<void> {
  const fresh = list.filter((p) => !known.has(nameOf(p))), pids = fresh.map((p) => p.pid).join();
  if (fresh.length) {
    const [cmds, cwds] = await Promise.all([run('/bin/ps', ['-ww', '-o', 'pid=,command=', '-p', pids]), run('/usr/sbin/lsof', ['-nP', '-a', '-d', 'cwd', '-Fpn', '-p', pids])]);
    const cmd = new Map([...(cmds ?? '').matchAll(/^\s*(\d+)\s+(.*)$/gm)].map((m) => [Number(m[1]), m[2]])), cwd = new Map([...fields(cwds)].map((f) => [f.pid, f.name]));
    if (known.size > 5000) known.clear();
    for (const p of fresh) if (cmd.has(p.pid)) known.set(nameOf(p), { cmd: cmd.get(p.pid)!, cwd: cwd.get(p.pid) ?? '' });
  }
  for (const p of list) Object.assign(p, known.get(nameOf(p)));
}

/* ---------------------------------------------------------------- Prozesse */

const read = (only?: number[]): Promise<Map<number, Proc> | undefined> => (mac ? macProcs(only) : linuxProcs(only));
let last = new Map<number, Proc>();
const describe = async (list: Iterable<Proc>): Promise<void> => (mac ? macDescribe : linuxDescribe)([...list]);
async function look(): Promise<{ procs: Map<number, Proc>; ports: Listener[] }> {
  if (!mac) { const procs = await linuxProcs(); return { procs, ports: await linuxPorts(procs) }; }
  const [procs = new Map<number, Proc>(), ports] = await Promise.all([macProcs(), macPorts()]);
  last = procs;
  return { procs, ports };
}

const up = (pid: number): boolean => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } };
/** Eine Statusdatei aus einem Container, der sich ~/.claude mit dem Wirt teilt, meint eine Nummer aus seiner eigenen Zählung: „linux:…:pid:[4026532408]“ */
const ownSpace = attempt(() => (mac ? '' : fs.readlinkSync('/proc/self/ns/pid')), '');
function elsewhere(s: SessionProc): boolean {
  if (typeof s.pidDomain !== 'string' || !s.pidDomain) return false;
  const space = /pid:\[\d+\]$/.exec(s.pidDomain)?.[0];
  return !s.pidDomain.startsWith(process.platform) || (!!space && !!ownSpace && space !== ownSpace);
}
const startOf = (s: SessionProc): string => (typeof s.procStart === 'string' || typeof s.procStart === 'number' ? oneSpace(String(s.procStart)) : '');
const same = (s: SessionProc, p: Proc | undefined): p is Proc => !!p && !!p.start && startOf(s) === p.start && !elsewhere(s);

function running(s: SessionProc): boolean {
  if (elsewhere(s) || !up(s.pid)) return false;
  if (!startOf(s)) return true;
  if (!mac) return same(s, stat(s.pid));
  // Unter macOS kostet die Nachfrage ein Hilfsprogramm. Es genügt der letzte Blick: Eine alte Nummer gehört dort längst jemand anderem
  const p = last.get(s.pid);
  return !p || same(s, p);
}

/** claude selbst, auch als versions/2.1.352 oder als Skript, das node ausführt */
const isClaude = (p: Proc): boolean => /^claude(\.exe)?$/i.test(p.name) || /(^|\/)claude(\.exe)?$|\/claude\/versions\//i.test(p.exe) || /^\S*(\/|^)claude(\s|$)|@anthropic-ai\/claude-code/i.test(p.cmd);

async function claudeMemory(): Promise<Map<number, number>> {
  const all = [...((await read())?.values() ?? [])], odd = all.filter((p) => /^\d+\.\d+\.\d+/.test(p.name)), out = new Map<number, number>();
  if (odd.length) await describe(odd);
  for (const p of all) {
    if (!isClaude(p)) continue;
    const kb = mac ? rss.get(p.pid) : Number(attempt(() => /^VmRSS:\s+(\d+)/m.exec(fs.readFileSync(`/proc/${p.pid}/status`, 'utf8'))?.[1], undefined));
    if (kb) out.set(p.pid, Math.round(kb / 1024));
  }
  return out;
}

/** Alle Kindprozesse. Ein Kind, das älter ist als sein Elternprozess, trägt nur eine wiederverwendete Nummer. Werkbank selbst zählt nie dazu, auch wenn die Sitzung sie gestartet hat. */
function descendants(root: Proc, all: Map<number, Proc>): Proc[] {
  const kids = new Map<number, Proc[]>(), out = new Map<number, Proc>();
  for (const p of all.values()) if (p.pid !== p.ppid) { const l = kids.get(p.ppid); if (l) l.push(p); else kids.set(p.ppid, [p]); }
  const walk = (p: Proc): void => { for (const k of kids.get(p.pid) ?? []) if (k.pid !== process.pid && k.pid !== root.pid && !out.has(k.pid) && k.at && k.at >= p.at) { out.set(k.pid, k); walk(k); } };
  walk(root);
  return [...out.values()];
}

/** Bittet erst (SIGTERM), dann beendet es hart. Vor jedem Signal steht die Frage, ob unter der Nummer noch derselbe Prozess läuft. Liefert, wer wirklich weg ist. */
async function finish(list: Proc[], patience: number): Promise<Set<number>> {
  const gone = new Set<number>(), left = (): Proc[] => list.filter((p) => !gone.has(p.pid));
  /** Merkt sich, wer weg ist, und liefert, wer nachweislich noch derselbe ist. Kann das System gerade nicht antworten, gilt niemand als weg und niemand als gefunden */
  const check = async (): Promise<Proc[]> => {
    for (const p of left()) if (!up(p.pid)) gone.add(p.pid);
    const now = (await read(left().map((p) => p.pid))) ?? new Map<number, Proc>();
    for (const p of left()) if (now.has(p.pid) && now.get(p.pid)!.start !== p.start) gone.add(p.pid);
    return left().filter((p) => now.has(p.pid));
  };
  for (const [signal, ms] of [['SIGTERM', patience], ['SIGKILL', 10_000]] as const) {
    for (const p of await check()) try { process.kill(p.pid, signal); } catch { /* schon weg oder fremd */ }
    for (const end = Date.now() + ms; left().length && Date.now() < end; ) { await wait(mac ? 150 : 40); await check(); }
  }
  return gone;
}

async function endClaude(items: SessionProc[]): Promise<number[]> {
  const all = (await read()) ?? new Map<number, Proc>(), roots = items.filter((i) => i.pid !== process.pid && same(i, all.get(i.pid))).map((i) => all.get(i.pid)!);
  await describe(roots);
  const done = await Promise.all(roots.filter(isClaude).map(async (r) => {
    // Erst die Sitzung, dann, was von ihr übrig bleibt: Stürben ihre Werkzeuge vor ihr, schriebe sie das noch als Fehler in den Verlauf
    const kids = descendants(r, all), ended = (await finish([r], 5000)).has(r.pid);
    if (ended) await finish(kids, 2000);
    return ended ? [r.pid] : [];
  }));
  return done.flat();
}

/* ---------------------------------------------------------------- Umgebung und Programme */

const user = attempt(() => os.userInfo(), undefined); // in Containern kommt es vor, dass ein Konto keinen Eintrag hat
const home = os.homedir();
/** Die Shell dieses Kontos. Ein Dienst kennt $SHELL oft nicht, und Dienstkonten haben als Shell ein Programm, das nur ablehnt. */
const login = (): string => [process.env.SHELL, user?.shell, ...(mac ? ['/bin/zsh'] : []), '/bin/bash'].find((s) => !!s?.startsWith('/') && !/\/(nologin|false|true)$/.test(s) && usable(s)) ?? '/bin/sh';

const USUAL = [`${home}/.local/bin`, `${home}/bin`, ...(mac ? ['/opt/homebrew/bin', '/opt/homebrew/sbin'] : []), '/usr/local/bin', '/usr/local/sbin', '/usr/bin', '/bin', '/usr/sbin', '/sbin', `${home}/.npm-global/bin`, `${home}/.bun/bin`, ...(mac ? [] : ['/home/linuxbrew/.linuxbrew/bin', '/snap/bin'])];
const merged = (...lists: (string | undefined)[]): string => [...new Set(lists.flatMap((l) => (l ?? '').split(':')).filter((d) => d.startsWith('/')))].join(':');
/** Gehört dem Aufruf der Shell, nicht dem Konto */
const OWN = /^(SHLVL|PWD|OLDPWD|_|TERM|COLORTERM|COLUMNS|LINES|PATH|SHELL)$/;

/** Was ein Terminal dieses Kontos zusätzlich hätte. seen = Umgebung der Login-Shell */
function supplement(seen: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {}, have = (k: string): boolean => !!process.env[k];
  for (const [k, v] of Object.entries({ HOME: home, ...(user ? { USER: user.username, LOGNAME: user.username } : {}), ...seen })) if (!OWN.test(k) && !have(k)) out[k] = v;
  // Ohne Angabe zur Sprache hielten viele Programme alles für ASCII, und aus Umlauten würden Fragezeichen
  if (!['LANG', 'LC_ALL', 'LC_CTYPE'].some((k) => have(k) || out[k])) out.LANG = mac ? 'en_US.UTF-8' : 'C.UTF-8';
  return { ...out, SHELL: login(), PATH: merged(seen.PATH, process.env.PATH, USUAL.filter((d) => fs.existsSync(d)).join(':')) };
}
/** Fragt die Shell nach ihrer Umgebung, so wie sie nach dem Anmelden in einem Terminal wäre: Viele tragen nvm oder Homebrew erst in ~/.zshrc oder ~/.bashrc ein, und die liest nur eine interaktive. */
function ask(flags: string): Promise<Record<string, string>> {
  return new Promise((ok) => {
    // Eigene Prozessgruppe ohne Terminal: Eine interaktive Shell griffe sonst nach dem Terminal, aus dem der Dienst gestartet wurde
    const c = attempt(() => spawn(login(), [flags, '/usr/bin/env -0; /usr/bin/env -0'], { cwd: home, detached: true, stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, HOME: home, TERM: 'dumb' } }), undefined);
    if (!c) { ok({}); return; } // kein Prozess mehr frei
    let text = '';
    const stop = (): void => { try { process.kill(-c.pid!, 'SIGKILL'); } catch { /* schon weg */ } }, timer = setTimeout(() => { stop(); c.stdout.destroy(); }, 10_000);
    c.stdout.setEncoding('utf8').on('data', (d: string) => { text += d; if (text.length > 4e6) stop(); });
    c.once('error', () => { clearTimeout(timer); ok({}); }).once('close', () => {
      clearTimeout(timer);
      // An der allerersten Angabe klebt vorne womöglich eine Begrüßung. Darum zweimal: Im zweiten Durchgang steht auch sie sauber da
      ok(Object.fromEntries(text.split('\0').slice(1).flatMap((x) => { const m = /^([A-Za-z_]\w*)=([^]*)$/.exec(x); return m ? [[m[1], m[2]]] : []; })));
    });
  });
}
let extra = {} as Record<string, string>, asked = 0;
async function refresh(): Promise<void> {
  asked = Date.now();
  let seen = await ask('-ilc');
  if (!seen.PATH) seen = await ask('-lc');
  extra = supplement(seen);
}
/** Wer in der Zwischenzeit etwas installiert hat, soll den Dienst nicht neu starten müssen: ab und zu im Hintergrund nachfragen */
function env(): Record<string, string> { if (Date.now() - asked > 10 * 60_000) void refresh(); return extra; }

const inPath = (name: string): string => (extra.PATH ?? '').split(':').map((d) => `${d}/${name}`).find(usable) ?? '';
/** Zuerst dort, wo der Installer von Claude Code es ablegt; eine alte Fassung aus npm steht oft noch im PATH */
const findClaude = (): string => [`${home}/.local/bin/claude`, `${home}/.claude/local/claude`].find(usable) ?? (inPath('claude') || 'claude');

/**
 * Mit Befehl hält eine schlichte sh das Terminal: Sie überlebt Strg+C, mit dem man etwa einen Webserver beendet, und öffnet danach die eigene Shell.
 * Diese selbst mit „-c 'befehl; exec zsh'“ zu starten genügt nicht, zsh schließt bei Strg+C (geprüft mit zsh, bash, fish und dash).
 * Der Befehl läuft ohne „-l“: /etc/profile setzt unter Debian das PATH zurück, das env() eben erst vollständig gemacht hat.
 */
function shell(command?: string): { file: string; args: string[]; name: string } {
  const file = login();
  return command ? { file: '/bin/sh', args: ['-c', 'trap : INT; "$0" -c "$1"; trap - INT; exec "$0" -l', file, command], name: command } : { file, args: ['-l'], name: path.basename(file) };
}

/** Sammelordner im Benutzerordner, wie Menschen sie nennen; auf Servern auch /srv und /opt, aber nur, wenn dieses Konto dort etwas anlegen darf, sonst gehören sie dem System. ~/Documents fehlt mit Absicht: macOS fragte dafür um Erlaubnis. */
const USUALLY = /^(projects?|projekte?|src|sources?|dev|develop(er|ment)?|code|coding|repos?|repositories|git|github|workspaces?)$/i;
function defaultRoots(): string[] {
  const dirs = (d: string, name: RegExp): string[] => attempt(() => fs.readdirSync(d), []).filter((n) => name.test(n)).map((n) => path.join(d, n)).filter((f) => attempt(() => fs.statSync(f).isDirectory(), false)).sort();
  const own = dirs(home, USUALLY), shared = ['/srv', '/opt'].filter((d) => attempt(() => { fs.accessSync(d, fs.constants.W_OK); return true; }, false));
  // Wie unter Windows: Sammelordner darin, deren Unterordner eigene Projekte sind (z. B. ___Webseiten). Aufgelöst, weil Claude seinen Ordner auch so nennt
  return [...new Set([...own, ...own.flatMap((d) => dirs(d, /^_{2,}[A-Za-z]/)), ...shared].map(spelling))];
}

/* ---------------------------------------------------------------- Ordner */

const DATA = '/System/Volumes/Data';
function real(p: string): string {
  const r = fs.realpathSync.native(p);
  // macOS zeigt seine Datenpartition ein zweites Mal unter diesem Namen, und realpath merkt es nicht
  if (!mac || !r.startsWith(DATA + '/')) return r;
  const short = r.slice(DATA.length), id = (f: string): string => { const s = fs.statSync(f); return `${s.dev}/${s.ino}`; };
  return attempt(() => id(short) === id(r), false) ? short : r;
}
const spelling = (dir: string): string => attempt(() => real(dir), resolved(dir));

async function folders(dir: string): Promise<{ dir: string; parent: string; dirs: string[] }> {
  const full = path.resolve('/', dir || '/'), names = await fs.promises.readdir(full, { withFileTypes: true }).catch(() => []);
  // Punktordner sind hier versteckt, und unter /proc, /sys und /dev liegen keine Ordner im üblichen Sinn
  const list = await Promise.all(names.filter((d) => !d.name.startsWith('.') && !(full === '/' && /^(proc|sys|dev)$/.test(d.name))).map(async (d) => {
    const f = path.join(full, d.name);
    // Ein Verweis auf einen Ordner zählt mit. Zeigt er auf ein Netzlaufwerk, das nicht antwortet: nicht darauf warten
    return d.isDirectory() || (d.isSymbolicLink() && (await Promise.race([fs.promises.stat(f).then((s) => s.isDirectory(), () => false), wait(800).then(() => false)]))) ? [f] : [];
  }));
  return { dir: full, parent: full === '/' ? '' : path.dirname(full), dirs: list.flat().sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) };
}

/** Das Programm für „docker ps“, wenn hier überhaupt Container laufen können */
function docker(procs: Map<number, Proc>): string {
  const engine = !!process.env.DOCKER_HOST || fs.existsSync('/var/run/docker.sock') || [...procs.values()].some((p) => /^(com\.docker\.backend|dockerd|limactl|colima|OrbStack)/.test(p.name));
  return engine ? inPath('docker') : '';
}

/** Unter macOS fragt danach Gatekeeper nach. Linux hat nichts dergleichen, dort fehlt der Kopie nur das Recht zum Ausführen */
async function quarantine(file: string): Promise<void> {
  if (mac) await run('/usr/bin/xattr', ['-w', 'com.apple.quarantine', `0081;${Math.floor(Date.now() / 1000).toString(16)};Werkbank;`, file]);
}

export function posix(): System {
  extra = supplement({});
  return { look, describe, claudeMemory, endClaude, running, findClaude, defaultRoots, shell, env, ready: refresh(), docker, folders, real, where: (dir) => fs.promises.realpath(dir), quarantine, spelling };
}
