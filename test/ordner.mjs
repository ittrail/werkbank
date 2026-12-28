// Der Ordner eines Projekts in der gepackten App, unter macOS und Linux: Baum, Text, ein 3D-Modell mit Maßen, eine Datei, die sich ändert.
import fs from 'node:fs';
import path from 'node:path';

/** Ein Quader aus zwölf Dreiecken als STL, 40 × 20 × 10 mm */
function box([x, y, z]) {
  const p = (n) => [n & 1 ? x : 0, n & 2 ? y : 0, n & 4 ? z : 0].join(' ');
  return `solid quader\n${[[0, 2, 1], [1, 2, 3], [4, 5, 6], [5, 7, 6], [0, 1, 4], [1, 5, 4], [2, 6, 3], [3, 6, 7], [0, 4, 2], [2, 4, 6], [1, 3, 5], [3, 7, 5]].map((f) => `facet normal 0 0 0\nouter loop\n${f.map((n) => `vertex ${p(n)}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid quader\n`;
}
export async function ordner({ page, state, wait, ok, shot }, root) {
  const id = await state((x, r) => x.projects.find((p) => p.root === r)?.id, root), note = path.join(root, 'notizen', 'Übergabe.md'), row = (name) => page.locator('.file-row', { hasText: name }).first();
  fs.mkdirSync(path.dirname(note), { recursive: true }); fs.writeFileSync(note, '# Übergabe\n\nStütze 9 ist geprüft.\n'); fs.writeFileSync(path.join(root, 'Halterung.stl'), box([40, 20, 10]));
  await page.evaluate((id) => window.__werkbank.openProject(id, 'files'), id);
  ok('Der Ordner des Projekts steht als Baum da', await wait(() => ['notizen', 'Halterung.stl', 'package.json'].every((n) => [...document.querySelectorAll('.file-row')].some((e) => e.textContent.includes(n))), null, 10_000));
  await row('notizen').click(); ok('Ein Ordner klappt auf', await wait(() => [...document.querySelectorAll('.file-row')].some((e) => e.textContent.includes('Übergabe.md')), null, 8000));
  await row('Übergabe.md').click(); ok('Daneben steht der Text', await wait(() => /Stütze 9 ist geprüft/.test(document.querySelector('.files-view')?.textContent ?? ''), null, 8000));
  fs.writeFileSync(note, '# Übergabe\n\nStütze 9 und Stütze 11 sind geprüft.\n'); ok('Ändert sich die Datei, zieht die Ansicht nach', await wait(() => /Stütze 11 sind/.test(document.querySelector('.files-view')?.textContent ?? ''), null, 10_000));
  await row('Halterung.stl').click(); ok('Das 3D-Modell zeigt seine Maße', await wait(() => /40\D+20\D+10 mm/.test(document.querySelector('.files-view .model')?.textContent ?? ''), null, 15_000), await page.locator('.files-view').textContent({ timeout: 1000 }).then((x) => x.slice(0, 160), () => ''));
  await page.waitForTimeout(600);
  // Ohne Grafikkarte, etwa in WSL, gibt es kein WebGL. Dann steht das da, statt einer leeren Fläche
  if (!await page.evaluate(() => !!document.createElement('canvas').getContext('webgl2'))) { ok('… und sagt, dass es hier kein WebGL gibt', /WebGL 2/.test(await page.locator('.files-view .model').textContent())); await shot('8-modell'); return; }
  // Gezeichnet oder nur leer? Am Bild, denn die Zeichenfläche gibt ihren Inhalt danach nicht mehr her
  const c = page.locator('.files-view .model canvas'), png = await c.screenshot({ timeout: 4000 }).catch(() => undefined);
  const tones = png && await page.evaluate(async (b) => { const i = await createImageBitmap(new Blob([Uint8Array.from(atob(b), (x) => x.charCodeAt(0))], { type: 'image/png' })), k = new OffscreenCanvas(i.width, i.height).getContext('2d'); k.drawImage(i, 0, 0); const d = k.getImageData(0, 0, i.width, i.height).data, n = new Map(); for (let q = 0; q < d.length; q += 4) { const x = (d[q] >> 3) + ',' + (d[q + 1] >> 3) + ',' + (d[q + 2] >> 3); n.set(x, (n.get(x) ?? 0) + 1); } return [...n.values()].filter((v) => v > d.length / 4 / 100).length; }, png.toString('base64'));
  ok('… und ist gezeichnet', tones >= 3, `${tones ?? 0} Töne`); await shot('8-modell');
}
