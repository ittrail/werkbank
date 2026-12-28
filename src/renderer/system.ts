/** Was die Oberfläche je Betriebssystem anders macht. Es zählt immer der Rechner, an dem man sitzt, auch wenn das Projekt auf einem anderen liegt. */
import type { Recording } from '../shared/env';
import { getSystem } from '../shared/tasten';

export const isMac = (): boolean => getSystem() === 'darwin';
export const isWindows = (): boolean => getSystem() === 'win32';
/** Kann Werkbank hier aufnehmen? Knöpfe, Menüpunkte, Tasten und Hinweise dazu hängen alle an dieser einen Zeile. Ansehen, abspielen und verknüpfen geht überall */
export const canRecord = (): boolean => recording === 'yes';
/** Linux könnte es, aber nicht unter Wayland. Das soll dort stehen, wo man danach sucht */
export const needsX11 = (): boolean => recording === 'wayland';
let recording: Recording = 'no';
export const setRecording = (r: Recording): void => { recording = r; };
/** Nimmt er auch auf, was der PC abspielt? Unter Linux noch nicht (docs/RECORDER.md) */
export const hearsOthers = (): boolean => getSystem() !== 'linux';
/** Tasten während einer Aufnahme. Sie gelten auch, wenn ein anderes Programm vorne ist */
export const RECORD_KEYS = { region: ['ctrl', 'alt', 'V'], screenshot: ['ctrl', 'alt', 'S'], important: ['ctrl', 'alt', 'A'] };
/** Die Taste für Befehle, zum Hinschreiben */
export const modKey = (): 'cmd' | 'ctrl' => (isMac() ? 'cmd' : 'ctrl');
/** Ist sie gedrückt? Am Mac nie Strg: Damit zu klicken ist dort der Rechtsklick, und im Terminal gehört die Taste dem Programm */
export const mod = (e: { ctrlKey: boolean; metaKey: boolean }): boolean => (isMac() ? e.metaKey : e.ctrlKey);
