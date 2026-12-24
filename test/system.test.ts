/** System unter Linux und macOS, am echten Rechner: eigene Prozesse, eigene Ports, eigene Terminals. Das Gegenstück für Windows ist win.test.ts. */
import assert from 'node:assert/strict';
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { after, test as run } from 'node:test';
import { AppFinder } from '../src/kern/apps';
import { system, type Proc } from '../src/kern/system';
import { findProject } from '../src/shared/projects';

const mac = process.platform === 'darwin', wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
if (process.env.WB_PROBE) { // so sieht es ein Dienst mit eigenem Benutzerordner, siehe unten
  const s = system(); await s.ready;
  fs.writeFileSync(process.env.WB_PROBE, JSON.stringify({ env: s.env(), claude: s.findClaude(), roots: s.defaultRoots(), shell: s.shell().file }));
  process.exit(0);
}
const test = (name: string, f: () => unknown): unknown => run(name, { skip: process.platform === 'win32' && 'nur Linux und macOS', timeout: 120_000 }, async () => { await f(); });
const kids: ChildProcess[] = [], dirs: string[] = [];
after(() => { for (const k of kids) k.kill('SIGKILL'); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); });
const temp = (): string => { const d = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-system-'))); dirs.push(d); return d; };
const start = (file: string, args: string[], o: { cwd?: string; env?: NodeJS.ProcessEnv } = {}): Promise<{ pid: number; line: string }> => new Promise((ok, no) => {
  const c = spawn(file, args, { stdio: ['ignore', 'pipe', 'inherit'], ...o }); kids.push(c);
  c.once('error', no); c.stdout!.once('data', (d) => ok({ pid: c.pid!, line: String(d).trim() }));
});
/** Läuft er noch? Ein Zombie ist beendet, nur abgeholt hat ihn niemand: In einem Container, dessen erster Prozess das nicht tut, bliebe jedes verwaiste Kind für immer so stehen */
const up = (p: number): boolean => { try { process.kill(p, 0); return mac || !/\) [ZX] /.test(fs.readFileSync(`/proc/${p}/stat`, 'latin1')); } catch { return false; } };
const until = async (what: string, f: () => unknown): Promise<void> => { for (let i = 0; i < 200; i++) { if (await f()) return; await wait(50); } assert.fail(what); };
/** node unter anderem Namen: So muss für den Test keine echte Sitzung sterben. Als Verknüpfung, denn eine Kopie fände unter macOS ihre Bibliotheken nicht */
const asClaude = (dir: string, name = 'claude'): string => { const f = path.join(dir, name); fs.symlinkSync(fs.realpathSync(process.execPath), f); return f; };
const one = async (pid: number): Promise<Proc> => { const p = (await system().look()).procs.get(pid); assert.ok(p, `Prozess ${pid} fehlt`); await system().describe([p]); return p; };

test('findet den eigenen Prozess mit Eltern, Startzeit, Programm, Befehlszeile und Ordner', async () => {
  const me = await one(process.pid);
  assert.equal(me.ppid, process.ppid); assert.equal(fs.realpathSync(me.exe), fs.realpathSync(process.execPath)); assert.match(me.cmd, /system\.test/); assert.equal(me.cwd, fs.realpathSync.native(process.cwd()));
  assert.ok(Math.abs(me.at - (Date.now() - process.uptime() * 1000)) < 3000, 'Startzeit passt nicht');
  assert.match(me.start, mac ? /^\w{3} \w{3} \d{1,2} \d\d:\d\d:\d\d \d{4}$/ : /^\d+$/);
});

test('Namen und Ordner mit Klammern, Leerzeichen und Umlauten', async () => {
  const dir = path.join(temp(), 'Bü\\ ro (alt) x'); fs.mkdirSync(dir);
  const { pid } = await start(asClaude(dir, 'a) R (b'), ['-e', 'console.log(1);setInterval(()=>{},1000)', 'ein  Wort'], { cwd: dir }), p = await one(pid);
  assert.equal(p.ppid, process.pid); assert.equal(p.name, 'a) R (b'); assert.equal(p.cwd.normalize('NFC'), dir.normalize('NFC')); assert.match(p.cmd, /ein  Wort/);
});

