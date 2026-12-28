/**
 * Eine Ansicht für Dateien des Projekts und für Assets: eine Kopfzeile mit Schaltern, darunter der Inhalt. Nur ansehen.
 * Alles darin ist fremd. Text wird als Text gesetzt, Markdown geht durch Markdown.tsx, HTML und PDF laufen abgeschottet wie im eingebauten Browser.
 */
import './files.css';
import { memo, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { t } from '../shared/i18n';
import { peerOf } from '../shared/peer';
import { Button, Empty } from './bits';
import { openUrl, reach } from './dock-api';
import { blocksOf, isCut, LINES, looksBinary, tableOf, type View } from './files';
import { bytes, host } from './format';
import { Icon } from './icons';
import { Markdown } from './Markdown';
import { Model3d } from './Model3d';
import { rightsOf } from './rights';
import { KIND_ICON } from './Sidebar';
import { isDemo, setUi, useStore } from './store';
import { mod } from './system';

export interface Shown {
  /** Wechselt sie, beginnt die Ansicht von vorn; wechseln nur at oder size, zieht sie nach */
  id: string;
  projectId: string; name: string; path: string; view: View; size: number; at: number;
  /** Bild, Ton, Video und 3D */
  src: string;
  /** Kennung, wenn es ein Asset ist */
  asset?: string;
  /** HTML und PDF im abgeschotteten Browser */
  page: string;
  /** Fehlt = gerade nicht zu erreichen. Was geladen ist, bleibt stehen */
  read?: () => Promise<string>;
  /** Im Standardprogramm öffnen */
  open?: () => void;
}
interface Props {
  f: Shown;
  lead?: ReactNode; note: string; actions?: ReactNode;
  /** Ein Satz über dem Inhalt, etwa dass es die Datei nicht mehr gibt */
  warn?: string;
  /** Dieselbe Form daneben in einem Format, das Werkbank zeichnet */
  twin?: { name: string; show: () => void };
}
export function FileView(p: Props) { return <Inner key={p.f.id} {...p} />; }

/** Länger rechnet die Darstellung spürbar */
const MOST_MARKDOWN = 300_000;

function Inner({ f, lead, note, actions, warn, twin }: Props) {
  const { ui } = useStore(), here = !!f.read;
  const [had, setHad] = useState(here), [source, setSource] = useState(false), [zoom, setZoom] = useState(false), [bad, setBad] = useState(false);
  useEffect(() => { if (here) setHad(true); setBad(false); }, [here, f.at, f.size]);
  const { text, failed, again } = useText(f, ['text', 'markdown', 'table'].includes(f.view) || (f.view === 'html' && source));
  const binary = useMemo(() => !!text && looksBinary(text), [text]), long = f.view === 'markdown' && (text?.length ?? 0) > MOST_MARKDOWN;
  const code = f.view === 'text' || source || long, card = f.view === 'datei' || bad || binary;
  const sentences = [warn, !card && text !== null && isCut(text, f.size) && t('files.cut', { size: bytes(f.size) }), !card && long && t('files.asSource')].filter(Boolean);
  return (
    <>
      <div className="pane-head file-head">{lead}<strong className="ellipsis" title={f.path}>{f.name}</strong><span className="soft ellipsis">{note}</span><span className="grow" />
        {!card && had && <>
          {(f.view === 'html' || (f.view === 'markdown' && !long)) && <Switch icon="source" label={t('files.source')} on={source} flip={() => setSource(!source)} />}
          {code && <Switch icon="wrap" label={t('files.wrap')} tip={t('files.wrapTip')} on={ui.wrap} flip={() => setUi({ wrap: !ui.wrap })} />}</>}
        {actions}</div>
      {sentences.length > 0 && <p className="file-note" role="status">{sentences.join(' ')}</p>}
      <div className="file-body">
        {!had ? <Empty title={t('remote.farAwayTitle', { name: rightsOf(f.projectId).pc })}>{t('media.farFile')}</Empty>
          : card ? <Card f={f} twin={twin} why={t(f.view === 'datei' ? 'files.noView' : 'files.badView')} />
          : f.view === 'image' ? <div className={`stage ${zoom ? 'zoom' : ''}`}><button onClick={() => setZoom(!zoom)} title={t(zoom ? 'media.fit' : 'media.actualSize')}><Picture f={f} failed={() => setBad(true)} /></button></div>
          : f.view === 'video' ? <div className="stage"><video src={f.src} controls onError={() => setBad(true)} /></div>
          : f.view === 'audio' ? <div className="stage"><audio src={f.src} controls onError={() => setBad(true)} /></div>
          : f.view === 'model' ? <Model3d src={f.src} name={f.name} size={f.size} id={f.asset} onOpen={f.open} />
          : (f.view === 'html' || f.view === 'pdf') && !source ? <Page f={f} />
          : text === null ? (failed && <Empty title={t('files.failed')} action={f.read && <Button onClick={again}>{t('files.again')}</Button>}>{t('files.failedText')}</Empty>) || <p className="note file-late">{t('media.reading')}</p>
          : !text ? <p className="note file-late">{t('files.emptyFile')}</p>
          : code ? <Code text={text} wrap={ui.wrap} />
          : f.view === 'table' ? <Table text={text} />
          : <div className="reader-scroll" tabIndex={0}><div className="reader-col doc"><Markdown text={text} projectId={f.projectId} /></div></div>}
      </div>
    </>
  );
}

/** Liest nach, sobald sich die Datei ändert, und behält bis dahin den alten Text */
function useText(f: Shown, need: boolean): { text: string | null; failed: boolean; again: () => void } {
  const [text, setText] = useState<string | null>(null), [failed, setFailed] = useState(false), [n, setN] = useState(0), here = !!f.read;
  useEffect(() => {
    if (!need || !f.read) return;
    let gone = false;
    // Von einem anderen PC kommt statt eines Fehlers ein leerer Text
    const got = (x: string): void => { if (gone) return; const miss = !x && f.size > 0; setFailed(miss); if (!miss) setText(isCut(x, f.size) ? x.replace(/\ufffd+$/, '') : x); };
    f.read().then(got, () => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [f.at, f.size, need, here, n]);
  return { text, failed, again: () => { setFailed(false); setN(n + 1); } };
}

/** Ein SVG ohne eigene Maße hat nur ein Verhältnis und bliebe 0 × 0: Es bekommt so viel Platz, wie da ist */
function Picture({ f, failed }: { f: Shown; failed: () => void }) {
  const [ratio, setRatio] = useState(0);
  return <img src={f.src} alt={f.name} style={ratio ? { width: `min(100cqw - 36px, (100cqh - 36px) * ${ratio})` } : undefined} onError={failed} onLoad={(e) => { const i = e.currentTarget; if (/\.svgz?$/i.test(f.name) && !i.clientWidth) setRatio(i.naturalWidth / i.naturalHeight || 1); }} />;
}

function Switch({ icon, label, tip = label, on, flip }: { icon: string; label: string; tip?: string; on: boolean; flip: () => void }) {
  return <button type="button" className="btn quiet" aria-pressed={on} aria-label={label} title={tip} onClick={flip}><Icon n={icon} /><span>{label}</span></button>;
}

function Card({ f, why, twin }: { f: Shown; why: string; twin?: Props['twin'] }) {
  return (
    <div className="file-card"><Icon n={KIND_ICON[f.view] ?? 'doc'} size={40} /><h3>{f.name}</h3>
      <p className="soft">{twin ? t('files.twin', { name: twin.name }) : why}</p>
      <div className="actions">{twin && <Button kind="main" icon="eye" onClick={twin.show}>{t('files.twinShow', { name: twin.name })}</Button>}{f.open && <Button icon="external" onClick={f.open}>{t(peerOf(f.projectId) ? 'menus.openCopy' : 'menus.openDefault')}</Button>}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- Text und Tabellen */

/** Wer hier alles auswählt, meint den Inhalt und nicht die ganze Werkbank */
const selectAll = (e: React.KeyboardEvent<HTMLElement>): void => { if (mod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'a') { e.preventDefault(); getSelection()?.selectAllChildren(e.currentTarget); } };

const Code = memo(function Code({ text, wrap }: { text: string; wrap: boolean }) {
  const blocks = useMemo(() => blocksOf(text), [text]), digits = String((blocks.length - 1) * LINES + blocks.at(-1)!.split('\n').length).length;
  return <div className={`reader-scroll code ${wrap ? 'wrap' : ''}`} tabIndex={0} style={{ '--digits': digits } as React.CSSProperties} onKeyDown={selectAll}>{blocks.map((b, i) => <Block key={i} text={b} from={i * LINES} />)}</div>;
});
const Block = memo(function Block({ text, from }: { text: string; from: number }) {
  const lines = text.split('\n');
  return <div className="code-block" style={{ counterReset: `line ${from}`, containIntrinsicBlockSize: `auto ${lines.length * 20}px` }}>{lines.map((x, i) => <div key={i}>{x + '\n'}</div>)}</div>;
});

const Table = memo(function Table({ text }: { text: string }) {
  const { rows, more } = useMemo(() => tableOf(text), [text]);
  return (
    <div className="reader-scroll file-table" tabIndex={0} onKeyDown={selectAll}>
      {more && <p className="note">{t('files.cutRows', { n: rows.length })}</p>}
      <table className="table"><thead><tr>{rows[0]?.map((c, i) => <th key={i} scope="col">{c}</th>)}</tr></thead><tbody>{rows.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>
    </div>
  );
});

/* ---------------------------------------------------------------- HTML und PDF */

interface Webview extends HTMLElement { src: string; reload(): void; loadURL(u: string): Promise<void> }
/** Woher eine Seite kommt. Dateien auf der Platte zählen als eine Herkunft */
const origin = (u: string): string => { try { const x = new URL(u); return x.protocol === 'file:' ? 'file:' : x.origin; } catch { return ''; } };

/** Dieselbe Absicherung wie im Browser-Tab: eigener Prozess, eigene Sitzung je PC, kein Zugriff auf Werkbank (siehe will-attach-webview in main.ts) */
function Page({ f }: { f: Shown }) {
  const holder = useRef<HTMLDivElement>(null), wv = useRef<Webview | null>(null), at = useRef(f.at), [bad, setBad] = useState(false), [away, setAway] = useState('');
  useEffect(() => {
    if (isDemo || away || bad) return;
    const w = document.createElement('webview') as Webview, key = peerOf(f.projectId);
    let gone = false;
    w.setAttribute('partition', `persist:werkbank-web${key && '-' + key}`); w.setAttribute('plugins', 'true');
    void reach(f.projectId, f.page).then((u) => {
      if (gone) return;
      if (!u) { setBad(true); return; }
      w.addEventListener('did-fail-load', (e: any) => { if (e.isMainFrame && e.errorCode !== -3) setBad(true); });
      // Ohne Adresszeile darf hier nichts anderes stehen als die Datei
      w.addEventListener('did-navigate', (e: any) => { if (origin(e.url) !== origin(u)) setAway(e.url); });
      w.src = u; wv.current = w; holder.current?.appendChild(w);
    }, () => { if (!gone) setBad(true); });
    return () => { gone = true; w.remove(); wv.current = null; };
  }, [away, bad]);
  useEffect(() => { if (at.current !== f.at) { at.current = f.at; setBad(false); wv.current?.reload(); } }, [f.at]);
  if (away) return <Empty title={t('files.away', { host: host(away) })} action={<div className="actions"><Button kind="main" onClick={() => openUrl(f.projectId, away)}>{t('files.awayOpen')}</Button><Button onClick={() => setAway('')}>{t('browser.back')}</Button></div>}>{t('files.awayText')}</Empty>;
  if (bad) return <Card f={f} why={t('files.badView')} />;
  return <div className="web-stage"><div className="web-frame" ref={holder}>{isDemo && <div className="web-demo">{f.path}</div>}</div></div>;
}
