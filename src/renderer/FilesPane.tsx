/**
 * Der Ordner eines Projekts, nur zum Ansehen: links der Baum, rechts der Inhalt, schmal untereinander. Und dieselbe Datei in einem eigenen Tab.
 * Gelesen wird ein Ordner erst beim Aufklappen. Solange er zu sehen ist, wird er in ruhigem Abstand neu gelesen; neu gezeichnet nur, wenn sich etwas geändert hat.
 */
import './files.css';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { t, type Key } from '../shared/i18n';
import { basename } from '../shared/projects';
import type { FileEntry, Project } from '../shared/types';
import { Button, Empty, IconButton, Token } from './bits';
import { fileAddress, openFile } from './dock-api';
import { joined, parentOf, plainPath, press, rootsOf, rowsOf, sameList, seek, sorted, twinOf, viewOf, wbPath, type Folder, type Note, type Row } from './files';
import { FileView } from './FileView';
import { bytes, dateTime } from './format';
import { Icon } from './icons';
import { fileMenu, givePath } from './menus';
import { PeerName } from './RemotePane';
import { rightsOf, type Rights } from './rights';
import { KIND_ICON } from './Sidebar';
import { api, setUi, showMenu, ui, useStore, wb, type FilesOpen } from './store';
import { mod } from './system';

/* ---------------------------------------------------------------- Gelesene Ordner, für alle Ansichten gemeinsam */

const folders = new Map<string, Folder>(), busy = new Map<string, Promise<boolean>>(), subs = new Set<() => void>();
let version = 0;
const keyOf = (projectId: string, dir: string): string => projectId + '\n' + dir;
const folderOf = (projectId: string, dir: string): Folder | undefined => folders.get(keyOf(projectId, dir));
const useFolders = (): number => useSyncExternalStore((f) => { subs.add(f); return () => subs.delete(f); }, () => version);

/** false = Er ließ sich nicht lesen. Dann bleibt stehen, was da war */
function look(projectId: string, dir: string): Promise<boolean> {
  const k = keyOf(projectId, dir), now = busy.get(k);
  if (now) return now;
  const run = api.listFiles(projectId, dir).then((l) => (l.dir ? { ...l, entries: sorted(l.entries) } : undefined), () => undefined).then((l) => {
    busy.delete(k);
    const old = folders.get(k);
    if (old?.bad !== !l || !old.list || (l && !sameList(old.list, l))) { folders.set(k, { bad: !l, list: l && old?.list && sameList(old.list, l) ? old.list : l ?? old?.list }); version++; for (const f of subs) f(); }
    return !!l;
  });
  busy.set(k, run);
  return run;
}

/** Hält diese Ordner frisch: sofort, beim Zurückkommen ins Fenster und in ruhigem Abstand. Ein langsamer Datenträger bekommt längere Pausen */
function useWatch(projectId: string, dirs: string[], on: boolean): void {
  const want = useRef(dirs), all = dirs.join('\n');
  want.current = dirs;
  useEffect(() => {
    if (!on) return;
    let timer: ReturnType<typeof setTimeout> | undefined, gone = false, running = false;
    const every = rightsOf(projectId).far ? 15_000 : 5000;
    const round = async (): Promise<void> => {
      clearTimeout(timer);
      if (running || gone) return;
      running = true;
      const from = performance.now(); let good = true;
      if (!document.hidden) for (const d of want.current) { if (gone) return; good = (await look(projectId, d)) && good; }
      running = false;
      if (!gone) timer = setTimeout(() => void round(), Math.max(good ? every : every * 4, (performance.now() - from) * 20));
    };
    const back = (): void => { if (!document.hidden) void round(); };
    void round();
    addEventListener('focus', back); document.addEventListener('visibilitychange', back);
    return () => { gone = true; clearTimeout(timer); removeEventListener('focus', back); document.removeEventListener('visibilitychange', back); };
  }, [projectId, on]);
  // Gerade aufgeklappt: nicht auf die nächste Runde warten
  useEffect(() => { if (on) for (const d of want.current) if (!folderOf(projectId, d)?.list) void look(projectId, d); }, [projectId, on, all]);
}
function useVisible(panel: IDockviewPanelProps['api']): boolean {
  const [on, setOn] = useState(panel.isVisible);
  useEffect(() => { setOn(panel.isVisible); const d = panel.onDidVisibilityChange((e) => setOn(e.isVisible)); return () => d.dispose(); }, [panel]);
  return on;
}

