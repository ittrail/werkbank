import assert from 'node:assert/strict';
import { test } from 'node:test';
import zlib from 'node:zlib';
import { LIMITS, ModelError, readModel, type ModelErrorKind } from '../src/shared/modell';

const enc = (s: string) => new TextEncoder().encode(s);
const TRI = [[0, 0, 0, 10, 0, 0, 0, 20, 0], [0, 0, 0, 0, 20, 0, 0, 0, 5]];
function binStl(tris = TRI, head = '', claim = tris.length) {
  const b = Buffer.alloc(84 + tris.length * 50);
  b.write(head); b.writeUInt32LE(claim, 80);
  tris.forEach((t, i) => t.forEach((x, k) => b.writeFloatLE(x, 84 + i * 50 + 12 + k * 4)));
  return new Uint8Array(b);
}
const asciiStl = (tris = TRI) => enc(`solid probe\n${tris.map((t) => ` facet normal 0 0 0\n  outer loop\n${[0, 3, 6].map((i) => `   vertex ${t[i]} ${t[i + 1]} ${t[i + 2].toExponential()}\n`).join('')}  endloop\n endfacet\n`).join('')}endsolid probe\n`);

/** Zip von Hand: genau die Felder, die gelesen werden. lie verfälscht die Größe im Verzeichnis */
function zip(files: Record<string, string | Buffer>, lie = 0) {
  const parts: Buffer[] = [], dir: Buffer[] = [];
  let at = 0;
  for (const [name, content] of Object.entries(files)) {
    const raw = Buffer.from(content), data = zlib.deflateRawSync(raw), n = Buffer.from(name);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50); l.writeUInt16LE(8, 8); l.writeUInt32LE(data.length, 18); l.writeUInt32LE(raw.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(lie || raw.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
    parts.push(l, n, data); dir.push(c, n); at += 30 + n.length + data.length;
  }
  const d = Buffer.concat(dir), e = Buffer.alloc(22);
  e.writeUInt32LE(0x06054b50); e.writeUInt16LE(dir.length / 2, 8); e.writeUInt16LE(dir.length / 2, 10); e.writeUInt32LE(d.length, 12); e.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...parts, d, e]));
}
const meshXml = (tris = TRI) => `<mesh><vertices>${tris.flatMap((t) => [0, 3, 6].map((i) => `<vertex x="${t[i]}" y="${t[i + 1]}" z="${t[i + 2]}" />`)).join('')}</vertices><triangles>${tris.map((_, i) => `<triangle v1="${i * 3}" v2="${i * 3 + 1}" v3="${i * 3 + 2}"/>`).join('')}</triangles></mesh>`;
const model = (resources: string, build: string, unit = 'millimeter') => `<?xml version="1.0"?><!-- Probe --><model unit="${unit}" xmlns="x" xmlns:p="y"><resources>${resources}</resources><build>${build}</build></model>`;
const mf = (xml: string, more: Record<string, string> = {}) => zip({ '[Content_Types].xml': '<Types/>', '3D/3dmodel.model': xml, ...more });
const one = (tris = TRI) => mf(model(`<object id="1">${meshXml(tris)}</object>`, '<item objectid="1"/>'));

function glb(json: object, bin = Buffer.alloc(0)) {
  const j = Buffer.from(JSON.stringify(json).padEnd(Math.ceil(JSON.stringify(json).length / 4) * 4));
  const head = Buffer.alloc(12), ch = (len: number, type: number) => { const b = Buffer.alloc(8); b.writeUInt32LE(len); b.writeUInt32LE(type, 4); return b; };
  head.writeUInt32LE(0x46546c67); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + j.length + 8 + bin.length, 8);
  return new Uint8Array(Buffer.concat([head, ch(j.length, 0x4e4f534a), j, ch(bin.length, 0x004e4942), bin]));
}
/** Ein Dreieck 10 × 20 mm in Metern, in der x/y-Ebene */
function glbOne(extra: object = {}, patch: (j: any) => void = () => {}) {
  const bin = Buffer.alloc(36 + 8);
  [0, 0, 0, 0.01, 0, 0, 0, 0.02, 0].forEach((x, i) => bin.writeFloatLE(x, i * 4));
  [0, 1, 2].forEach((x, i) => bin.writeUInt16LE(x, 36 + i * 2));
  const j = { asset: { version: '2.0' }, buffers: [{ byteLength: 44 }], bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: 36 }, { buffer: 0, byteOffset: 36, byteLength: 6 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3' }, { bufferView: 1, componentType: 5123, count: 3, type: 'SCALAR' }],
    materials: [{ pbrMetallicRoughness: { baseColorFactor: [1, 0, 0, 1] } }], meshes: [{ primitives: [{ attributes: { POSITION: 0 }, indices: 1, material: 0 }] }], nodes: [{ mesh: 0 }], scenes: [{ nodes: [0] }], scene: 0, ...extra };
  patch(j);
  return glb(j, bin);
}

