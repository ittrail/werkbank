import { useSyncExternalStore } from 'react';
import type { Period, Step } from '../shared/verbrauch';
import type { Api } from '../shared/api';
import { getLang, pickLang, setLang, t, tx, type Msg } from '../shared/i18n';
import type { Session, State } from '../shared/types';
import { demoApi, demoPicture } from './demo';

export const api: Api = (window as any).werkbank ?? demoApi;
export const isDemo = !(window as any).werkbank;

/** Adresse eines Bildes: aus dem Dateizugriff der App, in der Browser-Vorschau gezeichnet. */
export const wb = (path: string): string => (isDemo ? demoPicture(path) : `wb://${path}`);

export type Section = 'agents' | 'assets' | 'apps' | 'sitebin' | 'links' | 'contacts' | 'meetings' | 'plans';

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
  /** Nachricht, mit der eine Sitzung gerade geweckt wird; bleibt sichtbar, bis das Terminal sie selbst zeigt. */
  pending: Record<string, string>;
  /** Abgeschickt, aber das Terminal gibt es noch nicht */
  starting: Record<string, boolean>;
  active: { sessionId?: string; projectId?: string; section?: Section };
  /** Je Sitzung die frühere Stelle, die jemand über die Suche geöffnet hat, statt Terminal oder Ende des Verlaufs */
  spots: Record<string, Spot | undefined>;
  /** Was man auf der Seite „Verbrauch“ zuletzt gewählt hat */
  usage: { period: Period; step?: Step; free?: [number, number]; peer?: string; by: 'projects' | 'sessions' | 'models' | 'bars' };
}

const KEY = 'werkbank-ui';
const saved = (() => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}'); } catch { return {}; } })();
export let ui: Ui = {
  sidebar: 332, sidebarOpen: true, open: {}, mru: [], onlyLive: false, drafts: {}, introDone: false, usage: { period: 'heute', by: 'projects' }, ...saved,
  dialog: null, palette: false, menu: null, find: null, dropHint: '', toasts: [], previews: {}, pending: {}, starting: {}, active: {}, spots: {},
};
export let state: State;

const subs = new Set<() => void>();
let version = 0;
const notify = () => { version++; for (const f of subs) f(); };

export function setUi(p: Partial<Ui>): void {
  ui = { ...ui, ...p };
  const { sidebar, sidebarOpen, open, mru, onlyLive, drafts, introDone, usage } = ui;
  localStorage.setItem(KEY, JSON.stringify({ sidebar, sidebarOpen, open, mru, onlyLive, drafts, introDone, usage }));
  notify();
}
export function setState(p: Partial<State>): void {
  state = { ...state, ...p };
  if (p.settings) { setLang(pickLang(p.settings.language, navigator.languages), [p.settings.region ?? '', ...navigator.languages]); document.documentElement.lang = getLang(); }
  notify();
}

/** Löst bei jeder Änderung ein neues Rendern aus; die Daten selbst sind unveränderliche Schnappschüsse. */
export function useStore(): { state: State; ui: Ui } {
  useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);
  return { state, ui };
}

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
