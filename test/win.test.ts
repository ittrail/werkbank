import { test as run } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// Lädt kernel32.dll, darum erst hier und nur unter Windows. Linux und macOS prüft system.test.ts
const windows = process.platform === 'win32', { claudeMemory, describe, endClaude, listeners, processes } = windows ? await import('../src/kern/system/windows') : ({} as typeof import('../src/kern/system/windows'));
const test = (name: string, f: () => unknown): unknown => run(name, { skip: !windows && 'nur Windows', timeout: 120_000 }, async () => { await f(); });

test('findet den eigenen Prozess mit Eltern, Programmdatei, Befehlszeile und Startzeit', () => {
  const t = performance.now(), all = processes(), me = describe(all.get(process.pid)!);
  assert.equal(me.name.toLowerCase(), path.basename(process.execPath).toLowerCase());
  assert.equal(me.ppid, process.ppid);
  assert.equal(me.exe.toLowerCase(), process.execPath.toLowerCase());
  assert.match(me.cmd, /win\.test/);
  const started = Number(BigInt(me.start) / 10_000n) - 11_644_473_600_000;
  assert.ok(Math.abs(started - (Date.now() - process.uptime() * 1000)) < 5000, 'Startzeit passt nicht');
  console.log(`${all.size} Prozesse in ${(performance.now() - t).toFixed(1)} ms`);
});

test('ordnet einen lauschenden Port dem Prozess zu, auf IPv4 und IPv6', async () => {
  for (const host of ['127.0.0.1', '::1']) {
    const s = http.createServer(); await new Promise<void>((r) => s.listen(0, host, r));
    const port = (s.address() as { port: number }).port;
    assert.ok(listeners().some((l) => l.port === port && l.pid === process.pid), host);
    s.close();
  }
});

test('Speicherwerte sind plausibel', () => {
  // Gezählt wird mit allen Hilfsprozessen: Eine Sitzung, die gerade etwas Großes baut, belegt auch einmal viel, eine eben startende fast nichts
  const all = [...claudeMemory().values()], total = os.totalmem() / 1048576, bad = all.filter((mb) => !(mb >= 0 && mb < total * 4));
  assert.deepEqual(bad, []);
  if (all.length > 2) assert.ok(all.filter((mb) => mb > 20).length > all.length / 2, `${all}`);
});

test('beendet nie einen Prozess, der nicht genau die gemeinte Claude-Sitzung ist', async () => {
  assert.deepEqual(await endClaude([{ pid: process.pid, procStart: describe(processes().get(process.pid)!).start }]), []); // falscher Name
  const claude = [...processes().values()].find((p) => p.name.toLowerCase() === 'claude.exe');
  if (claude) assert.deepEqual(await endClaude([{ pid: claude.pid, procStart: '1' }]), []); // falsche Startzeit
});

test('beendet eine Sitzung samt Kindprozessen und sonst nichts', async () => {
  // Die eigene Laufzeit unter dem Namen claude.exe: So muss für den Test keine echte Sitzung sterben. Electron startet nur neben seinen Bibliotheken, sonst wartet es in einem Fenster mit der Fehlermeldung
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-ende-')), exe = path.join(dir, 'claude.exe'), wait = 'setInterval(()=>{},1000)';
  const home = path.dirname(process.execPath); fs.copyFileSync(process.execPath, exe);
  if (process.versions.electron) for (const f of fs.readdirSync(home, { withFileTypes: true })) if (f.isFile() && !/\.exe$/i.test(f.name)) fs.copyFileSync(path.join(home, f.name), path.join(dir, f.name));
  const other = spawn(process.execPath, ['-e', wait], { stdio: 'ignore' });
  const root = spawn(exe, ['-e', `const c=require('node:child_process').spawn(${JSON.stringify(process.execPath)},['-e',${JSON.stringify(wait)}],{stdio:'ignore'});console.log(c.pid);${wait}`], { stdio: ['ignore', 'pipe', 'ignore'] });
  const kid = Number(await new Promise<string>((r) => root.stdout!.once('data', (d) => r(String(d))))), up = (p: number): boolean => { try { process.kill(p, 0); return true; } catch { return false; } };
  try {
    assert.ok(up(root.pid!) && up(kid) && up(other.pid!));
    assert.deepEqual(await endClaude([{ pid: root.pid!, procStart: describe(processes().get(root.pid!)!).start }]), [root.pid]);
    for (let i = 0; i < 100 && up(kid); i++) await new Promise((r) => setTimeout(r, 100));
    assert.ok(!up(root.pid!) && !up(kid), 'Sitzung und Kind müssen weg sein');
    assert.ok(up(other.pid!), 'ein anderer Prozess darf nicht betroffen sein');
  } finally { other.kill(); root.kill(); fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); }
});
