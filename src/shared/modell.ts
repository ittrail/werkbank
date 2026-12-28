/**
 * Liest STL, 3MF, GLB und OBJ in Dreiecke mit Farben und Maßen. Jede Datei ist fremd: Jede Länge und jeder Verweis wird geprüft,
 * Entpacktes und Dreiecke haben Obergrenzen, und jede Schleife kommt in der Datei voran oder ist gezählt.
 * Ergebnis in Millimetern, Z nach oben.
 */

export interface Model {
  /** Neun Zahlen je Dreieck, ohne gemeinsame Ecken */
  positions: Float32Array;
  /** RGBA je Ecke; Alpha 0 = keine eigene Farbe. Fehlt, wenn die Datei gar keine hat */
  colors?: Uint8Array;
  min: [number, number, number];
  size: [number, number, number];
}
export type ModelErrorKind = 'format' | 'truncated' | 'broken' | 'unsupported' | 'too-big' | 'empty';
export class ModelError extends Error {
  constructor(public kind: ModelErrorKind, message: string = kind) { super(message); }
}
export interface Limits { triangles: number; unpacked: number }
export const LIMITS: Limits = { triangles: 4_000_000, unpacked: 400 * 1024 * 1024 };
/** Größte Datei, die Werkbank selbst öffnet */
export const MAX_FILE = 150 * 1024 * 1024;
export const canShow = (name: string): boolean => /\.(stl|3mf|glb|obj)$/i.test(name);

const fail = (kind: ModelErrorKind, message?: string): never => { throw new ModelError(kind, message); };
type Rgba = readonly [number, number, number, number];
const PLAIN: Rgba = [0, 0, 0, 0];

/** Sammelt Dreiecke in wachsenden Feldern; Farben werden erst angelegt, wenn eine vorkommt */
class Mesh {
  private p = new Float32Array(9 * 1024);
  private c: Uint8Array | undefined;
  private n = 0;
  constructor(private max: number) {}
  add(t: ArrayLike<number>, color: Rgba = PLAIN): void {
    if (this.n >= this.max) fail('too-big');
    const at = this.n * 9;
    if (at + 9 > this.p.length) { const p = new Float32Array(this.p.length * 2); p.set(this.p); this.p = p; }
    for (let i = 0; i < 9; i++) { const v = Math.fround(t[i]); if (!Number.isFinite(v)) fail('broken', 'vertex'); this.p[at + i] = v; }
    if (color[3] && !this.c) this.c = new Uint8Array(this.p.length / 9 * 12);
    if (this.c) {
      if (this.n * 12 + 12 > this.c.length) { const c = new Uint8Array(Math.max(this.c.length * 2, this.n * 12 + 12)); c.set(this.c); this.c = c; }
      for (let i = 0; i < 3; i++) this.c.set(color, this.n * 12 + i * 4);
    }
    this.n++;
  }
  done(): Model {
    if (!this.n) fail('empty');
    const positions = this.p.slice(0, this.n * 9), min: Model['min'] = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < positions.length; i++) { const a = i % 3, v = positions[i]; if (v < min[a]) min[a] = v; if (v > max[a]) max[a] = v; }
    let colors: Uint8Array | undefined;
    if (this.c) { colors = new Uint8Array(this.n * 12); colors.set(this.c.subarray(0, colors.length)); }
    return { positions, colors, min, size: [max[0] - min[0], max[1] - min[1], max[2] - min[2]] };
  }
}

export async function readModel(bytes: Uint8Array, name: string, limits: Limits = LIMITS): Promise<Model> {
  const ext = /\.(\w+)$/.exec(name)?.[1].toLowerCase(), mesh = new Mesh(limits.triangles);
  try {
    if (!bytes.length) fail('empty');
    if (ext === 'stl') stl(bytes, mesh);
    else if (ext === '3mf') await threeMf(bytes, mesh, limits);
    else if (ext === 'glb') glb(bytes, mesh, limits);
    else if (ext === 'obj') obj(bytes, mesh, limits);
    else fail('format');
    return mesh.done();
  } catch (e) {
    if (e instanceof ModelError) throw e;
    // Was hier noch wirft, sind Zugriffe neben die Daten oder zu große Felder
    throw new ModelError(e instanceof RangeError && /alloc|length/i.test(e.message) ? 'too-big' : 'broken', String(e));
  }
}

