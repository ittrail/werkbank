import type { AssetKind } from './types';
import { isTempDir, resolved } from './projects';

const KINDS: Record<string, AssetKind> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', avif: 'image', bmp: 'image', ico: 'image',
  pdf: 'pdf', md: 'markdown', html: 'html', htm: 'html', txt: 'text', csv: 'table', xlsx: 'office', xls: 'office', ods: 'office',
  docx: 'office', doc: 'office', odt: 'office', pptx: 'office', potx: 'office', drawio: 'other', zip: 'other', apk: 'other',
  mp4: 'video', webm: 'video', mov: 'video', mkv: 'video', mp3: 'audio', wav: 'audio', m4a: 'audio', ogg: 'audio',
  stl: 'model', '3mf': 'model', glb: 'model', step: 'model', stp: 'model', gcode: 'model',
};
const EXTS = Object.keys(KINDS).join('|');

export const kindOf = (file: string): AssetKind => KINDS[(/\.([a-z0-9]+)$/i.exec(file)?.[1] ?? '').toLowerCase()] ?? 'other';
export const isAssetFile = (file: string): boolean => /\.([a-z0-9]+)$/i.test(file) && (RegExp.$1.toLowerCase() in KINDS);

/** Dateien, die Claude für sich selbst schreibt und die niemand als Ergebnis sucht. */
export function isInternalFile(file: string): boolean {
  // Was unter Windows in AppData liegt, verteilt sich auf den anderen Systemen auf ~/Library, die Punktordner im Benutzerordner und /tmp
  if (file.startsWith('/') && (/^(\/Users\/[^/]+)?\/Library\/|\/\.(cache|config|local|npm|cargo|rustup)\//.test(file) || isTempDir(file))) return true;
  return /[\\/](node_modules|\.git|\.claude|dist|build|out|bin|obj|\.venv|__pycache__|worktrees)[\\/]/i.test(file)
    || /[\\/]appdata[\\/]/i.test(file) || /[\\/](CLAUDE|AGENTS|MEMORY|SKILL|LICENSE|CHANGELOG)[^\\/]*\.md$/i.test(file);
}

const PATH_RE = new RegExp(String.raw`(?<![\w/])([A-Za-z]:[\\/](?:[^\\/:*?"<>|\r\n` + '`' + String.raw`]+[\\/])*[^\\/:*?"<>|\r\n` + '`' + String.raw`]+?\.(?:${EXTS}))(?![\w])`, 'gi');

/** Pfad aus einem Werkzeugaufruf in der Schreibweise, in der er auch aus findPaths kommt. home wie dort: „//srv/daten/x.md“ ist unter Windows eine Serverfreigabe, unter Linux /srv/daten/x.md. Ohne home sagt es der Pfad selbst. */
export const filePath = (p: string, home = p): string => (home.startsWith('/') ? resolved(p) : p.replace(/\//g, '\\'));
/**
 * Vollständige Pfade auf Ergebnisdateien in einem Text. home ist der Benutzerordner des PCs, auf dem der Verlauf liegt: An ihm hängt, welche Schreibweise zählt
 * und wofür „~“ steht. Ohne home gelten Windows-Pfade.
 */
export function findPaths(text: string, home = ''): string[] {
  const out = new Set<string>();
  if (home.startsWith('/')) posixPaths(text, home, out); else for (const m of text.matchAll(PATH_RE)) out.add(filePath(m[1]));
  return [...out];
}

const FILE_URL = /file:\/\/(?:localhost)?(\/[^\s"'`<>|)\]]+)/gi, NAMED = new RegExp(String.raw`^.{1,4000}?\.(?:${EXTS})(?![\p{L}\p{N}_])`, 'iu');
/**
 * „/“ steht in jedem Text auch für „oder“, in Adressen und in relativen Pfaden. Als Pfad zählt nur, was nach einem Zwischenraum, einer Klammer oder einem Anführungszeichen beginnt.
 * Zerlegt statt mit einem einzigen Ausdruck gesucht: Der liefe bei einer langen Zeile voller Schrägstriche quadratisch lange.
 */
function posixPaths(text: string, home: string, out: Set<string>): void {
  const rest = !/file:/i.test(text) ? text : text.replace(FILE_URL, (_m, p: string) => {
    let f = p.replace(/[?#].*$/, '').replace(/[.,;:!]+$/, '');
    try { f = decodeURIComponent(f); } catch { /* ein loses Prozentzeichen */ }
    if (isAssetFile(f) && !/[\x00-\x1f]/.test(f)) out.add(resolved(f));
    return ' ';
  });
  for (const run of rest.split(/[\x00-\x1f"`<>|*?:\\]+/)) if (run.includes('/')) for (const part of run.split(/(?<=[\s'(\[{=,;„“‚‘’«»])(?=~?\/)/)) {
    const m = /^~?\/(?![\s/])/.test(part) ? NAMED.exec(part)?.[0] : undefined;
    if (m && !/\s\/|\/\s/.test(m)) out.add(resolved(m[0] === '~' ? home + m.slice(1) : m));
  }
}

const MD_LINK = /\[([^\]\n]{1,160})\]\((https?:\/\/[^\s)]+)\)/g;
const BARE = /https?:\/\/[^\s<>"'`\])}|\\*]+/g;
const cleanUrl = (u: string): string => u.replace(/[.,;:!?…]+$/, '').replace(/#.*$/, '');

export interface FoundUrl { url: string; title: string }

export function findUrls(text: string): FoundUrl[] {
  const out = new Map<string, string>();
  for (const m of text.matchAll(MD_LINK)) {
    const url = cleanUrl(m[2]);
    if (!out.get(url)) out.set(url, /^https?:/.test(m[1]) ? '' : m[1].replace(/[*_`]/g, '').trim());
  }
  for (const m of text.matchAll(BARE)) {
    const url = cleanUrl(m[0]);
    if (!out.has(url)) out.set(url, '');
  }
  return [...out].filter(([u]) => isHost(u)).map(([url, title]) => ({ url, title }));
}

function isHost(u: string): boolean {
  try { return /\./.test(new URL(u).hostname) && !/[{}$<>]|example\.(com|org)/.test(u); } catch { return false; }
}

export function isLocalUrl(u: string): boolean {
  try { return /^(localhost|127\.|0\.0\.0\.0|\[?::1)/.test(new URL(u).hostname); } catch { return true; }
}

/** Adressen von veröffentlichten Sitebin-Seiten; die Verwaltung unter app.sitebin.io zählt nicht dazu. */
export function isSitebinUrl(u: string): boolean {
  try { return /\.sitebin\.app$/.test(new URL(u).hostname); } catch { return false; }
}

/** Wiederkehrende Adressen aus Werkzeugen und Protokollen, die als Link wertlos sind. */
export function isNoiseUrl(u: string): boolean {
  try {
    const x = new URL(u);
    return /^(schemas\.|www\.w3\.org|registry\.npmjs|api\.|app\.sitebin\.io$)/.test(x.hostname) || /\/(e|git|mcp|api)\/[^/]*$/.test(x.pathname) && /sitebin/.test(x.hostname);
  } catch { return true; }
}
