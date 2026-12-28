import { t, tx } from '../shared/i18n';
import type { Asset, Project, Session } from '../shared/types';
import { api, removed, setUi, showDialog, toast, ui, type MenuItem } from './store';
import { openAsset, openFile, openProject, openSession, openShell, park, startAgent, wake } from './dock-api';
import { isUnix, quote } from './format';
import { bare } from '../shared/peer';
import { rightsOf } from './rights';
import { plainPath } from './files';
import { basename } from '../shared/projects';

/** Was nicht geht, fehlt im Menü ganz. Trennlinien, die dadurch am Rand oder doppelt stünden, fallen weg. */
export function clean(items: (MenuItem | null | false)[]): (MenuItem | null)[] {
  const out: (MenuItem | null)[] = [];
  for (const i of items) if (i || (i === null && out.at(-1))) out.push(i);
  if (out.at(-1) === null) out.pop();
  return out;
}

export function sessionMenu(s: Session): (MenuItem | null)[] {
  const here = s.live?.where === 'hier', extern = s.live?.where === 'extern', { far, work, plan } = rightsOf(s.id);
  return clean([
    { label: t('menus.openBeside'), run: () => openSession(s.id, { side: true }) },
    work && !s.live && { label: t('menus.wake'), run: () => { openSession(s.id); void wake(s.id); } },
    work && here && { label: t('menus.park'), run: () => void park([s.id]) },
    work && extern && { label: t('menus.bringHere'), run: () => showDialog({ kind: 'takeOver', sessionId: s.id }) },
    plan && !!s.limit && { label: t('plan.goOnMenu'), checked: !!s.limit.again, run: () => void api.setGoOn(s.id, !s.limit?.again).then((r) => { if (!r.ok) toast(tx(r.error), 'error'); }) },
    work && { label: t('menus.keepAwake'), checked: s.keep, run: () => api.setKeep(s.id, !s.keep) },
    null,
    work && { label: t('menus.agentSameFolder'), run: () => void startAgent(s.projectId, s.cwd) },
    work && { label: t(isUnix(s.cwd) ? 'menus.shellSameFolderUnix' : 'menus.shellSameFolder'), run: () => void openShell(s.projectId, s.cwd) },
    !far && { label: t('menus.showFolder'), run: () => api.revealPath(s.cwd) },
    null,
    work && !!s.attention && { label: t('menus.markSeen'), run: () => api.seen(s.id) },
    work && { label: t('menus.move'), run: () => showDialog({ kind: 'move', sessionId: s.id }) },
    // Ein fremder Pfad könnte beim Einfügen in eine Eingabezeile Befehle ausführen
    !far && { label: t('menus.copyResume'), run: () => { api.copy(`cd "${s.cwd}"; claude --resume ${s.id}`); toast(t('menus.commandCopied')); } },
    work && { label: t('menus.removeFromList'), run: () => { api.hideSession(s.id); removed(s.id, t('menus.sessionHidden')); } },
  ]);
}

export function projectMenu(p: Project): (MenuItem | null)[] {
  const { far, work, plan } = rightsOf(p.id);
  return clean([
    work && { label: t('menus.newAgent'), run: () => showDialog({ kind: 'newAgent', projectId: p.id }) },
    work && { label: t(isUnix(p.root) ? 'menus.openShellUnix' : 'menus.openShell'), run: () => void openShell(p.id, p.root) },
    plan && { label: t('plan.addMenu'), run: () => showDialog({ kind: 'plan', projectId: p.id }) },
    { label: t('menus.openProject'), run: () => openProject(p.id) },
    !far && { label: t('menus.showFolder'), run: () => api.revealPath(p.root) },
    null,
    { label: t('menus.pin'), checked: p.pinned, run: () => api.updateProject(p.id, { pinned: !p.pinned }) },
    { label: t(!far ? 'menus.editProject' : work ? 'menus.editNameColour' : 'menus.editColour'), run: () => showDialog({ kind: 'project', projectId: p.id }) },
    { label: t('menus.hideProject'), run: () => { api.updateProject(p.id, { hidden: true }); removed(p.id, t('menus.projectHidden', { name: p.name }), () => api.updateProject(p.id, { hidden: false })); } },
  ]);
}

export function assetMenu(a: Asset): (MenuItem | null)[] {
  const { far, work, online } = rightsOf(a.id), own = bare(a.id).startsWith('o');
  return clean([
    online && { label: t('menus.giveToAgent'), run: () => giveAsset(a) },
    online && { label: t('menus.openBeside'), run: () => openAsset(a.id, { side: true }) },
    online && { label: t(far ? 'menus.openCopy' : 'menus.openDefault'), run: () => api.openAsset(a.id) },
    !far && { label: t('menus.showInExplorer'), run: () => api.revealAsset(a.id) },
    !far && { label: t('menus.copyPath'), run: () => void api.assetFile(a.id).then((p) => { api.copy(p); toast(t('menus.pathCopied')); }) },
    null,
    work && { label: t(own ? 'menus.toBin' : 'menus.removeFromList'), danger: own, run: () => { api.hideAsset(a.id); if (own) toast(t('menus.inBin', { name: a.name })); else removed(a.id, t('menus.assetRemoved', { name: a.name })); } },
  ]);
}
/** Datei oder Ordner im Projekt, nur zum Ansehen: kein Umbenennen, Verschieben oder Löschen */
export function fileMenu(projectId: string, path: string, folder: boolean): (MenuItem | null)[] {
  const { far, files } = rightsOf(projectId), plain = plainPath(path);
  return clean([
    files && !folder && { label: t('menus.openBeside'), run: () => openFile(projectId, path, { side: true }) },
    files && plain && { label: t('menus.giveToAgent'), run: () => givePath(projectId, path) },
    null,
    files && !folder && { label: t(far ? 'menus.openCopy' : 'menus.openDefault'), run: () => api.openFile(projectId, path) },
    !far && { label: t(folder ? 'menus.showFolder' : 'menus.showInExplorer'), run: () => api.revealPath(path) },
    plain && { label: t('menus.copyPath'), run: () => { api.copy(path); toast(t('menus.pathCopied')); } },
  ]);
}
/** Der Pfad gilt nur auf dem PC des Projekts */
export const givePath = (projectId: string, path: string): void => showDialog({ kind: 'give', projectId, samePc: true, what: basename(path), text: quote(path) });
export const giveAsset = (a: Asset): void => showDialog({ kind: 'give', projectId: a.projectId, text: '', what: a.name, asset: a.id });
export async function giveMeeting(id: string, name: string, projectId: string): Promise<void> {
  const file = await api.meetingProtocol(id);
  if (file) showDialog({ kind: 'give', projectId, samePc: true, what: t('menus.meetingName', { name }), text: t('menus.readMeetingFull', { file: quote(file) }) });
}
export const toggleOpen = (key: string, now: boolean): void => setUi({ open: { ...ui.open, [key]: !now } });
