/** Das Protokoll wb://, über das die Oberfläche Dateien lädt, eigene wie die von Gegenstellen. */
import { Readable } from 'node:stream';
import { protocol } from 'electron';
import type { Kern } from '../kern/kern';
import type { HostFile } from '../remote/types';
import { peerOf } from '../shared/peer';

export function registerScheme(): void {
  protocol.registerSchemesAsPrivileged([{ scheme: 'wb', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }]);
}

export function serveFiles(kern: Kern): void {
  protocol.handle('wb', async (req) => {
    try {
      const u = new URL(req.url), [first, ...rest] = u.pathname.slice(1).split('/').map(decodeURIComponent), kind = u.hostname, range = req.headers.get('range') ?? undefined;
      if (kind !== 'asset' && kind !== 'thumb' && kind !== 'meeting') return gone();
      const id = kind === 'meeting' ? Buffer.from(first, 'base64url').toString('utf8') : first, rel = rest.join('/') || undefined;
      if (!peerOf(id)) { const f = await kern.file(kind, id, rel); return f ? answer(f, range) : gone(); }
      const f = await kern.hub.fileOf(kind, id, rel, range);
      return new Response(web(f.body), { status: f.status, headers: { 'content-type': f.type, 'content-length': String(f.length), 'accept-ranges': 'bytes', ...(f.range ? { 'content-range': f.range } : {}) } });
    } catch { return gone(); }
  });
}
const gone = (): Response => new Response(null, { status: 404 });
const web = (s: NodeJS.ReadableStream): ReadableStream => Readable.toWeb(s as Readable) as unknown as ReadableStream;

/** Mit Range-Unterstützung, damit Ton und Video springen können. */
function answer({ type, size, stream }: HostFile, range?: string): Response {
  const r = /bytes=(\d*)-(\d*)/.exec(range ?? ''), from = r?.[1] ? Number(r[1]) : 0, to = r?.[2] ? Math.min(Number(r[2]), size - 1) : size - 1;
  if (r && from >= size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  const headers: Record<string, string> = { 'content-type': type, 'content-length': String(size ? to - from + 1 : 0), 'accept-ranges': 'bytes', ...(r ? { 'content-range': `bytes ${from}-${to}/${size}` } : {}) };
  return new Response(size ? web(stream(from, to)) : null, { status: r ? 206 : 200, headers });
}
