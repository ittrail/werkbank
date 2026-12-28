/**
 * Windows-Prozesse und offene Ports, direkt über die Systemaufrufe gelesen. Früher liefen dafür tasklist, netstat und
 * PowerShell; auf einem ausgelasteten PC kostet allein deren Start Sekunden. So dauert eine Abfrage wenige Millisekunden.
 * Alles hier liest nur, bis auf endClaude().
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import koffi from 'koffi';
import type { Proc, SessionProc, System } from './index';

const k32 = koffi.load('kernel32.dll'), ntdll = koffi.load('ntdll.dll'), iphlp = koffi.load('iphlpapi.dll');
const CreateToolhelp32Snapshot = k32.func('intptr CreateToolhelp32Snapshot(uint32 flags, uint32 pid)');
const Process32FirstW = k32.func('bool Process32FirstW(intptr snapshot, _Inout_ uint8 *entry)');
const Process32NextW = k32.func('bool Process32NextW(intptr snapshot, _Inout_ uint8 *entry)');
const CloseHandle = k32.func('bool CloseHandle(intptr handle)');
const OpenProcess = k32.func('intptr OpenProcess(uint32 access, bool inherit, uint32 pid)');
const GetProcessTimes = k32.func('bool GetProcessTimes(intptr process, _Out_ uint8 *created, _Out_ uint8 *ended, _Out_ uint8 *kernel, _Out_ uint8 *user)');
const GetProcessMemoryInfo = k32.func('bool K32GetProcessMemoryInfo(intptr process, _Inout_ uint8 *counters, uint32 size)');
const QueryFullProcessImageNameW = k32.func('bool QueryFullProcessImageNameW(intptr process, uint32 flags, _Out_ uint8 *name, _Inout_ uint32 *size)');
const NtQueryInformationProcess = ntdll.func('int32 NtQueryInformationProcess(intptr process, int32 what, _Out_ uint8 *info, uint32 size, _Out_ uint32 *needed)');
const ReadProcessMemory = k32.func('bool ReadProcessMemory(intptr process, uint64 address, _Out_ uint8 *into, uint64 size, _Out_ uint64 *got)');
const GetExtendedTcpTable = iphlp.func('uint32 GetExtendedTcpTable(_Out_ uint8 *table, _Inout_ uint32 *size, bool sorted, uint32 family, int32 kind, uint32 reserved)');

const LISTENERS_WITH_PID = 3, IPV4 = 2, IPV6 = 23, SNAP_PROCESSES = 2, READ_LIMITED = 0x1000, READ_MEMORY = 0x410, BASICS = 0, COMMAND_LINE = 60;

/** Alle Prozesse mit Nummer, Eltern-Nummer und Name. */
export function processes(): Map<number, Proc> {
  const map = new Map<number, Proc>(), snap = CreateToolhelp32Snapshot(SNAP_PROCESSES, 0);
  if (Number(snap) <= 0) return map;
  try {
    const e = Buffer.alloc(568); // PROCESSENTRY32W auf 64 Bit
    e.writeUInt32LE(568, 0);
    for (let more = Process32FirstW(snap, e); more; more = Process32NextW(snap, e)) {
      const name = e.toString('utf16le', 44, 564), pid = e.readUInt32LE(8);
      map.set(pid, { pid, ppid: e.readUInt32LE(32), name: name.slice(0, name.indexOf('\0')), cmd: '', exe: '', cwd: '', start: '', at: 0 });
    }
  } finally { CloseHandle(snap); }
  return map;
}

function withProcess<T>(pid: number, fn: (handle: number | bigint) => T, none: T): T {
  const h = OpenProcess(READ_LIMITED, false, pid);
  if (!Number(h)) return none;
  try { return fn(h); } finally { CloseHandle(h); }
}
function startOf(h: number | bigint): string {
  const c = Buffer.alloc(8), rest = Buffer.alloc(8);
  return GetProcessTimes(h, c, rest, rest, rest) ? c.readBigUInt64LE().toString() : '';
}

/** Ergänzt Startzeit, Programmdatei und Befehlszeile. Bei geschützten Prozessen bleiben sie leer. */
export function describe(p: Proc): Proc {
  if (p.start) return p;
  return withProcess(p.pid, (h) => {
    p.start = startOf(h);
    p.at = p.start ? Number(BigInt(p.start) / 10_000n) - 11_644_473_600_000 : 0;
    const image = Buffer.alloc(65536), n = [32767];
    if (QueryFullProcessImageNameW(h, 0, image, n)) p.exe = image.toString('utf16le', 0, n[0] * 2);
    const info = Buffer.alloc(66000);
    if (NtQueryInformationProcess(h, COMMAND_LINE, info, info.length, [0]) === 0) p.cmd = info.toString('utf16le', 16, 16 + info.readUInt16LE(0));
    return p;
  }, p);
}

