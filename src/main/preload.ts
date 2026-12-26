import { contextBridge, ipcRenderer, webUtils } from 'electron';
import { windowsBuild } from '../shared/env';
import { systemOf } from '../shared/peer';

// Nur benannte Kanäle, kein direkter Zugriff auf ipcRenderer.
const INVOKE = ['state', 'openSession', 'newSession', 'openShell', 'park', 'endExternal', 'terms', 'submit', 'replay', 'firstLook', 'history', 'search', 'searchAnswers', 'usage', 'createProject', 'cwds', 'pickFolder', 'pickAssets',
  'addAssets', 'pasteImage', 'clipboardText', 'assetText', 'assetFile', 'sitePassword', 'copySitePassword', 'unlockSite', 'linkMeeting', 'removeMeeting', 'meetingProtocol', 'meetingText', 'renameMeeting', 'loadLayout', 'remoteSetup', 'remoteInvite', 'remoteJoin', 'localUrl', 'folders', 'setGoOn', 'savePlan', 'setPlan'];
const SEND = ['write', 'resize', 'closeTerm', 'viewing', 'seen', 'setKeep', 'moveSession', 'hideSession', 'undo', 'dismissLost', 'dismissTrouble', 'badge', 'updateProject', 'hideAsset', 'openAsset', 'revealAsset', 'saveLink', 'pinLink', 'removeLink',
  'saveSite', 'removeSite', 'saveContact', 'removeContact', 'revealMeeting', 'recorderOpen', 'recorderClose', 'recorderStart', 'recorderCmd', 'recorderRemoveRegion', 'recorderEditShot',
  'saveSettings', 'saveLayout', 'copy', 'openExternal', 'revealPath', 'setTheme', 'remoteEnable', 'remoteConfirm', 'remoteCancelPairing', 'remoteUpdate', 'remoteRemove', 'removePlan'];
const EVENTS: Record<string, string> = { onPatch: 'patch', onTermData: 'termData', onTermExit: 'termExit', onTermInfo: 'termInfo', onPreview: 'preview', onToast: 'toast', onShortcut: 'shortcut', onOpenUrl: 'openUrl', onRecorded: 'recorded', onOpenSession: 'openSession', onTermSize: 'termSize', onJoinLink: 'joinLink' };

const build = windowsBuild(process.platform, process.getSystemVersion());
const api: Record<string, unknown> = { pathOf: (f: File) => webUtils.getPathForFile(f), windowsBuild: () => build, system: () => systemOf(process.platform) };
for (const c of INVOKE) api[c] = (...a: unknown[]) => ipcRenderer.invoke(c, ...a);
for (const c of SEND) api[c] = (...a: unknown[]) => ipcRenderer.send(c, ...a);
for (const [name, c] of Object.entries(EVENTS)) api[name] = (fn: (...a: unknown[]) => void) => { ipcRenderer.on(c, (_e, ...a) => fn(...a)); };
contextBridge.exposeInMainWorld('werkbank', api);