/** Warum von einem anderen PC gerade nichts kommt. had = Etwas davon ist geladen und darf stehen bleiben, solange er nur weg ist */
function whyNoFiles(r: Rights, had: boolean): ReactNode {
  if (r.files || (!r.online && had)) return null;
  return !r.online ? <Empty title={t('project.farAway')}>{t('project.farAwayText', { name: r.pc })}</Empty> : !r.may ? <Empty title={t('files.needWork')}>{t('files.needWorkText', { name: r.pc })}</Empty> : <Empty title={t('files.tooOld', { name: r.pc })}>{t('files.tooOldText')}</Empty>;
}

/* ---------------------------------------------------------------- Abschnitt der Projektseite */

const NOTHING: ReadonlySet<string> = new Set();
/** Untereinander passen Baum und Inhalt oft nicht zugleich ins Feld: Dann rollt die Seite dorthin, wo gerade etwas geschieht */
const reveal = (el: Element | null | undefined): void => {
  const page = el?.closest('.page-body');
  if (!page) return;
  const r = el!.getBoundingClientRect(), b = page.getBoundingClientRect();
  if (r.bottom > b.bottom) page.scrollTop += Math.min(r.bottom - b.bottom, r.top - b.top); else if (r.top < b.top) page.scrollTop -= b.top - r.top;
};

export function Files({ p, panel }: { p: Project; panel: IDockviewPanelProps['api'] }) {
  const { ui: u } = useStore(), r = rightsOf(p.id), on = useVisible(panel) && r.files, n = useFolders();
  const all = [p.root, ...p.dirs].join('\n'), roots = useMemo(() => rootsOf(p), [all]), saved = u.files[p.id];
  const open = useMemo<ReadonlySet<string>>(() => new Set(saved?.open ?? roots), [saved?.open, roots]);
  const [q, setQ] = useState(''), [shut, setShut] = useState(NOTHING), tree = useRef<HTMLDivElement>(null), view = useRef<HTMLElement>(null), had = roots.some((d) => folderOf(p.id, d)?.list);
  const rows = useMemo(() => rowsOf({ roots, open, shut, q: q.trim(), list: (d) => folderOf(p.id, d) ?? (r.files ? undefined : { bad: true }) }), [n, p.id, roots, open, shut, q, r.files]);
  const shown = saved?.shown;
  useWatch(p.id, [...new Set([...(roots.length > 1 ? [] : roots), ...rows.filter((x) => x.open).map((x) => x.path), ...(shown ? [parentOf(shown)] : [])])], on);
  const keep = (x: Partial<FilesOpen>): void => setUi({ files: { ...ui.files, [p.id]: { open: [...open], shown, ...x } } });
  const show = (path: string): void => { keep({ shown: path }); requestAnimationFrame(() => reveal(view.current)); };
  const toggle = (x: Row): void => {
    if (x.deep) { const s = new Set(shut); if (!s.delete(x.path)) s.add(x.path); setShut(s); return; }
    // Was es nicht mehr gibt, sammelt sich hier sonst über Jahre an
    keep({ open: x.open ? [...open].filter((d) => d !== x.path) : [...open, x.path].slice(-400) });
    if (!x.open && r.files) void look(p.id, x.path);
  };
  const why = whyNoFiles(r, had);
  if (why) return <div className="files-why">{why}</div>;
  return (
    <div className="files">
      <div className="files-side">
        <input className="filter" type="search" placeholder={t('files.filter')} aria-label={t('files.filter')} value={q} onChange={(e) => { setQ(e.target.value); setShut(NOTHING); }} onKeyDown={(e) => { if (e.key === 'ArrowDown') { e.preventDefault(); tree.current?.focus(); } }} />
        {q.trim() && !rows.length ? <p className="note">{t('files.noMatch')}</p> : <Tree box={tree} p={p} rows={rows} shown={shown} toggle={toggle} show={show} />}
      </div>
      <section className="files-view" ref={view} aria-label={shown ? basename(shown) : t('files.pick')}>{!shown ? <Empty title={t('files.pick')}>{t('files.pickText')}</Empty> : <FileOf key={shown} projectId={p.id} path={shown} show={show} />}</section>
    </div>
  );
}

const NOTE: Record<Note, Key> = { empty: 'files.empty', reading: 'files.reading', unread: 'files.unread', stale: 'files.stale', rest: 'files.rest' };
/** Höhe einer Zeile und wie viele über den Rand hinaus gezeichnet werden */
const ROW = 28, SPARE = 10;
/** Wie weit jeder Baum gerollt war: Beim Wechsel des Abschnitts verschwindet er */
const scrolled = new Map<string, number>();