test('ordnet einen lauschenden Port dem Prozess zu, auf IPv4 und IPv6, und vergisst ihn wieder', async () => {
  const hosts = ['127.0.0.1', ...(Object.values(os.networkInterfaces()).flat().some((i) => i?.address === '::1') ? ['::1'] : [])];
  for (const host of hosts) {
    const { pid, line } = await start(process.execPath, ['-e', `const s=require('node:http').createServer().listen(0,'${host}',()=>console.log(s.address().port))`]), port = Number(line), has = async (): Promise<boolean> => (await system().look()).ports.some((l) => l.port === port && l.pid === pid);
    assert.ok(await has(), host); assert.ok(await has(), `${host}, zweiter Blick aus dem Gedächtnis`);
    process.kill(pid, 'SIGKILL'); await until('Port bleibt gemeldet', async () => !(await has()));
  }
});

test('hält den Hauptthread nicht auf', async () => {
  let worst = 0, last = performance.now(); const t = setInterval(() => { const n = performance.now(); worst = Math.max(worst, n - last - 5); last = n; }, 5);
  for (let i = 0; i < 5; i++) { const { procs } = await system().look(); await system().describe(procs.values()); }
  clearInterval(t); assert.ok(worst < 250, `${worst.toFixed(0)} ms am Stück`);
});

test('beendet nie einen Prozess, der nicht genau die gemeinte Sitzung ist', async () => {
  const s = system(), { pid } = await start(asClaude(temp()), ['-e', 'console.log(1);setInterval(()=>{},1000)']), p = await one(pid), me = await one(process.pid);
  assert.deepEqual(await s.endClaude([{ pid: process.pid, procStart: me.start }]), [], 'nie sich selbst');
  const other = await start(process.execPath, ['-e', 'console.log(1);setInterval(()=>{},1000)']); // gleiche Angaben, aber nicht claude
  assert.deepEqual(await s.endClaude([{ pid: other.pid, procStart: (await one(other.pid)).start }]), []);
  for (const o of [{}, { procStart: '' }, { procStart: null }, { procStart: {} }, { procStart: '1' }, { procStart: p.start + '1' }, { procStart: mac ? p.start.replace(/\d{4}$/, '2020') : String(Number(p.start) - 1) }, { procStart: p.start, pidDomain: 'win32:pc' }, ...(mac ? [] : [{ procStart: p.start, pidDomain: 'linux::pid:[1]' }])]) assert.deepEqual(await s.endClaude([{ pid, ...o }]), [], JSON.stringify(o));
  assert.ok(up(pid) && up(other.pid)); assert.deepEqual(await s.endClaude([]), []); assert.deepEqual(await s.endClaude([{ pid: 2 ** 22 + 5, procStart: '1' }]), []);
  assert.ok(s.running({ pid, procStart: p.start })); assert.ok(!s.running({ pid, procStart: '1' })); assert.ok(!s.running({ pid: 2 ** 22 + 5 })); assert.ok(s.running({ pid }), 'ältere Statusdateien nennen keine Startzeit');
  assert.ok((await s.claudeMemory()).get(pid)! > 5);
});

test('beendet eine Sitzung samt Kindern und Enkeln und sonst nichts, erst freundlich, dann hart', async () => {
  const dir = temp(), exe = asClaude(dir), other = await start(process.execPath, ['-e', 'console.log(1);setInterval(()=>{},1000)']), deep = `const c=require('node:child_process').spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{detached:true,stdio:'ignore'});console.log(process.pid+' '+c.pid);setInterval(()=>{},1000)`;
  const go = async (stubborn: boolean): Promise<number> => {
    const note = path.join(dir, `abschied-${stubborn}`), on = stubborn ? "process.on('SIGTERM',()=>{});" : `process.on('SIGTERM',()=>{require('node:fs').writeFileSync(${JSON.stringify(note)},'x');process.exit(143)});`;
    const root = await start(exe, ['-e', `${on}const c=require('node:child_process').spawn(${JSON.stringify(process.execPath)},['-e',${JSON.stringify(deep)}],{stdio:['ignore','pipe','ignore']});c.stdout.once('data',d=>console.log(String(d)));setInterval(()=>{},1000)`]), all = [root.pid, ...root.line.split(' ').map(Number)];
    assert.ok(all.length === 3 && all.every(up)); const p = await one(root.pid), t = performance.now();
    assert.deepEqual(await system().endClaude([{ pid: root.pid, procStart: p.start }]), [root.pid]);
    const ms = performance.now() - t; await until('Kinder leben noch', () => !all.some(up));
    assert.equal(fs.existsSync(note), !stubborn, 'durfte noch aufräumen'); return ms;
  };
  assert.ok((await go(false)) < 4000); assert.ok((await go(true)) > 4000); assert.ok(up(other.pid), 'ein anderer Prozess darf nicht betroffen sein');
});

