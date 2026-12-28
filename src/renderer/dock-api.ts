/** Alles, was Tabs öffnet. Getrennt von der Komponente, damit jede Stelle der Oberfläche es benutzen kann. */
import type { DockviewApi, IDockviewPanel, DockviewGroupPanel } from 'dockview-react';
import { t, type Key } from '../shared/i18n';
import { canShow } from '../shared/modell';
import type { Asset } from '../shared/types';
import { api, project, remember, sessionById, setUi, showDialog, state, toast, ui, type Section, type Spot } from './store';
import { drop, guessSize, insertText, termOf } from './terminals';
import { viewOf, wbPath } from './files';
import { peerOf } from '../shared/peer';
import { basename } from '../shared/projects';
import { noteTunnel, trueUrl } from '../shared/tunnel';
import { fileUrl, host, quote, shellName } from './format';
import { rightsOf, whyNot } from './rights';
import { canRecord } from './system';
import { add, mark, takeBack } from './senden';

export let dock: DockviewApi | undefined;
export const setDock = (d: DockviewApi | undefined): void => { dock = d; };

type Params = Record<string, any>;
const find = (f: (p: Params, id: string) => boolean): IDockviewPanel | undefined => dock?.panels.find((p) => f((p.params ?? {}) as Params, p.id));

type Position = 'top' | 'bottom' | 'left' | 'right' | 'center';
/** side = rechts daneben; at = genau dort, wo etwas losgelassen wurde */
export interface OpenOpts { side?: boolean; at?: { group?: DockviewGroupPanel; position: Position; index?: number } }
const DIR = { left: 'left', right: 'right', top: 'above', bottom: 'below', center: 'within' } as const;
function open(id: string, component: string, title: string, params: Params, o: OpenOpts = {}): IDockviewPanel | undefined {
  if (!dock) return undefined;
  const have = dock.getPanel(id);
  if (have) {
    have.api.updateParameters(params);
    if (o.at?.group && !(o.at.group === have.group && have.group.panels.length < 2)) have.api.moveTo({ group: o.at.group, position: o.at.position, index: o.at.index });
    else if (o.side && have.group.panels.length > 1) have.api.moveTo({ group: have.group, position: 'right' });
    have.api.setActive(); return have;
  }
  const active = dock.activeGroup;
  if (o.at) return dock.addPanel({ id, component, title, params, renderer: 'always', position: o.at.group ? { referenceGroup: o.at.group, direction: DIR[o.at.position], ...(o.at.index !== undefined ? { index: o.at.index } : {}) } : { direction: DIR[o.at.position] } });
  return dock.addPanel({ id, component, title, params, renderer: 'always', ...(active ? { position: o.side ? { referenceGroup: active, direction: 'right' as const } : { referenceGroup: active } } : {}) });
}

/**
 * Setzt die Tastatur dorthin, wo weitergeschrieben wird: ins Terminal oder in die Eingabe einer geparkten Sitzung.
 * Ein frisch geöffneter Bereich ist kurz noch unsichtbar und nimmt keinen Fokus an, deshalb über ein paar Bilder hinweg.
 */
export function focusPane(p = dock?.activePanel): void {
  let n = 0;
  const step = () => {
    if (!p || dock?.activePanel !== p || document.querySelector('dialog[open], .palette')) return;
    const x = (p.params ?? {}) as Params, t = termOf(x.ptyId ?? sessionById(x.sessionId ?? '')?.ptyId ?? '');
    const el = t && !t.exited && t.el.isConnected ? t.term.textarea : p.view.content.element.querySelector<HTMLElement>('.composer textarea');
    if (el) { el.focus({ preventScroll: true }); if (document.activeElement === el) return; }
    else if (!x.sessionId && !x.ptyId) return;
    if (++n < 60) requestAnimationFrame(step);
  };
  step();
}

/** Tabs mit festem Namen. dockview merkt sich den Titel vom Öffnen, auch über einen Neustart: nach einem Wechsel der Sprache neu setzen. */
const NAMES: Record<string, Key> = { home: 'common.board', recorder: 'common.recording', remote: 'remote.title', usage: 'usage.title' };
export function nameTabs(): void { for (const p of dock?.panels ?? []) { const k = NAMES[p.api.component]; if (k) p.api.setTitle(t(k)); } }

export function openHome(): void { open('home', 'home', t(NAMES.home), {}); }

