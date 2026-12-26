/** Suche in Claudes Antworten: was Kern, Verbindungen und Oberfläche gemeinsam brauchen. Siehe docs/SUCHE.md. */

/** So viele Treffer gibt es höchstens, und so viele davon aus einer Sitzung */
export const MOST = 80, PER_SESSION = 3;
/** Stehen die Wörter genau so hintereinander da wie in der Frage, zählt der Treffer wie einer, der um so viel jünger ist */
export const EXACT = 30 * 86_400_000;
export const rank = (h: { at: number; exact?: boolean }): number => h.at + (h.exact ? EXACT : 0);

/** So wird verglichen: ohne Groß und Klein, ohne Punkte und Akzente, ß wie ss, jeder Zwischenraum ein Leerzeichen. „storung“ findet damit „Störungsmeldung“ */
export const fold = (s: string): string => s.normalize('NFD').replace(/\p{M}+/gu, '').toLowerCase().replace(/ß/g, 'ss').replace(/\s+/g, ' ').trim();
/** Die Wörter einer Frage, jedes einmal. Alle müssen vorkommen, auch als Teil eines längeren Worts */
export const wordsOf = (q: string): string[] => [...new Set(fold(q).split(' '))].filter(Boolean).slice(0, 12);

/** Ein Ausschnitt rund um die Fundstelle, geschrieben wie im Original. undefined = Die Wörter stehen gar nicht darin */
export function excerpt(text: string, q: string, long = 220): string | undefined {
  // Gefaltet ist ein Zeichen mal keines, mal zwei lang: at sagt je gefaltetem Zeichen, woher es kommt
  const plain = text.replace(/\s+/g, ' ').trim(), at: number[] = [];
  let low = '', i = 0;
  for (const c of plain) { const f = c < '\x80' ? c.toLowerCase() : fold(c); low += f; for (let n = 0; n < f.length; n++) at.push(i); i += c.length; }
  const words = wordsOf(q), whole = low.indexOf(fold(q)), hit = whole >= 0 ? whole : low.indexOf(words[0] ?? '');
  if (!words.length || words.some((w) => !low.includes(w))) return undefined;
  let from = Math.max(0, at[hit] - 60);
  // Nicht mitten im Wort anfangen
  if (from) { const gap = plain.indexOf(' ', from); if (gap >= 0 && gap < at[hit]) from = gap + 1; }
  return (from ? '… ' : '') + plain.slice(from, from + long).replace(/[\ud800-\udbff]$/, '') + (from + long < plain.length ? ' …' : '');
}
