/** Preload des Fensters „Screenshot bearbeiten“: das Wenige, was die Seite vom Hauptprozess braucht. Sie selbst hat keinen Zugriff auf Node, Dateien oder Pfade. */
import { contextBridge, ipcRenderer } from 'electron';
import type { Mark } from './marken';
import type { Lang } from '../shared/i18n';

/** Sprache, Region und Farben, wie sie gerade in der App gelten */
export interface Look { lang: Lang; region: string[]; dark: boolean }
export interface Shown extends Look { png: Uint8Array; /** Sekunden seit Beginn der Aufnahme */ t: number; marks: Mark[]; description: string }
/** png: das Bild samt Markierungen; fehlt, wenn es keine gibt */
export interface Edited { marks: Mark[]; description: string; png?: Uint8Array }
export interface ShotBridge {
  load(): Promise<Shown>;
  /** '' = gespeichert, das Fenster geht zu. Sonst, warum nicht. Ohne Angabe hat sich nichts geändert */
  save(e?: Edited): Promise<string>;
  /** Löscht den Screenshot */
  remove(): Promise<string>;
  /** Das Fenster soll zu */
  onClose(f: () => void): void;
  onLook(f: (l: Look) => void): void;
}
const bridge: ShotBridge = {
  load: () => ipcRenderer.invoke('load'), save: (e) => ipcRenderer.invoke('save', e), remove: () => ipcRenderer.invoke('remove'),
  onClose: (f) => { ipcRenderer.on('close', () => f()); }, onLook: (f) => { ipcRenderer.on('look', (_e, l: Look) => f(l)); },
};
contextBridge.exposeInMainWorld('screenshot', bridge);
