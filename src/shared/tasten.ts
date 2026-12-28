/**
 * Auf welchem Betriebssystem dieses Fenster läuft, und welche Tasten dort gelten. Eine Liste für alle: Der Hauptprozess erkennt daran die Tasten, die Oberfläche schreibt sie daraus hin.
 * Am Mac gehört Strg dem Terminal, darum liegt dort alles auf ⌘; Strg+Leertaste wechselt dort die Tastatur und ⌘+Leertaste öffnet Spotlight, darum springt ⌘K.
 */
import type { PeerSystem } from './types';

let own: PeerSystem | undefined;
/** Das eigene System. Die Oberfläche hat kein process und bekommt es beim Start gesagt */
export const setSystem = (s: PeerSystem): void => { own = s; };
export const getSystem = (): PeerSystem => own ?? (typeof process === 'object' && (process.platform === 'darwin' || process.platform === 'linux') ? process.platform : 'win32');

export type Shortcut = 'jump' | 'next' | 'home' | 'pane' | 'nextTab' | 'prevTab' | 'tab' | 'closeTab' | 'reopen' | 'split' | 'view' | 'sidebar' | 'new' | 'find' | 'bigger' | 'smaller' | 'normal' | 'keys' | 'settings';
type Mod = 'ctrl' | 'cmd' | 'shift' | 'alt';
/** Zusatztasten und Taste; `shift?` heißt: mit und ohne. Die erste Zeile je Name steht in Menüs und Hinweisen, die übrigen gelten auch */
type Combo = [...(Mod | 'shift?')[], string];

const PC: Record<Shortcut, Combo[]> = {
  jump: [['ctrl', 'space']], next: [['ctrl', 'shift', 'space']], home: [['ctrl', 'shift', 'H']], pane: [['shift?', 'F6'], ['ctrl', 'shift?', 'F6']],
  nextTab: [['ctrl', 'Tab']], prevTab: [['ctrl', 'shift', 'Tab']], tab: [['ctrl', 'oneToNine']], closeTab: [['ctrl', 'shift', 'W']], reopen: [['ctrl', 'shift', 'T']], split: [['ctrl', 'shift', 'E']], view: [['ctrl', 'shift', 'L']],
  sidebar: [['ctrl', 'shift', 'B']], new: [['ctrl', 'shift', 'N']], find: [['ctrl', 'shift', 'F']], bigger: [['ctrl', 'shift?', '+'], ['ctrl', 'shift?', '=']], smaller: [['ctrl', 'shift?', '-']], normal: [['ctrl', 'shift?', '0']],
  keys: [['F1']], settings: [],
};
const MAC: Record<Shortcut, Combo[]> = {
  jump: [['cmd', 'K']], next: [['cmd', 'shift', 'K']], home: [['cmd', 'shift', 'H']], pane: [['F6'], ['cmd', 'alt', 'ArrowRight']],
  nextTab: [['ctrl', 'Tab']], prevTab: [['ctrl', 'shift', 'Tab']], tab: [['cmd', 'oneToNine']], closeTab: [['cmd', 'W']], reopen: [['cmd', 'shift', 'T']], split: [['cmd', 'D']], view: [['cmd', 'L']],
  sidebar: [['cmd', 'B']], new: [['cmd', 'N']], find: [['cmd', 'F']], bigger: [['cmd', 'shift?', '+'], ['cmd', 'shift?', '=']], smaller: [['cmd', 'shift?', '-']], normal: [['cmd', '0']],
  keys: [['cmd', 'shift?', '/'], ['F1']], // auf deutschen Tastaturen liegt / auf Umschalt+7
  settings: [['cmd', ',']],
};
const table = (s: PeerSystem): Record<Shortcut, Combo[]> => (s === 'darwin' ? MAC : PC);
const NAMES = Object.keys(PC) as Shortcut[];

/** So nennt Electron eine gedrückte Taste (before-input-event), der Browser heißt dieselben Felder ctrlKey, metaKey … */
export interface Pressed { key: string; code: string; control: boolean; shift: boolean; alt: boolean; meta: boolean }
/** Welcher Befehl ist gemeint? '' = keiner. Bei „tab“ hängt die Ziffer daran: „tab3“ */
export function shortcutFor(p: Pressed, s: PeerSystem = getSystem()): string {
  const key = p.code === 'Space' || p.key === ' ' ? 'space' : p.key.toLowerCase();
  for (const name of NAMES) for (const c of table(s)[name]) {
    const want = c.at(-1)!, mods = c.slice(0, -1);
    if (want === 'oneToNine' ? !/^[1-9]$/.test(key) : want.toLowerCase() !== key) continue;
    if (p.control !== mods.includes('ctrl') || p.meta !== mods.includes('cmd') || p.alt !== mods.includes('alt') || (!mods.includes('shift?') && p.shift !== mods.includes('shift'))) continue;
    return name === 'tab' ? `tab${key}` : name;
  }
  return '';
}
/** Die Tasten eines Befehls zum Hinschreiben, wie sie keys() in der Oberfläche erwartet: ['ctrl', 'shift', 'H']. Leer = dafür gibt es hier keine */
export const keysOf = (name: Shortcut, s: PeerSystem = getSystem()): string[] => (table(s)[name][0] ?? []).filter((x) => x !== 'shift?');
/** Dieselben für ein Menü von Electron: „Command+Shift+K“ */
export const accelerator = (name: Shortcut, s: PeerSystem = getSystem()): string | undefined => {
  const l = keysOf(name, s).map((x) => ({ ctrl: 'Control', cmd: 'Command', shift: 'Shift', alt: 'Alt', space: 'Space', '+': 'Plus', ArrowRight: 'Right', oneToNine: '1' })[x] ?? x);
  return l.length ? l.join('+') : undefined;
};
