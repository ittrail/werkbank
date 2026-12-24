/**
 * Ziehen aus Leiste, Tafel und Listen in die Mitte: An den Rand eines Bereichs öffnet es daneben, auf einen Agent
 * legt es den Hinweis in dessen Eingabe. Alles davon geht auch über die Menüs, mit Maus und Tastatur.
 */
import type { DockviewApi, DockviewDidDropEvent, IDockviewPanel } from 'dockview-react';
import { t, type Key } from '../shared/i18n';
import { api, sessionById, setUi, state, ui } from './store';
import { assetFor, giveTo, openAsset, openMeeting, openProject, openSession, openUrl, type OpenOpts } from './dock-api';
import { contactText, quote } from './format';
import { peerOf } from '../shared/peer';
import { rightsOf } from './rights';

export type Item =
  | { kind: 'session' | 'asset' | 'meeting' | 'contact' | 'project'; id: string }
  | { kind: 'url'; projectId: string; url: string; title: string; siteId?: string };
let item: Item | null = null;

/** Eigenschaften für jede Zeile, die sich ziehen lässt. */
export const drag = (i: Item) => ({
  draggable: true,
  onDragStart: (e: React.DragEvent) => { item = i; e.dataTransfer.effectAllowed = 'all'; e.dataTransfer.setData('application/x-werkbank', i.kind); document.body.classList.add('zieht'); },
  onDragEnd: () => { item = null; document.body.classList.remove('zieht'); if (ui.dropHint) setUi({ dropHint: '' }); },
});

/** Nur ein Agent, in dessen Eingabe ich schreiben darf. Ein Meeting verweist auf Dateien, die nur auf seinem PC liegen. */
function agentOf(p?: IDockviewPanel): string {
  const id = (p?.params as { sessionId?: string } | undefined)?.sessionId ?? '';
  if (!id || !item || item.kind === 'session' || item.kind === 'project' || sessionById(id)?.live?.where === 'extern' || !rightsOf(id).work) return '';
  return (item.kind === 'asset' && !rightsOf(item.id).online) || (item.kind === 'meeting' && peerOf(item.id) !== peerOf(id)) ? '' : id;
}

async function textOf(i: Item, sessionId: string): Promise<string> {
  if (i.kind === 'asset') return assetFor(i.id, sessionId);
  if (i.kind === 'meeting') { const file = await api.meetingProtocol(i.id); return file && t('menus.readMeeting', { file: quote(file) }); }
  if (i.kind === 'contact') { const c = state.contacts.find((x) => x.id === i.id); return c ? contactText(c) : ''; }
  return i.kind === 'url' ? i.url : '';
}

function openItem(i: Item, o: OpenOpts): void {
  if (i.kind === 'url') openUrl(i.projectId, i.url, i.title, { ...o, siteId: i.siteId });
  else if (i.kind === 'session') openSession(i.id, o);
  else if (i.kind === 'project') openProject(i.id, 'agents', o);
  else if (i.kind === 'asset') openAsset(i.id, o);
  else if (i.kind === 'meeting') openMeeting(i.id, o);
  else openProject(state.contacts.find((c) => c.id === i.id)?.projectId ?? '', 'contacts', o);
}

const SIDE: Record<string, Key> = { left: 'common.dropLeft', right: 'common.dropRight', top: 'common.dropTop', bottom: 'common.dropBottom' };
export function wireDrop(dock: DockviewApi): void {
  dock.onUnhandledDragOver((e) => {
    if (!item) return;
    e.accept();
    const hint = t(e.position !== 'center' ? SIDE[e.position] : e.target !== 'content' || !agentOf(e.group?.activePanel) ? 'common.dropTab' : 'common.dropAgent');
    if (ui.dropHint !== hint) setUi({ dropHint: hint });
  });
  dock.onDidDrop((e: DockviewDidDropEvent) => {
    const i = item;
    if (!i) return;
    item = null; document.body.classList.remove('zieht'); setUi({ dropHint: '' });
    const onTabs = e.index !== undefined;
    item = i; const agent = e.position === 'center' && !onTabs ? agentOf(e.group?.activePanel) : ''; item = null;
    if (agent) { void textOf(i, agent).then((text) => { if (text) giveTo(agent, text); }); return; }
    openItem(i, { at: { group: e.group, position: e.position, index: e.index } });
  });
}