const text = (b: Uint8Array): string => new TextDecoder().decode(b);
const view = (b: Uint8Array): DataView => new DataView(b.buffer, b.byteOffset, b.byteLength);

/* -------------------------------------------------------------- STL */

function stl(b: Uint8Array, mesh: Mesh): void {
  const n = b.length >= 84 ? view(b).getUint32(80, true) : 0, binary = () => {
    const d = view(b), t = new Float32Array(9);
    for (let i = 0; i < n; i++) { for (let k = 0; k < 9; k++) t[k] = d.getFloat32(84 + i * 50 + 12 + k * 4, true); mesh.add(t); }
  };
  // Auch binäre Dateien beginnen manchmal mit „solid“: Passt die Länge genau zum Zähler, ist es binär
  if (n && b.length === 84 + n * 50) return binary();
  const head = text(b.subarray(0, 512)).trimStart();
  if (head.startsWith('solid') && !b.subarray(0, 512).includes(0)) return asciiStl(text(b), mesh);
  if (b.length < 84) fail('truncated');
  if (b.length < 84 + n * 50) fail('truncated');
  if (!n) fail('empty');
  binary();
}
function asciiStl(s: string, mesh: Mesh): void {
  const re = /\bvertex\s+(\S+)\s+(\S+)\s+(\S+)/g, t: number[] = [];
  for (let m = re.exec(s); m; m = re.exec(s)) {
    t.push(+m[1], +m[2], +m[3]);
    if (t.length === 9) { mesh.add(t); t.length = 0; }
  }
  if (t.length || !/endsolid[^\n]*\s*$/.test(s.slice(-300))) fail('truncated');
}

/* -------------------------------------------------------------- OBJ */

function obj(b: Uint8Array, mesh: Mesh, limits: Limits): void {
  const s = text(b), v: number[] = [], t = new Float64Array(9);
  for (let from = 0, to = 0; from < s.length; from = to + 1) {
    to = s.indexOf('\n', from); if (to < 0) to = s.length;
    const c = s.charCodeAt(from), d = s.charCodeAt(from + 1);
    if ((c !== 118 && c !== 102) || (d !== 32 && d !== 9)) continue; // nur „v “ und „f “
    const w = s.slice(from + 2, to).trim().split(/\s+/);
    if (c === 118) { if (w.length < 3) fail('broken', 'v'); if (v.length >= limits.triangles * 9) fail('too-big'); v.push(+w[0], +w[1], +w[2]); continue; }
    if (w.length < 3) fail('broken', 'f');
    const at = w.map((x) => { const i = parseInt(x, 10), k = i < 0 ? v.length / 3 + i : i - 1; if (!(k >= 0 && k < v.length / 3)) fail('broken', 'index'); return k * 3; });
    for (let i = 2; i < at.length; i++) { [at[0], at[i - 1], at[i]].forEach((p, j) => t.set([v[p], v[p + 1], v[p + 2]], j * 3)); mesh.add(t); }
  }
}

/* -------------------------------------------------------------- GLB */

/** Erweiterungen, die an der Form nichts ändern oder die hier gelesen werden */
const GLTF_OK = /^(KHR_materials_|KHR_texture_|EXT_texture_|KHR_lights_|KHR_mesh_quantization$)/;
const PART: Record<number, [number, (d: DataView, at: number) => number, number]> = {
  5120: [1, (d, a) => d.getInt8(a), 127], 5121: [1, (d, a) => d.getUint8(a), 255], 5122: [2, (d, a) => d.getInt16(a, true), 32767],
  5123: [2, (d, a) => d.getUint16(a, true), 65535], 5125: [4, (d, a) => d.getUint32(a, true), 4294967295], 5126: [4, (d, a) => d.getFloat32(a, true), 1],
};
type Mat = number[];
const IDENT: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
/** Spaltenweise wie in glTF */
const mul = (a: Mat, b: Mat): Mat => Array.from({ length: 16 }, (_, i) => { const c = (i / 4) | 0, r = i % 4; return a[r] * b[c * 4] + a[4 + r] * b[c * 4 + 1] + a[8 + r] * b[c * 4 + 2] + a[12 + r] * b[c * 4 + 3]; });
function local(n: any): Mat {
  if (n.matrix) return n.matrix.length === 16 ? n.matrix.map(Number) : fail('broken', 'matrix');
  const [x, y, z, w] = n.rotation ?? [0, 0, 0, 1], [sx, sy, sz] = n.scale ?? [1, 1, 1], [tx, ty, tz] = n.translation ?? [0, 0, 0];
  return [(1 - 2 * (y * y + z * z)) * sx, 2 * (x * y + z * w) * sx, 2 * (x * z - y * w) * sx, 0, 2 * (x * y - z * w) * sy, (1 - 2 * (x * x + z * z)) * sy, 2 * (y * z + x * w) * sy, 0, 2 * (x * z + y * w) * sz, 2 * (y * z - x * w) * sz, (1 - 2 * (x * x + y * y)) * sz, 0, tx, ty, tz, 1];
}
/** glTF gibt Farben linear an */
const srgb = (x: number): number => Math.round(255 * Math.min(1, Math.max(0, x <= 0.0031308 ? x * 12.92 : 1.055 * x ** (1 / 2.4) - 0.055)));