test('Terminal: bleibt nach dem Befehl offen, auch nach Strg+C, mit jeder Shell dieses PCs', async () => {
  const pty = await import('node-pty'), before = process.env.SHELL;
  // npm legt das Hilfsprogramm von node-pty unter macOS ohne Recht zum Ausführen ab
  if (mac) for (const a of ['arm64', 'x64']) { const f = path.resolve(`node_modules/node-pty/prebuilds/darwin-${a}/spawn-helper`); if (fs.existsSync(f)) fs.chmodSync(f, 0o755); }
  const heim = temp(); fs.writeFileSync(path.join(heim, '.zshrc'), '');
  try {
    for (const sh of ['/bin/bash', '/bin/zsh', '/usr/bin/zsh', '/bin/dash', '/usr/bin/fish', '/bin/sh'].filter((f) => fs.existsSync(f))) for (const how of ['ende', 'fehler', '\x03']) {
      process.env.SHELL = sh;
      const command = how === '\x03' ? 'echo AN""FANG; sleep 30' : how === 'fehler' ? 'echo AN""FANG; false' : 'echo AN""FANG', s = system().shell(command);
      assert.equal(s.name, command);
      const t = pty.spawn(s.file, s.args, { cwd: heim, cols: 90, rows: 20, env: { ...process.env, HOME: heim, TERM: 'xterm-256color' } as Record<string, string> }); let out = '';
      t.onData((d) => { out += d; if (/\x1b\[0?c/.test(d)) t.write('\x1b[?62;c'); if (/\x1b\[6n/.test(d)) t.write('\x1b[1;1R'); }); // fish fragt das Terminal erst nach sich selbst
      await until(`${sh}: beginnt nicht\n${out}`, () => out.includes('ANFANG'));
      if (how === '\x03') { await wait(200); t.write('\x03'); }
      await wait(500); t.write('echo NO""CH_DA\r'); await until(`${sh} ${JSON.stringify(how)}: nicht mehr offen\n${out}`, () => out.includes('NOCH_DA'));
      try { process.kill(t.pid, 'SIGKILL'); } catch { /* schon weg */ }
    }
    process.env.SHELL = '/usr/sbin/nologin'; assert.ok(!/nologin/.test(system().shell().file), 'Dienstkonto');
    process.env.SHELL = '/gibt/es/nicht'; assert.ok(fs.existsSync(system().shell().file));
    delete process.env.SHELL; assert.deepEqual(system().shell().args, ['-l']);
  } finally { process.env.SHELL = before; }
});

test('Dienst mit kargem PATH: findet, was erst die Startdatei der Shell bekannt macht', async () => {
  const heim = temp(), bin = path.join(heim, 'eigen/bin'), out = path.join(heim, 'aus.json'); fs.mkdirSync(bin, { recursive: true });
  for (const d of ['Projects/___Web', 'src', 'Dokumente', 'projekte-alt']) fs.mkdirSync(path.join(heim, d), { recursive: true });
  fs.symlinkSync(path.join(heim, 'src'), path.join(heim, 'code')); fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\n', { mode: 0o755 });
  // Mit Begrüßung, mehrzeiligem Wert und einer Frage, auf die niemand antwortet
  for (const rc of ['.zshrc', '.bashrc', '.profile']) fs.writeFileSync(path.join(heim, rc), `echo "Willkommen PATH=/falsch"\nread x\nexport PATH="${bin}:$PATH"\nexport EIGEN="eins\nPATH=/falsch2"\nexport CLAUDECODE=1\n`);
  const shells = ['/bin/bash', '/bin/zsh', '/usr/bin/zsh'].filter((f) => fs.existsSync(f));
  for (const SHELL of shells) {
    const r = spawnSync(process.execPath, [process.argv[1]], { env: { HOME: heim, SHELL, PATH: '/usr/bin:/bin', WB_PROBE: out }, cwd: process.cwd(), timeout: 40_000, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    const got = JSON.parse(fs.readFileSync(out, 'utf8')) as { env: Record<string, string>; claude: string; roots: string[]; shell: string }; fs.rmSync(out);
    assert.equal(got.env.PATH.split(':')[0], bin, SHELL); assert.ok(!got.env.PATH.includes('/falsch') && got.env.PATH.split(':').includes('/usr/bin')); assert.equal(got.env.EIGEN, 'eins\nPATH=/falsch2');
    assert.equal(got.claude, path.join(bin, 'claude')); assert.equal(got.shell, SHELL); assert.equal(got.env.SHELL, SHELL); assert.match(got.env.LANG ?? got.env.LC_CTYPE ?? got.env.LC_ALL ?? '', /UTF-8/i);
    for (const k of ['TERM', 'SHLVL', 'PWD', 'WB_PROBE']) assert.ok(!(k in got.env), k);
    assert.deepEqual(got.roots.filter((d) => d.startsWith(heim)), ['Projects', 'src', 'Projects/___Web'].map((d) => path.join(heim, d)));
  }
});

test('Ordnerauswahl: beginnt bei „/“, ohne Punktordner, mit Verknüpfungen auf Ordner', async () => {
  const s = system(), d = temp(); for (const n of ['b10', 'b9', '.versteckt', 'a\\b']) fs.mkdirSync(path.join(d, n)); fs.writeFileSync(path.join(d, 'datei'), ''); fs.symlinkSync('b9', path.join(d, 'verweis')); fs.symlinkSync('datei', path.join(d, 'zurdatei')); fs.symlinkSync('fehlt', path.join(d, 'lose'));
  assert.deepEqual(await s.folders(d), { dir: d, parent: path.dirname(d), dirs: ['a\\b', 'b9', 'b10', 'verweis'].map((n) => path.join(d, n)) });
  const top = await s.folders(''); assert.equal(top.dir, '/'); assert.equal(top.parent, ''); assert.ok(top.dirs.includes('/usr') && !top.dirs.includes('/proc') && !top.dirs.includes('/dev'));
  assert.deepEqual(await s.folders(path.join(d, 'fehlt')), { dir: path.join(d, 'fehlt'), parent: d, dirs: [] });
});

test('Echter Pfad: Verknüpfungen, Schreibung der Platte und die zweite Datenpartition von macOS', () => {
  const s = system(), d = temp(), f = path.join(d, 'Bu\u0308ro'); fs.mkdirSync(f); fs.symlinkSync('Bu\u0308ro', path.join(d, 'weg'));
  assert.equal(s.real(path.join(d, 'weg')), f); assert.throws(() => s.real(path.join(d, 'fehlt'))); assert.equal(s.spelling(path.join(d, 'x/../fehlt')), path.join(d, 'fehlt'));
  if (!mac) return;
  assert.equal(s.real('/System/Volumes/Data' + f), f); assert.equal(s.real(f.toUpperCase()), f); assert.equal(s.spelling(path.join(d, 'B\u00fcro')), f);
});

test('Web-Apps: gehören dem Projekt, in dessen Ordner sie laufen, auch wenn die Befehlszeile keinen Pfad nennt', async () => {
  const d = temp(), a = path.join(d, 'pro jekt'), b = path.join(d, 'zwei'); fs.mkdirSync(a); fs.mkdirSync(b);
  const code = (t: string): string => `const s=require('node:http').createServer((q,r)=>{r.setHeader('content-type','text/html');r.end('<title>${t}</title>')}).listen(0,'127.0.0.1',()=>console.log(s.address().port))`;
  fs.writeFileSync(path.join(b, 'server.js'), code('Nach Pfad'));
  const [x, y, z] = [await start(process.execPath, ['-e', code('Nach Ordner')], { cwd: a }), await start(process.execPath, [path.join(b, 'server.js')], { cwd: a }), await start(process.execPath, ['-e', code('Fremd')], { cwd: d })];
  const own = http.createServer((_q, r) => { r.setHeader('content-type', 'text/html'); r.end('<title>Tunnel</title>'); }); await new Promise((ok) => own.listen(0, '127.0.0.1', () => ok(0)));
  const list = [{ id: 'a', root: a, dirs: [] }, { id: 'b', root: b, dirs: [] }], finder = new AppFinder(), look = () => finder.find({ projectByPath: (f) => findProject(f, list), owner: (pid) => (pid === z.pid ? { projectId: 'b', ptyId: 'p' } : undefined) });
  const apps = await look(), of = (pid: number) => apps.find((app) => app.pid === pid), port = (own.address() as { port: number }).port; own.close();
  assert.deepEqual([of(x.pid)?.projectId, of(x.pid)?.title, of(x.pid)?.port], ['a', 'Nach Ordner', Number(x.line)]); assert.deepEqual([of(y.pid)?.projectId, of(y.pid)?.title], ['b', 'Nach Pfad'], 'der Pfad des Programms geht vor');
  assert.deepEqual([of(z.pid)?.projectId, of(z.pid)?.ptyId], ['b', 'p'], 'gestartet von einem Terminal des Projekts'); assert.ok(!apps.some((app) => app.port === port), 'eigene Ports sind Tunnel');
});
