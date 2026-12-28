/**
 * Nachrichten aus dem Verlauf an eine laufende Sitzung. Der Text verlässt das Eingabefeld in dem Augenblick, in dem er hinausgeht, und liegt dann in ui.pending: So geht er nie zweimal hinaus.
 * Wirft submit, ist nichts geschrieben, und er kommt ins Feld zurück. Nur wenn die Leitung zu einem anderen PC dabei abriss, weiß das niemand: Dann bleibt er stehen, bis er im Verlauf auftaucht
 * oder ein Mensch entscheidet.
 */
import type { History } from '../shared/types';
import { t, type Key } from '../shared/i18n';
import { peerKey, peerOf } from '../shared/peer';
import { markOf, overdue, settle, type Mail, type Mark } from './gespraech';
import { api, sessionById, setUi, state, toast, ui } from './store';
import { rightsOf } from './rights';

const NONE: Mail[] = [];
export const mailsOf = (sessionId: string): Mail[] => ui.pending[sessionId] ?? NONE;
function change(sessionId: string, f: (l: Mail[]) => Mail[]): void {
  const was = mailsOf(sessionId), now = f(was); if (now === was) return;
  const { [sessionId]: _, ...rest } = ui.pending; setUi({ pending: now.length ? { ...rest, [sessionId]: now } : rest });
}
/** Unterwegs kann die Sitzung nach /clear eine andere Nummer bekommen haben */
const homeOf = (id: number): string => Object.keys(ui.pending).find((k) => ui.pending[k].some((x) => x.id === id)) ?? '';

const known = new Map<string, Mark>();
/** Was der offene Verlauf zuletzt zeigte */
export const saw = (sessionId: string, h: History): void => { known.set(sessionId, markOf(h.turns)); };
/** Nur was nach diesem Augenblick geschrieben ist, kann die neue Nachricht sein. lastActivity stammt von derselben Uhr wie der Verlauf */
function since(sessionId: string): Mark { const last = sessionById(sessionId)?.lastActivity ?? 0, m = known.get(sessionId); return m && m.at >= last ? m : { at: last, n: 1 }; }

let last = 0;
export function add(sessionId: string, text: string, o: Partial<Mail> = {}): number {
  const id = (last = Math.max(last + 1, Date.now())); change(sessionId, (l) => [...l, { id, text, at: Date.now(), after: since(sessionId), state: 'sendet', ...o }]); return id;
}
export const mark = (id: number, state: Mail['state']): void => change(homeOf(id), (l) => l.map((x) => (x.id === id ? { ...x, state } : x)));
export const forget = (id: number): void => change(homeOf(id), (l) => l.filter((x) => x.id !== id));
export const arrived = (sessionId: string, h: History): void => change(sessionId, (l) => settle(l, h));
export const waitedLong = (sessionId: string): void => change(sessionId, overdue);
/** Das Terminal zeigt selbst, womit die Sitzung geweckt wurde */
export const shown = (sessionId: string): void => change(sessionId, (l) => (l.some((x) => x.woke && x.state === 'wartet') ? l.filter((x) => !x.woke || x.state !== 'wartet') : l));
/** Zurück ins Eingabefeld, vor das, was inzwischen dort steht */
export function takeBack(ids: number[]): void {
  const home = homeOf(ids[0]), text = mailsOf(home).filter((x) => ids.includes(x.id)).map((x) => x.text); if (!text.length) return;
  const { [home]: l, ...rest } = ui.pending, left = l.filter((x) => !ids.includes(x.id));
  setUi({ pending: left.length ? { ...rest, [home]: left } : rest, drafts: { ...ui.drafts, [home]: [...text, ui.drafts[home]].filter(Boolean).join('\n') } });
}
/** Nach /clear trägt dasselbe Terminal eine neue Sitzung: Ansicht, Entwurf und was unterwegs ist ziehen mit */
export function moved(from: string, to: string): void {
  const { [from]: draft, ...drafts } = ui.drafts, { [from]: reading, ...views } = ui.reading, { [from]: mails, ...pending } = ui.pending;
  if (draft || reading || mails) setUi({ drafts: { ...drafts, ...(draft ? { [to]: [draft, drafts[to]].filter(Boolean).join('\n') } : {}) }, reading: { ...views, ...(reading ? { [to]: true } : {}) }, pending: { ...pending, ...(mails ? { [to]: [...mails, ...(pending[to] ?? [])] } : {}) } });
  if (mails) void pump(to);
}

/** Ältere Werkbanken auf anderen PCs prüfen nicht, ob eine Frage offen ist. Dort schickt nur ab, wer das Terminal vor sich hat */
export const canSubmit = (sessionId: string): boolean => { const key = peerOf(sessionId); return !key || !!state.remote.peers.find((x) => peerKey(x.id) === key)?.can?.includes('submit'); };
/** Woran man erkennt, dass sich seit einer Absage etwas getan hat */
export const stamp = (sessionId: string): string => { const l = sessionById(sessionId)?.live; return `${l?.status} ${l?.statusAt}`; };

/** Schickt ab, was im Eingabefeld steht. Mehrere gehen der Reihe nach hinaus, damit sie auch so ankommen */
export function say(sessionId: string): void {
  const text = ui.drafts[sessionId]?.trim(); if (!text) return;
  const { [sessionId]: _, ...drafts } = ui.drafts, { [sessionId]: __, ...refused } = ui.refused;
  setUi({ drafts, refused }); add(sessionId, text); void pump(sessionId);
}
/** Was submit gerade in der Hand hat. Nichts davon geht ein zweites Mal hinaus */
const busy = new Set<string>(), out = new Set<number>();
const next = (v: Mail): boolean => v.state === 'sendet' && !v.woke && !out.has(v.id);
async function pump(sessionId: string): Promise<void> {
  if (busy.has(sessionId)) return;
  busy.add(sessionId);
  try {
    for (let x; (x = mailsOf(sessionId).find(next)); ) {
      const { id, text } = x, ptyId = sessionById(sessionId)?.ptyId;
      if (!ptyId) { back(sessionId); return; } // eben geparkt: Das nächste Enter weckt sie auf
      out.add(id);
      try { mark(id, (await api.submit(ptyId, text)) === 'sent' ? 'wartet' : 'eingefuegt'); out.delete(id); } catch (e) {
        // Über die Prozessgrenze reist nur der Schlüssel der Meldung mit. Ohne einen, den es vor dem Schreiben gibt, ist von einem anderen PC nicht zu sagen, wie weit es kam
        const said = String((e as Error)?.message ?? e), key = /remote\.err\w+/.exec(said)?.[0], home = homeOf(id) || sessionId, r = rightsOf(home);
        if (r.far && (!key || /Lost|Failed/.test(key))) { mark(id, 'unklar'); out.delete(id); continue; }
        out.delete(id); back(home);
        if (key === 'remote.errAsks') setUi({ refused: { ...ui.refused, [home]: stamp(home) } });
        else toast(key ? t(key as Key, { name: r.pc }) : t('session.notSent'), 'error');
        return;
      }
    }
  } finally { busy.delete(sessionId); }
}
const back = (sessionId: string): void => takeBack(mailsOf(sessionId).filter(next).map((x) => x.id));
