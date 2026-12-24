// Dieselben Tests mit der Laufzeit der App: Electron als Node. Sie unterscheidet sich von der installierten, etwa beim Löschen und bei Dateinummern unter Windows.
// Aufruf: npm run test:app [-- <Datei …>]   Ohne Angabe alle aus dist-test
import { spawn } from 'node:child_process';
import electron from 'electron';

const files = process.argv.slice(2);
spawn(electron, ['--require', './test/speicher.cjs', '--test', '--test-concurrency=2', ...(files.length ? files : ['dist-test/*.mjs'])], { stdio: 'inherit', env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' } }).once('exit', (code) => process.exit(code ?? 1));
