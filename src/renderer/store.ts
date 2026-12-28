import { useSyncExternalStore } from 'react';
import type { Period, Step } from '../shared/verbrauch';
import type { Api } from '../shared/api';
import { getLang, pickLang, setLang, t, tx, type Msg } from '../shared/i18n';
import type { Session, State } from '../shared/types';
import { demoApi, demoPicture } from './demo';
import { revive, type Mail } from './gespraech';
import { inQuiet } from './files';

export const api: Api = (window as any).werkbank ?? demoApi;
export const isDemo = !(window as any).werkbank;

/** Adresse eines Bildes: aus dem Dateizugriff der App, in der Browser-Vorschau gezeichnet. */
export const wb = (path: string): string => (isDemo ? demoPicture(path) : `wb://${path}`);

export type Section = 'agents' | 'assets' | 'files' | 'apps' | 'sitebin' | 'links' | 'contacts' | 'meetings' | 'plans';

export type DialogState =
  | { kind: 'newAgent'; projectId: string; prompt?: string; cwd?: string }
  | { kind: 'newProject' }
  | { kind: 'join'; link?: string }
  | { kind: 'project'; projectId: string }
  /** asset: Der Pfad steht erst fest, wenn der Agent gewählt ist. samePc: verweist auf Dateien, die nur auf dem PC des Projekts liegen */
  | { kind: 'give'; projectId: string; text: string; what: string; asset?: string; samePc?: boolean }
  | { kind: 'tidy' }
  | { kind: 'settings' }
  | { kind: 'keys' }
  | { kind: 'site'; projectId: string; id?: string }
  | { kind: 'link'; projectId: string; id?: string }
  | { kind: 'contact'; projectId: string; id?: string }
  | { kind: 'plan'; projectId: string; id?: string; prompt?: string }
  | { kind: 'move'; sessionId: string }
  | { kind: 'takeOver'; sessionId: string; prompt?: string }
  | null;

export interface Spot { /** wie bei history() */ before: number; at: number; /** Wonach gesucht wurde */ q: string }
export interface MenuItem { label: string; run: () => void; danger?: boolean; hint?: string; checked?: boolean }
export interface Toast { id: number; kind: 'info' | 'error'; text: string; action?: { label: string; run: () => void } }

interface Ui {
  sidebar: number;
  sidebarOpen: boolean;
  open: Record<string, boolean>;
  mru: string[];
  onlyLive: boolean;
  drafts: Record<string, string>;
  dialog: DialogState;
  palette: boolean;
  menu: { x: number; y: number; items: (MenuItem | null)[] } | null;
  toasts: Toast[];
  /** Suchleiste im genannten Tab; n zählt hoch, damit ein zweiter Druck das Feld wieder anwählt */
  find: { panel: string; n: number } | null;
  dropHint: string;
  /** Die Einführung auf der Tafel wurde gelesen */
  introDone: boolean;
  previews: Record<number, string>;
  /** Je Sitzung, was von hier abgeschickt ist und noch nicht im Verlauf steht, siehe senden.ts */
  pending: Record<string, Mail[]>;
  /** Als Claude hier zuletzt nichts annahm, weil eine Frage offen war: der Zustand der Sitzung dabei. Ändert er sich, ist der Hinweis überholt */
  refused: Record<string, string>;
  /** Sitzungen, die ihren Verlauf zeigen, obwohl ein Terminal läuft. Was hier fehlt, zeigt das Terminal */
  reading: Record<string, boolean>;
  /** Abgeschickt, aber das Terminal gibt es noch nicht */
  starting: Record<string, boolean>;
  active: { sessionId?: string; projectId?: string; section?: Section };
  /** Je Sitzung die frühere Stelle, die jemand über die Suche geöffnet hat, statt Terminal oder Ende des Verlaufs */
  spots: Record<string, Spot | undefined>;
  /** Was man auf der Seite „Verbrauch“ zuletzt gewählt hat */
  usage: { period: Period; step?: Step; free?: [number, number]; peer?: string; by: 'projects' | 'sessions' | 'models' | 'bars' };
  /** Abschnitt „Dateien“ je Projekt: welche Ordner offen sind und welche Datei daneben steht */
  files: Record<string, FilesOpen | undefined>;
  /** Lange Zeilen in Text und Code umbrechen */
  wrap: boolean;
}
export interface FilesOpen { open: string[]; shown?: string }

