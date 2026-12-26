import { locale, num, t, type Key } from '../shared/i18n';
import type { Session } from '../shared/types';
import { isMac } from './system';

/** Kurze Zeitangabe für schmale Spalten: jetzt, 4 min, 3 h, gestern, 12. Dez. */
export function age(at: number, now = Date.now()): string {
  if (!at) return '';
  const s = (now - at) / 1000;
  if (s < 60) return t('time.now');
  if (s < 3600) return t('time.minutes', { n: Math.floor(s / 60) });
  const d = new Date(at), today = new Date(now);
  const days = Math.round((new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime() - new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()) / 864e5);
  if (days === 0) return t('time.hours', { n: Math.floor(s / 3600) });
  if (days === 1) return t('time.yesterday');
  if (days < 7) return d.toLocaleDateString(locale(), { weekday: 'long' });
  return d.toLocaleDateString(locale(), { day: 'numeric', month: 'short', ...(d.getFullYear() !== today.getFullYear() ? { year: 'numeric' } : {}) });
}
export function dayGroup(at: number, now = Date.now()): string {
  const start = new Date(now); start.setHours(0, 0, 0, 0);
  const age = start.getTime() - at;
  return t(age <= 0 ? 'time.groupToday' : age <= 864e5 ? 'time.groupYesterday' : age <= 6 * 864e5 ? 'time.groupWeek' : age <= 30 * 864e5 ? 'time.groupMonth' : 'time.groupOlder');
}
export const dateTime = (at: number): string => new Date(at).toLocaleString(locale(), { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
export const HOUR = { hour: '2-digit', minute: '2-digit' } as const;
/** Heute und in den nächsten Stunden genügt die Uhrzeit, sonst mit Wochentag */
export const when = (at: number, now = Date.now()): string => new Date(at).toLocaleString(locale(), Math.abs(at - now) < 18 * 36e5 ? HOUR : { weekday: 'short', ...HOUR });
export const clock = (s: number): string => { const n = Math.max(0, Math.floor(s)); return `${n >= 3600 ? Math.floor(n / 3600) + ':' : ''}${String(Math.floor((n % 3600) / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`; };
export const gb = (mb: number): string => (mb >= 1000 ? `${(mb / 1024).toLocaleString(locale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 })} GB` : `${Math.round(mb)} MB`);
export const bytes = (n: number): string => (n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : gb(n / 1048576));
export const plural = (n: number, one: string, many: string): string => `${num(n)} ${n === 1 ? one : many}`;
export const quote = (p: string): string => `"${p}"`;
/** Was auf dem PC läuft, zu dem ein Ordner gehört, sagt seine Schreibweise: Mit / beginnt er nur unter Linux und auf dem Mac */
export const isUnix = (dir: string): boolean => dir.startsWith('/');
/** So heißt ein Terminal ohne Befehl in diesem Ordner */
export const shellName = (dir: string): string => (isUnix(dir) ? 'Shell' : 'PowerShell');
/** Adresse einer Datei auf diesem PC */
export const fileUrl = (path: string): string => (isUnix(path) ? 'file://' + path.split('/').map(encodeURIComponent).join('/') : 'file:///' + encodeURI(path.replace(/\\/g, '/')).replace(/#/g, '%23'));
/** Und zurück, für macOS und Linux. '' = keine Datei oder eine unter Windows */
export const unixPath = (url: string): string => { try { return /^file:\/\/\/(?!\/|[a-z]:)/i.test(url) ? decodeURIComponent(url.slice(7).replace(/[?#].*$/, '')) : ''; } catch { return ''; } };
export const host = (u: string): string => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u; } };

const KEYS: Record<string, Key> = { ctrl: 'common.keyCtrl', shift: 'common.keyShift', space: 'common.keySpace', oneToNine: 'common.keyOneToNine', '+': 'common.keyPlus', '-': 'common.keyMinus' };
/** Am Mac heißt die Taste anders, und Umschalt, Wahl und Befehl stehen dort als Zeichen auf der Tastatur */
const MAC_KEYS: Record<string, Key> = { ...KEYS, ctrl: 'common.keyControl', alt: 'common.keyOption', cmd: 'common.keyCommand' };
/** Zusatztasten in der Reihenfolge, in der sie am Mac in jedem Menü stehen */
const SIGNS: Record<string, string> = { ctrl: '⌃', alt: '⌥', shift: '⇧', cmd: '⌘' }, ORDER = Object.keys(SIGNS), OTHER: Record<string, string> = { Enter: '↵', '+': '+', '-': '−' };
const macOrder = (k: string[]): string[] => [...ORDER.filter((x) => k.includes(x)), ...k.filter((x) => !(x in SIGNS))];
const named = (x: string): string => { const n = (isMac() ? MAC_KEYS : KEYS)[x]; return n ? t(n) : x === 'alt' ? 'Alt' : x; };
/** Tasten, wie sie auf der Tastatur stehen: keys('ctrl', 'shift', 'H') ist „Strg Umschalt H“, keys('cmd', 'shift', 'H') am Mac „⇧⌘H“. Was hier keinen Namen hat, bleibt, wie es ist. */
export const keys = (...k: string[]): string => (isMac() ? macOrder(k).map((x) => SIGNS[x] ?? OTHER[x] ?? named(x)).join('') : k.map(named).join(' '));
/** Dieselben zum Vorlesen: „Umschalt Befehl H“. Die Zeichen selbst nennt ein Screenreader anders oder gar nicht. */
export const spoken = (...k: string[]): string => (isMac() ? macOrder(k) : k).map(named).join(' ');
/** Beschriftung eines Knopfs, die seine Tasten nennt: „Schließen (Strg+Umschalt+W)“. say ist zum Vorlesen und nur am Mac etwas anderes */
export function withKeys(text: Key, k: string[]): { label: string; say: string } {
  const plain = k.map(named).join('+');
  return { label: t(text, { keys: isMac() ? keys(...k) : plain }), say: t(text, { keys: isMac() ? spoken(...k) : plain }) };
}

/** Ein Satz, der sagt, was mit der Sitzung los ist. */
export function statusText(s: Session): string {
  if (s.attention?.reason === 'done') return t('common.statusDone');
  const l = s.live;
  // Am Limit steht sie, auch wenn sie im Terminal als bereit gilt
  if (s.limit && (!l || l.status === 'idle')) return s.limit.again ? t('common.statusGoesOn', { when: when(s.limit.again) }) : s.limit.resets > Date.now() ? t('common.statusLimit', { when: when(s.limit.resets) }) : t('common.statusLimitOver');
  if (!l) return t(s.lost === 'busy' ? 'common.statusInterrupted' : 'common.statusParked');
  switch (l.status) {
    case 'starting': return t('common.statusStarting');
    case 'busy': return t('common.statusBusy');
    case 'shell': return t('common.statusShell');
    case 'waiting': return waitingText(l.waitingFor);
    default: return t(l.where === 'extern' ? 'common.statusReadyElsewhere' : 'common.statusReady');
  }
}
export function waitingText(w?: string): string {
  return t(/permission/i.test(w ?? '') ? 'common.waitingPermission' : /dialog/i.test(w ?? '') ? 'common.waitingDialog' : 'common.waitingAnswer');
}

export const contactText = (c: { name: string; role: string; company: string; email: string; phone: string; note: string }): string => t('common.contactNote', { details: [c.name, c.role, c.company, c.email, c.phone, c.note].filter(Boolean).join(', ') });
