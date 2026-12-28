import { useEffect, useMemo, useRef, useState } from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { msg, t, tx, type Key, type Msg } from '../shared/i18n';
import { Button, IconButton, Token } from './bits';
import { Icon } from './icons';
import { api, isDemo, toast, useStore } from './store';
import { FindBar, type Finder } from './FindBar';
import { reach } from './dock-api';
import { trueUrl } from '../shared/tunnel';
import { peerOf } from '../shared/peer';
import { unixPath } from './format';

/** Breite im Hochformat, zugleich Höhe im Querformat, und die lange Seite */
const WIDTHS: [number, Key, number, string][] = [[0, 'browser.widthFull', 0, 'wide'], [820, 'browser.widthTablet', 1180, 'tablet'], [390, 'browser.widthPhone', 844, 'phone']];
interface WebviewEl extends HTMLElement { src: string; canGoBack(): boolean; canGoForward(): boolean; goBack(): void; goForward(): void; reload(): void; stop(): void; loadURL(u: string): Promise<void>; getURL(): string; getWebContentsId(): number; openDevTools(): void; findInPage(q: string, o: { forward: boolean; findNext: boolean }): number; stopFindInPage(a: 'clearSelection'): void }

/** Eingebauter Browser. Fremde Seiten laufen abgeschottet und ohne Zugriff auf Werkbank. */
export function BrowserPane({ params, api: panel }: IDockviewPanelProps<{ url: string; projectId: string; siteId: string }>) {
  const { state: s } = useStore();
  const holder = useRef<HTMLDivElement>(null), wv = useRef<WebviewEl | null>(null), tried = useRef('');
  const [url, setUrl] = useState(params.url), [typed, setTyped] = useState<string | null>(null);
  const [loading, setLoading] = useState(false), [nav, setNav] = useState([false, false]), [error, setError] = useState<Msg>('');
  const [width, setWidth] = useState(0), [wide, setWide] = useState(false);
  // Quer ist ein Gerät oft breiter als der Bereich: dann verkleinert zeigen, die Seite rechnet trotzdem mit ihrer echten Größe
  const stage = useRef<HTMLDivElement>(null), [room, setRoom] = useState([0, 0]), long = WIDTHS.find(([w]) => w === width)![2], turned = wide && !!width;
  useEffect(() => { if (!turned || !stage.current) return; const o = new ResizeObserver(([e]) => setRoom([e.contentRect.width, e.contentRect.height])); o.observe(stage.current); return () => o.disconnect(); }, [turned]);
  const scale = turned && room[0] ? Math.min(1, (room[0] - 24) / long, (room[1] - 64) / width) : 1;
  const [seen, setSeen] = useState(panel.isVisible); // Tabs im Hintergrund laden erst beim ersten Ansehen, das spart Speicher
  useEffect(() => { const d = panel.onDidVisibilityChange((e) => { if (e.isVisible) setSeen(true); }); return () => d.dispose(); }, []);
  const site = s.sitebin.find((x) => x.id === params.siteId);
  const port = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\]):(\d+)/.exec(url)?.[1], app = port ? s.apps.find((a) => a.port === Number(port) && peerOf(a.projectId) === peerOf(params.projectId)) : undefined;
  useEffect(() => {
    if (isDemo || !seen || !holder.current) return;
    const w = document.createElement('webview') as WebviewEl;
    w.setAttribute('partition', `persist:werkbank-web${peerOf(params.projectId) && '-' + peerOf(params.projectId)}`); w.setAttribute('allowpopups', 'true'); w.setAttribute('plugins', 'true');
    // Liegt die Seite auf einem anderen PC, öffnet sich erst der Tunnel
    let gone = false;
    const far = !!peerOf(params.projectId);
    if (!far) w.src = params.url;
    const sync = () => { setNav([w.canGoBack(), w.canGoForward()]); const u = trueUrl(w.getURL()); if (u) { setUrl(u); panel.updateParameters({ ...params, url: u }); } };
    w.addEventListener('did-start-loading', () => { setLoading(true); setError(''); });
    w.addEventListener('did-stop-loading', () => {
      setLoading(false); sync();
      // Passwortgeschützte Sitebin-Seite: einmal je Adresse selbst aufschließen
      if (params.siteId && tried.current !== w.getURL()) { tried.current = w.getURL(); void api.unlockSite(params.siteId, w.getWebContentsId()); }
    });
    w.addEventListener('did-navigate', sync); w.addEventListener('did-navigate-in-page', sync);
    w.addEventListener('page-title-updated', (e: any) => { if (e.title) panel.setTitle(e.title); });
    w.addEventListener('did-fail-load', (e: any) => { if (e.isMainFrame && e.errorCode !== -3) setError(e.errorDescription || msg('browser.unknownError')); });
    const box = holder.current;
    wv.current = w;
    if (far) void reach(params.projectId, params.url).then((u) => { if (gone) return; if (u) { w.src = u; box.appendChild(w); } else setError(msg('browser.farGone')); });
    else box.appendChild(w);
    return () => { gone = true; w.remove(); wv.current = null; };
  }, [seen]);
  // Die App hinter der Adresse ist inzwischen gestartet: von selbst neu laden
  const load = (u: string) => void reach(params.projectId, u).then((v) => {
    const w = wv.current;
    if (!v || !w) { if (!v) setError(msg('browser.farGone')); return; }
    if (w.isConnected) void w.loadURL(v).catch(() => {}); else { w.src = v; holder.current?.appendChild(w); }
  });
  const running = app?.pid;
  useEffect(() => { if (running !== undefined && error) { setError(''); tried.current = ''; load(url); } }, [running]);
  const finder = useMemo<Finder>(() => {
    let last = '';
    return {
      find: (q, back, again) => { wv.current?.findInPage(q, { forward: again ? !back : true, findNext: q !== last }); last = q; },
      clear: () => { last = ''; try { wv.current?.stopFindInPage('clearSelection'); } catch { /* noch nicht geladen */ } },
      onCount: (f) => { const h = (e: any) => { if (e.result.finalUpdate) f(e.result.activeMatchOrdinal, e.result.matches); }, el = holder.current; el?.addEventListener('found-in-page', h, true); return () => el?.removeEventListener('found-in-page', h, true); },
    };
  }, []);
  const go = (u: string) => { const v = u.trim(); if (!v) return; setTyped(null); tried.current = ''; load(/^[a-z]+:\/\//i.test(v) ? v : /^(localhost|\d+\.\d+)/.test(v) ? `http://${v}` : /\.[a-z]{2,}/i.test(v) ? `https://${v}` : `https://duckduckgo.com/?q=${encodeURIComponent(v)}`); };
  const page = /^wb:\/\/asset\/(.+)/.exec(url)?.[1], inFolder = /^wb:\/\/file\/[^/]+\/([^/?#]+)/.exec(url)?.[1], file = unixPath(url), shown = inFolder ? decodeURIComponent(inFolder) : page ? s.assets.find((a) => a.id === decodeURIComponent(page))?.name ?? '' : (file || decodeURI(url.replace(/^file:\/\/\//, ''))).replace(/\/$/, '');
  return (
    <div className="pane browser">
      <div className="pane-head">
        <Token p={s.projects.find((p) => p.id === params.projectId)} size={20} />
        <IconButton n="back" label={t('browser.back')} disabled={!nav[0]} onClick={() => wv.current?.goBack()} />
        <IconButton n="forward" label={t('browser.forward')} disabled={!nav[1]} onClick={() => wv.current?.goForward()} />
        <IconButton n={loading ? 'close' : 'reload'} label={t(loading ? 'browser.stop' : 'browser.reload')} onClick={() => { tried.current = ''; if (loading) wv.current?.stop(); else wv.current?.reload(); }} />
        <form className="address" onSubmit={(e) => { e.preventDefault(); go(typed ?? url); (document.activeElement as HTMLElement)?.blur(); }}>
          <input aria-label={t('browser.address')} value={typed ?? shown} spellCheck={false} onFocus={(e) => { setTyped(url); const el = e.target; requestAnimationFrame(() => { if (document.activeElement === el) el.select(); }); }} onBlur={() => setTyped(null)} onChange={(e) => setTyped(e.target.value)} />
        </form>
        {site?.hasPassword && <Button kind="quiet" icon="lock" onClick={() => void api.copySitePassword(site.id)} title={t('browser.passwordTitle')}>{t('browser.password')}</Button>}
        <div className="seg" role="group" aria-label={t('browser.width')}>{WIDTHS.map(([w, k, , icon]) => <button key={w} aria-pressed={width === w} aria-label={t(k)} title={t(k)} onClick={() => setWidth(w)}><Icon n={icon} /><span>{t(k)}</span></button>)}</div>
        <IconButton className="rotate" n="rotate" label={t(!width ? 'browser.turnFirst' : wide ? 'browser.toPortrait' : 'browser.toLandscape')} disabled={!width} onClick={() => setWide(!wide)} />
        {!/^(file|wb):/.test(params.url) && <IconButton n="star" label={t('browser.saveLink')} onClick={() => { api.saveLink({ projectId: params.projectId, url, title: panel.title ?? '' }); toast(t('browser.linkSaved')); }} />}
        <IconButton n="terminal" label={t('browser.devTools')} onClick={() => wv.current?.openDevTools()} />
        <IconButton n="external" label={t('browser.external')} onClick={() => (url.startsWith('file:') ? api.revealPath(file || shown.replace(/\//g, '\\')) : api.openExternal(peerOf(params.projectId) ? wv.current?.getURL() ?? '' : url))} />
      </div>
      <div className={`web-stage ${turned ? 'turned' : ''}`} ref={stage}>
        <FindBar id={panel.id} finder={finder} />
        <div className="web-frame" ref={holder} style={turned ? { width: long, height: width, transform: `scale(${scale})` } : width ? { width } : undefined}>{isDemo && <div className="web-demo">{shown}</div>}</div>
        {turned && <p className="web-size" style={{ top: `calc(50% + ${(width * scale) / 2 + 8}px)` }}>{t(scale < 1 ? 'browser.sizeScaled' : 'browser.size', { w: String(long), h: String(width), percent: String(Math.round(scale * 100)) })}</p>}
        {error && <div className="web-error"><h3>{t('browser.failed')}</h3><p>{/REFUSED/.test(tx(error)) ? t(app ? 'browser.refused' : 'browser.refusedNoApp', { url: shown }) : tx(error)}</p><Button onClick={() => { setError(''); tried.current = ''; load(url); }}>{t('browser.retry')}</Button></div>}
      </div>
    </div>
  );
}
