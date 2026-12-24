// Baut Hauptprozess, Hintergrund-Thread, Terminalprozess, Preload und Oberfläche nach dist/ (esbuild).
import { build } from 'esbuild';
import fs from 'node:fs';

const tests = process.argv.includes('--tests');
const common = { bundle: true, sourcemap: true, logLevel: 'warning', target: 'node22' };

if (tests) {
  // --tests [--out=<Ordner>] [Name …]: eigener Ausgabeordner, damit mehrere Testläufe sich nicht in die Quere kommen
  const out = process.argv.find((a) => a.startsWith('--out='))?.slice(6) ?? 'dist-test', only = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  await fs.promises.rm(out, { recursive: true, force: true }); // rmSync folgt in Electron unter Windows den Verknüpfungen, die Tests dort anlegen
  const files = fs.readdirSync('test').filter((f) => f.endsWith('.test.ts') && (!only.length || only.some((o) => f.startsWith(o)))).map((f) => 'test/' + f);
  await build({ ...common, entryPoints: files, outdir: out, platform: 'node', format: 'esm', outExtension: { '.js': '.mjs' }, external: ['electron', 'node-pty', 'koffi', 'esbuild'] });
} else {
  fs.mkdirSync('dist', { recursive: true });
  const node = { ...common, platform: 'node', format: 'cjs', external: ['electron', 'node-pty', 'koffi'] };
  const made = await Promise.all([
    build({ ...node, metafile: true, entryPoints: { main: 'src/main/main.ts', preload: 'src/main/preload.ts', indexer: 'src/kern/indexer.ts', 'terminal-host': 'src/kern/terminal-host.ts' }, outdir: 'dist' }),
    build({
      ...common, metafile: true, target: 'chrome140', entryPoints: { app: 'src/renderer/main.tsx' }, outdir: 'dist/ui', format: 'iife', jsx: 'automatic', minify: !process.argv.includes('--dev'),
      define: { 'process.env.NODE_ENV': '"production"' }, loader: { '.png': 'dataurl' },
    }),
  ]);
  fs.copyFileSync('src/renderer/index.html', 'dist/ui/index.html');
  // Welche fremden Pakete darin stecken: scripts/lizenzen.mjs sammelt danach ihre Lizenztexte
  const names = made.flatMap((m) => Object.values(m.metafile.outputs)).flatMap((o) => Object.entries(o.inputs)).filter(([, { bytesInOutput }]) => bytesInOutput).map(([f]) => /.*node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(f)?.[1]).filter(Boolean);
  fs.mkdirSync('build', { recursive: true }); fs.writeFileSync('build/gebuendelt.json', JSON.stringify([...new Set(names)].sort()));
}