/** Arbeitsordner eines Programms. Windows verrät ihn nirgends, er steht nur bei den Startangaben im Programm selbst. '' = gehört einem anderen Konto oder ist schon weg. */
export function folder(pid: number): string {
  const h = OpenProcess(READ_MEMORY, false, pid);
  if (!Number(h)) return '';
  try {
    const read = (at: bigint, size: number): Buffer | undefined => { const b = Buffer.alloc(size), got = [0]; return at && ReadProcessMemory(h, at, b, size, got) && Number(got[0]) === size ? b : undefined; };
    const basics = Buffer.alloc(48); // PROCESS_BASIC_INFORMATION, PEB und RTL_USER_PROCESS_PARAMETERS auf 64 Bit
    if (NtQueryInformationProcess(h, BASICS, basics, basics.length, [0]) !== 0) return '';
    const start = read(basics.readBigUInt64LE(8) + 0x20n, 8), at = start && read(start.readBigUInt64LE() + 0x38n, 16), length = at?.readUInt16LE(0) ?? 0;
    return (length && read(at!.readBigUInt64LE(8), length)?.toString('utf16le')) || '';
  } catch { return ''; } finally { CloseHandle(h); }
}

/** Arbeitsspeicher aller claude.exe in MB nach PID. */
export function claudeMemory(): Map<number, number> {
  const out = new Map<number, number>();
  for (const p of processes().values()) {
    if (p.name.toLowerCase() !== 'claude.exe') continue;
    const mb = withProcess(p.pid, (h) => { const c = Buffer.alloc(72); c.writeUInt32LE(72, 0); return GetProcessMemoryInfo(h, c, 72) ? Number(c.readBigUInt64LE(16)) / 1048576 : 0; }, 0);
    if (mb) out.set(p.pid, Math.round(mb));
  }
  return out;
}

/** Ports, auf denen dieser PC lauscht, mit der Nummer des Prozesses. */
export function listeners(): { port: number; pid: number }[] {
  const seen = new Map<string, { port: number; pid: number }>();
  for (const [family, row, portAt, pidAt] of [[IPV4, 24, 8, 20], [IPV6, 56, 20, 52]]) {
    const size = [65536];
    for (let i = 0; i < 4; i++) {
      const table = Buffer.alloc(size[0]), code = GetExtendedTcpTable(table, size, false, family, LISTENERS_WITH_PID, 0);
      if (code === 122) continue; // Puffer zu klein, size enthält jetzt den Bedarf
      if (code === 0) for (let n = 0, at = 4; n < table.readUInt32LE(0); n++, at += row) {
        const port = table.readUInt16BE(at + portAt), pid = table.readUInt32LE(at + pidAt);
        seen.set(`${port}/${pid}`, { port, pid });
      }
      break;
    }
  }
  return [...seen.values()];
}

/**
 * Beendet Claude-Sitzungen samt Hilfsprozessen. Vorher wird geprüft, dass die PID noch derselbe claude.exe-Prozess ist
 * (gleiche Startzeit wie in der Statusdatei), damit nie ein fremder Prozess mit wiederverwendeter Nummer getroffen wird.
 */
export async function endClaude(items: SessionProc[]): Promise<number[]> {
  const all = processes();
  const ok = items.filter((i) => {
    const p = all.get(i.pid);
    if (!p || p.name.toLowerCase() !== 'claude.exe' || typeof i.procStart !== 'string' || !/^\d+$/.test(i.procStart)) return false;
    const start = withProcess(i.pid, startOf, ''), off = start ? BigInt(start) - BigInt(i.procStart) : 1n << 62n;
    return off < 20_000_000n && off > -20_000_000n; // zwei Sekunden in 100-ns-Schritten
  });
  // Direkt beenden statt über taskkill: Vierzig Hilfsprogramme zu starten dauert auf einem ausgelasteten PC Minuten
  for (const i of ok) for (const p of [i.pid, ...descendants(i.pid, all)]) { try { process.kill(p, 'SIGKILL'); } catch { /* schon weg */ } }
  // Erst wenn der Prozess wirklich weg ist, darf ein neuer an denselben Verlauf
  const done: number[] = [];
  for (const end = Date.now() + 45_000; done.length < ok.length && Date.now() < end; await new Promise((r) => setTimeout(r, 60)))
    for (const i of ok) if (!done.includes(i.pid)) { try { process.kill(i.pid, 0); } catch { done.push(i.pid); } }
  return done;
}