/** Nur die sichtbaren Zeilen stehen im Dokument, damit auch ein Ordner mit Tausenden nichts bremst. Der Fokus bleibt deshalb auf dem Baum, und aria-activedescendant nennt die Zeile */
function Tree({ box, p, rows, shown, toggle, show }: { box: React.RefObject<HTMLDivElement | null>; p: Project; rows: Row[]; shown?: string; toggle: (x: Row) => void; show: (path: string) => void }) {
  const [active, setActive] = useState(shown ?? ''), [view, setView] = useState([scrolled.get(p.id) ?? 0, 600]), last = useRef(0), typed = useRef({ text: '', at: 0 });
  // Ist die Zeile weg, rückt die nach, die jetzt an ihrer Stelle steht
  const found = rows.findIndex((x) => x.path === active), at = found >= 0 ? found : Math.min(last.current, rows.length - 1);
  last.current = Math.max(0, at);
  useLayoutEffect(() => { const el = box.current!; el.scrollTop = scrolled.get(p.id) ?? 0; const o = new ResizeObserver(() => setView([el.scrollTop, el.clientHeight])); o.observe(el); return () => o.disconnect(); }, [p.id]);
  const go = (i: number): void => {
    const el = box.current!, top = i * ROW;
    setActive(rows[i].path);
    if (top < el.scrollTop) el.scrollTop = top; else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
    requestAnimationFrame(() => reveal(el.querySelector('.active')));
  };
  const act = (x: Row): void => { if (x.folder) toggle(x); else if (!x.note) show(x.path); };
  const menu = (e: { clientX: number; clientY: number; preventDefault(): void }, x?: Row): void => { if (x && !x.note) showMenu(e, fileMenu(p.id, x.path, x.folder)); else e.preventDefault(); };
  const onKey = (e: React.KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || at < 0) return;
    const now = Date.now(), going = now - typed.current.at < 700;
    if (e.key.length === 1 && (e.key !== ' ' || going)) {
      e.preventDefault(); typed.current = { text: (going ? typed.current.text : '') + e.key, at: now };
      const i = seek(rows, at, typed.current.text); if (i >= 0) go(i);
      return;
    }
    const m = press(rows, at, e.key, Math.max(1, Math.floor(view[1] / ROW) - 1));
    if (!m) return;
    e.preventDefault();
    if ('to' in m) go(m.to); else act(rows['toggle' in m ? m.toggle : m.run]);
  };
  const rowAt = (e: React.MouseEvent): number => Number((e.target as HTMLElement).closest<HTMLElement>('[data-i]')?.dataset.i ?? -1);
  const from = Math.max(0, Math.floor(view[0] / ROW) - SPARE), to = Math.min(rows.length, Math.ceil((view[0] + view[1]) / ROW) + SPARE), seen = rows.slice(from, to).map((_, i) => from + i);
  if (at >= 0 && (at < from || at >= to)) seen.push(at);
  return (
    <div className="file-tree" ref={box} role="tree" tabIndex={0} aria-label={t('files.tree', { name: p.name })} aria-activedescendant={at >= 0 ? `file-${p.id}-${at}` : undefined} onKeyDown={onKey}
      onScroll={(e) => { scrolled.set(p.id, e.currentTarget.scrollTop); setView([e.currentTarget.scrollTop, e.currentTarget.clientHeight]); }}
      onClick={(e) => { const x = rows[rowAt(e)]; if (!x) return; setActive(x.path); if (mod(e) && !x.folder && !x.note) openFile(p.id, x.path, { side: true }); else if (e.detail < 2) act(x); }}
      onDoubleClick={(e) => { const x = rows[rowAt(e)]; if (x && !x.folder && !x.note) openFile(p.id, x.path); }}
      onContextMenu={(e) => {
        const i = rowAt(e);
        if (i >= 0) { setActive(rows[i].path); menu(e, rows[i]); return; }
        // Von der Tastatur kommt es auf dem Baum an und gilt der Zeile mit dem Fokus
        const b = box.current!.querySelector('.active')?.getBoundingClientRect();
        menu({ clientX: (b?.left ?? 0) + 40, clientY: b?.bottom ?? 0, preventDefault: () => e.preventDefault() }, e.target === e.currentTarget && e.button !== 2 ? rows[at] : undefined);
      }}>
      <div className="file-rows" role="presentation" style={{ height: rows.length * ROW }}>{seen.map((i) => { const x = rows[i]; return (
        <div key={x.path} id={`file-${p.id}-${i}`} data-i={i} role="treeitem" aria-level={x.level} aria-posinset={x.pos} aria-setsize={x.of} aria-expanded={x.folder ? x.open : undefined} aria-selected={x.path === shown} title={x.note ? undefined : x.path}
          className={`file-row ${i === at ? 'active' : ''} ${x.quiet ? 'quiet-dir' : ''} ${x.note ? 'is-note' : ''}`} style={{ top: i * ROW, paddingLeft: 6 + (x.level - 1) * 14 }}>
          <span className="fold">{x.folder && <Icon n={x.open ? 'down' : 'chevron'} size={12} />}</span>
          {x.note ? <span className="name">{t(NOTE[x.note], x.n ? { n: x.n } : undefined)}</span> : <><Icon n={x.folder ? 'folder' : KIND_ICON[viewOf(x.name)] ?? 'doc'} /><span className="name">{x.name}</span>{x.link && <span className="is-link" title={t('files.link')}><Icon n="links" size={12} /><span className="sr">{t('files.link')}</span></span>}</>}
        </div>); })}</div>
    </div>
  );
}