const KEY = 'werkbank-ui';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } })();
export let ui: Ui = {
  sidebar: 332, sidebarOpen: true, open: {}, mru: [], onlyLive: false, drafts: {}, introDone: false, usage: { period: 'heute', by: 'projects' }, files: {}, wrap: true, reading: {}, ...saved,
  pending: Object.fromEntries(Object.entries((saved.pending ?? {}) as Record<string, Mail[]>).map(([k, l]) => [k, revive(l)] as const).filter(([, l]) => l.length)),
  dialog: null, palette: false, menu: null, find: null, dropHint: '', toasts: [], previews: {}, refused: {}, starting: {}, active: {}, spots: {},
};
export let state: State;

// node_modules und Ähnliches geht nur auf, wenn es jemand in dieser Sitzung aufmacht
for (const f of Object.values(ui.files)) if (f) f.open = f.open.filter((d) => !inQuiet(d));

const subs = new Set<() => void>();
let version = 0;
const sub = (f: () => void) => { subs.add(f); return () => { subs.delete(f); }; };
const notify = () => { version++; for (const f of subs) f(); };

export function setUi(p: Partial<Ui>): void {
  ui = { ...ui, ...p };
  const { sidebar, sidebarOpen, open, mru, onlyLive, drafts, introDone, usage, files, wrap, reading, pending } = ui;
  // Ist der Platz voll, etwa nach einem riesigen Entwurf, geht die Oberfläche trotzdem weiter
  try { localStorage.setItem(KEY, JSON.stringify({ sidebar, sidebarOpen, open, mru, onlyLive, drafts, introDone, usage, files, wrap, reading, pending })); } catch (e) { console.error('Merken:', e); }
  notify();
}
export function setState(p: Partial<State>): void {
  state = { ...state, ...p };
  if (p.settings) { setLang(pickLang(p.settings.language, navigator.languages), [p.settings.region ?? '', ...navigator.languages]); document.documentElement.lang = getLang(); }
  notify();
}

/** Löst bei jeder Änderung ein neues Rendern aus; die Daten selbst sind unveränderliche Schnappschüsse. */
export function useStore(): { state: State; ui: Ui } {
  useSyncExternalStore(sub, () => version);
  return { state, ui };
}

/** Nur ein Ausschnitt des Standes: zeichnet neu, wenn er ein anderes Objekt ist, nicht bei jeder Änderung */
export const usePick = <V,>(f: () => V): V => useSyncExternalStore(sub, f);

let toastId = 0;
export function toast(m: Msg, kind: 'info' | 'error' = 'info', action?: Toast['action']): void {
  const id = ++toastId, text = tx(m);
  setUi({ toasts: [...ui.toasts.filter((x) => x.text !== text).slice(-3), { id, kind, text, action }] });
  setTimeout(() => setUi({ toasts: ui.toasts.filter((x) => x.id !== id) }), kind === 'error' || action ? 9000 : 4000);
}
/** Entfernt sofort und bietet an, es zurückzuholen. Das ist schneller als jede Nachfrage. */
export function removed(id: string, text: Msg, back: () => void = () => api.undo(id)): void { toast(text, 'info', { label: t('common.undo'), run: back }); }
export const showDialog = (dialog: DialogState): void => setUi({ dialog, menu: null, palette: false });
export function showMenu(e: { clientX: number; clientY: number; preventDefault(): void; currentTarget?: EventTarget | null }, items: (MenuItem | null | false)[]): void {
  e.preventDefault();
  let x = e.clientX, y = e.clientY;
  if (!x && !y && e.currentTarget instanceof Element) { const r = e.currentTarget.getBoundingClientRect(); x = r.left; y = r.bottom; }
  setUi({ menu: { x, y, items: items.filter((i) => i !== false) as (MenuItem | null)[] } });
}
export const project = (id: string) => state.projects.find((p) => p.id === id);
export const sessionById = (id: string) => state.sessions.find((s) => s.id === id);
export function remember(sessionId: string): void { setUi({ mru: [sessionId, ...ui.mru.filter((x) => x !== sessionId)].slice(0, 40) }); }

export const isBusy = (s: Session): boolean => s.live?.status === 'busy' || s.live?.status === 'starting' || s.live?.status === 'shell';
/** Sortierung nach Dringlichkeit: wartet, fertig, der Rest nach Zeit. */
export function needsYou(list: Session[]): Session[] {
  return list.filter((s) => s.attention).sort((a, b) => (a.attention!.reason === b.attention!.reason ? b.attention!.at - a.attention!.at : a.attention!.reason === 'waiting' ? -1 : 1));
}
