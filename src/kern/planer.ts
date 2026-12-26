/**
 * Was Werkbank zu einer bestimmten Zeit selbst tut: eine Sitzung weitermachen lassen, sobald ihr Limit neu beginnt, und Pläne starten. Beides nur, weil ein Mensch es eingeschaltet hat.
 * Uhr, Zufall und alles, was etwas tut, kommen von außen: Der Test stellt die Uhr, statt zu warten. Eine Frage im Terminal beantwortet hier niemand, siehe docs/ZEITPLAN.md.
 */
import { randomUUID } from 'node:crypto';
import type { Result } from '../shared/api';
import { msg, type Msg } from '../shared/i18n';
import { byNext, LATE, lastDue, MAX_PLANS, MAX_PROMPTS, MAX_RUNS, nextRun, planProblem } from '../shared/plan';
import type { Plan, PlanInput, PlanRun } from '../shared/types';
import type { Stop } from './limitstopp';

/** So steht ein Plan auf der Platte. root = Ordner des Projekts, falls dessen Verläufe inzwischen alle weg sind */
export type StoredPlan = Plan & { root: string };
/** Weitermachen nach dem Limit. at = der Halt, für den es gilt; sent = abgeschickt, und nun zeigt sich, ob das Limit wirklich frei war */
export interface GoOn { at: number; due: number; sent?: number; tries?: number }
export interface PlanDb { plans: Record<string, StoredPlan>; goOn: Record<string, GoOn> }

/** Eine Sitzung in diesem Augenblick. zu = Sie ist geparkt oder zu Ende */
export interface Look { where: 'hier' | 'extern' | 'zu'; /** Claudes eigene Angabe, frisch gelesen; undefined = keine */ status?: string; /** Im Eingabefeld steht etwas */ draft: boolean; /** Im Terminal ist eine Auswahl offen */ choosing: boolean; /** Dort steht die Frage, ob man dem Ordner traut */ trust: boolean; lastInput: number }
export interface World {
  now(): number;
  /** 0 bis 1 */
  random(): number;
  db: PlanDb;
  save(): void;
  /** Der Stand hat sich geändert */
  changed(what: 'plans' | 'sessions'): void;
  /** undefined = gibt es nicht mehr oder ist ausgeblendet */
  look(sessionId: string): Look | undefined;
  /** Frisch aus dem Verlauf */
  stop(sessionId: string): Stop | null;
  /** Bis wann das Konto dieses Rechners laut Claude gesperrt ist, 0 = frei */
  blocked(): number;
  /** Schickt die Bitte weiterzumachen und öffnet die Sitzung dafür, wenn sie geparkt ist. false = Sie kam nicht an: Dort ist eine Frage offen */
  goOn(sessionId: string): Promise<boolean>;
  start(p: StoredPlan): Promise<Result<{ sessionId: string }>>;
  /** Die Sitzung meldet sich als „braucht dich“ */
  needsYou(sessionId: string): void;
  toast(kind: 'info' | 'error', text: Msg): void;
  project(id: string): { root: string; hidden: boolean } | undefined;
}

const S = 1000, MIN = 60 * S;
/**
 * So lange nach dem Neubeginn geht die Nachricht frühestens hinaus, dazu kommt der Zufall. Claude Code kann auch selbst weitermachen, wenn man das im Terminal gewählt hat: In echten Verläufen tat es das
 * 58 bis 93 Sekunden danach. Wer früher schickt, schickt doppelt.
 */
const AFTER = 150 * S, SPREAD = 90 * S, /** Abstand zwischen zwei Sitzungen */ GAP = 20 * S;
/** Nach dem Abschicken: So lange braucht Claude höchstens, um zu merken, dass das Limit doch noch gilt */
const PROOF = 2 * MIN, TRIES = 3;
/** Sagt Claude so lange nach dem Start nichts, hängt es an einer Frage */
const SILENT = MIN;

export class Planner {
  private busy = false;
  private nextSend = 0;
  /** Eben gestartete Läufe, bis Claude sich gemeldet hat: Plan → Sitzung */
  private fresh = new Map<string, { sessionId: string; since: number; told: boolean }>();
  constructor(private w: World) {}

