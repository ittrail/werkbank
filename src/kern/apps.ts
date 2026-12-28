/** Findet laufende Web-Apps und ordnet sie über Pfad oder Prozesskette einem Projekt zu. */
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { execFile } from 'node:child_process';
import type { RunningApp, StartScript } from '../shared/types';
import { cleanEnv } from '../shared/env';
import { inside, styleOf } from '../shared/projects';
import { system, type Proc } from './system';

/** Was zwar lauscht, aber nie die Web-App eines Projekts ist. Ports von Containern öffnet stellvertretend das Programm, das sie weiterreicht; die nennt „docker ps“. */
const IGNORE = /^(claude|chrome|msedge|electron|werkbank|svchost|system|lsass|wininit|services|spoolsv|code|firefox|rg|com\.docker\.backend|wslrelay|vmcompute|google chrome.*|chromium.*|safari|cursor|code helper.*|docker-proxy|dockerd|containerd|limactl|colima|orbstack.*|systemd.*|launchd|sshd.*)(\.exe)?$/i;

export interface AppContext {
  /** Projekt zu einem Pfad oder undefined, wenn er in keinem bekannten Projekt liegt */
  projectByPath(file: string): string | undefined;
  /** Projekt und Sitzung zu einer Claude- oder Terminal-PID */
  owner(pid: number): { projectId: string; sessionId?: string; ptyId?: string } | undefined;
}

export class AppFinder {
  private procs = new Map<number, Proc>();
  private titles = new Map<string, { title: string; ok: boolean; at: number; misses: number }>();
  /** Arbeitsordner, einzeln erfragt, nach Prozess und Startzeit */
  private folders = new Map<string, string>();
  private docker: { at: number; apps: { port: number; dirs: string[]; name: string }[] } = { at: 0, apps: [] };

  async find(ctx: AppContext): Promise<RunningApp[]> {
    // Eigene Ports sind Tunnel zu anderen PCs: Als App gemeldet, reichte dieser PC sie an Dritte weiter
    const { procs, ports } = await system().look(), list = ports.flatMap(({ port, pid }) => { const p = procs.get(pid); return p && pid !== process.pid && port < 65000 && !IGNORE.test(p.name) ? [{ port, pid, p }] : []; });
    this.procs = procs;
    await system().describe(new Set(list.flatMap(({ p }) => this.chain(p))));
    const found: RunningApp[] = [];
    const seen = new Set<number>();
    const mine = list.flatMap(({ port, pid, p }) => { const own = this.match(p, ctx) ?? this.orphan(p, ctx); return own ? [{ port, pid, p, own, probe: this.probe(port, pid, isYoung(p)) }] : []; }); // alle Ports zugleich fragen
    for (const { port, pid, p, own, probe } of mine) {
      const t = await probe;
      if (!t.ok || seen.has(port)) continue;
      seen.add(port);
      found.push({ id: `${port}`, projectId: own.projectId, sessionId: own.sessionId, ptyId: own.ptyId, port, url: `http://localhost:${port}/`, title: t.title || p.name.replace(/\.exe$/i, ''), process: p.name, pid });
    }
    for (const k of this.folders.keys()) if (!procs.has(Number(k.split('/')[0]))) this.folders.delete(k);
    this.askDocker();
    // Alle Container zugleich fragen: Nacheinander hielte jeder stumme Port die ganze Runde auf
    const boxes = this.docker.apps.flatMap((d) => { const projectId = d.dirs.map((x) => ctx.projectByPath(x)).find(Boolean); return projectId && !seen.has(d.port) ? [{ d, projectId, probe: this.probe(d.port, 0) }] : []; });
    for (const { d, projectId, probe } of boxes) {
      const t = await probe;
      if (t.ok && !seen.has(d.port)) { seen.add(d.port); found.push({ id: `${d.port}`, projectId, port: d.port, url: `http://localhost:${d.port}/`, title: t.title || d.name, process: 'Docker', pid: 0 }); }
    }
    return found.sort((a, b) => a.port - b.port);
  }

