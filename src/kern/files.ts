/** Ablage, eingefügte Bilder und Vorschaubilder: alles, was hinter einer wb-Adresse steht. */
import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { PastedRef } from './model';
import { pin, sameFile } from '../remote/files';
import type { FileCheck, HostFile } from '../remote/types';
import { PeerError } from '../remote/wire';
import { msg } from '../shared/i18n';
import { kindOf } from '../shared/mining';
import { inside, norm } from '../shared/projects';
import { system } from './system';
import type { Umgebung } from './umgebung';
import { entryOf } from './entry';

const MIME: Record<string, string> = {
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', avif: 'image/avif', bmp: 'image/bmp', ico: 'image/x-icon',
  mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', wav: 'audio/wav', m4a: 'audio/mp4', ogg: 'audio/ogg', pdf: 'application/pdf', md: 'text/plain; charset=utf-8', txt: 'text/plain; charset=utf-8',
};
const ext = (f: string): string => path.extname(f).slice(1).toLowerCase();

export interface FileSource {
  assetPath(id: string): string | undefined;
  pasted(id: string): PastedRef | undefined;
  meetingDir(id: string): string | undefined;
  thumbDir: string;
  thumb: Umgebung['thumb'];
  thumbs?: Umgebung['thumbs'];
}

export function readPasted(r: PastedRef): { data: Buffer; type: string } | null {
  try {
    const fd = fs.openSync(r.file, 'r'), b = Buffer.alloc(r.len);
    fs.readSync(fd, b, 0, r.len, r.off);
    fs.closeSync(fd);
    const images = entryOf(JSON.parse(b.toString('utf8')))!.message!.content.filter((x: any) => x.type === 'image');
    return { data: Buffer.from(images[r.idx].source.data, 'base64'), type: r.type };
  } catch { return null; }
}

/** Fragt check nach einer Datei, deren wirklicher Ort schon feststeht: Er löst sie nicht noch einmal auf, dabei könnte etwas anderes herauskommen. */
const ask = (check: FileCheck, file: string, at: string): void => check((p) => (norm(p) === norm(file) ? at : system().real(p)));

/** Eine Datei zu ihrer wb-Adresse: für die eigene Oberfläche und, mit check, für gekoppelte Werkbanken */
export async function openFile(src: FileSource, kind: 'asset' | 'thumb' | 'meeting', id: string, rel = '', check?: FileCheck): Promise<HostFile | undefined> {
  if (kind === 'thumb') return thumb(id, src, check);
  if (kind === 'asset') {
    const p = src.pasted(id), i = p && readPasted(p), f = p ? undefined : src.assetPath(id);
    return i ? inMemory(i.data, i.type) : f ? onDisk(f, check) : undefined;
  }
  const dir = src.meetingDir(id);
  if (!dir) return undefined;
  const f = path.resolve(dir, rel);
  return inside(f, path.resolve(dir)) ? onDisk(f, check) : undefined;
}
const inMemory = (data: Buffer, type: string): HostFile => ({ type, size: data.length, stream: (a = 0, z = data.length - 1) => Readable.from(data.length ? [data.subarray(a, z + 1)] : [], { objectMode: false }) });
async function onDisk(file: string, check?: FileCheck): Promise<HostFile | undefined> {
  const type = MIME[ext(file)] ?? 'application/octet-stream';
  try {
    if (!check) { const s = fs.statSync(file); return s.isFile() ? { type, size: s.size, stream: (start, end) => fs.createReadStream(file, { start, end }) } : undefined; }
    const { handle, size } = await pin(file, (at) => ask(check, file, at));
    return { type, size, stream: (start = 0, end = size - 1) => handle.createReadStream({ start, end }), close: () => void handle.close().catch(() => {}) };
  } catch { return undefined; }
}
/** Eine Textdatei, mit max nur ihr Anfang */
export async function readText(file: string, check?: FileCheck, max?: number): Promise<string> {
  const f = check ? (await pin(file, (at) => ask(check, file, at))).handle : await fs.promises.open(file, 'r');
  try {
    if (!max) return await f.readFile('utf8');
    const b = Buffer.alloc(max);
    return b.subarray(0, (await f.read(b, 0, max, 0)).bytesRead).toString('utf8');
  } finally { await f.close(); }
}