function glb(b: Uint8Array, mesh: Mesh, limits: Limits): void {
  const d = view(b);
  if (b.length < 20 || d.getUint32(0, true) !== 0x46546c67) fail('format');
  if (d.getUint32(4, true) !== 2) fail('unsupported', 'version');
  if (d.getUint32(8, true) > b.length) fail('truncated');
  let json: any, bin = b.subarray(0, 0);
  for (let at = 12; at + 8 <= b.length;) {
    const len = d.getUint32(at, true), type = d.getUint32(at + 4, true), end = at + 8 + len;
    if (end > b.length) fail('truncated');
    if (type === 0x4e4f534a && !json) { try { json = JSON.parse(text(b.subarray(at + 8, end))); } catch { fail('broken', 'json'); } }
    else if (type === 0x004e4942 && !bin.length) bin = b.subarray(at + 8, end);
    at = end;
  }
  if (!json) fail('broken', 'json');
  const needs = (json.extensionsRequired ?? []).find((x: string) => !GLTF_OK.test(x));
  if (needs) fail('unsupported', needs);
  const bd = view(bin);
  /** Liefert die Werte eines Accessors als Funktion; die Grenzen sind vorher geprüft */
  const accessor = (i: number, width: number) => {
    const a = json.accessors?.[i] ?? fail('broken', 'accessor'), part = PART[a.componentType] ?? fail('broken', 'componentType');
    if (a.sparse) fail('unsupported', 'sparse');
    const bv = json.bufferViews?.[a.bufferView] ?? fail('unsupported', 'bufferView');
    if (bv.buffer !== 0 || json.buffers?.[0]?.uri !== undefined) fail('unsupported', 'extern');
    const stride = bv.byteStride || part[0] * width, start = (bv.byteOffset ?? 0) + (a.byteOffset ?? 0), count = a.count;
    if (!(Number.isInteger(count) && count >= 0 && Number.isInteger(start) && start >= 0 && Number.isInteger(stride) && stride > 0)) fail('broken', 'accessor');
    if (count > limits.triangles * 9) fail('too-big');
    if (count && start + (count - 1) * stride + part[0] * width > bin.length) fail('truncated');
    const scale = a.normalized ? 1 / part[2] : 1;
    return { count: count as number, get: (n: number, k: number) => part[1](bd, start + n * stride + k * part[0]) * scale };
  };
  let visits = 0;
  const t = new Float64Array(9), open = new Set<number>();
  const node = (i: number, parent: Mat, depth: number): void => {
    const n = json.nodes?.[i] ?? fail('broken', 'node');
    if (open.has(i) || depth > 64) fail('broken', 'cycle');
    if (++visits > 100_000) fail('too-big');
    open.add(i);
    const m = mul(parent, local(n));
    if (n.mesh !== undefined) for (const p of json.meshes?.[n.mesh]?.primitives ?? fail('broken', 'mesh')) {
      if (p.extensions?.KHR_draco_mesh_compression) fail('unsupported', 'draco');
      const mode = p.mode ?? 4;
      if (mode < 4) continue; // Punkte und Linien
      if (mode > 6 || p.attributes?.POSITION === undefined) fail('broken', 'primitive');
      const pos = accessor(p.attributes.POSITION, 3), idx = p.indices === undefined ? undefined : accessor(p.indices, 1), count = idx?.count ?? pos.count;
      const mat = json.materials?.[p.material]?.pbrMetallicRoughness, f = mat?.baseColorFactor;
      // Weiß unter einer Textur heißt nur „die Textur unverändert“, nicht „weiß“
      const color: Rgba = f && !(mat.baseColorTexture && f.every((x: number) => x === 1)) ? [srgb(f[0]), srgb(f[1]), srgb(f[2]), 255] : PLAIN;
      for (let k = 2; k < count; k += mode === 4 ? 3 : 1) {
        const tri = mode === 4 ? [k - 2, k - 1, k] : mode === 5 ? [k - 2, k - 1 + (k % 2), k - (k % 2)] : [0, k - 1, k];
        for (let c = 0; c < 3; c++) {
          const v = idx ? idx.get(tri[c], 0) : tri[c];
          if (!(v >= 0 && v < pos.count)) fail('broken', 'index');
          const x = pos.get(v, 0), y = pos.get(v, 1), z = pos.get(v, 2);
          const wx = m[0] * x + m[4] * y + m[8] * z + m[12], wy = m[1] * x + m[5] * y + m[9] * z + m[13], wz = m[2] * x + m[6] * y + m[10] * z + m[14];
          // glTF: Meter, Y nach oben
          t.set([wx * 1000, -wz * 1000, wy * 1000], c * 3);
        }
        mesh.add(t, color);
      }
    }
    for (const c of n.children ?? []) node(c, m, depth + 1);
    open.delete(i);
  };
  const scene = json.scenes?.[json.scene ?? 0], children = new Set((json.nodes ?? []).flatMap((n: any) => n.children ?? []));
  for (const i of scene?.nodes ?? (json.nodes ?? []).map((_: unknown, i: number) => i).filter((i: number) => !children.has(i))) node(i, IDENT, 0);
}

