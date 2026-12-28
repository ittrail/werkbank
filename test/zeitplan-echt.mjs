// Zeitpläne mit echten Claude-Sitzungen (Haiku, drei sehr kurze): WERKBANK_EXE=<Werkbank.exe> node test/zeitplan-echt.mjs <Ordner, dem Claude schon vertraut, ohne Git>
// Eigener Datenordner, unsichtbares Fenster. Die drei Verläufe löscht der Test am Ende, einzeln und nach ihrer Kennung.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startApp } from './app.mjs';

const WORK = path.resolve(process.argv[2] ?? 'C:/temp'), data = fs.mkdtempSync(path.join(os.tmpdir(), 'wb-zeitplan-')), made = new Set();
let bad = 0; const t0 = Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const ok = (name, v, extra = '') => { if (!v) bad++; console.log(`${v ? 'OK   ' : 'FEHLT'} ${((Date.now() - t0) / 1000).toFixed(0).padStart(4)} s  ${name}${extra ? '  ' + extra : ''}`); };
const two = (n) => String(n).padStart(2, '0'), clock = (d) => `${two(d.getHours())}:${two(d.getMinutes())}`, day = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
/** Die nächste volle Minute, die noch mindestens 20 Sekunden entfernt ist */
const soon = (more = 0) => new Date(Math.ceil((Date.now() + 20_000) / 60_000) * 60_000 + more * 60_000);
let app, page, log, state; const logs = [];
const start = async () => { ({ app, page, log, state } = await startApp(data)); logs.push(log); };
const until = async (f, ms) => { for (const end = Date.now() + ms; Date.now() < end; await sleep(500)) { const v = await f(); if (v) return v; } return undefined; };
const plan = (id) => state((s, i) => s.plans.find((p) => p.id === i), id), live = (id) => state((s, i) => { const x = s.sessions.find((y) => y.id === i); return x && { status: x.live?.status, reason: x.attention?.reason, title: x.title }; }, id);
const save = (p) => page.evaluate((x) => window.werkbank.savePlan(x), p), turns = (id) => page.evaluate((i) => window.werkbank.history(i).then((h) => h.turns.map((t) => ({ role: t.role, text: t.text }))), id);
const ran = (id, n = 1, ms = 200_000) => until(async () => { const p = await plan(id); return p?.runs.length >= n && p; }, ms);
const close = async () => { const proc = app.process(), gone = new Promise((r) => proc.once('exit', r)); await app.evaluate(({ app }) => { globalThis.quitAnswer = 0; app.quit(); }).catch(() => {}); if (await Promise.race([gone.then(() => 1), sleep(60_000).then(() => 0)]) === 0) { console.log('      endet nicht von selbst'); proc.kill(); } };
try {
  await start();
  await page.evaluate(() => window.werkbank.saveSettings({ claudeArgs: '--model haiku' }));
  await page.evaluate((root) => window.werkbank.createProject({ name: '', root }), WORK);
  const pid = await until(() => state((s, r) => s.projects.find((p) => p.root.replace(/\\/g, '/').toLowerCase() === r)?.id, WORK.replace(/\\/g, '/').toLowerCase()), 20_000); if (!pid) throw new Error('Projekt fehlt');

  const at = soon(), base = { projectId: pid, days: [], on: true };
  const a = await save({ ...base, title: 'Probe einmal', prompt: 'Antworte nur mit dem Wort: fertig. Kein Werkzeug benutzen.', time: clock(at), repeat: 'einmal', date: day(at) });
  const b = await save({ ...base, title: 'Probe mit Frage', prompt: 'Stelle mir mit dem Werkzeug AskUserQuestion genau eine Frage mit zwei Antworten: Kaffee oder Tee?', time: clock(at), repeat: 'taeglich' });
  ok('Zwei Pläne gespeichert', a.ok !== false && b.ok !== false, `für ${clock(at)}`); const A = a.id ?? a.value?.id ?? a.data?.id, B = b.id ?? b.value?.id ?? b.data?.id; if (!A || !B) throw new Error(`Antwort ohne Kennung: ${JSON.stringify(a)}`);
  ok('Der nächste Zeitpunkt stimmt', (await plan(A)).next === at.getTime() && (await plan(B)).next === at.getTime());

  const pa = await ran(A), pb = await ran(B), ra = pa?.runs[0], rb = pb?.runs[0]; for (const r of [ra, rb]) if (r?.sessionId) made.add(r.sessionId);
  ok('Einmaliger Auftrag startet', ra?.result === 'gestartet' && !!ra.sessionId, `${((ra?.at ?? 0) - at.getTime()) / 1000} s nach der Zeit, ${JSON.stringify(ra?.why ?? '')}`);
  ok('Täglicher Auftrag startet', rb?.result === 'gestartet' && !!rb.sessionId, JSON.stringify(rb?.why ?? ''));
  ok('Der einmalige kommt nicht wieder, der tägliche morgen', pa?.next === 0 && pb?.next > Date.now() + 20 * 3600_000, `${pa?.next} ${pb && new Date(pb.next).toLocaleString('de-AT')}`);
  if (ra?.sessionId) {
    ok('Claude antwortet', !!(await until(async () => (await turns(ra.sessionId)).some((t) => t.role === 'claude' && /fertig/i.test(t.text)), 120_000)));
    const t = await turns(ra.sessionId); ok('Der Auftrag steht als erste Nachricht da, genau einmal', t[0]?.text.startsWith('Antworte nur mit dem Wort') && t.filter((x) => x.role === 'du').length === 1, JSON.stringify(t).slice(0, 160));
    ok('Danach ist die Sitzung frei', !!(await until(async () => (await live(ra.sessionId))?.status === 'idle', 60_000)), JSON.stringify(await live(ra.sessionId)));
  }
  if (rb?.sessionId) {
    ok('Claudes Frage meldet sich als „braucht dich“', !!(await until(async () => (await live(rb.sessionId))?.reason === 'waiting', 180_000)), JSON.stringify(await live(rb.sessionId)));
    const again = soon(), before = await turns(rb.sessionId); await save({ ...base, id: B, title: 'Probe mit Frage', prompt: (await plan(B)).prompt, time: clock(again), repeat: 'taeglich' });
    const p2 = await ran(B, 2), last = p2?.runs[0]; if (last?.sessionId) made.add(last.sessionId);
    ok('Der nächste Lauf fällt aus, solange die Frage offen ist', last?.result === 'ausgelassen', JSON.stringify(last));
    ok('Die Frage blieb unbeantwortet', (await live(rb.sessionId))?.reason === 'waiting' && (await turns(rb.sessionId)).length === before.length);
    await page.evaluate((id) => window.werkbank.setPlan(id, false), B); ok('Ausgeschaltet hat er keinen nächsten Zeitpunkt', !!(await until(async () => (await plan(B)).next === 0, 5000)));
  }

  const later = soon(), c = await save({ ...base, title: 'Probe nachholen', prompt: 'Antworte nur mit dem Wort: nachgeholt. Kein Werkzeug benutzen.', time: clock(later), repeat: 'einmal', date: day(later) }), C = c.id ?? c.value?.id ?? c.data?.id;
  await page.evaluate((ids) => window.werkbank.park(ids), [...made]); await sleep(4000); await close(); const wait = later.getTime() + 15_000 - Date.now(); console.log(`      Werkbank ist zu, ${Math.round(wait / 1000)} s bis nach dem Zeitpunkt`); await sleep(Math.max(0, wait));
  await start(); const pc = await ran(C), rc = pc?.runs[0]; if (rc?.sessionId) made.add(rc.sessionId);
  ok('Was fällig war, während Werkbank zu war, holt sie nach', rc?.result === 'gestartet' && !!rc.sessionId, `${Math.round(((rc?.at ?? 0) - later.getTime()) / 1000)} s nach der Zeit`);
  if (rc?.sessionId) ok('… und Claude antwortet', !!(await until(async () => (await turns(rc.sessionId)).some((t) => t.role === 'claude' && /nachgeholt/i.test(t.text)), 120_000)));
  ok('Die übrigen Pläne sind nach dem Neustart da und still', (await plan(A))?.runs.length === 1 && (await plan(B))?.runs.length === 2 && (await plan(B))?.on === false);
  await page.evaluate((ids) => window.werkbank.park(ids), [...made]); await sleep(4000);
} catch (e) { bad++; console.log('ABBRUCH', e.message.slice(0, 500)); }
await close();
const errors = logs.flat().join('').split('\n').filter((l) => /SEITE|KONSOLE|LADEFEHLER|Unerwartet|Error/.test(l)); ok('Keine Fehler im Protokoll', !errors.length, errors.slice(0, 5).join(' / ').slice(0, 600));
const dir = path.join(os.homedir(), '.claude/projects', WORK.replace(/[^a-zA-Z0-9]/g, '-'));
for (const id of made) if (/^[0-9a-f-]{36}$/.test(id)) { const f = path.join(dir, `${id}.jsonl`); console.log('      Verlauf', id.slice(0, 8), fs.existsSync(f) ? 'gelöscht' : 'nicht gefunden'); fs.rmSync(f, { force: true }); }
fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(bad ? `${bad} Prüfungen fehlgeschlagen.` : 'Alle Prüfungen bestanden.'); process.exit(bad ? 1 : 0);