/** Wechselt bei einer laufenden Sitzung zwischen Terminal und Verlauf; gemerkt wird es je Sitzung. focus: Die Tastatur geht mit */
export function read(sessionId: string, on: boolean, focus = true): void {
  const { [sessionId]: _, ...reading } = ui.reading;
  setUi({ reading: on ? { ...reading, [sessionId]: true } : reading, spots: { ...ui.spots, [sessionId]: undefined } });
  // Wo man nur ansehen darf, gibt es im Verlauf kein Eingabefeld: Dann blättern die Pfeiltasten
  if (focus) requestAnimationFrame(() => { if (!on || rightsOf(sessionId).work) focusPane(); else find((p) => p.sessionId === sessionId)?.view.content.element.querySelector<HTMLElement>('.reader-scroll')?.focus(); });
}
/** Die Taste dafür, im Tab, der gerade vorne ist */
export function switchView(): void {
  const id = (dock?.activePanel?.params as Params | undefined)?.sessionId as string | undefined, t = termOf(sessionById(id ?? '')?.ptyId ?? '');
  if (id && t && !t.exited) read(id, !ui.reading[id] && !ui.spots[id]);
}
/** Zurück ans Ende des Verlaufs oder ins Terminal */
export const clearSpot = (sessionId: string): void => { if (ui.spots[sessionId]) setUi({ spots: { ...ui.spots, [sessionId]: undefined } }); };
export function openSession(sessionId: string, o: OpenOpts & { /** Eine frühere Stelle statt des Endes */ spot?: Spot } = {}): void {
  const s = sessionById(sessionId), have = find((p) => p.sessionId === sessionId);
  remember(sessionId);
  if (o.spot) setUi({ spots: { ...ui.spots, [sessionId]: o.spot } }); else clearSpot(sessionId);
  if (have && have.id !== 's:' + sessionId) have.api.setActive(); else open('s:' + sessionId, 'session', s?.title ?? t('common.session'), { sessionId }, o);
  setUi({ palette: false, menu: null });
  requestAnimationFrame(() => focusPane());
}
export const openProject = (projectId: string, section: Section = 'agents', o: OpenOpts = {}): void => { open('p:' + projectId, 'project', project(projectId)?.name ?? t('common.project'), { projectId, section }, o); };