/* -------------------------------------------------------------- Zip */

interface Entry { method: number; packed: number; size: number; at: number }
function zipEntries(b: Uint8Array): Map<string, Entry> {
  const d = view(b);
  let end = -1;
  for (let i = b.length - 22; i >= 0 && i >= b.length - 22 - 65535; i--) if (d.getUint32(i, true) === 0x06054b50) { end = i; break; }
  if (end < 0) fail(b.length > 4 && d.getUint32(0, true) === 0x04034b50 ? 'truncated' : 'format');
  let count = d.getUint16(end + 10, true), at = d.getUint32(end + 16, true);
  if ((count === 0xffff || at === 0xffffffff) && end >= 20 && d.getUint32(end - 20, true) === 0x07064b50) {
    const z = Number(d.getBigUint64(end - 12, true));
    if (z + 56 > b.length || d.getUint32(z, true) !== 0x06064b50) fail('broken', 'zip64');
    count = Number(d.getBigUint64(z + 32, true)); at = Number(d.getBigUint64(z + 48, true));
  }
  if (count > 10_000) fail('too-big');
  const out = new Map<string, Entry>();
  for (let i = 0; i < count; i++) {
    if (at + 46 > b.length || d.getUint32(at, true) !== 0x02014b50) fail('broken', 'zip');
    const nameLen = d.getUint16(at + 28, true), extra = d.getUint16(at + 30, true), comment = d.getUint16(at + 32, true);
    const e: Entry = { method: d.getUint16(at + 10, true), packed: d.getUint32(at + 20, true), size: d.getUint32(at + 24, true), at: d.getUint32(at + 42, true) };
    // Zip64: Was im Eintrag 0xFFFFFFFF ist, steht der Reihe nach im Zusatzfeld 1
    for (let x = at + 46 + nameLen, stop = x + extra; x + 4 <= stop && x + 4 <= b.length; x += 4 + d.getUint16(x + 2, true)) {
      if (d.getUint16(x, true) !== 1) continue;
      let v = x + 4;
      const next = () => { const n = Number(d.getBigUint64(v, true)); v += 8; return n; };
      if (e.size === 0xffffffff) e.size = next();
      if (e.packed === 0xffffffff) e.packed = next();
      if (e.at === 0xffffffff) e.at = next();
    }
    out.set(text(b.subarray(at + 46, at + 46 + nameLen)).toLowerCase(), e);
    at += 46 + nameLen + extra + comment;
  }
  return out;
}
/** Entpackt einen Eintrag. Der Zähler im Verzeichnis kann lügen, deshalb zählt, was wirklich herauskommt */
async function unzip(b: Uint8Array, e: Entry, budget: { left: number }): Promise<Uint8Array> {
  const d = view(b);
  if (e.at + 30 > b.length || d.getUint32(e.at, true) !== 0x04034b50) fail('broken', 'zip');
  const from = e.at + 30 + d.getUint16(e.at + 26, true) + d.getUint16(e.at + 28, true);
  if (from + e.packed > b.length) fail('truncated');
  if (e.size > budget.left) fail('too-big');
  const data = b.subarray(from, from + e.packed);
  if (e.method === 0) { if (data.length > budget.left) fail('too-big'); budget.left -= data.length; return data; }
  if (e.method !== 8) fail('unsupported', 'zip');
  const out = new Uint8Array(e.size), reader = new Blob([data as Uint8Array<ArrayBuffer>]).stream().pipeThrough(new DecompressionStream('deflate-raw')).getReader();
  let n = 0;
  try {
    for (let r = await reader.read(); !r.done; r = await reader.read()) {
      if (n + r.value.length > out.length) { void reader.cancel().catch(() => {}); fail('broken', 'zip size'); }
      out.set(r.value, n); n += r.value.length;
    }
  } catch (x) { if (x instanceof ModelError) throw x; fail('broken', 'deflate'); }
  if (n !== out.length) fail('truncated');
  budget.left -= n;
  return out;
}

