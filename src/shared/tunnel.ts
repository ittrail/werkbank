/** Adressen des Tunnels zu anderen PCs: hier erreichbar unter → heißt dort. Oberfläche und Hauptprozess führen je eine eigene Liste. */
const tunnels = new Map<string, string>();
const place = (u: string): string => (/^https?:/.test(u) ? new URL(u).origin : u);
export function noteTunnel(here: string, there: string): void { if (here && here !== there) tunnels.set(/^wb:/.test(there) ? here : place(here), /^wb:/.test(there) ? there : place(there)); }
/** So heißt eine Adresse auf dem PC, auf dem die Seite wirklich läuft. Gezeigt und gemerkt wird immer diese. */
export function trueUrl(u: string): string { for (const [here, there] of tunnels) if (u.startsWith(here) && !/^\d/.test(u.slice(here.length))) return there + u.slice(here.length); return u; }
