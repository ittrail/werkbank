// Womit die Prüfungen der Aufnahme laufen: das Electron dieses Systems und die gebündelten Teile.
// Unter Linux und am Mac reicht ein Ordner aus test/fremd.mjs, ohne npm und ohne esbuild. Dort steht WERKBANK_GEBAUT=1, und WERKBANK_ELECTRON nennt das Programm.
import fs from 'node:fs';
import path from 'node:path';

export const root = path.resolve(import.meta.dirname, '..'), built = !!process.env.WERKBANK_GEBAUT;
export const electron = process.env.WERKBANK_ELECTRON ?? path.join(root, 'node_modules/electron/dist', { win32: 'electron.exe', darwin: 'Electron.app/Contents/MacOS/Electron' }[process.platform] ?? 'electron');
/** from und to ab dem Ordner des Projekts */
export async function bundle(from, to, more = {}) {
  if (built) return;
  const { build } = await import('esbuild');
  await build({ entryPoints: [path.join(root, from)], bundle: true, platform: 'node', format: 'cjs', target: 'node22', outfile: path.join(root, to), external: ['electron', 'koffi'], logLevel: 'warning', ...more });
}
/** Die fertigen Seiten der Aufnahme neben eine gebündelte Prüfung legen */
export function pages(to) {
  if (built) return;
  fs.cpSync(path.join(root, 'dist/aufnahme'), path.join(root, to, 'aufnahme'), { recursive: true });
  fs.cpSync(path.join(root, 'dist/ui'), path.join(root, to, 'ui'), { recursive: true, filter: (f) => !/\.map$|app\.(js|css)$/.test(f) });
}
export const clean = (dir) => { if (!built) fs.rmSync(path.join(root, dir), { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); };
/** Zeilen von Chromium, die nichts mit uns zu tun haben */
export const NOISE = /^\s*$|ERROR:|WARNING:|DevTools|disk_cache|gpu_|\[OpenH264\]|objc\[|^Gtk-|Gtk-WARNING|libEGL|dconf/;