/** Höchstens vier Kopien zugleich: Eine Gegenstelle fragt nach hundert Vorschaubildern auf einmal */
const lanes = Array.from({ length: 4 }, (): Promise<unknown> => Promise.resolve()), COPY_MAX = 500e6, COPY_MS = 60_000, MAKE_MS = 30_000, swept = new Set<string>();
/** Dateien, aus denen schon einmal kein Bild wurde: Ort, Größe und Änderungszeit. Sonst schriebe jede Anfrage wieder eine Kopie auf die Platte */
const barren = new Set<string>(), VISUAL = new Set(['image', 'pdf', 'video', 'office']);
let turn = 0;
function inTurn<T>(job: () => Promise<T>): Promise<T> { const i = turn++ % lanes.length, p = lanes[i].then(job); lanes[i] = p.catch(() => {}); return p; }
/** Eine private Kopie der offenen Datei, nur für die Dauer von use. Was mehr als 500 MB hat, kopiert niemand für ein Vorschaubild. */
async function copied<T>(dir: string, { handle, at, size }: Awaited<ReturnType<typeof pin>>, use: (copy: string) => Promise<T>): Promise<T | undefined> {
  if (!size || size > COPY_MAX) return undefined;
  const drop = (f: string): Promise<void> => fs.promises.rm(path.join(dir, f), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {}); // Windows hält sie manchmal noch einen Augenblick fest
  fs.mkdirSync(dir, { recursive: true });
  // Was ein Absturz liegen ließ
  if (!swept.has(dir)) { swept.add(dir); for (const f of fs.readdirSync(dir)) if (/^kopie-/.test(f) && Date.now() - fs.statSync(path.join(dir, f)).mtimeMs > 36e5) await drop(f); }
  const name = `kopie-${randomUUID()}${path.extname(at)}`, copy = path.join(dir, name);
  // Zeitlimit für beides: Hinge eines, stünde seine Spur für immer still
  try { await pipeline(handle.createReadStream({ start: 0, end: size - 1, autoClose: false }), fs.createWriteStream(copy, { flags: 'wx', mode: 0o600 }), { signal: AbortSignal.timeout(COPY_MS) }); return await use(copy); } finally { await drop(name); }
}
/** Ein gemerktes Vorschaubild, neu gemacht, wenn die Datei seitdem jünger ist (since) */
async function kept(dir: string, name: string, since: number, make: () => Promise<Buffer | undefined>): Promise<HostFile | undefined> {
  const have = ['.jpg', '.png'].map((e) => path.join(dir, name + e)).find((x) => fs.existsSync(x));
  if (have && fs.statSync(have).mtimeMs >= since) return onDisk(have);
  const img = await make();
  if (!img?.length) return undefined;
  const made = path.join(dir, name + (img[0] === 0x89 ? '.png' : '.jpg'));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(made, img);
  return onDisk(made);
}
/**
 * Ein Vorschaubild entsteht aus einem Pfad, denn PDF, Video und Office kann das System nur so. Für Gegenstellen ist es der einer Kopie, gezogen aus der geprüften offenen Datei: Was unter dem
 * eigentlichen Pfad inzwischen liegt, spielt dann keine Rolle. Ihre Bilder merkt es sich getrennt von den eigenen und mit dem wirklichen Ort im Namen, sonst sähen sie später, was hier einmal hinter einer Verknüpfung lag.
 */
