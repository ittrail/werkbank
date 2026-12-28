import assert from 'node:assert/strict';
import { test } from 'node:test';
import { raw, setLang } from '../src/shared/i18n';
import { accelerator, getSystem, keysOf, setSystem, shortcutFor, type Pressed } from '../src/shared/tasten';

const press = (key: string, mods = '', code = ''): Pressed => ({ key, code, control: mods.includes('c'), shift: mods.includes('s'), alt: mods.includes('a'), meta: mods.includes('m') });

test('Unter Windows gelten dieselben Tasten wie bis 1.2.1, seit 1.4 auch Strg+Umschalt+L', () => {
  // So stand die Regel im Hauptprozess, für alles außer Webseiten. Neu ist nur der Wechsel zwischen Terminal und Verlauf
  const before = (i: Pressed): string => {
    const k = i.key.toLowerCase(), cs = i.control && i.shift && !i.alt;
    return i.control && !i.alt && (k === ' ' || i.code === 'Space') ? (i.shift ? 'next' : 'jump') : i.control && !i.alt && k === 'tab' ? (i.shift ? 'prevTab' : 'nextTab')
      : cs && k === 'n' ? 'new' : cs && k === 'w' ? 'closeTab' : cs && k === 'e' ? 'split' : cs && k === 'l' ? 'view' : cs && k === 'b' ? 'sidebar' : cs && k === 'h' ? 'home' : cs && k === 't' ? 'reopen' : i.control && !i.alt && k === 'f' && i.shift ? 'find'
      : i.control && !i.alt && !i.shift && /^[1-9]$/.test(k) ? `tab${k}` : i.control && !i.alt && (k === '+' || k === '=') ? 'bigger' : i.control && !i.alt && k === '-' ? 'smaller' : i.control && !i.alt && k === '0' ? 'normal' : k === 'f1' ? 'keys' : k === 'f6' ? 'pane' : '';
  };
  const all = [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+-=,/ ', 'Tab', 'Enter', 'Escape', 'ArrowRight', 'F2', 'F6', 'F1'];
  for (const s of ['win32', 'linux'] as const) for (const key of all) for (const mods of ['', 'c', 's', 'a', 'cs', 'ca', 'sa', 'csa']) {
    const p = press(key, mods); if (/^F[16]$/.test(key) && mods && !/^c?s?$/.test(mods)) continue; // mit Alt gehören sie jetzt dem Programm im Terminal
    if (key === 'F1' && mods) continue;
    assert.equal(shortcutFor(p, s), before(p), `${s} ${mods} ${key}`);
  }
});
test('Am Mac liegt alles auf ⌘, und Strg gehört dem Terminal', () => {
  const mac = (key: string, mods = ''): string => shortcutFor(press(key, mods), 'darwin');
  assert.deepEqual([mac('k', 'm'), mac('K', 'ms'), mac('n', 'm'), mac('w', 'm'), mac('3', 'm'), mac('Tab', 'c'), mac('Tab', 'cs'), mac('+', 'm'), mac('=', 'ms'), mac('0', 'm'), mac(',', 'm'), mac('/', 'm'), mac('F1'), mac('l', 'm')],
    ['jump', 'next', 'new', 'closeTab', 'tab3', 'nextTab', 'prevTab', 'bigger', 'bigger', 'normal', 'settings', 'keys', 'keys', 'view']);
  assert.equal(mac('/', 'ms'), 'keys', 'deutsche Tastatur: / liegt auf Umschalt+7');
  for (const key of 'abcdefghijklmnopqrstuvwxyz0123456789 ') assert.equal(mac(key, 'c'), '', `Strg ${key}`);
  // Kopieren, Einfügen, Alles markieren, Widerrufen, Beenden und Ausblenden macht das Menü
  for (const key of 'cvxazqhm') assert.equal(mac(key, 'm'), '', `⌘${key}`);
});
test('Tasten zum Hinschreiben und fürs Menü', () => {
  assert.deepEqual([keysOf('home', 'win32'), keysOf('home', 'darwin'), keysOf('bigger', 'win32'), keysOf('settings', 'linux')], [['ctrl', 'shift', 'H'], ['cmd', 'shift', 'H'], ['ctrl', '+'], []]);
  assert.deepEqual([accelerator('next', 'darwin'), accelerator('bigger', 'darwin'), accelerator('settings', 'win32')], ['Command+Shift+K', 'Command+Plus', undefined]);
});
test('Ein Text darf je System anders lauten', () => {
  const was = getSystem(); setLang('de');
  try { for (const s of ['win32', 'darwin', 'linux'] as const) { setSystem(s); assert.equal(getSystem(), s); assert.ok(raw('dialogs.autostart').length > 0); } } finally { setSystem(was); }
});