/* ---------------------------------------------------------------- Eine Datei */

/** show = Eine andere Datei an ihrer Stelle zeigen. Fehlt im eigenen Tab */
function FileOf({ projectId, path, lead, tail, show }: { projectId: string; path: string; lead?: ReactNode; tail?: ReactNode; show?: (path: string) => void }) {
  useStore(); useFolders();
  const r = rightsOf(projectId), dir = parentOf(path), name = basename(path), f = folderOf(projectId, dir), last = useRef<FileEntry | undefined>(undefined);
  // In einem riesigen Ordner steht nicht jede Datei in der Liste
  const e = f?.list?.entries.find((x) => x.name === name && !x.folder) ?? (f?.list?.rest ? { name, folder: false, size: -1, at: 0 } : undefined);
  const read = useCallback(() => api.fileText(projectId, path), [projectId, path]), gone = !!f?.list && !e;
  if (e) last.current = e;
  const x = e ?? last.current, why = whyNoFiles(r, !!x);
  if (why) return why;
  if (!x) return gone ? <Empty title={t('files.gone')}>{t('files.goneText')}</Empty> : f?.bad ? <Empty title={t('files.failed')} action={<Button onClick={() => void look(projectId, dir)}>{t('files.again')}</Button>}>{t('files.failedText')}</Empty> : null;
  const twin = twinOf(name, f?.list?.entries.map((v) => v.name) ?? []), at = joined(dir, twin ?? ''), can = r.files && !gone, open = can ? () => api.openFile(projectId, path) : undefined;
  return (
    <FileView lead={lead} note={[x.size >= 0 && bytes(x.size), x.at && dateTime(x.at)].filter(Boolean).join(', ')} warn={gone ? t('files.goneStill') : undefined}
      f={{ id: path, projectId, name, path, view: viewOf(name), size: x.size, at: x.at, src: wb(wbPath(projectId, path, x.at)), page: fileAddress(projectId, path), read: can ? read : undefined, open }}
      twin={twin ? { name: twin, show: () => (show ? show(at) : openFile(projectId, at)) } : undefined}
      actions={<>{tail}{show && can && <IconButton n="split" label={t('menus.openBeside')} onClick={() => openFile(projectId, path, { side: true })} />}{open && <IconButton n="external" label={t(r.far ? 'menus.openCopy' : 'menus.openDefault')} onClick={open} />}<IconButton n="dots" label={t('common.moreAbout', { name })} onClick={(v) => showMenu(v, fileMenu(projectId, path, false))} /></>} />
  );
}

export function FilePane({ params, api: panel }: IDockviewPanelProps<{ projectId: string; path: string }>) {
  const { state: s } = useStore(), { projectId, path } = params, r = rightsOf(projectId), p = s.projects.find((x) => x.id === projectId), on = useVisible(panel) && r.files;
  useWatch(projectId, [parentOf(path)], on && !!p);
  if (!p) return <div className="pane"><Empty title={t(r.far ? 'project.farAway' : 'project.gone')}>{r.far ? t('project.farAwayText', { name: r.pc }) : t('project.goneText')}</Empty></div>;
  return <div className="pane"><FileOf projectId={projectId} path={path} lead={<Token p={p} size={20} />} tail={<><PeerName p={p} />{r.files && plainPath(path) && <Button kind="quiet" icon="give" title={t('media.giveAgent')} onClick={() => givePath(projectId, path)}>{t('media.giveAgent')}</Button>}{!r.far && <IconButton n="folder" label={t('media.showInExplorer')} onClick={() => api.revealPath(path)} />}</>} /></div>;
}