async function thumb(id: string, src: FileSource, check?: FileCheck): Promise<HostFile | undefined> {
  const p = src.pasted(id), f = p ? undefined : src.assetPath(id), name = id.replace(/[^\w-]/g, '_'), dir = src.thumbDir;
  if (!p && !f) return undefined;
  try {
    if (f && ext(f) === 'svg') return onDisk(f, check);
    if (!f || !check) return await kept(dir, name, f ? fs.statSync(f).mtimeMs : 0, () => src.thumb(f ?? readPasted(p!)?.data ?? Buffer.alloc(0), 480));
    if (!(src.thumbs?.(ext(f)) ?? VISUAL.has(kindOf(f)))) return undefined;
    const open = await pin(f, (at) => ask(check, f, at)), mark = [open.at, open.size, open.changed].join('|');
    const make = async (copy: string): Promise<Buffer | undefined> => {
      let late: NodeJS.Timeout | undefined;
      const img = await Promise.race([src.thumb(copy, 480).catch(() => undefined), new Promise<undefined>((r) => { late = setTimeout(r, MAKE_MS, undefined); })]);
      clearTimeout(late);
      if (!img?.length) { if (barren.size > 5000) barren.clear(); barren.add(mark); }
      return img;
    };
    try {
      return await kept(dir, `fern-${name}-${createHash('sha256').update(open.at).digest('hex').slice(0, 16)}`, open.changed, () => inTurn(async () => (barren.has(mark) ? undefined : copied(dir, open, make))));
    } finally { await open.handle.close(); }
  } catch { return undefined; }
}

/** Freier Name in der Ablage, ohne vorhandene Dateien zu überschreiben. Auch eine Verknüpfung ins Leere belegt ihren Namen: Wer sie beschriebe, legte die Datei an ihrem Ziel an. */
function freeName(dir: string, name: string): string {
  const e = path.extname(name), base = path.basename(name, e);
  let target = path.join(dir, name);
  for (let n = 2; fs.lstatSync(target, { throwIfNoEntry: false }); n++) target = path.join(dir, `${base} (${n})${e}`);
  return target;
}
/** Kopiert eine Datei in die Ablage, ohne vorhandene zu überschreiben. */
export function copyInto(dir: string, source: string): string {
  const target = freeName(dir, path.basename(source));
  fs.copyFileSync(source, target);
  return target;
}
/** Erst vollständig bekommt eine Datei ihren Namen, halbe bleiben nie liegen. Der vorläufige ist jedes Mal ein anderer: Kommt dieselbe zweimal zugleich, stört die eine die andere nicht. */
async function settle(dir: string, body: NodeJS.ReadableStream, name: () => string, home = dir): Promise<string> {
  const part = path.join(dir, `.${randomUUID()}.teil`), fd = fs.openSync(part, 'wx');
  let at = part;
  try {
    // Eben war dir noch in Ordnung. Ist es seither eine Verknüpfung geworden, liegt die offene Datei draußen, und bis hierher ist sie leer
    try { at = system().real(part); if (!sameFile(at, fs.fstatSync(fd, { bigint: true })) || !inside(at, system().real(home))) throw new PeerError(msg('remote.errFolder')); } catch (e) { fs.closeSync(fd); throw e; }
    await pipeline(body, fs.createWriteStream(part, { fd }));
    const target = name();
    fs.renameSync(part, target);
    return target;
  } catch (e) { for (const f of new Set([part, at])) fs.rmSync(f, { force: true }); throw e; }
}
/** Nimmt eine Datei von einer anderen Werkbank an. */
export const receiveInto = (dir: string, name: string, body: NodeJS.ReadableStream): Promise<string> => settle(dir, body, () => freeName(dir, name));
/**
 * Eine Aufnahme kommt Datei für Datei, nach einem Abriss auch später oder doppelt. Der Vermerk hält fest, dass der Ordner so entstanden ist;
 * ein gleichnamiger eigener Ordner bleibt unberührt.
 */
export async function receiveMeeting(parent: string, meeting: string, name: string, body: NodeJS.ReadableStream): Promise<string> {
  let dir = path.join(parent, meeting);
  for (let n = 2; fs.existsSync(dir) && !fs.existsSync(path.join(dir, '.empfangen')); n++) dir = path.join(parent, `${meeting} (${n})`);
  const target = path.join(dir, ...name.split('/')), home = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  // Ein Unterordner, der eine Verknüpfung ist, führte die Datei aus der Aufnahme hinaus. Gefragt wird, bevor dort etwas angelegt ist
  let there = home;
  while (!fs.existsSync(there)) there = path.dirname(there);
  if (there !== dir && !inside(system().real(there), system().real(dir))) throw new PeerError(msg('remote.errFolder'));
  fs.mkdirSync(home, { recursive: true });
  const seal = path.join(dir, '.empfangen');
  if (!fs.existsSync(seal)) fs.writeFileSync(seal, '', { flag: 'wx' });
  return settle(home, body, () => target, dir);
}
