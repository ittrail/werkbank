/** Auf Linux und Mac gibt es keine PowerShell. Was drüben läuft, verrät nur die Schreibweise des Ordners. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isUnix, shellName } from '../src/renderer/format';

test('Name der Shell folgt dem Ordner, nicht diesem PC', () => {
  for (const dir of ['/srv/fuhrpark', '/Users/eva/Projekte/Fuhrpark', '/']) { assert.equal(isUnix(dir), true, dir); assert.equal(shellName(dir), 'Shell', dir); }
  for (const dir of ['C:\\Projects\\fuhrpark', 'd:/projects/fuhrpark', '\\\\server\\freigabe\\fuhrpark', '']) { assert.equal(isUnix(dir), false, dir); assert.equal(shellName(dir), 'PowerShell', dir); }
});
