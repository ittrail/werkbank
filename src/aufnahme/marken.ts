/** Markierungen auf einem Screenshot: Daten in Bildpunkten, gezeichnet auf dem Fenster wie in der fertigen Datei von derselben Stelle. Aufbau wie beim Recorder in Python (recorder/annotate.py), damit jede Fassung sie liest. */
export type Point = [x: number, y: number];
export type Mark = { color: string; width: number } & (
  | { type: 'rect'; box: [number, number, number, number] }
  | { type: 'arrow'; line: [number, number, number, number] }
  | { type: 'pen'; points: Point[] }
  | { type: 'text'; x: number; y: number; text: string; size: number }
  | { type: 'number'; x: number; y: number; n: number; size: number });
export type Tool = Mark['type'];
export const TOOLS: Tool[] = ['rect', 'arrow', 'pen', 'text', 'number'];
export const COLORS = { red: '#e53935', yellow: '#fdd835', green: '#43a047', blue: '#1e88e5', black: '#212121' };
/** Auf Gelb ist Weiß nicht zu lesen */
const LIGHT = new Set([COLORS.yellow]);

/** Strich und Schrift wachsen mit dem Bild, damit sie auch verkleinert noch zu sehen sind */
export const sizes = (w: number, h: number): { stroke: number; text: number } => { const long = Math.max(w, h); return { stroke: Math.max(2, Math.min(8, Math.round(long / 400))), text: Math.max(16, Math.min(48, Math.round(long / 50))) }; };

/** Rechteck, Pfeil oder Strich aus einem Zug mit der Maus; undefined = zu klein, das war nur ein Klick */
export function dragged(tool: 'rect' | 'arrow' | 'pen', points: Point[], color: string, width: number): Mark | undefined {
  const [x0, y0] = points[0], [x1, y1] = points.at(-1)!;
  if (tool === 'pen') return points.length > 1 ? { type: 'pen', points, color, width } : undefined;
  if (Math.abs(x1 - x0) < 3 && Math.abs(y1 - y0) < 3) return undefined;
  return tool === 'rect' ? { type: 'rect', box: [x0, y0, x1, y1], color, width } : { type: 'arrow', line: [x0, y0, x1, y1], color, width };
}
/** Die nächste Nummer. Nach dem Rückgängigmachen geht es dort weiter, wo die Reihe endet */
export const nextNumber = (marks: Mark[]): number => 1 + marks.filter((m) => m.type === 'number').length;

/** Spitze und die zwei hinteren Ecken des Pfeils */
export function arrowHead([x0, y0, x1, y1]: [number, number, number, number], w: number): [Point, Point, Point] {
  const length = 4 * w + 10, half = 2 * w + 5, a = Math.atan2(y1 - y0, x1 - x0), bx = x1 - length * Math.cos(a), by = y1 - length * Math.sin(a);
  return [[x1, y1], [bx + half * Math.sin(a), by - half * Math.cos(a)], [bx - half * Math.sin(a), by + half * Math.cos(a)]];
}

type Canvas = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
const path = (g: Canvas, points: Point[]): void => { g.beginPath(); points.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); };
const font = (size: number): string => `700 ${size}px "Segoe UI", system-ui, sans-serif`;
export function draw(g: Canvas, marks: Mark[]): void {
  for (const m of marks) {
    const w = m.width, back = LIGHT.has(m.color) ? '#000000' : '#ffffff';
    Object.assign(g, { strokeStyle: m.color, fillStyle: m.color, lineWidth: w, lineJoin: 'round', lineCap: 'round', textAlign: 'left', textBaseline: 'alphabetic' });
    if (m.type === 'rect') {
      const [x0, y0, x1, y1] = m.box, bw = Math.abs(x1 - x0) + 1, bh = Math.abs(y1 - y0) + 1, x = Math.min(x0, x1), y = Math.min(y0, y1);
      g.lineJoin = 'miter'; // Der Strich liegt innen: Außen bleibt genau das gezogene Rechteck
      if (Math.min(bw, bh) <= 2 * w) g.fillRect(x, y, bw, bh); else g.strokeRect(x + w / 2, y + w / 2, bw - w, bh - w);
    } else if (m.type === 'arrow') {
      const head = arrowHead(m.line, w), [, a, b] = head;
      g.lineCap = 'butt'; path(g, [[m.line[0], m.line[1]], [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]]); g.stroke();
      path(g, head); g.closePath(); g.fill();
    } else if (m.type === 'pen') { path(g, m.points); g.stroke(); }
    else if (m.type === 'text') {
      g.font = font(m.size); const y = m.y + g.measureText('Ä').fontBoundingBoxAscent;
      Object.assign(g, { strokeStyle: back, lineWidth: 2 * Math.max(1, Math.floor(m.size / 12)) }); g.strokeText(m.text, m.x, y); g.fillText(m.text, m.x, y);
    } else {
      g.beginPath(); g.arc(m.x, m.y, m.size * 0.75, 0, 2 * Math.PI); g.fill(); Object.assign(g, { strokeStyle: '#ffffff', lineWidth: 2 }); g.stroke();
      Object.assign(g, { fillStyle: back, font: font(m.size), textAlign: 'center' }); const t = g.measureText(String(m.n)); g.fillText(String(m.n), m.x, m.y + (t.actualBoundingBoxAscent - t.actualBoundingBoxDescent) / 2);
    }
  }
}