  /** Alle paar Sekunden. Was fällig ist, kommt einzeln dran: höchstens eine Nachricht und ein Start je Runde */
  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try { this.watch(); await this.goOns(); await this.plans(); } catch (e) { console.error('Planer:', e); } finally { this.busy = false; }
  }

  /* ---------------------------------------------------------------- Weitermachen nach dem Limit */

  /** Wann die Sitzung weitermacht; undefined = nicht eingeschaltet */
  again(sessionId: string): number | undefined { const g = this.w.db.goOn[sessionId]; return g && !g.sent ? g.due : undefined; }
  /** on gilt für diesen einen Halt. Danach ist es wieder aus */
  setGoOn(sessionId: string, on: boolean): Result {
    const { db } = this.w;
    if (!on) { if (!db.goOn[sessionId]) return { ok: true }; delete db.goOn[sessionId]; this.w.changed('sessions'); return { ok: true }; }
    if (db.goOn[sessionId]?.sent) return { ok: true }; // eben geschickt: Ein zweites Mal käme es doppelt an
    const stop = this.w.look(sessionId) && this.w.stop(sessionId);
    if (!stop) return { ok: false, error: msg('plan.notStopped') };
    db.goOn[sessionId] = { at: stop.at, due: this.after(stop.resets) }; this.w.changed('sessions');
    return { ok: true };
  }
  private after(resets: number): number { return Math.max(this.w.now() + 5 * S, resets + AFTER + this.w.random() * SPREAD); }

  private async goOns(): Promise<void> {
    const { db } = this.w, now = this.w.now(), put = (id: string, g?: GoOn): void => { if (g) db.goOn[id] = g; else delete db.goOn[id]; this.w.save(); this.w.changed('sessions'); };
    for (const [id, g] of Object.entries(db.goOn)) if (g.sent && now >= g.sent + PROOF) {
      const stop = this.w.stop(id), tries = (g.tries ?? 0) + 1;
      if (!stop || this.w.look(id)?.status === 'busy') put(id); // läuft
      else if (stop.at > g.sent && tries < TRIES && stop.resets > now) put(id, { at: stop.at, due: this.after(stop.resets), tries });
      else { put(id); this.w.needsYou(id); } // Die Nachricht steht nicht im Verlauf: Dort fragt Claude etwas, etwa ob es eine lange Sitzung zusammenfassen soll
    }
    const [id, g] = Object.entries(db.goOn).filter(([, x]) => !x.sent && x.due <= now).sort((a, b) => a[1].due - b[1].due)[0] ?? [];
    if (!id || !g || now < this.nextSend) return;
    const x = this.w.look(id), stop = x && this.w.stop(id);
    if (!stop) return put(id); // weg, ausgeblendet oder längst weitergelaufen
    if (stop.at !== g.at && stop.resets > now) return put(id, { ...g, at: stop.at, due: this.after(stop.resets) }); // Der Mensch hat es inzwischen selbst versucht und ist wieder angestoßen
    const blocked = this.w.blocked();
    if (blocked > now) return put(id, { ...g, due: this.after(blocked) });
    // Hier arbeitet gerade etwas oder jemand: gleich noch einmal nachsehen
    if (x.where !== 'zu' && (x.status === 'busy' || now - x.lastInput < MIN)) return put(id, { ...g, due: now + MIN });
    if (x.where === 'extern' || (x.where === 'hier' && (!['idle', 'shell'].includes(x.status ?? '') || x.draft || x.choosing))) { put(id); return this.w.needsYou(id); }
    // Zuerst vermerkt, dann geschickt: Stürzt Werkbank dazwischen ab, geht nichts ein zweites Mal hinaus
    put(id, { ...g, sent: now }); this.nextSend = now + GAP + this.w.random() * GAP;
    let ok = false;
    try { ok = await this.w.goOn(id); } catch (e) { console.error('Weitermachen:', e); }
    if (!ok) { put(id); this.w.needsYou(id); }
  }

  /* ---------------------------------------------------------------- Pläne */

  list(): Plan[] { return Object.values(this.w.db.plans).map(({ root: _root, ...p }) => p).sort(byNext); }

  save(p: PlanInput): Result<{ id: string }> {
    const { plans } = this.w.db, was = p.id ? plans[p.id] : undefined, root = this.w.project(p.projectId)?.root ?? (was?.projectId === p.projectId ? was.root : undefined), wrong = planProblem(p, this.w.now());
    if (p.id && !was) return { ok: false, error: msg('plan.gone') };
    if (!root) return { ok: false, error: msg('plan.projectGone') };
    if (wrong) return { ok: false, error: wrong };
    if (!was && Object.keys(plans).length >= MAX_PLANS) return { ok: false, error: msg('plan.tooMany', { n: MAX_PLANS }) };
    if (Object.values(plans).reduce((n, x) => n + (x === was ? 0 : x.prompt.length), p.prompt.length) > MAX_PROMPTS) return { ok: false, error: msg('plan.tooLong') };
    const id = was?.id ?? randomUUID(), line = p.title.trim() || p.prompt.trim().split('\n')[0].trim(), days = p.repeat === 'woechentlich' ? [...new Set(p.days)].sort() : [];
    plans[id] = { id, projectId: p.projectId, root, title: line.length > 100 ? line.slice(0, 99).trimEnd() + '…' : line, prompt: p.prompt, time: p.time, repeat: p.repeat, days, date: p.repeat === 'einmal' ? p.date! : '', on: p.on, next: 0, runs: was?.runs ?? [] };
    plans[id].next = p.on ? nextRun(plans[id], this.w.now()) : 0;
    this.w.changed('plans');
    return { ok: true, id };
  }
  set(id: string, on: boolean): Result {
    const p = this.w.db.plans[id], next = p && on ? nextRun(p, this.w.now()) : 0;
    if (!p) return { ok: false, error: msg('plan.gone') };
    if (on && !next) return { ok: false, error: msg('plan.past') };
    Object.assign(p, { on, next }); this.w.changed('plans');
    return { ok: true };
  }
  /** Liefert, wie es sich zurückholen lässt */
  remove(id: string): (() => void) | undefined {
    const { plans } = this.w.db, p = plans[id];
    if (!p) return undefined;
    delete plans[id]; this.w.changed('plans');
    return () => { plans[id] = p; if (p.on) { p.next = nextRun(p, this.w.now()); p.on = !!p.next; } this.w.changed('plans'); };
  }

  private note(p: StoredPlan, run: PlanRun): void { p.runs = [run, ...p.runs].slice(0, MAX_RUNS); this.w.save(); this.w.changed('plans'); }
  private failed(p: StoredPlan): void { this.w.toast('error', msg('plan.failed', { title: p.title })); }

  private async plans(): Promise<void> {
    const now = this.w.now(), all = Object.values(this.w.db.plans).filter((p) => p.on);
    for (const p of all) if (p.next > now) {
      // Jedes Mal neu gerechnet: Der Rechner kann in einer anderen Zeitzone stehen, oder seine Uhr war für einen Augenblick falsch
      const last = p.runs[0]?.at ?? 0, next = nextRun(p, last < now + LATE ? Math.max(now, last) : now);
      if (next && next !== p.next) { p.next = next; this.w.save(); this.w.changed('plans'); }
    }
    const p = all.filter((x) => x.next <= now).sort((a, b) => a.next - b.next)[0];
    if (!p) return;
    // Stand der Rechner tagelang, zählt nur der letzte Zeitpunkt. Weitergestellt wird vor dem Start: Ein Absturz dabei startet nichts doppelt
    const at = lastDue(p, p.next, now), before = p.runs.find((r) => r.sessionId)?.sessionId;
    p.next = nextRun(p, now); p.on = !!p.next; this.w.save(); this.w.changed('plans');
    if (now - at > LATE) return this.note(p, { at, result: 'verpasst' });
    if (this.w.project(p.projectId)?.hidden) return this.note(p, { at, result: 'ausgelassen', why: msg('plan.hidden') });
    if (before && this.running(before)) return this.note(p, { at, result: 'ausgelassen', why: msg('plan.stillRunning') });
    let r: Awaited<ReturnType<World['start']>>;
    try { r = await this.w.start(p); } catch (e: any) { r = { ok: false, error: String(e?.message ?? e) }; }
    if (r.ok) { this.note(p, { at, result: 'gestartet', sessionId: r.sessionId }); this.fresh.set(p.id, { sessionId: r.sessionId, since: this.w.now(), told: false }); }
    else { this.note(p, { at, result: 'fehlgeschlagen', why: r.error }); this.failed(p); }
  }
  /** Arbeitet noch, wartet auf den Menschen oder hängt beim Start. Offen und fertig zählt nicht */
  private running(sessionId: string): boolean { const x = this.w.look(sessionId); return !!x && x.where !== 'zu' && x.status !== 'idle'; }

  /** Hat sich Claude nach dem Start gemeldet? Bis dahin fragt es vielleicht, ob es dem Ordner trauen darf. Das beantwortet nur ein Mensch, und danach läuft der Auftrag von selbst an */
  private watch(): void {
    for (const [id, f] of this.fresh) {
      const p = this.w.db.plans[id], run = p?.runs.find((r) => r.sessionId === f.sessionId), x = this.w.look(f.sessionId), turn = (result: PlanRun['result'], why?: Msg): void => { run!.result = result; if (why) run!.why = why; else delete run!.why; this.w.save(); this.w.changed('plans'); };
      if (!run) { this.fresh.delete(id); continue; }
      if (x?.status && x.where !== 'zu') { this.fresh.delete(id); if (f.told) turn('gestartet'); continue; }
      if (!x || x.where === 'zu') { this.fresh.delete(id); if (!f.told) { turn('fehlgeschlagen', msg('plan.ended')); this.failed(p); } continue; }
      if (f.told || this.w.now() - f.since < SILENT) continue;
      f.told = true; turn('fehlgeschlagen', msg(x.trust ? 'plan.trust' : 'plan.silent')); this.w.needsYou(f.sessionId); this.failed(p);
    }
  }
}
