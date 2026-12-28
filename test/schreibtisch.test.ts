/** Was am System des Schreibtischs hängt und sich ohne Electron prüfen lässt: Menüleiste am Mac, Autostart unter Linux, Geheimnisse, Vorschaubilder. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import type { MenuItemConstructorOptions, NativeImage } from 'electron';
import { autostartEntry, autostartFile, canThumb, DESKTOP, fileVault, frame, languageTags, leaveAppImage, measure, menuTemplate, ownThumb, picture, programOf, renewAutostart, secrets, setAutostartFile, upright } from '../src/main/schreibtisch';
import { LANGS, setLang } from '../src/shared/i18n';
import { shortcutFor } from '../src/shared/tasten';

const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-schreibtisch-')), posix = process.platform !== 'win32';
after(() => fs.promises.rm(DIR, { recursive: true, force: true }));
const rows = (l: MenuItemConstructorOptions[]): MenuItemConstructorOptions[] => l.flatMap((x) => [x, ...rows((x.submenu ?? []) as MenuItemConstructorOptions[])]);
/** Diese Meldungen sind hier gewollt */
const quiet = <T>(f: () => T): T => { const was = console.error; console.error = () => {}; try { return f(); } finally { console.error = was; } };

/** Wie nativeImage: Was es nicht lesen kann, ergibt ein leeres Bild */
const pictures = (...good: string[]) => ({ createFromPath: (file: string) => ({ file, isEmpty: () => !good.includes(path.basename(file)) }) as unknown as NativeImage });

