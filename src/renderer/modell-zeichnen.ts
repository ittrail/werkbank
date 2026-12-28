/**
 * Lädt und zeichnet 3D-Modelle. Alle Ansichten und Vorschaubilder teilen sich einen WebGL-Kontext, weil Browser nur etwa 16 zulassen:
 * Gezeichnet wird in eine unsichtbare Fläche und von dort in die 2D-Fläche der Ansicht kopiert.
 */
import { ModelError, MAX_FILE, type Model, type ModelErrorKind } from '../shared/modell';
import { demoModel } from './demo';
import { isDemo } from './store';

/** Holt die Datei und liest sie im Worker. Bricht ab, sobald sie größer ist als erlaubt, gleich was vorher gemeldet war */
export async function loadModel(src: string, name: string, signal: AbortSignal, id = '', max = MAX_FILE): Promise<Model> {
  let bytes: ArrayBuffer;
  if (isDemo) bytes = demoModel(id);
  else {
    const r = await fetch(src, { signal });
    if (!r.ok || !r.body) throw new ModelError('broken', `${r.status}`);
    const parts: Uint8Array<ArrayBuffer>[] = [], reader = r.body.getReader();
    for (let n = 0, x = await reader.read(); !x.done; x = await reader.read()) {
      if ((n += x.value.length) > max) { void reader.cancel(); throw new ModelError('too-big'); }
      parts.push(x.value);
    }
    bytes = await new Blob(parts).arrayBuffer();
  }
  signal.throwIfAborted();
  const worker = new Worker('modell-worker.js');
  let timer = 0;
  try {
    return await new Promise<Model>((ok, no) => {
      const stop = () => no(new DOMException('', 'AbortError'));
      signal.addEventListener('abort', stop, { once: true });
      timer = window.setTimeout(() => no(new ModelError('too-big', 'timeout')), 60_000);
      worker.onmessage = (e: MessageEvent<{ model?: Model; error?: ModelErrorKind }>) => (e.data.model ? ok(e.data.model) : no(new ModelError(e.data.error!)));
      worker.onerror = () => no(new ModelError('broken', 'worker'));
      worker.postMessage({ bytes, name }, [bytes]);
    });
  } finally { clearTimeout(timer); worker.terminate(); }
}

export interface Camera { /** Drehung um die Hochachse und Neigung */ a: number; t: number; /** Abstand in halben Raumdiagonalen */ d: number; x: number; y: number }
export const VIEWS = { angled: [0.6, -0.95], top: [0, -0.0001], bottom: [0, -3.1415], side: [0, -1.5708] } as const;
export const camera = (v: keyof typeof VIEWS = 'angled'): Camera => ({ a: VIEWS[v][0], t: VIEWS[v][1], d: 2.7, x: 0, y: 0 });

const VERTEX = `#version 300 es
in vec3 p;in vec4 c;uniform mat3 r;uniform vec3 mid;uniform vec3 v;uniform vec2 pan;out vec3 w;out vec4 k;
void main(){w=r*(p-mid);k=c;vec3 q=w+vec3(pan,-v.x);float n=v.x*.02,f=v.x*4.;gl_Position=vec4(q.x*v.y/v.z,q.y*v.y,((f+n)*-q.z-2.*f*n)/(f-n),-q.z);}`;
const FRAGMENT = `#version 300 es
precision highp float;in vec3 w;in vec4 k;uniform vec3 col;out vec4 o;
void main(){vec3 n=normalize(cross(dFdx(w),dFdy(w)));float a=max(dot(n,normalize(vec3(-.45,.65,.75))),0.),b=max(dot(n,normalize(vec3(.8,-.25,.4))),0.),s=pow(max(dot(n,normalize(vec3(-.25,.35,1.))),0.),40.);o=vec4(mix(col,k.rgb,k.a)*(.30+.62*a+.22*b)+s*.12,1.);}`;

interface Gl { canvas: HTMLCanvasElement; g: WebGL2RenderingContext; uniform: (n: string) => WebGLUniformLocation | null; meshes: Map<Model, { vao: WebGLVertexArrayObject; buffers: WebGLBuffer[] }> }
let gl: Gl | null = null;
/** Ansichten, die nach einem verlorenen Kontext neu zeichnen müssen */
export const redraws = new Set<() => void>();