let webN = 0;
/** Adresse zum Laden. Für andere PCs öffnet sich dabei der Tunnel; '' = geht gerade nicht. */
export async function reach(projectId: string, url: string): Promise<string> {
  if (!peerOf(projectId)) return url;
  const u = await api.localUrl(projectId, url);
  noteTunnel(u, url);
  return u;
}
export function openUrl(projectId: string, url: string, title = '', o: OpenOpts & { siteId?: string } = {}): void {
  url = trueUrl(url);
  // Dateiadressen von einem anderen PC meinen dessen Platte, nicht diese
  if (peerOf(projectId) ? !/^(https?|wb):/.test(url) : !/^(https?|file):/.test(url)) { if (!/^file:/.test(url)) api.openExternal(url); return; }
  const same = find((p) => p.projectId === projectId && p.url === url);
  if (same) { same.api.setActive(); return; }
  open(`w:${Date.now().toString(36)}${webN++}`, 'browser', title || host(url), { projectId, url, siteId: rightsOf(projectId).work ? o.siteId ?? '' : '' }, o);
}
/** Im Standardbrowser dieses PCs. „localhost“ meint bei einem Projekt auf einem anderen PC jenen, also durch den Tunnel. */
export const openOutside = async (projectId: string, url: string): Promise<void> => { const u = await reach(projectId, url); if (u) api.openExternal(u); };
const twinOf = (a: Asset): Asset | undefined => {
  const stem = (p: string) => p.replace(/\.[^./\\]*$/, '').toLowerCase(), found = ['3mf', 'stl'].map((e) => state.assets.find((x) => x.projectId === a.projectId && x.path.toLowerCase().endsWith('.' + e) && stem(x.path) === stem(a.path)));
  return a.path ? found[0] ?? found[1] : undefined;
};
export function openAsset(id: string, o: OpenOpts = {}): void {
  const a = state.assets.find((x) => x.id === id);
  if (!a) return;
  if (!rightsOf(id).online) { toast(whyNot(rightsOf(id))); return; }
  // STEP und G-Code zeigt Werkbank nicht selbst: Liegt daneben dasselbe als 3MF oder STL, dann dieses
  const show = a.kind === 'model' && !canShow(a.name) ? twinOf(a) : undefined;
  if (show) { openAsset(show.id, o); return; }
  if (a.kind === 'office' || (a.kind === 'model' && !canShow(a.name)) || a.kind === 'other') { api.openAsset(id); return; }
  if (peerOf(id) && (a.kind === 'html' || a.kind === 'pdf')) { openUrl(a.projectId, `wb://asset/${encodeURIComponent(id)}`, a.name, o); return; }
  if (a.kind === 'html' || a.kind === 'pdf') { openUrl(a.projectId, fileUrl(a.path), a.name, o); return; }
  open('a:' + id, 'asset', a.name, { assetId: id, projectId: a.projectId }, o);
}
/** Aus einem Verlauf heraus: daneben, damit der stehen bleibt. Liegt rechts schon ein Bereich, kommt es dorthin; ist zu wenig Platz, wird es ein Tab */
export function openBeside(id: string, panelId: string): void {
  const from = dock?.getPanel(panelId)?.group, have = dock?.getPanel('a:' + id);
  if (!dock || !from || (have && have.group !== from)) { openAsset(id); return; }
  const box = from.element.getBoundingClientRect();
  const right = dock.groups.map((g) => ({ g, r: g.element.getBoundingClientRect() })).filter(({ g, r }) => g !== from && r.width > 0 && r.left >= box.right - 8 && r.top < box.bottom && r.bottom > box.top).sort((a, b) => a.r.left - b.r.left || a.r.top - b.r.top)[0];
  openAsset(id, right ? { at: { group: right.g, position: 'center' } } : box.width < 640 ? {} : { side: true });
}
/** Adresse einer Datei des Projekts für den eingebauten Browser */
export const fileAddress = (projectId: string, path: string): string => (peerOf(projectId) ? `wb://${wbPath(projectId, path)}` : fileUrl(path));
/** Datei aus dem Ordner des Projekts in einem eigenen Tab. Fremdes HTML und PDF gehört in den abgeschotteten Browser */
export function openFile(projectId: string, path: string, o: OpenOpts = {}): void {
  const name = basename(path), view = viewOf(name);
  if (view === 'html' || view === 'pdf') openUrl(projectId, fileAddress(projectId, path), name, o);
  else open(`f:${projectId}\n${path}`, 'file', name, { projectId, path }, o);
}
export const openMeeting = (id: string, o: OpenOpts = {}): void => { const m = state.meetings.find((x) => x.id === id); open('m:' + id, 'meeting', m?.name ?? t('common.meeting'), { meetingId: id, projectId: m?.projectId }, o); };
export function openRecorder(projectId: string): void {
  if (!canRecord()) return;
  if (state.recorder.recording) projectId = state.recorder.projectId;
  open('recorder', 'recorder', t(NAMES.recorder), { projectId });
}
export const openUsage = (): void => { open('usage', 'usage', t(NAMES.usage), {}); };
export const openRemote = (): void => { open('remote', 'remote', t(NAMES.remote), {}); };
/** Namen der Shells auf Linux und Mac, etwa zsh. Die erste Meldung eines Terminals kann vor oder nach der Antwort auf openShell kommen. */
const shells = new Map<string, string>();
/** Nur die erste Meldung nennt das Programm; später stehen dort Fenstertitel wie „eva@server: ~“, und an denen erkennt man es nicht. */
export function nameShell(ptyId: string, name: string): void {
  if (!/^[\w.+-]{1,20}$/.test(name)) return;
  shells.set(ptyId, name);
  const p = dock?.getPanel('t:' + ptyId);
  if (p?.title === shellName('/')) p.api.setTitle(name);
}
export async function openShell(projectId: string, cwd: string, command?: string): Promise<void> {
  const r = await api.openShell({ projectId, cwd, command, ...guessSize(null) });
  if (r.ok) open('t:' + r.ptyId, 'shell', command ?? shells.get(r.ptyId) ?? shellName(cwd), { ptyId: r.ptyId, projectId }); else toast(r.error, 'error');
}

/** Startet einen neuen Agent und zeigt ihn. */
export async function startAgent(projectId: string, cwd: string, prompt?: string): Promise<boolean> {
  const r = await api.newSession({ projectId, cwd, prompt: prompt?.trim() || undefined, ...guessSize(document.querySelector('.dock')) });
  if (!r.ok) { toast(r.error, 'error'); return false; }
  remember(r.sessionId);
  open('s:' + r.sessionId, 'session', t('common.newSession'), { sessionId: r.sessionId, projectId, ptyId: r.ptyId });
  return true;
}