/** Alle Kindprozesse. Ein Kind, das älter ist als sein Elternprozess, trägt nur eine wiederverwendete Nummer. */
function descendants(root: number, all: Map<number, Proc>): number[] {
  const out: number[] = [], kids = new Map<number, Proc[]>();
  for (const p of all.values()) if (p.pid !== p.ppid) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  const walk = (pid: number, since: string): void => {
    for (const k of kids.get(pid) ?? []) {
      const start = describe(k).start;
      if (out.includes(k.pid) || !start || !since || BigInt(start) < BigInt(since)) continue;
      out.push(k.pid); walk(k.pid, start);
    }
  };
  const r = all.get(root);
  if (r) walk(root, describe(r).start);
  return out;
}

function findClaude(): string {
  const own = path.join(os.homedir(), '.local', 'bin', 'claude.exe');
  return fs.existsSync(own) ? own : 'claude.exe';
}

/** Alle Ordner „Projects…“ auf C:, dazu Sammelordner darin, deren Unterordner eigene Projekte sind (z. B. ___Webseiten). */
function defaultRoots(): string[] {
  const out: string[] = [];
  try {
    for (const d of fs.readdirSync('C:\\', { withFileTypes: true })) if (d.isDirectory() && /^projects/i.test(d.name)) out.push('C:\\' + d.name);
    for (const r of [...out]) for (const d of fs.readdirSync(r, { withFileTypes: true })) if (d.isDirectory() && /^_{2,}[A-Za-z]/.test(d.name)) out.push(path.join(r, d.name));
  } catch { /* kein C: */ }
  return out;
}

async function folders(dir: string): Promise<{ dir: string; parent: string; dirs: string[] }> {
  if (!dir) {
    // Ein abgehängtes Netzlaufwerk antwortet erst nach vielen Sekunden: nicht darauf warten
    const there = (d: string) => Promise.race([fs.promises.stat(d).then(() => true, () => false), new Promise<boolean>((r) => setTimeout(() => r(false), 800))]);
    const all = Array.from({ length: 26 }, (_, i) => `${String.fromCharCode(65 + i)}:\\`), ok = await Promise.all(all.map(there));
    return { dir: '', parent: '', dirs: all.filter((_, i) => ok[i]) };
  }
  const full = path.resolve(dir), names = await fs.promises.readdir(full, { withFileTypes: true }).catch(() => []), up = path.dirname(full);
  return { dir: full, parent: up === full ? '' : up, dirs: names.filter((d) => d.isDirectory() && !/^(\$|System Volume Information$)/i.test(d.name)).map((d) => path.join(full, d.name)).sort((a, b) => a.localeCompare(b, undefined, { numeric: true })) };
}

/** Auf RAM- und Cloud-Laufwerken weiß Windows den Namen einer offenen Datei nicht. Dort geht Node den Weg selbst ab: Es folgt jedem Verweis, nennt aber die Schreibung, in der gefragt wurde. */
function real(p: string): string {
  // Was es nicht gibt, findet auch der zweite Weg nicht, und bei einem fehlenden Netzlaufwerk dauerte es doppelt so lange
  try { return fs.realpathSync.native(p); } catch (e) { if ((e as NodeJS.ErrnoException).code === 'ENOENT') throw e; return fs.realpathSync(p); }
}

export const windows: System = {
  // Port 135 und alles bis Nummer 4 gehören Windows selbst
  look: async () => { const ports = listeners().filter((l) => l.pid > 4 && l.port !== 135); return { procs: processes(), ports }; },
  describe: async (list) => { for (const p of list) describe(p); }, folder,
  claudeMemory: async () => claudeMemory(),
  endClaude, findClaude, defaultRoots, folders,
  running: ({ pid }) => { try { process.kill(pid, 0); return true; } catch (e) { return (e as NodeJS.ErrnoException).code === 'EPERM'; } },
  shell: (command) => ({ file: 'powershell.exe', args: ['-NoLogo', ...(command ? ['-NoExit', '-Command', command] : [])], name: command ?? 'PowerShell' }),
  env: () => ({}), ready: Promise.resolve(),
  docker: (procs) => ([...procs.values()].some((p) => /^com\.docker\.backend/i.test(p.name)) ? 'docker.exe' : ''),
  // Office öffnet dann geschützt. Nur NTFS kennt das
  quarantine: (file) => fs.promises.writeFile(`${file}:Zone.Identifier`, '[ZoneTransfer]\r\nZoneId=3\r\n').catch(() => {}),
  real, where: (dir) => fs.promises.realpath(dir), spelling: (dir) => dir,
};