function context(): Gl | null {
  if (gl && !gl.g.isContextLost()) return gl;
  const canvas = document.createElement('canvas'), g = canvas.getContext('webgl2', { antialias: true });
  if (!g) return null;
  const shader = (type: number, source: string) => { const s = g.createShader(type)!; g.shaderSource(s, source); g.compileShader(s); return s; };
  const program = g.createProgram()!;
  g.attachShader(program, shader(g.VERTEX_SHADER, VERTEX)); g.attachShader(program, shader(g.FRAGMENT_SHADER, FRAGMENT));
  g.bindAttribLocation(program, 0, 'p'); g.bindAttribLocation(program, 1, 'c');
  g.linkProgram(program);
  if (!g.getProgramParameter(program, g.LINK_STATUS)) return null;
  g.useProgram(program); g.enable(g.DEPTH_TEST);
  const made: Gl = { canvas, g, uniform: (n) => g.getUniformLocation(program, n), meshes: new Map() };
  // Verloren heißt: alles weg. Neu aufgebaut wird beim nächsten Zeichnen
  canvas.addEventListener('webglcontextlost', () => { if (gl === made) gl = null; setTimeout(() => { for (const f of redraws) f(); }, 200); });
  return (gl = made);
}

export function release(m: Model): void {
  const x = gl?.meshes.get(m);
  if (!gl || !x) return;
  gl.g.deleteVertexArray(x.vao); for (const b of x.buffers) gl.g.deleteBuffer(b);
  gl.meshes.delete(m);
}

/** Zeichnet in die 2D-Fläche, in ihrer jetzigen Größe. false = hier gibt es kein WebGL 2 */
export function draw(target: HTMLCanvasElement, m: Model, cam: Camera, color: string): boolean {
  const x = context(), W = target.width, H = target.height, out = target.getContext('2d');
  if (!x || !out) return false;
  if (!W || !H) return true;
  const { canvas, g } = x;
  // Nur wachsen: Bei jeder Ansicht neu anzulegen kostete mehr als der Ausschnitt
  if (canvas.width < W) canvas.width = W;
  if (canvas.height < H) canvas.height = H;
  let mesh = x.meshes.get(m);
  if (!mesh) {
    const vao = g.createVertexArray()!, buffers: WebGLBuffer[] = [];
    g.bindVertexArray(vao);
    const attribute = (at: number, data: ArrayBufferView, size: number, type: number) => { const b = g.createBuffer()!; buffers.push(b); g.bindBuffer(g.ARRAY_BUFFER, b); g.bufferData(g.ARRAY_BUFFER, data, g.STATIC_DRAW); g.enableVertexAttribArray(at); g.vertexAttribPointer(at, size, type, type === g.UNSIGNED_BYTE, 0, 0); };
    attribute(0, m.positions, 3, g.FLOAT);
    if (m.colors) attribute(1, m.colors, 4, g.UNSIGNED_BYTE);
    x.meshes.set(m, mesh = { vao, buffers });
  }
  g.bindVertexArray(mesh.vao);
  g.vertexAttrib4f(1, 0, 0, 0, 0);
  g.viewport(0, 0, W, H); g.clearColor(0, 0, 0, 0); g.clear(g.COLOR_BUFFER_BIT | g.DEPTH_BUFFER_BIT);
  const ca = Math.cos(cam.a), sa = Math.sin(cam.a), ct = Math.cos(cam.t), st = Math.sin(cam.t), R = Math.hypot(...m.size) / 2 || 1, as = W / H, n = parseInt(color.trim().slice(1), 16);
  g.uniformMatrix3fv(x.uniform('r'), false, [ca, ct * sa, st * sa, -sa, ct * ca, st * ca, 0, -st, ct]);
  g.uniform3f(x.uniform('mid'), m.min[0] + m.size[0] / 2, m.min[1] + m.size[1] / 2, m.min[2] + m.size[2] / 2);
  g.uniform3f(x.uniform('v'), cam.d * R, as < 1 ? 2.4 * as : 2.4, as);
  g.uniform2f(x.uniform('pan'), cam.x * R, cam.y * R);
  g.uniform3f(x.uniform('col'), (n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
  g.drawArrays(g.TRIANGLES, 0, m.positions.length / 3);
  out.clearRect(0, 0, W, H);
  out.drawImage(canvas, 0, canvas.height - H, W, H, 0, 0, W, H);
  return true;
}
/** Die Farbe für Teile ohne eigene, aus dem Aussehen (hell oder dunkel) */
export const modelColor = (at: Element): string => getComputedStyle(at).getPropertyValue('--modell') || '#8fa294';
