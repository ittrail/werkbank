/** Ein Asset als Bild mit Namen, wie es in der Liste des Projekts und im Verlauf steht */
import { useEffect, useRef, useState } from 'react';
import { t } from '../shared/i18n';
import { canShow } from '../shared/modell';
import { peerOf } from '../shared/peer';
import type { Asset } from '../shared/types';
import { openAsset } from './dock-api';
import { drag } from './drag';
import { dateTime } from './format';
import { Icon } from './icons';
import { assetMenu } from './menus';
import { camera, draw, loadModel, modelColor, release } from './modell-zeichnen';
import { KIND_ICON } from './Sidebar';
import { showMenu, wb } from './store';

export function AssetThumb({ a, onOpen = openAsset }: { a: Asset; /** Im Verlauf öffnet ein Klick daneben */ onOpen?: (id: string) => void }) {
  const [bad, setBad] = useState(false);
  return <li onContextMenu={(e) => showMenu(e, assetMenu(a))}><button {...drag({ kind: 'asset', id: a.id })} onClick={() => onOpen(a.id)} title={`${a.name}\n${a.path || t('project.fromChat')}\n${dateTime(a.at)}`}>
    {a.kind === 'model' ? <ModelThumb a={a} /> : bad ? <span className="no-thumb"><Icon n={KIND_ICON[a.kind] ?? 'doc'} size={26} /></span> : <img loading="lazy" src={wb(`thumb/${encodeURIComponent(a.id)}`)} alt="" onError={() => setBad(true)} />}
    <span className="cap"><span>{a.name}</span></span></button></li>;
}

/* Gezeichnete Vorschaubilder: eines nach dem anderen, gemerkt nach Kennung und Änderungszeit */
const MB = 1024 * 1024, made = new Map<string, string>();
let line: Promise<unknown> = Promise.resolve();
function picture(a: Asset, at: Element, signal: AbortSignal): Promise<string> {
  const color = modelColor(at), key = `${a.id}|${a.at}|${a.size}|${color}`, next = line.then(async () => {
    if (signal.aborted) return '';
    const have = made.get(key);
    if (have !== undefined) return have;
    const max = (peerOf(a.id) ? 10 : 40) * MB;
    let url = '';
    try {
      const m = await loadModel(wb(`asset/${encodeURIComponent(a.id)}`), a.name, signal, a.id, max), c = Object.assign(document.createElement('canvas'), { width: 336, height: 252 });
      // Ohne Rand um das Modell wirkt es auf der kleinen Fläche verloren
      if (draw(c, m, { ...camera(), d: 2.1 }, color)) url = c.toDataURL();
      release(m);
    } catch { if (signal.aborted) return ''; }
    if (made.size > 300) made.delete(made.keys().next().value!);
    made.set(key, url);
    return url;
  });
  line = next.catch(() => {});
  return next;
}

/** Vorschaubild eines 3D-Modells; gezeichnet erst, wenn es zu sehen ist. Geht das nicht oder ist die Datei groß, bleibt das Zeichen */
export function ModelThumb({ a }: { a: Asset }) {
  const ref = useRef<HTMLSpanElement>(null), [url, setUrl] = useState('');
  useEffect(() => {
    setUrl('');
    if (!canShow(a.name) || a.size > (peerOf(a.id) ? 10 : 40) * MB) return;
    const stop = new AbortController();
    let theme: MutationObserver | undefined;
    const paint = () => void picture(a, ref.current!, stop.signal).then((u) => { if (!stop.signal.aborted) setUrl(u); });
    const seen = new IntersectionObserver((l) => {
      if (!l.some((x) => x.isIntersecting)) return;
      seen.disconnect(); paint();
      theme = new MutationObserver(paint); theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    });
    seen.observe(ref.current!);
    return () => { stop.abort(); seen.disconnect(); theme?.disconnect(); };
  }, [a.id, a.at, a.size, a.name]);
  return <span ref={ref} className="model-thumb">{url ? <img src={url} alt="" /> : <Icon n="cube" size={22} />}</span>;
}
