const fold = (s: string): string => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ß/g, 'ss');

/** 0 = kein Treffer, bis etwa 1 = Wortanfang. Jedes Suchwort muss vorkommen; notfalls als Buchstabenfolge ab Wortanfängen („klp“ findet „Klickprototyp“ nicht, „kes sho“ findet „kesa Showcase“). */
export function score(query: string, text: string): number {
  const words = fold(query).split(/\s+/).filter(Boolean), t = fold(text);
  if (!words.length) return 0;
  let sum = 0;
  for (const w of words) {
    const i = t.indexOf(w);
    if (i < 0) { const a = initials(t); if (w.length > 1 && a.includes(w)) { sum += 0.55; continue; } return 0; }
    const start = i === 0 || /[^\p{L}\p{N}]/u.test(t[i - 1]), whole = start && (i + w.length === t.length || /[^\p{L}\p{N}]/u.test(t[i + w.length]));
    sum += (whole ? 1 : start ? 0.85 : 0.5) - Math.min(0.1, i / 600);
  }
  return sum / words.length;
}
const initials = (t: string): string => t.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => w[0]).join('');