  /** Die App gehört in das Projekt, in dessen Ordner sie liegt, auch wenn ein Agent eines anderen Projekts sie gestartet hat. */
  private match(p: Proc, ctx: AppContext): { projectId: string; sessionId?: string; ptyId?: string } | undefined {
    const o = this.ownerOf(p, ctx), posix = [p.exe, p.cwd].some((f) => styleOf(f) === 'posix'), byPath = (s: string): string | undefined => {
      // Unter Linux und macOS beginnt ein Pfad mit „/“, und wo er endet, ist bei Leerzeichen nicht zu sehen: erst bis zum Ende der Zeile, dann bis zum nächsten Zwischenraum
      const files = posix ? [...s.matchAll(/(?<=^|[\s"'=:,])(?=(\/(?!\/)[^"'\r\n]*))/g)].flatMap((m) => [m[1].trim(), m[1].split(/\s/)[0]]) : [...s.matchAll(/[A-Za-z]:[\\/][^"'\r\n|<>*?]+/g)].map((m) => m[0].trim());
      for (const f of files) { const id = ctx.projectByPath(f); if (id) return id; }
      return undefined;
    };
    const args = p.exe && p.cmd.toLowerCase().includes(p.exe.toLowerCase()) ? p.cmd.slice(p.cmd.toLowerCase().indexOf(p.exe.toLowerCase()) + p.exe.length) : p.cmd;
    // „npm run dev“ nennt keinen Pfad, läuft aber in seinem Ordner. Ein Tunnel per ssh nicht: Dessen Ordner ist nur der, in dem man gerade stand
    const projectId = byPath(args) ?? (p.cwd && p.name !== 'ssh' ? ctx.projectByPath(p.cwd) : undefined) ?? o?.projectId ?? byPath(p.exe);
    return projectId ? { projectId, sessionId: o?.sessionId, ptyId: o?.ptyId } : undefined;
  }

  /** Der Server läuft noch, die Sitzung, die ihn gestartet hat, nicht mehr: Dann sagt nur noch sein Arbeitsordner, wohin er gehört. Ein Tunnel per ssh hat keinen. */
  private orphan(p: Proc, ctx: AppContext): { projectId: string; sessionId?: string; ptyId?: string } | undefined {
    const ask = system().folder; if (!ask || p.cwd || !p.start || /^ssh(\.exe)?$/i.test(p.name)) return undefined;
    const key = `${p.pid}/${p.start}`, dir = this.folders.get(key) ?? ask(p.pid); this.folders.set(key, dir);
    const projectId = dir && ctx.projectByPath(dir.replace(/(?<!:)\\+$/, '')); return projectId ? { projectId } : undefined;
  }

  /** Der Prozess und wer ihn gestartet hat */
  private chain(p: Proc): Proc[] {
    const out: Proc[] = [];
    for (let cur: Proc | undefined = p; cur && out.length < 12 && !out.includes(cur); cur = this.procs.get(cur.ppid)) out.push(cur);
    return out;
  }
  private ownerOf(p: Proc, ctx: AppContext): { projectId: string; sessionId?: string; ptyId?: string } | undefined {
    let born = Infinity;
    for (const cur of this.chain(p)) {
      if (cur.at > born) return undefined; // Eltern-PID wurde neu vergeben
      const o = ctx.owner(cur.pid);
      if (o) return o;
      born = cur.at;
    }
    return undefined;
  }

  private async probe(port: number, pid: number, young = false): Promise<{ title: string; ok: boolean }> {
    const key = `${port}/${pid}`, c = this.titles.get(key);
    // Eine App, die gerade erst startet, wird bald wieder gefragt, ein Dienst ohne Webseite immer seltener
    if (c && Date.now() - c.at < (c.ok ? 120_000 : young ? 2500 : Math.min(120_000, 3000 * 2 ** c.misses))) return c;
    const r = await get(port, young ? 2500 : 1500), v = { ...r, at: Date.now(), misses: r.ok ? 0 : (c?.misses ?? -1) + 1 };
    this.titles.set(key, v);
    return v;
  }

  /** Fragt Docker im Hintergrund; das Ergebnis zählt ab der nächsten Runde. */
  private askDocker(): void {
    if (Date.now() - this.docker.at < 45_000) return;
    this.docker.at = Date.now();
    const program = system().docker(this.procs);
    if (!program) { this.docker.apps = []; return; }
    // Ohne Compose verrät nur ein eingebundener Ordner, zu welchem Projekt ein Container gehört
    execFile(program, ['ps', '--no-trunc', '--format', '{{.Names}}\t{{.Ports}}\t{{.Label "com.docker.compose.project.working_dir"}}\t{{.Mounts}}'], { timeout: 20_000, windowsHide: true, env: cleanEnv(process.env, system().env()) }, (err, out) => {
      if (err) return;
      const apps: { port: number; dirs: string[]; name: string }[] = [];
      for (const l of out.split(/\r?\n/)) {
        const [name, ports, dir, mounts] = l.split('\t'), dirs = [dir ?? '', ...(mounts ?? '').split(',').filter((d) => d.startsWith('/'))].filter((d) => styleOf(d));
        if (!dirs.length) continue;
        for (const m of (ports ?? '').matchAll(/:(\d+)->\d+\/tcp/g)) if (!apps.some((a) => a.port === Number(m[1]))) apps.push({ port: Number(m[1]), dirs, name });
      }
      this.docker.apps = apps;
    });
  }
}

/** In den ersten fünf Minuten: Viele Webserver öffnen den Port, lange bevor sie antworten. */
const isYoung = (p: Proc): boolean => !!p.at && Date.now() - p.at < 300_000;

/** Nur was auf GET / mit HTML antwortet, ist eine Web-App. */
function get(port: number, timeout: number, target = '/', depth = 0): Promise<{ title: string; ok: boolean }> {
  return new Promise((resolve) => {
    const req = http.get({ host: 'localhost', port, path: target, timeout, headers: { accept: 'text/html' } }, (res) => {
      const loc = res.headers.location;
      if (res.statusCode! >= 300 && res.statusCode! < 400 && loc && depth < 2) {
        res.resume();
        if (loc.startsWith('/')) { resolve(get(port, timeout, loc, depth + 1)); return; }
        resolve({ title: '', ok: true }); return;
      }
      const html = /text\/html/.test(res.headers['content-type'] ?? '');
      if (!html || res.statusCode! >= 500) { res.resume(); resolve({ title: '', ok: false }); return; }
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (d) => { body += d; if (body.length > 60_000) req.destroy(); });
      const done = () => resolve({ title: (/<title[^>]*>([^<]*)</i.exec(body)?.[1] ?? '').trim().slice(0, 80), ok: res.statusCode! < 400 || /<html/i.test(body) });
      res.on('end', done); res.on('close', done);
    });
    req.on('timeout', () => { req.destroy(); resolve({ title: '', ok: false }); });
    req.on('error', () => resolve({ title: '', ok: false }));
  });
}

/** Startbefehle aus package.json in den Ordnern eines Projekts. */
export function startScripts(projectId: string, dirs: string[]): StartScript[] {
  const out: StartScript[] = [];
  for (const dir of dirs) {
    for (const sub of ['', 'app', 'web', 'website', 'frontend', 'client']) {
      const d = path.join(dir, sub);
      if (out.some((s) => inside(s.dir, d) && inside(d, s.dir))) continue;
      try {
        const scripts = JSON.parse(fs.readFileSync(path.join(d, 'package.json'), 'utf8')).scripts ?? {};
        const name = ['dev', 'start', 'preview', 'serve'].find((n) => scripts[n]);
        if (name) out.push({ projectId, dir: d, name, command: `npm run ${name}` });
      } catch { /* kein Node-Projekt */ }
    }
  }
  return out.slice(0, 8);
}