const near = (a: number[], b: number[]) => assert.ok(a.length === b.length && a.every((x, i) => Math.abs(x - b[i]) < 1e-3), `${a} statt ${b}`);
const bad = (bytes: Uint8Array, name: string, kind: ModelErrorKind, limits = LIMITS) => assert.rejects(readModel(bytes, name, limits), (e: ModelError) => (assert.equal(e.kind, kind, `${name}: ${e.message}`), true));

test('STL binär und Text ergeben dasselbe, auch binär mit Kopf „solid“', async () => {
  const a = await readModel(binStl(), 'a.stl'), b = await readModel(asciiStl(), 'b.STL'), c = await readModel(binStl(TRI, 'solid exportiert'), 'c.stl');
  near(a.size, [10, 20, 5]);
  assert.deepEqual([...b.positions], [...a.positions]);
  assert.deepEqual([...c.positions], [...a.positions]);
  assert.equal(a.colors, undefined);
});

test('STL kaputt: abgeschnitten, falscher Zähler, leer, keine Zahl', async () => {
  await bad(binStl().subarray(0, 140), 'a.stl', 'truncated');
  await bad(binStl(TRI, '', 4_000_000_000), 'a.stl', 'truncated');
  await bad(asciiStl().subarray(0, 120), 'a.stl', 'truncated');
  await bad(binStl([]), 'a.stl', 'empty');
  await bad(new Uint8Array(0), 'a.stl', 'empty');
  await bad(binStl([[NaN, 0, 0, 1, 0, 0, 0, 1, 0]]), 'a.stl', 'broken');
  await bad(binStl(), 'a.stl', 'too-big', { ...LIMITS, triangles: 1 });
  await bad(binStl(), 'a.step', 'format');
});

test('OBJ: Vielecke, Schrägstriche und negative Verweise', async () => {
  const m = await readModel(enc('# Probe\nmtllib x.mtl\nv 0 0 0\nv 10 0 0\r\nv 10 20 0\nv 0 20 0\nvt 0 0\nf 1/1 2//1 3 4\nf -4 -3 -2\n'), 'a.obj');
  assert.equal(m.positions.length, 3 * 9);
  near(m.size, [10, 20, 0]);
  await bad(enc('v 0 0 0\nf 1 2 3\n'), 'a.obj', 'broken');
  await bad(enc('v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2\n'), 'a.obj', 'broken');
  await bad(enc('nur Text'), 'a.obj', 'empty');
});

test('3MF: mehrere Objekte, components mit Transformation, Einheit, Farben aus basematerials', async () => {
  const res = `<basematerials id="5"><base name="rot" displaycolor="#FF0000"/><base name="blau" displaycolor="#0000FFFF"/></basematerials>
    <object id="1" pid="5" pindex="1">${meshXml([TRI[0]])}</object><object id="2"><components><component objectid="1" transform="1 0 0 0 1 0 0 0 1 100 0 0"/></components></object>`;
  const m = await readModel(mf(model(res, '<item objectid="1"/><item objectid="2" transform="1 0 0 0 1 0 0 0 1 0 0 7"/>', 'centimeter')), 'a.3mf');
  assert.equal(m.positions.length, 18);
  near(m.size, [1100, 200, 70]);
  assert.deepEqual([...m.colors!.slice(0, 4)], [0, 0, 255, 255]);
});

