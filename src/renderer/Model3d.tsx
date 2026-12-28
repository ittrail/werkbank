/** Drehbare Ansicht eines 3D-Modells */
import { useEffect, useRef, useState } from 'react';
import { locale, t, type Key } from '../shared/i18n';
import { canShow, MAX_FILE, ModelError, type Model, type ModelErrorKind } from '../shared/modell';
import { Button, Empty } from './bits';
import { gb } from './format';
import { camera, draw, loadModel, modelColor, redraws, release, VIEWS, type Camera } from './modell-zeichnen';
import { api } from './store';

const WHY: Record<ModelErrorKind, Key> = { format: 'media.modelFormat', truncated: 'media.modelTruncated', broken: 'media.modelBroken', unsupported: 'media.modelUnsupported', 'too-big': 'media.modelTooComplex', empty: 'media.modelEmpty' };
const BUTTONS: [keyof typeof VIEWS, Key][] = [['angled', 'media.viewAngled'], ['top', 'media.viewTop'], ['bottom', 'media.viewBottom'], ['side', 'media.viewSide']];
export const mm = (x: number): string => x.toLocaleString(locale(), { maximumFractionDigits: 1 });
/** Die Kennung, wenn die Adresse ein Asset meint */
const assetOf = (src: string): string => { const m = /^wb:\/\/asset\/([^/?#]+)/.exec(src); return m ? decodeURIComponent(m[1]) : ''; };

export function Model3d({ src, name, size, id = assetOf(src), onOpen }: { /** Adresse der Datei, wb://… */ src: string; name: string; /** Bytes, für die Obergrenze vor dem Laden */ size: number; id?: string; /** Im Standardprogramm öffnen, wenn src kein Asset ist */ onOpen?: () => void }) {
  const [model, setModel] = useState<Model | null>(null), [why, setWhy] = useState<Key | null>(null);
  const big = size > MAX_FILE, open = onOpen ?? (id ? () => api.openAsset(id) : undefined);
  useEffect(() => {
    setModel(null); setWhy(null);
    if (big) return;
    const stop = new AbortController();
    let got: Model | undefined;
    if (!canShow(name)) setWhy(WHY.format);
    else loadModel(src, name, stop.signal, id).then((m) => { if (!stop.signal.aborted) setModel(got = m); }, (e) => { if (!stop.signal.aborted) setWhy(WHY[e instanceof ModelError ? e.kind : 'broken']); });
    return () => { stop.abort(); if (got) release(got); };
  }, [src, size, big]);
  if (big || why) return <div className="model"><Empty title={t(big ? 'media.modelBigTitle' : 'media.modelNotShown')} action={open && <Button icon="external" onClick={open}>{t('media.openDefault')}</Button>}>{big ? t('media.modelBig', { size: gb(size / 1048576), max: gb(MAX_FILE / 1048576) }) : t(why!)}</Empty></div>;
  if (!model) return <div className="model"><p className="note model-wait" role="status">{t('media.modelLoading')}</p></div>;
  return <Stage model={model} name={name} />;
}

function Stage({ model, name }: { model: Model; name: string }) {
  const ref = useRef<HTMLCanvasElement>(null), cam = useRef<Camera>(camera()), go = useRef(() => {}), [noGl, setNoGl] = useState(false);
  const dims = `${model.size.map(mm).join(' × ')} mm`;
  useEffect(() => {
    const c = ref.current!;
    let due = 0;
    const paint = () => {
      due = 0;
      const q = Math.min(devicePixelRatio || 1, 2), w = Math.round(c.clientWidth * q), h = Math.round(c.clientHeight * q);
      if (!w || !h) return; // verdeckter Tab: Die Größe meldet sich, sobald er wieder da ist
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
      if (!draw(c, model, cam.current, modelColor(c))) setNoGl(true);
    };
    const later = () => { due ||= requestAnimationFrame(paint); };
    go.current = later;
    const sized = new ResizeObserver(later), themed = new MutationObserver(later);
    sized.observe(c); themed.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    redraws.add(later);
    // Das Mausrad soll nicht die Seite rollen, deshalb nicht passiv
    const wheel = (e: WheelEvent) => { e.preventDefault(); zoom(Math.exp(e.deltaY * 0.001)); };
    c.addEventListener('wheel', wheel, { passive: false });
    later();
    return () => { cancelAnimationFrame(due); sized.disconnect(); themed.disconnect(); redraws.delete(later); c.removeEventListener('wheel', wheel); };
  }, [model]);
  const change = (f: (c: Camera) => void) => { f(cam.current); go.current(); };
  const zoom = (f: number) => change((c) => { c.d = Math.min(12, Math.max(1.15, c.d * f)); });
  const last = useRef([0, 0]);
  const move = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!e.buttons) return;
    const dx = e.clientX - last.current[0], dy = e.clientY - last.current[1];
    last.current = [e.clientX, e.clientY];
    change((c) => { if (e.buttons & 6 || e.shiftKey) { const k = (c.d / e.currentTarget.clientHeight) * 0.85; c.x += dx * k; c.y -= dy * k; } else { c.a += dx * 0.008; c.t += dy * 0.008; } });
  };
  const key = (e: React.KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const k: Record<string, () => void> = { ArrowLeft: () => change((c) => { c.a -= 0.1; }), ArrowRight: () => change((c) => { c.a += 0.1; }), ArrowUp: () => change((c) => { c.t -= 0.1; }), ArrowDown: () => change((c) => { c.t += 0.1; }), '+': () => zoom(0.9), '-': () => zoom(1.1) };
    if (k[e.key]) { e.preventDefault(); k[e.key](); }
  };
  if (noGl) return <div className="model"><Empty title={t('media.modelNotShown')}>{t('media.modelNoGl')}</Empty></div>;
  return (
    <div className="model">
      <canvas ref={ref} tabIndex={0} role="img" aria-label={t('media.modelLabel', { name, size: dims })} onKeyDown={key} onContextMenu={(e) => e.preventDefault()} onPointerMove={move}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); last.current = [e.clientX, e.clientY]; }} />
      <div className="model-info"><strong>{dims}</strong><span>{t('media.modelHint')}</span></div>
      <div className="model-views">{BUTTONS.map(([v, label]) => <Button key={v} onClick={() => change((c) => Object.assign(c, camera(v)))}>{t(label)}</Button>)}</div>
    </div>
  );
}