/* -------------------------------------------------------------- 3MF */

/** Geht die Elemente eines XML durch, ohne Vorsatz im Namen. Werte dürfen kein „<“ enthalten, damit jeder Fehlversuch kurz bleibt */
function xml(s: string, on: (name: string, attrs: string, close: boolean, empty: boolean) => void): void {
  const tag = /<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/y;
  for (let at = s.indexOf('<'); at >= 0; at = s.indexOf('<', at)) {
    if (s.startsWith('<!--', at)) { const e = s.indexOf('-->', at + 4); if (e < 0) return; at = e + 3; continue; }
    tag.lastIndex = at;
    const m = tag.exec(s);
    if (!m) { at++; continue; }
    at = tag.lastIndex;
    on(m[2].slice(m[2].indexOf(':') + 1), m[3], !!m[1], !!m[4]);
  }
}
function attrs(s: string): Record<string, string> {
  const out: Record<string, string> = {}, re = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  for (let m = re.exec(s); m; m = re.exec(s)) out[m[1].slice(m[1].indexOf(':') + 1)] = m[2] ?? m[3];
  return out;
}
const UNIT: Record<string, number> = { micron: 0.001, millimeter: 1, centimeter: 10, inch: 25.4, foot: 304.8, meter: 1000 };
const hex = (s = ''): Rgba => { const m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s.trim()), n = m ? parseInt(m[1], 16) : 0; return m ? [n >> 16, (n >> 8) & 255, n & 255, 255] : PLAIN; };

interface Part { v: number[]; /** v1 v2 v3 und die Farbe je Dreieck */ t: number[]; c: Rgba[]; parts: { path: string; id: string; m: Mat }[] }
interface Doc { scale: number; objects: Map<string, Part>; items: { path: string; id: string; m: Mat }[] }