test('3MF: Objekt aus einer eigenen Datei (p:path) und Pfad aus _rels', async () => {
  const main = model(`<object id="1"><components><component p:path="/3D/Objects/teil.model" objectid="3"/></components></object>`, '<item objectid="1"/>');
  const b = zip({ '_rels/.rels': '<Relationships><Relationship Target="/3D/haupt.model" Id="r" Type="http://x/2013/01/3dmodel"/></Relationships>', '3D/haupt.model': main, '3D/Objects/teil.model': model(`<object id="3">${meshXml()}</object>`, '') });
  near((await readModel(b, 'a.3mf')).size, [10, 20, 5]);
});

test('3MF kaputt: abgeschnitten, Bombe, gelogene Größe, Schleife, Vervielfachung, falsche Verweise', async () => {
  const ok = one();
  await bad(ok.subarray(0, ok.length - 40), 'a.3mf', 'truncated');
  await bad(enc('kein Zip'), 'a.3mf', 'format');
  // Klein gepackt, groß entpackt
  await bad(mf(`<model><!--${' '.repeat(3_000_000)}--></model>`), 'a.3mf', 'too-big', { ...LIMITS, unpacked: 1_000_000 });
  // Das Verzeichnis nennt 100 Bytes, herauskommt viel mehr: abbrechen, nicht alles entpacken
  await bad(zip({ '3D/3dmodel.model': `<model><!--${' '.repeat(3_000_000)}--></model>` }, 100), 'a.3mf', 'broken');
  const loop = '<object id="1"><components><component objectid="2"/></components></object><object id="2"><components><component objectid="1"/></components></object>';
  await bad(mf(model(loop, '<item objectid="1"/>')), 'a.3mf', 'broken');
  // Zwölf Stufen zu je zehn Teilen wären 10^12 Besuche
  const fan = Array.from({ length: 12 }, (_, i) => `<object id="${i + 1}"><components>${`<component objectid="${i + 2}"/>`.repeat(10)}</components></object>`).join('') + '<object id="13"/>';
  await bad(mf(model(fan, '<item objectid="1"/>')), 'a.3mf', 'too-big');
  await bad(mf(model(`<object id="1">${meshXml().replace('v3="2"', 'v3="999"')}</object>`, '<item objectid="1"/>')), 'a.3mf', 'broken');
  await bad(mf(model('', '<item objectid="9"/>')), 'a.3mf', 'broken');
  await bad(mf(model('', '')), 'a.3mf', 'empty');
  // Viele offene Anfänge dürfen nicht hängen
  const t = Date.now();
  await bad(mf(model('<a x="'.repeat(200_000), '')), 'a.3mf', 'empty');
  assert.ok(Date.now() - t < 5000);
});

test('GLB: Knoten mit Transformationen, Meter nach Millimeter, Y oben nach Z oben, Grundfarbe', async () => {
  const m = await readModel(glbOne({ nodes: [{ translation: [0, 0, 0], children: [1] }, { mesh: 0, scale: [2, 1, 1] }] }), 'a.glb');
  near(m.size, [20, 0, 20]);
  assert.deepEqual([...m.colors!.slice(0, 4)], [255, 0, 0, 255]);
});

test('GLB kaputt: Draco, abgeschnitten, Schleife, Accessor hinter dem Ende', async () => {
  await bad(glbOne({ extensionsRequired: ['KHR_draco_mesh_compression'] }), 'a.glb', 'unsupported');
  await bad(glbOne({ buffers: [{ byteLength: 44, uri: 'daten.bin' }] }), 'a.glb', 'unsupported');
  await bad(glbOne().subarray(0, 60), 'a.glb', 'truncated');
  await bad(glbOne({ nodes: [{ children: [0] }] }), 'a.glb', 'broken');
  await bad(glbOne({}, (j) => { j.accessors[0].count = 1000; }), 'a.glb', 'truncated');
  await bad(glbOne({}, (j) => { j.accessors[1].count = 1e12; }), 'a.glb', 'too-big');
  await bad(enc('nichts davon ist glTF, nur Text'), 'a.glb', 'format');
});
