/**
 * Alle Texte der Oberfläche. Deutsch ist die Vorlage, jede Sprache hat dieselben Dateien mit denselben Schlüsseln.
 * Neue Sprache: Ordner kopieren und übersetzen, unten in TABLES und LANGS eintragen. `npm test` meldet, was fehlt.
 */
import * as de from './de';
import * as en from './en';
import { getSystem } from '../tasten';
import type { PeerSystem } from '../types';

type Tables = typeof de;
type Area = keyof Tables;
/** „bereich.schluessel“, vom Compiler geprüft */
export type Key = { [A in Area]: `${A}.${keyof Tables[A] & string}` }[Area];
export type Params = Record<string, string | number>;
/** Ein Textbaustein, der erst dort zu Text wird, wo ihn jemand liest: in dessen Sprache. So reisen Meldungen zwischen Prozessen und Rechnern. */
export interface Text { k: Key; p?: Params }
/** string nur für Fremdes, das niemand übersetzt, etwa eine Meldung von Windows */
export type Msg = Text | string;
/** Mehrzahl je nach Sprache: one/other genügt für Deutsch und Englisch, andere brauchen auch few und many */
type Plural = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
/** Heißt etwas je Betriebssystem anders, steht statt des Textes { win32, darwin, linux } da. Es gilt das System dessen, der liest; jede Fassung darf selbst eine Mehrzahl haben */
type PerSystem = Record<PeerSystem, string | Plural>;

const TABLES = { de, en } satisfies Record<string, Record<Area, Record<string, unknown>>>;
export type Lang = keyof typeof TABLES;
/** Name jeder Sprache in ihr selbst; locale für Datum und Zahlen, wenn Windows auf eine andere Sprache eingestellt ist */
export const LANGS: { id: Lang; name: string; locale: string }[] = [{ id: 'de', name: 'Deutsch', locale: 'de-AT' }, { id: 'en', name: 'English', locale: 'en-GB' }];
export const AREAS = Object.keys(de) as Area[];

let lang: Lang = 'de', loc = 'de-AT', rules = new Intl.PluralRules('de'), numbers = new Intl.NumberFormat('de-AT');

/** Die gewünschte Sprache, bei „auto“ die erste von Windows, die es hier gibt, sonst Englisch. */
export function pickLang(wish: string | undefined, system: readonly string[]): Lang {
  if (wish && wish !== 'auto' && wish in TABLES) return wish as Lang;
  for (const s of system) { const l = s.toLowerCase().split('-')[0]; if (l in TABLES) return l as Lang; }
  return 'en';
}
export function setLang(l: Lang, system: readonly string[] = []): void {
  lang = l;
  // Region von Windows behalten, wenn sie zur Sprache passt: en-US schreibt Daten anders als en-GB
  loc = system.find((s) => s.toLowerCase().split('-')[0] === l && s.includes('-')) ?? LANGS.find((x) => x.id === l)!.locale;
  rules = new Intl.PluralRules(loc); numbers = new Intl.NumberFormat(loc);
}
export const getLang = (): Lang => lang;
/** Für Intl und toLocaleString */
export const locale = (): string => loc;
export const num = (n: number): string => numbers.format(n);

/** Der rohe Baustein mit {platzhaltern}; `n` bestimmt die Mehrzahl. */
export function raw(k: Key, p?: Params, l: Lang = lang): string {
  const i = k.indexOf('.'), x = (TABLES[l] as any)[k.slice(0, i)]?.[k.slice(i + 1)] as string | Plural | PerSystem | undefined;
  if (x === undefined) return k;
  const v = typeof x === 'object' && 'win32' in x ? x[getSystem()] : x;
  return typeof v === 'string' ? v : v[rules.select(Number(p?.n ?? 0))] ?? v.other;
}
/** Text in der eingestellten Sprache. Zahlen werden passend geschrieben. Nie beim Laden eines Moduls aufrufen, sonst bleibt die alte Sprache stehen. */
export function t(k: Key, p?: Params): string {
  return raw(k, p).replace(/\{(\w+)\}/g, (m, name) => { const v = p?.[name]; return v === undefined ? m : typeof v === 'number' ? num(v) : v; });
}
/** Baustein für eine andere Stelle */
export const msg = (k: Key, p?: Params): Text => ({ k, p });
/** Macht aus einer Meldung Text. Unbekanntes von einer neueren Werkbank bleibt lesbar, statt zu stören. */
export const tx = (m: Msg): string => (typeof m === 'string' ? m : t(m.k, m.p));