/** Weckt eine geparkte Sitzung, auf Wunsch gleich mit einer Nachricht. */
export async function wake(sessionId: string, prompt?: string, el: HTMLElement | null = null): Promise<boolean> {
  const s = sessionById(sessionId);
  if (s?.live?.where === 'extern') { showDialog({ kind: 'takeOver', sessionId, prompt }); return false; }
  if (ui.starting[sessionId]) return false;
  // Sofort zeigen, dass die Nachricht angekommen ist; klappt der Start nicht, kommt der Text zurück ins Feld
  // Ohne Nachricht geweckt, bleibt ein Entwurf stehen
  const { [sessionId]: _, ...drafts } = ui.drafts, text = prompt?.trim() ?? '';
  setUi({ ...(text ? { drafts } : {}), starting: { ...ui.starting, [sessionId]: true } });
  const id = text ? add(sessionId, text, { state: 'wartet', woke: true }) : 0;
  const r = await api.openSession({ sessionId, prompt: text || undefined, ...guessSize(el) }).catch((e: Error) => ({ ok: false as const, error: e.message }));
  setUi({ starting: { ...ui.starting, [sessionId]: false } });
  if (r.ok) { if (r.pasted) { mark(id, 'eingefuegt'); toast(t('remote.errPasted')); } return true; }
  if (id) takeBack([id]);
  toast(r.error, 'error');
  return false;
}
/** Web-Apps, die diese Sitzung gestartet hat: Sie enden mit ihr. */
export const appsOf = (sessionId: string) => state.apps.filter((a) => a.sessionId === sessionId);
export const appNames = (sessionId: string): string => appsOf(sessionId).map((a) => t('common.appPort', { app: a.title, port: String(a.port) })).join(', ');
export async function park(ids: string[]): Promise<void> {
  const ended = ids.map(appNames).filter(Boolean).join(', '), n = await api.park(ids);
  if (n) toast(ended ? t('common.parkedWithApps', { n, apps: ended }) : t('common.parked', { n }));
}

/**
 * Pfad eines Assets, wie ihn der Agent dieser Sitzung lesen kann, in Anführungszeichen. Liegt es auf einem anderen PC, wandert eine Kopie hinüber.
 * '' = ging nicht; gemeldet ist es dann schon.
 */
export async function assetFor(id: string, sessionId: string): Promise<string> {
  if (peerOf(id) !== peerOf(sessionId)) toast(t('common.sending'));
  const file = await api.assetFile(id, sessionId);
  return file && quote(file);
}
/** Legt einen Hinweis (Asset, Meeting, Kontakt) in das Eingabefeld einer Sitzung, ohne abzuschicken: im Terminal, oder im Verlauf, wenn der zu sehen ist. */
export function giveTo(sessionId: string, text: string): void {
  const s = sessionById(sessionId);
  openSession(sessionId);
  if (s?.ptyId && !ui.reading[sessionId]) insertText(s.ptyId, text + ' ');
  else setUi({ drafts: { ...ui.drafts, [sessionId]: [ui.drafts[sessionId], text].filter(Boolean).join('\n') } });
}

/** Geschlossene Tabs, zuletzt geschlossene hinten. Terminals enden beim Schließen und fehlen deshalb. */
const closed: { id: string; component: string; title: string; params: Params }[] = [];
export function reopen(): void { const c = closed.pop(); if (c) { open(c.id, c.component, c.title, c.params); nameTabs(); } else toast(t('common.nothingToReopen')); }
export function closePanel(p: IDockviewPanel): void {
  const x = (p.params ?? {}) as Params;
  if (p.id.startsWith('t:') && x.ptyId) { if (rightsOf(x.ptyId).work && !termOf(x.ptyId)?.exited?.away) api.closeTerm(x.ptyId); drop(x.ptyId); }
  else if (p.id !== 'recorder') closed.push({ id: p.id, component: p.api.component, title: p.title ?? '', params: x });
  p.api.close();
}

/** Meldet dem Hauptprozess, was zu sehen ist: nur Unsichtbares darf geparkt werden, Gesehenes braucht dich nicht mehr. */
export function reportViewing(): void {
  if (!dock) return;
  const ptyIds: string[] = [];
  for (const p of dock.panels) {
    if (!p.api.isVisible) continue;
    const x = (p.params ?? {}) as Params;
    if (x.sessionId) { const id = sessionById(x.sessionId)?.ptyId; if (id) ptyIds.push(id); }
    if (x.ptyId) ptyIds.push(x.ptyId);
  }
  const a = (dock.activePanel?.params ?? {}) as Params;
  api.viewing(ptyIds, a.sessionId ?? '');
  const projectId = a.sessionId ? sessionById(a.sessionId)?.projectId ?? a.projectId : a.projectId;
  if (ui.active.sessionId !== a.sessionId || ui.active.projectId !== projectId || ui.active.section !== a.section) setUi({ active: { sessionId: a.sessionId, projectId, section: a.section } });
}
