import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import * as de from '../src/shared/i18n/de';
import * as en from '../src/shared/i18n/en';
import { LANGS, pickLang, setLang, t, tx } from '../src/shared/i18n';

const TABLES: Record<string, Record<string, Record<string, unknown>>> = { de, en };
const holes = (v: unknown): string => [...new Set([...JSON.stringify(v).matchAll(/\{(\w+)\}/g)].map((m) => m[1]))].sort().join(',');

test('jede Sprache hat dieselben Texte mit denselben Platzhaltern', () => {
  assert.deepEqual(Object.keys(TABLES).sort(), LANGS.map((l) => l.id).sort());
  const wrong: string[] = [];
  for (const [l, table] of Object.entries(TABLES)) for (const [area, texts] of Object.entries(de as Record<string, Record<string, unknown>>)) {
    for (const k of new Set([...Object.keys(texts), ...Object.keys(table[area] ?? {})])) {
      const a = texts[k], b = table[area]?.[k];
      if (a === undefined || b === undefined) wrong.push(`${l}/${area}.${k} ${b === undefined ? 'fehlt' : 'gibt es in der Vorlage nicht'}`);
      else if (typeof a !== typeof b || holes(a) !== holes(b)) wrong.push(`${l}/${area}.${k}: andere Platzhalter oder Mehrzahl`);
      else if (!JSON.stringify(b).replace(/[\s"{}:,]|one|other/g, '')) wrong.push(`${l}/${area}.${k} ist leer`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('Sprachwahl, Mehrzahl und Zahlen', () => {
  assert.equal(pickLang('auto', ['fr-FR', 'de-AT']), 'de'); assert.equal(pickLang('auto', ['fr-FR']), 'en'); assert.equal(pickLang('en', ['de-AT']), 'en'); assert.equal(pickLang('klingonisch', ['de-DE']), 'de');
  setLang('en', ['en-US']); assert.equal(t('common.sessions', { n: 1 }), '1 session'); assert.equal(t('common.sessions', { n: 1234 }), '1,234 sessions');
  setLang('de'); assert.equal(t('common.sessions', { n: 2 }), '2 Sitzungen'); assert.equal(tx({ k: 'common.close' }), 'Schließen'); assert.equal(tx('EPERM'), 'EPERM');
});

// Die Aufnahme ist in Python geschrieben, tsc sieht ihre Aufrufe nicht. Ein Platzhalter ohne Wert oder einer, der wie ein Parameter der Funktion heißt, bricht dort erst zur Laufzeit ab
test('jeder Text der Aufnahme bekommt genau seine Platzhalter', () => {
  const dir = path.join(process.cwd(), 'recorder'), source = Object.fromEntries(fs.readdirSync(dir).filter((f) => f.endsWith('.py')).map((f) => [f, fs.readFileSync(path.join(dir, f), 'utf8')]));
  const own = Object.fromEntries([...source['texte.py'].split('"en": {')[0].matchAll(/"(\w+)":\s*((?:"(?:[^"\\]|\\.)*"\s*)+)/g)].map((m) => [m[1], m[2]])), told = de.recorder as Record<string, unknown>;
  const nested = String.raw`((?:[^()]|\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\))*)`, wrong: string[] = []; let seen = 0;
  for (const [file, text] of Object.entries(source)) for (const [call, table] of [['\\bT\\(', own], ['\\.tell\\("\\w+", ', told]] as const) for (const [, key, rest] of text.matchAll(new RegExp(`${call}"(\\w+)"${nested}\\)`, 'g'))) {
    if (rest.startsWith(' +') || rest.includes('**')) continue; // erst zur Laufzeit bekannt
    let flat = rest; while (/\([^()]*\)|\[[^[\]]*\]/.test(flat)) flat = flat.replace(/\([^()]*\)|\[[^[\]]*\]/g, '');
    const given = [...flat.matchAll(/(\w+)=/g)].map((m) => m[1]).sort().join(); seen++;
    if (!(key in table)) wrong.push(`${file}: ${key} gibt es nicht`); else if (given !== holes(table[key])) wrong.push(`${file}: ${key} bekommt (${given}) statt (${holes(table[key])})`);
  }
  assert.deepEqual(wrong, []); assert.ok(seen > 30, `nur ${seen} Aufrufe gefunden`);
  for (const [file, text] of Object.entries(source)) for (const [line] of text.matchAll(/def \w+\([^)]*\*\*\w+\)/g)) assert.match(line, /\(\*\*|, \/, \*\*/, `${file}: ${line} braucht „/“ vor den Platzhaltern`);
});
