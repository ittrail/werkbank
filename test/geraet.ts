/**
 * Ein zweites Gerät für test/mac.mjs: der echte Verbindungsteil (Hub) unter Node, ohne Werkbank drumherum. Läuft auf Mac und Linux.
 * Dahinter stehen ein Projektordner, echte Terminals (zsh in einem Pseudoterminal) und echte Dateien.
 * Befehle kommen als JSON-Zeilen {n, do, a} über stdin, Antworten {n, v} oder {n, e} gehen nach stdout.
 */
import { spawn, type ChildProcess } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { pipeline } from 'node:stream/promises';
import type { HostApi, TermSink } from '../src/remote/types';
import type { TermExit, TermInfo } from '../src/shared/api';
import type { State } from '../src/shared/types';

(globalThis as any).require ??= createRequire(import.meta.url);
const { Hub } = await import('../src/remote/hub');
const { blank } = await import('../src/remote/sync');

const home = path.resolve(process.argv[2] ?? 'geraet'), root = path.join(home, 'projekt'), name = process.argv[3] ?? os.hostname();
fs.mkdirSync(root, { recursive: true });
const sha = (f: string): string => createHash('sha256').update(fs.readFileSync(f)).digest('hex');

interface Term { info: TermInfo; p: ChildProcess; text: string; sinks: Set<TermSink> }
const terms = new Map<string, Term>(), infos = new Set<(t: TermInfo) => void>(), exits = new Set<(e: TermExit) => void>(), received: { path: string; size: number; sha: string }[] = [];
const state: State = { ...blank(), projects: [{ id: root, name: 'Auf dem anderen Gerät', root, dirs: [], hue: 3, mark: 'AG', pinned: false, hidden: false, lastActivity: Date.now() }] };

function shell(cwd: string): { ok: true; ptyId: string } {
  // node-pty gibt es hier nicht; das Pseudoterminal macht Python, das auf Mac und Linux ohnehin da ist
  const id = randomUUID(), p = spawn('python3', ['-c', "import pty; pty.spawn(['/bin/sh', '-i'])"], { cwd: fs.existsSync(cwd) ? cwd : root, env: { ...process.env, PS1: '$ ', TERM: 'xterm-256color' } });
  const t: Term = { info: { id, kind: 'shell', sessionId: '', projectId: root, name: 'sh', icon: '', exited: false }, p, text: '', sinks: new Set() };
  terms.set(id, t);
  for (const s of [p.stdout!, p.stderr!]) s.setEncoding('utf8').on('data', (d: string) => { t.text += d; for (const x of t.sinks) x.data(d); });
  p.on('exit', (code) => { t.info = { ...t.info, exited: true }; for (const x of t.sinks) x.end(code ?? 0); for (const f of exits) f({ ptyId: id, sessionId: '', code: code ?? 0, early: false }); });
  for (const f of infos) f(t.info);
  return { ok: true, ptyId: id };
}

const api: HostApi = {
  state: () => state, onState: () => () => {},
  onTermInfo: (f) => { infos.add(f); return () => { infos.delete(f); }; }, onTermExit: (f) => { exits.add(f); return () => { exits.delete(f); }; },
  call: async (_viewer, method, args) => {
    const [a, b] = args as any[];
    if (method === 'terms') return [...terms.values()].map((t) => t.info);
    if (method === 'openShell') return shell(a.cwd);
    if (method === 'write') terms.get(a)?.p.stdin!.write(b);
    if (method === 'closeTerm') terms.get(a)?.p.kill('SIGKILL');
    if (method === 'replay') return terms.get(a)?.text ?? '';
    return undefined;
  },
  attach: (_viewer, id, sink) => { const t = terms.get(id); if (!t) { sink.end(0); return () => {}; } sink.size(100, 30); sink.data(t.text); t.sinks.add(sink); return () => { t.sinks.delete(sink); }; },
  file: async () => undefined,
  receive: async (_project, file, body) => { const to = path.join(root, file); await pipeline(body, fs.createWriteStream(to)); received.push({ path: to, size: fs.statSync(to).size, sha: sha(to) }); return to; },
  folders: async (dir) => ({ dir: dir || '/', parent: '', dirs: fs.readdirSync(dir || '/', { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => path.join(dir || '/', d.name)) }),
  viewerGone: () => {},
};

const seen = new Map<string, string>(), toasts: unknown[] = [];
const hub = new Hub({
  dir: home, cache: path.join(home, 'cache'), version: '1.1.1', deviceName: name, api,
  // Nur für den Test: Hier gibt es keinen Tresor von Windows, und der Ordner wird danach gelöscht
  encrypt: (t) => 'v1:' + Buffer.from(t).toString('base64'), decrypt: (b) => Buffer.from(b.slice(3), 'base64').toString(),
  on: { change() {}, termInfo() {}, termExit() {}, termSize() {}, recorded() {}, termData: (id, d) => { seen.set(id, (seen.get(id) ?? '') + d); }, toast: (_k, m) => { toasts.push(m); } },
});
hub.start();

const never = (): never => { throw new Error('gehört auf das andere Gerät'); };
const commands: Record<string, (...a: any[]) => unknown> = {
  wer: () => ({ platform: process.platform, arch: process.arch, node: process.version, host: os.hostname() }),
  setup: (o) => hub.setup(o), invite: (s) => hub.invite(s), join: (link, s) => hub.join(link, s), confirm: (same) => hub.confirm(same), share: (id, share) => hub.update(id, { share }), remove: (id) => hub.remove(id),
  remote: () => hub.state(), toasts: () => toasts, received: () => received, seen: (id) => seen.get(id) ?? '',
  projects: () => hub.mix(state).projects.filter((p) => p.peer).map((p) => ({ id: p.id, name: p.name, offline: !!p.offline, level: p.level })),
  call: (method, args) => hub.call(method, args, never),
  send: async (projectId, mb) => { const f = path.join(home, 'gross.bin'); fs.writeFileSync(f, Buffer.alloc(mb * 1048576, 'werkbank')); const t = performance.now(), [there] = await hub.addFiles(projectId, [f]); return { there, sha: sha(f), ms: Math.round(performance.now() - t) }; },
  end: () => { for (const t of terms.values()) t.p.kill('SIGKILL'); hub.close(); setTimeout(() => process.exit(0), 300); },
};
createInterface({ input: process.stdin }).on('line', async (l) => {
  const { n, do: what, a } = JSON.parse(l);
  try { console.log(JSON.stringify({ n, v: (await commands[what](...a)) ?? null })); } catch (e) { console.log(JSON.stringify({ n, e: e instanceof Error ? e.message : e })); }
}).on('close', () => commands.end()); // reißt die ssh-Verbindung, bleibt drüben nichts übrig
console.log(JSON.stringify({ n: 0, v: 'bereit' }));