test('Titelleiste: unter Windows wie bis 1.2.1, am Mac die Ampel links, unter Linux ein PNG als Symbol', () => {
  assert.deepEqual(frame('win32', 'assets', '#F1F4EA', pictures()), { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#F1F4EA', height: 43 }, icon: path.join('assets', 'werkbank.ico') });
  const mac = frame('darwin', 'assets', '#F1F4EA', pictures());
  assert.deepEqual([mac.titleBarStyle, mac.titleBarOverlay, mac.trafficLightPosition, mac.icon], ['hidden', { height: 43 }, { x: 15, y: 14 }, undefined]);
  const icon = (...good: string[]) => (frame('linux', 'assets', '#F1F4EA', pictures(...good)) as { icon?: { file: string } }).icon?.file;
  assert.equal(icon('werkbank.png', 'werkbank.ico'), path.join('assets', 'werkbank.png'));
  assert.ok(!('icon' in frame('linux', 'assets', '#F1F4EA', pictures())), 'ein unlesbares Symbol hält das Fenster nicht auf');
  assert.equal((picture(pictures('werkbank.png'), 'leiste.png', 'werkbank.png') as unknown as { file: string }).file, 'werkbank.png');
  for (const f of ['werkbank.ico', 'werkbank.png', 'leiste.png', 'leiste@2x.png']) assert.ok(fs.existsSync(path.join('assets', f)), f);
});

test('Menüleiste: jeder Befehl genau einmal, mit der Taste, die auch der Hauptprozess erkennt', () => {
  const ran: string[] = [], all = rows(menuTemplate((n) => ran.push(n), () => ran.push('zu')));
  for (const x of all) x.click?.(undefined as never, undefined, undefined as never);
  assert.deepEqual([...ran].sort(), ['bigger', 'closeTab', 'find', 'home', 'jump', 'keys', 'new', 'next', 'nextTab', 'normal', 'pane', 'prevTab', 'reopen', 'settings', 'sidebar', 'smaller', 'split', 'view', 'zu']);
  for (const x of all.filter((x) => x.accelerator)) {
    const parts = x.accelerator!.split('+'), key = parts.at(-1)!; ran.length = 0; x.click!(undefined as never, undefined, undefined as never);
    assert.equal(shortcutFor({ key: { Plus: '+' }[key] ?? key, code: '', control: parts.includes('Control'), shift: parts.includes('Shift'), alt: parts.includes('Alt'), meta: parts.includes('Command') }, 'darwin'), ran[0], x.accelerator);
  }
  // Was die Rollen von sich aus belegen, darf kein Befehl noch einmal belegen
  const taken = ['Command+Q', 'Command+H', 'Command+Alt+H', 'Command+Z', 'Command+Shift+Z', 'Command+X', 'Command+C', 'Command+V', 'Command+A', 'Command+M', 'Control+Command+F'], used = [...taken, ...all.flatMap((x) => (x.accelerator ? [x.accelerator] : []))];
  assert.equal(new Set(used).size, used.length);
  const roles = all.map((x) => x.role).filter(Boolean);
  for (const r of ['about', 'services', 'hide', 'quit', 'undo', 'redo', 'cut', 'copy', 'paste', 'selectAll', 'minimize', 'window', 'help'] as const) assert.ok(roles.includes(r), r);
  assert.ok(!roles.includes('close'), 'die Rolle nähme sich ⌘W');
});
test('Menüleiste: jede Zeile hat in jeder Sprache einen Text', () => {
  const texts = LANGS.map((l) => { setLang(l.id); return rows(menuTemplate(() => {}, () => {})).filter((x) => x.type !== 'separator').map((x) => x.label ?? ''); });
  setLang('de');
  for (const l of texts) { assert.ok(l.every((x) => x && !x.includes('.menu')), l.join()); assert.equal(new Set(l).size, l.length); }
  assert.notDeepEqual(texts[0], texts[1]);
});

/** Liest Exec so, wie es die Desktop Entry Specification beschreibt: erst der Wert der Datei, dann das Argument, dann die Platzhalter */
const program = (entry: string): string => {
  const raw = /^Exec=(.*)$/m.exec(entry)![1].replace(/\\([\\nrts])/g, (_m, c) => ({ '\\': '\\', n: '\n', r: '\r', t: '\t', s: ' ' })[c as string]!);
  assert.match(raw, /^"(?:[^"`$\\]|\\["`$\\])*"$/);
  return raw.slice(1, -1).replace(/\\(["`$\\])/g, '$1').replace(/%%/g, '%');
};
test('Autostart unter Linux: Der Eintrag nennt genau dieses Programm, wie es auch heißt', () => {
  for (const p of ['/opt/Werkbank/werkbank-app', '/home/jö/Meine Programme/Werkbank-1.3.0-x64.AppImage', '/tmp/50% "$HOME" `id` \\ ende', '/tmp/zwei\nZeilen']) {
    const e = autostartEntry(p, 'werkbank-app');
    assert.equal(program(e), p); assert.match(e, /^\[Desktop Entry\]\nType=Application\n/); assert.equal(e.trimEnd().split('\n').length, 8, e);
  }
  assert.equal(autostartFile({}, '/home/a'), '/home/a/.config/autostart/werkbank-app.desktop'); assert.equal(DESKTOP, 'werkbank-app.desktop');
  assert.equal(autostartFile({ XDG_CONFIG_HOME: '/data/conf' }, '/home/a'), '/data/conf/autostart/werkbank-app.desktop');
  assert.equal(autostartFile({ XDG_CONFIG_HOME: 'conf' }, '/home/a'), '/home/a/.config/autostart/werkbank-app.desktop');
});
test('Autostart unter Linux: anlegen, erneuern, entfernen', () => {
  const file = path.join(DIR, 'conf', 'autostart', DESKTOP), old = autostartEntry('/a/Werkbank-1.AppImage', 'w'), now = autostartEntry('/a/Werkbank-2.AppImage', 'w'), read = (): string => fs.readFileSync(file, 'utf8');
  renewAutostart(file, now); assert.ok(!fs.existsSync(file), 'wer ihn gelöscht hat, behält recht');
  setAutostartFile(file, old); assert.equal(read(), old);
  renewAutostart(file, now); assert.equal(read(), now);
  for (const off of ['Hidden=true', 'X-GNOME-Autostart-enabled=false']) { fs.writeFileSync(file, `${old.replace(/^X-GNOME.*\n/m, '')}${off}\n`); renewAutostart(file, now); assert.match(read(), /Werkbank-1/); }
  setAutostartFile(file); setAutostartFile(file);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), []);
});
test('Sprachen des Systems: Was Intl nicht versteht, hält den Start nicht auf', () => {
  assert.deepEqual(languageTags(['en-US@posix', 'de-AT@euro', 'de_AT.UTF-8', 'C', '', 'zh-Hant-TW', 'de-AT']), ['en-US', 'de-AT', 'de-AT', 'zh-Hant-TW', 'de-AT']);
  for (const l of languageTags(['en-US@posix'])) new Intl.PluralRules(l);
});
test('AppImage: gestartet wird dessen Datei, und seine Angaben erbt kein Terminal', () => {
  const env = { APPIMAGE: '/a/W.AppImage', APPDIR: '/tmp/.mount_W1', ARGV0: './W.AppImage', OWD: '/a', PATH: '/usr/bin' }, inside = '/tmp/.mount_W1/werkbank-app';
  assert.equal(programOf(env, inside), '/a/W.AppImage'); assert.equal(programOf(env, '/opt/Werkbank/werkbank-app'), '/opt/Werkbank/werkbank-app'); assert.equal(programOf(env, '/tmp/.mount_W12/werkbank-app'), '/tmp/.mount_W12/werkbank-app'); assert.equal(programOf({}, inside), inside);
  const other = { ...env }; leaveAppImage(other, '/opt/Werkbank/werkbank-app'); assert.deepEqual(other, env);
  leaveAppImage(env, inside); assert.deepEqual(env, { PATH: '/usr/bin' });
});

test('Schlüsseldatei: öffnet nur, was mit ihr verschlüsselt wurde, und wird nie ersetzt', () => {
  const file = path.join(DIR, 'schluessel'), v = fileVault(file), text = 'Zugang für Jörg 🔑';
  assert.equal(quiet(() => v.decrypt('v2:' + Buffer.alloc(40).toString('base64'))), ''); assert.ok(!fs.existsSync(file), 'Lesen legt keine an');
  const a = v.encrypt(text), b = v.encrypt(text);
  assert.match(a, /^v2:/); assert.notEqual(a, b); assert.ok(!Buffer.from(a.slice(3), 'base64').includes('Zugang')); assert.equal(v.decrypt(a), text); assert.equal(fileVault(file).decrypt(b), text); assert.equal(v.decrypt(v.encrypt('')), '');
  assert.equal(fs.statSync(file).size, 32); assert.deepEqual(fs.readdirSync(DIR).filter((f) => f.startsWith('schluessel')), ['schluessel']);
  const raw = Buffer.from(a.slice(3), 'base64'); raw[raw.length - 1] ^= 1; assert.equal(quiet(() => v.decrypt('v2:' + raw.toString('base64'))), '', 'verändert');
  assert.equal(quiet(() => { const o = fileVault(path.join(DIR, 'anderer')); o.encrypt('x'); return o.decrypt(a); }), '', 'fremder Schlüssel');
  if (posix) { assert.equal(fs.statSync(file).mode & 0o777, 0o600); fs.chmodSync(file, 0o644); assert.equal(v.decrypt(a), text); assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'zu weite Rechte werden eng'); }
  const good = fs.readFileSync(file); fs.writeFileSync(file, 'kaputt'); assert.equal(quiet(() => v.encrypt(text)), ''); assert.equal(fs.readFileSync(file, 'utf8'), 'kaputt'); fs.writeFileSync(file, good); assert.equal(v.decrypt(a), text);
});
test('Geheimnisse: der Schlüsselbund, wo es ihn gibt, sonst die Datei, und nie der feste Schlüssel von Electron', () => {
  let ready = true, ring: 'gnome_libsecret' | 'basic_text' = 'gnome_libsecret', locked = false;
  const safe = { isEncryptionAvailable: () => ready, getSelectedStorageBackend: () => ring, encryptString: (x: string) => { if (locked) throw new Error('gesperrt'); return Buffer.from('S' + x); }, decryptString: (b: Buffer) => { if (b[0] !== 83) throw new Error('fremd'); return b.toString().slice(1); } };
  const file = path.join(DIR, 'bund'), linux = secrets(safe, file, 'linux');
  const v1 = linux.encrypt('a'); assert.match(v1, /^v1:/); assert.equal(linux.decrypt(v1), 'a'); assert.ok(!fs.existsSync(file));
  locked = true; const kept = linux.encrypt('b'); assert.match(kept, /^v2:/); locked = false; assert.equal(linux.decrypt(kept), 'b');
  ring = 'basic_text'; const v2 = linux.encrypt('c'); assert.match(v2, /^v2:/); assert.equal(linux.decrypt(v2), 'c'); assert.equal(linux.decrypt(v1), 'a', 'Altes bleibt lesbar');
  ready = false; assert.match(linux.encrypt('d'), /^v2:/); assert.equal(linux.decrypt('v1:AAAA'), ''); assert.equal(linux.decrypt('x'), '');
  // Windows und macOS genau wie bis 1.2.1: Dort gibt es auch getSelectedStorageBackend nicht
  for (const s of ['win32', 'darwin'] as const) {
    const none = path.join(DIR, s), own = secrets({ ...safe, getSelectedStorageBackend: undefined as never }, none, s);
    ready = true; const x = own.encrypt('e'); assert.match(x, /^v1:/); assert.equal(own.decrypt(x), 'e'); ready = false; assert.equal(own.encrypt('e'), ''); assert.equal(own.decrypt(v2), ''); assert.ok(!fs.existsSync(none));
  }
});

/** Ein JPEG ohne Bild: nur die Angaben, die measure liest */
const jpeg = (w: number, h: number, turn?: number, le = true): Buffer => {
  const seg = (m: number, d: Buffer): Buffer => Buffer.concat([Buffer.from([0xff, m, (d.length + 2) >> 8, (d.length + 2) & 255]), d]), u16 = (n: number): number[] => (le ? [n & 255, n >> 8] : [n >> 8, n & 255]), u32 = (n: number): number[] => (le ? [n, 0, 0, 0] : [0, 0, 0, n]);
  const exif = turn === undefined ? [] : [seg(0xe1, Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), Buffer.from([...(le ? [73, 73] : [77, 77]), ...u16(42), ...u32(8), ...u16(2), ...u16(0x010f), ...u16(2), ...u32(1), ...u32(0), ...u16(0x0112), ...u16(3), ...u32(1), ...u16(turn), 0, 0])]))];
  return Buffer.concat([Buffer.from([0xff, 0xd8]), seg(0xe0, Buffer.alloc(14)), ...exif, seg(0xc0, Buffer.from([8, h >> 8, h & 255, w >> 8, w & 255, 3, 1, 0x22, 0, 2, 0x11, 1, 3, 0x11, 1])), Buffer.alloc(8)]);
};
const png = (w: number, h: number): Buffer => { const b = Buffer.alloc(40); b.writeUInt32BE(0x89504e47); b.writeUInt32BE(w, 16); b.writeUInt32BE(h, 20); return b; };
test('Vorschaubild unter Linux: Maße und Lage stehen in den ersten Bytes', () => {
  assert.deepEqual(measure(png(300, 200)), { kind: 'png', width: 300, height: 200, turn: 1 });
  assert.deepEqual(measure(jpeg(4032, 3024)), { kind: 'jpeg', width: 4032, height: 3024, turn: 1 });
  for (const le of [true, false]) for (const n of [1, 3, 6, 8]) assert.equal(measure(jpeg(4032, 3024, n, le))?.turn, n);
  assert.equal(measure(jpeg(40, 30, 99))?.turn, 1); assert.equal(measure(Buffer.from('GIF89a.............................')), undefined); assert.equal(measure(jpeg(40, 30, 6).subarray(0, 30)), undefined);
  assert.deepEqual(['png', 'jpg', 'jpeg', 'gif', 'webp', 'pdf', 'mp4', 'docx'].filter(canThumb), ['png', 'jpg', 'jpeg']);
});
test('Vorschaubild unter Linux: Bilder vom Handy stehen richtig herum', () => {
  // So liegt „F“ laut EXIF bei jeder Lage im Speicher; aufgestellt ist es immer dasselbe
  const F = ['##', '#.', '##', '#.'], lying: Record<number, string[]> = { 1: F, 2: ['##', '.#', '##', '.#'], 3: ['.#', '##', '.#', '##'], 4: ['#.', '##', '#.', '##'], 5: ['####', '#.#.'], 6: ['#.#.', '####'], 7: ['.#.#', '####'], 8: ['####', '.#.#'] };
  for (const [n, l] of Object.entries(lying)) {
    const up = upright(Buffer.from([...l.join('')].flatMap((c) => (c === '#' ? [1, 2, 3, 255] : [0, 0, 0, 0]))), l[0].length, l.length, Number(n)), text = Array.from({ length: up.height }, (_x, y) => Array.from({ length: up.width }, (_y, x) => (up.data[(y * up.width + x) * 4 + 3] ? '#' : '.')).join(''));
    assert.deepEqual(text, F, `Lage ${n}`);
  }
});
test('Vorschaubild unter Linux: Riesen und Fremdes bleiben ungelesen, ein Fehler hält die Reihe nicht auf', async () => {
  let opened = 0;
  const img = (w: number, h: number): any => ({ isEmpty: () => false, getSize: () => ({ width: w, height: h }), resize: (o: { width: number; height: number }) => img(o.width, o.height), toBitmap: () => Buffer.alloc(w * h * 4, 255), toPNG: () => Buffer.from(`png ${w}x${h}`), toJPEG: () => Buffer.from(`jpeg ${w}x${h}`) });
  const images = { createFromBuffer: (b: Buffer) => { opened++; const m = measure(b)!; return img(m.width, m.height); }, createFromBitmap: (_b: Buffer, o: { width: number; height: number }) => img(o.width, o.height) };
  const file = path.join(DIR, 'hoch.jpg'); fs.writeFileSync(file, jpeg(4000, 3000, 6));
  const [gone, tall, huge, gif, small] = await Promise.all([ownThumb(images, path.join(DIR, 'weg.png'), 480).catch(() => 'Fehler'), ownThumb(images, file, 480), ownThumb(images, png(60000, 60000), 480), ownThumb(images, Buffer.from('GIF89a'), 480), ownThumb(images, png(30, 20), 480)]);
  assert.deepEqual([gone, String(tall), huge, gif, String(small), opened], ['Fehler', 'jpeg 360x480', undefined, undefined, 'jpeg 30x20', 2]);
});
