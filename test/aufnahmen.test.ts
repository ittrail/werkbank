/** Verknüpfte Aufnahmen: Wer einen Eintrag entfernt, umbenennt oder ansieht, meint genau diesen und nie das Original eines anderen Projekts. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import * as meetings from '../src/kern/meetings';
import { meetingId } from '../src/shared/projects';
import { blank } from '../src/remote/sync';
import { guard, scope } from '../src/remote/share';
import { Refused } from '../src/remote/routes';
import type { Meeting, Project, ShareRule, State } from '../src/shared/types';

const [A, B, C] = ['a', 'b', 'c'].map((n) => `c:\\projects\\${n}`);
/** Eine Aufnahme in Projekt A, verknüpft in B und C, in der Reihenfolge, in der der Hauptprozess sie liest */
function round(t: { after: (f: () => void) => void }): { dir: string; list: Meeting[] } {
  const dir = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'wb-Aufnahme-')), 'Runde');
  t.after(() => fs.rmSync(path.dirname(dir), { recursive: true }));
  fs.mkdirSync(dir); fs.writeFileSync(path.join(dir, 'x_mic.mp3'), 'ton');
  return { dir, list: [meetings.readMeeting(dir, A, false)!, meetings.readMeeting(dir, B, true)!, meetings.readMeeting(dir, C, true)!] };
}

test('Jeder Eintrag hat seine eigene Kennung, und die des Originals bleibt, wie sie in gespeicherten Fenstern steht', (t) => {
  const { dir, list } = round(t);
  assert.deepEqual(list.map((m) => list.find((x) => x.id === m.id)!.projectId), [A, B, C]);
  assert.equal(list[0].id, meetingId(dir));
  assert.equal(meetings.readMeeting(dir, B, true)!.id, list[1].id, 'beim nächsten Lesen dieselbe');
});

test('Eine Verknüpfung lösen lässt die anderen stehen', () => {
  for (const [dir, same] of [['C:\\W\\Runde', 'c:/w/RUNDE/'], ['/w/Runde', '/w/Runde/']]) {
    const links = [{ projectId: B, dir }, { projectId: C, dir: same }, { projectId: B, dir: dir + ' 2' }];
    assert.deepEqual(meetings.unlink(links, { projectId: B, dir }), [links[1], links[2]]);
    assert.deepEqual(meetings.unlink(links, { projectId: C, dir }), [links[0], links[2]], 'derselbe Ordner, anders geschrieben');
  }
});

test('Eine Gegenstelle, die nur die Verknüpfung sieht, erreicht das Original nicht', (t) => {
  const { list } = round(t), rule: ShareRule = { projects: 'auswahl', ids: [B], level: 'arbeiten' };
  const project = (id: string): Project => ({ id, name: id, root: id, dirs: [], hue: 0, mark: 'X', pinned: false, hidden: false, lastActivity: 1 });
  const state: State = { ...blank(), projects: [A, B, C].map(project), meetings: list }, seen = scope(state, rule).meetings;
  assert.equal(seen.length, 1);
  const [id] = guard('removeMeeting', [seen[0].id], rule, state, { terms: [] });
  assert.equal(state.meetings.find((m) => m.id === id)!.linked, true, 'sonst landete das Original im Papierkorb');
  assert.throws(() => guard('removeMeeting', [list[0].id], rule, state, { terms: [] }), Refused);
});