/** 3MF rechnet mit Zeilenvektoren: m00 m01 m02 m10 … m32. Als Spaltenmatrix sind das genau die Spalten */
function transform(s?: string): Mat {
  if (!s) return IDENT;
  const a = s.trim().split(/\s+/).map(Number);
  if (a.length !== 12 || !a.every(Number.isFinite)) fail('broken', 'transform');
  return [a[0], a[1], a[2], 0, a[3], a[4], a[5], 0, a[6], a[7], a[8], 0, a[9], a[10], a[11], 1];
}
function parseDoc(s: string, path: string, limits: Limits): Doc {
  const doc: Doc = { scale: 1, objects: new Map(), items: [] }, groups = new Map<string, Rgba[]>();
  let part: Part | undefined, group: Rgba[] | undefined, pid = '', pindex = '', seen = false;
  const color = (g: string, i: string): Rgba => groups.get(g)?.[Number(i || 0)] ?? PLAIN;
  xml(s, (name, raw, close) => {
    if (close) { if (name === 'object') part = undefined; if (name === 'basematerials' || name === 'colorgroup') group = undefined; return; }
    if (name === 'vertex' && part) {
      const a = attrs(raw);
      if (part.v.length >= limits.triangles * 9) fail('too-big');
      part.v.push(Number(a.x ?? NaN), Number(a.y ?? NaN), Number(a.z ?? NaN));
    } else if (name === 'triangle' && part) {
      const a = attrs(raw);
      if (part.c.length >= limits.triangles) fail('too-big');
      for (const k of [a.v1, a.v2, a.v3]) { const i = k === undefined ? -1 : Number(k); if (!(Number.isInteger(i) && i >= 0 && i < part.v.length / 3)) fail('broken', 'index'); part.t.push(i); }
      part.c.push(color(a.pid ?? pid, a.p1 ?? pindex));
    } else if (name === 'model') { seen = true; const u = attrs(raw).unit ?? 'millimeter'; doc.scale = UNIT[u] ?? fail('broken', 'unit'); }
    else if (name === 'basematerials' || name === 'colorgroup') groups.set(attrs(raw).id, group = []);
    else if (name === 'base') group?.push(hex(attrs(raw).displaycolor));
    else if (name === 'color') group?.push(hex(attrs(raw).color));
    else if (name === 'object') {
      const a = attrs(raw);
      pid = a.pid ?? ''; pindex = a.pindex ?? '';
      doc.objects.set(a.id, part = { v: [], t: [], c: [], parts: [] });
    } else if (name === 'component' || name === 'item') {
      const a = attrs(raw), ref = { path: a.path ? a.path.replace(/^\//, '').toLowerCase() : path, id: a.objectid, m: transform(a.transform) };
      if (name === 'item') doc.items.push(ref); else part?.parts.push(ref);
    }
  });
  if (!seen) fail('format');
  return doc;
}

async function threeMf(b: Uint8Array, mesh: Mesh, limits: Limits): Promise<void> {
  const zip = zipEntries(b), budget = { left: limits.unpacked }, docs = new Map<string, Doc>();
  const load = async (path: string): Promise<Doc> => {
    let doc = docs.get(path);
    if (!doc) docs.set(path, doc = parseDoc(text(await unzip(b, zip.get(path) ?? fail('broken', 'part'), budget)), path, limits));
    return doc;
  };
  let main = '3d/3dmodel.model';
  const rels = zip.get('_rels/.rels');
  if (rels) xml(text(await unzip(b, rels, budget)), (name, raw) => { const a = name === 'Relationship' ? attrs(raw) : undefined; if (a?.Type?.endsWith('/3dmodel') && a.Target) main = a.Target.replace(/^\//, '').toLowerCase(); });
  if (!zip.has(main)) fail('format');
  const root = await load(main), open = new Set<string>(), t = new Float64Array(9);
  let visits = 0;
  const place = async (path: string, id: string, m: Mat, depth: number): Promise<void> => {
    const doc = await load(path), part = doc.objects.get(id) ?? fail('broken', 'object'), key = `${path}#${id}`;
    if (open.has(key) || depth > 32) fail('broken', 'cycle');
    // Zählt jeden Besuch: Verschachtelte Teile vervielfachen sich sonst ohne Ende, auch ohne ein einziges Dreieck
    if (++visits > 100_000) fail('too-big');
    open.add(key);
    for (let i = 0; i < part.c.length; i++) {
      for (let c = 0; c < 3; c++) {
        const v = part.t[i * 3 + c] * 3, x = part.v[v], y = part.v[v + 1], z = part.v[v + 2];
        for (let k = 0; k < 3; k++) t[c * 3 + k] = (m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k]) * root.scale;
      }
      mesh.add(t, part.c[i]);
    }
    for (const p of part.parts) await place(p.path, p.id, mul(m, p.m), depth + 1);
    open.delete(key);
  };
  const items = root.items.length ? root.items : [...root.objects.keys()].map((id) => ({ path: main, id, m: IDENT }));
  for (const i of items) await place(i.path, i.id, i.m, 0);
}
