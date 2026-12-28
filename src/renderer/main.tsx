import { Component, useCallback, useEffect, useRef, useState, type ComponentType, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { DockviewReact, type DockviewReadyEvent, type IDockviewHeaderActionsProps, type IDockviewPanelHeaderProps } from 'dockview-react';
import 'dockview-react/dist/styles/dockview.css';
import '@xterm/xterm/css/xterm.css';
import './styles.css';
import './modell.css';
import './gespraech.css';
import { getLang, num, t } from '../shared/i18n';
import { keysOf, setSystem, shortcutFor } from '../shared/tasten';
import { T } from './T';
import { api, isBusy, isDemo, needsYou, sessionById, setState, setUi, showDialog, showMenu, state, toast, ui, useStore } from './store';
import { Button, IconButton, Kbd, Menu, StatusIcon, Toasts, Token } from './bits';
import { Icon } from './icons';
import { closePanel, dock, focusPane, nameTabs, openAsset, openFile, openHome, openMeeting, openProject, openRecorder, openRemote, openSession, openShell, openUsage, openUrl, nameShell, reopen, reportViewing, setDock, switchView } from './dock-api';
import { moved } from './senden';
import { wireDrop } from './drag';
import { setFontSize, startTerminals, stillThere, termOf } from './terminals';
import { Sidebar } from './Sidebar';
import { Palette } from './Palette';
import { Dialogs } from './Dialogs';
import { SessionPane, ShellPane } from './SessionPane';
import { BrowserPane } from './BrowserPane';
import { FilePane } from './FilesPane';
import { ProjectPane } from './ProjectPane';
import { AssetPane, MeetingPane, RecorderPane } from './MediaPanes';
import { HomePane } from './HomePane';
import { RemoteButton, RemotePane } from './RemotePane';
import { UsageLine, UsagePane } from './UsagePane';
import { peerOf } from '../shared/peer';
import { sessionMenu } from './menus';
import { clock, gb, withKeys } from './format';
import { isMac, mod, setRecording } from './system';
import { showRecorded } from './recorded';

/** Ein Fehler in einem Bereich soll nur diesen Bereich treffen. Die Terminals laufen im Hauptprozess ohnehin weiter. */
class Guard extends Component<{ children: ReactNode }, { bad: string }> {
  state = { bad: '' };
  static getDerivedStateFromError(e: Error) { return { bad: e.message || String(e) }; }
  componentDidCatch(e: Error) { console.error('Bereich:', e); }
  render() { return this.state.bad ? <Broken error={this.state.bad} again={() => this.setState({ bad: '' })} /> : this.props.children; }
}
function Broken({ error, again }: { error: string; again: () => void }) {
  useStore();
  return <div className="pane"><div className="empty" role="alert"><h3>{t('common.broken')}</h3><p>{t('common.brokenText', { error })}</p><Button onClick={again}>{t('common.brokenRetry')}</Button></div></div>;
}
const guard = (C: ComponentType<any>) => (props: object) => <Guard><C {...props} /></Guard>;
const components = Object.fromEntries(Object.entries({ home: HomePane, session: SessionPane, shell: ShellPane, browser: BrowserPane, project: ProjectPane, file: FilePane, asset: AssetPane, meeting: MeetingPane, recorder: RecorderPane, remote: RemotePane, usage: UsagePane }).map(([k, C]) => [k, guard(C)]));
const TAB_ICON: Record<string, string> = { home: 'board', shell: 'terminal', browser: 'sitebin', project: 'folder', file: 'doc', asset: 'assets', meeting: 'sound', recorder: 'meetings', remote: 'connect', usage: 'chart' };

function Tab({ api: panel, params, containerApi }: IDockviewPanelHeaderProps<{ sessionId?: string; projectId?: string }>) {
  const { state: s } = useStore();
  const [title, setTitle] = useState(panel.title);
  useEffect(() => { const d = panel.onDidTitleChange((e) => setTitle(e.title)); return () => d.dispose(); }, [panel]);
  const x = params.sessionId ? s.sessions.find((v) => v.id === params.sessionId) : undefined, p = s.projects.find((v) => v.id === (x?.projectId ?? params.projectId));
  const text = x?.title ?? title ?? '';
  const me = () => containerApi.getPanel(panel.id);
  return (
    <div className="tab" title={p ? `${p.name}\n${text}` : text} onAuxClick={(e) => { if (e.button === 1) { const m = me(); if (m) closePanel(m); } }}
      onContextMenu={(e) => showMenu(e, [{ label: t('common.closeTab'), run: () => { const m = me(); if (m) closePanel(m); } }, { label: t('common.closeOtherTabs'), run: () => { for (const o of [...panel.group.panels]) if (o.id !== panel.id) closePanel(o); } }, { label: t('common.splitRight'), run: () => { me()?.api.moveTo({ group: panel.group, position: 'right' }); } }, ...(x ? [null, ...sessionMenu(x)] : [])])}>
      {p && <Token p={p} size={14} />}
      {x ? <StatusIcon s={x} /> : panel.component === 'recorder' && s.recorder.recording ? <span className="rec-dot" /> : <Icon n={TAB_ICON[panel.component] ?? 'doc'} size={14} />}
      <span className="tab-title">{text}</span>
      <span className="tab-close" aria-hidden="true" title={withKeys('common.closeTabTip', keysOf('closeTab')).label} onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); const m = me(); if (m) closePanel(m); }}><Icon n="close" size={12} /></span>
    </div>
  );
}

function GroupActions({ activePanel, group }: IDockviewHeaderActionsProps) {
  useStore();
  return <div className="group-actions"><IconButton n="split" {...withKeys('common.splitTip', keysOf('split'))} disabled={group.panels.length < 2} onClick={() => activePanel?.api.moveTo({ group, position: 'right' })} /></div>;
}

const THEME = { name: 'werkbank', className: 'dock-theme' };
function Watermark() {
  useStore();
  return <div className="watermark"><p>{t('common.nothingOpen')}</p><Button onClick={openHome} icon="board">{t('common.toBoard')}</Button><p className="soft"><T k="common.jumpHint" p={{ keys: <Kbd k={keysOf('jump')} /> }} /></p></div>;
}

function TitleBar() {
  const { state: s, ui: u } = useStore();
  const live = s.sessions.filter((x) => x.live && !peerOf(x.id)), mem = live.reduce((n, x) => n + (x.live!.memMB ?? 0), 0), working = live.filter(isBusy).length;
  const r = s.recorder, settings = keysOf('settings');
  return (
    <header className="titlebar">
      {isDemo && isMac() && <span className="ampel" aria-hidden="true"><i /><i /><i /></span>}
      <IconButton n="sidebar" {...withKeys('common.sidebarTip', keysOf('sidebar'))} active={u.sidebarOpen} onClick={() => setUi({ sidebarOpen: !u.sidebarOpen })} />
      <h1>Werkbank</h1>
      <span className="drag" />
      {s.indexing < 1 && <span className="index-note" role="status">{t('common.indexing', { percent: Math.round(s.indexing * 100) })}<i style={{ transform: `scaleX(${s.indexing})` }} /></span>}
      {r.recording && <button className="on-air-btn" onClick={() => openRecorder(r.projectId)}><span className="rec-dot" />{t('common.recordingFor', { time: clock(r.t) })}</button>}
      {live.length > 0 && <button className="mem" onClick={() => showDialog({ kind: 'tidy' })} title={t('common.tidyUpTip')}><T k="common.openCount" p={{ n: <strong>{num(live.length)}</strong> }} />{working ? <>, <T k="common.workingCount" p={{ n: <strong>{num(working)}</strong> }} /></> : ''}{mem ? <>, <strong>{gb(mem)}</strong></> : ''}<span>{t('common.tidyUp')}</span></button>}
      <RemoteButton open={openRemote} />
      <IconButton n="keys" {...withKeys('common.keysTip', keysOf('keys'))} onClick={() => showDialog({ kind: 'keys' })} />
      <IconButton n="gear" {...(settings.length ? withKeys('common.settingsTip', settings) : { label: t('common.settings') })} onClick={() => showDialog({ kind: 'settings' })} />
    </header>
  );
}

function useTheme(): void {
  const { state: s } = useStore();
  const [sys, setSys] = useState(matchMedia('(prefers-color-scheme: dark)').matches);
  useEffect(() => { const m = matchMedia('(prefers-color-scheme: dark)'), f = () => setSys(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  const dark = s.settings.theme === 'nacht' || (s.settings.theme === 'auto' && sys);
  useEffect(() => { document.documentElement.dataset.theme = dark ? 'nacht' : 'tag'; api.setTheme(dark); }, [dark]);
  useEffect(() => setFontSize(s.settings.fontSize), [s.settings.fontSize]);
}

/** Zahl am Taskleistensymbol: gezeichnet wie das gelbe Schild in der Leiste. */
function useBadge(): void {
  const { state: s } = useStore();
  const n = s.sessions.filter((x) => x.attention).length;
  useEffect(() => {
    const c = document.createElement('canvas'); c.width = c.height = 32;
    const g = c.getContext('2d');
    if (g) { g.fillStyle = '#FFD02B'; g.beginPath(); g.roundRect(0, 2, 32, 28, 8); g.fill(); g.fillStyle = '#1C1902'; g.font = `700 ${n > 9 ? 21 : 25}px Bahnschrift, "Segoe UI", sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(n > 99 ? '99' : String(n), 16, 18); }
    api.badge(n, c.toDataURL());
    document.title = n ? `(${n}) Werkbank` : 'Werkbank';
  }, [n, s.settings.notify]);
}

function App() {
  const { ui: u, state: s } = useStore();
  useTheme(); useBadge();
  const saveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const ready = useCallback((e: DockviewReadyEvent) => {
    setDock(e.api);
    void api.loadLayout().then((l) => {
      // Terminals ohne Prozess und laufende Aufnahmen lassen sich nicht wiederherstellen, alles andere schon
      try { if (l) e.api.fromJSON(l as any); } catch { e.api.clear(); }
      for (const p of [...e.api.panels]) { const x = (p.params ?? {}) as { ptyId?: string }; if ((p.id.startsWith('t:') && !stillThere(x.ptyId ?? '')) || p.id === 'recorder') p.api.close(); }
      if (!e.api.panels.length || state.lostAt || state.troubles.length) openHome();
      nameTabs();
      wireDrop(e.api);
      const save = () => { reportViewing(); clearTimeout(saveTimer.current); saveTimer.current = setTimeout(() => { saveTimer.current = undefined; api.saveLayout(e.api.toJSON()); }, 800); };
      // Wer gleich nach dem Umbauen schließt, soll ihn beim nächsten Start wiederfinden: Das Hauptprogramm holt sich vor dem Ende, was noch wartet
      (window as any).__layout = () => { if (saveTimer.current === undefined) return null; clearTimeout(saveTimer.current); saveTimer.current = undefined; return e.api.toJSON(); };
      // Öffnet ein Klick etwas daneben, ist jener Bereich vorne, die Tastatur aber noch hier. Dann merkt dockview nicht, wenn man hier weitermacht, und die Kürzel gälten drüben.
      let stay = false;
      const here = (x: Event) => {
        const p = e.api.panels.find((p) => p !== e.api.activePanel && p.view.content.element.contains(x.target as Node));
        if (p?.view.content.element.contains(document.activeElement)) { stay = true; p.api.setActive(); stay = false; }
      };
      document.addEventListener('pointerdown', here, true); document.addEventListener('focusin', here);
      e.api.onDidLayoutChange(save); e.api.onDidActivePanelChange(() => { save(); if (!stay) focusPane(); });
      reportViewing();
      (window as any).__dock = e.api;
    });
  }, []);
  useEffect(() => { reportViewing(); }, [s.sessions]);
  const lang = getLang();
  useEffect(nameTabs, [lang]);
  return (
    <div className="app">
      <a className="skip" href="#arbeit" onClick={(e) => { e.preventDefault(); document.getElementById('arbeit')?.focus(); }}>{t('common.skip')}</a>
      <TitleBar />
      <div className="body">
        {u.sidebarOpen && <Sidebar />}
        <main className="dock" id="arbeit" tabIndex={-1}><DockviewReact className="dock-view" theme={THEME} components={components as any} defaultTabComponent={Tab as any} rightHeaderActionsComponent={GroupActions} watermarkComponent={Watermark} onReady={ready} disableFloatingGroups defaultRenderer="always" scrollbars="native" /></main>
      </div>
      <UsageLine />
      {u.palette && <Palette />}
      <Dialogs /><Menu /><Toasts />
      {u.dropHint && <p className="drop-hint" role="status">{u.dropHint}</p>}
    </div>
  );
}

function next(): void {
  const l = needsYou(state.sessions).filter((x) => x.id !== ui.active.sessionId);
  if (l[0]) openSession(l[0].id); else toast(t('common.nothingWaiting'));
}
/** F6 wechselt zwischen Leiste und Arbeitsfläche. Nötig, weil Tab im Terminal dem Terminal gehört. */
function switchPane(): void {
  const side = document.querySelector<HTMLElement>('.sidebar');
  if (side && !side.contains(document.activeElement)) { (side.querySelector<HTMLElement>('.row.current [data-row]') ?? side.querySelector<HTMLElement>('[data-row]'))?.focus(); return; }
  const p = dock?.activePanel, x = p?.params as { ptyId?: string; sessionId?: string } | undefined, t = termOf(x?.ptyId ?? (x?.sessionId ? sessionById(x.sessionId)?.ptyId : '') ?? '');
  if (t?.el.isConnected) t.term.focus(); else (document.querySelector<HTMLElement>('.dv-render-overlay:not([style*="hidden"]) .pane :is(textarea, [tabindex="0"], button)') ?? document.getElementById('arbeit'))?.focus();
}
/** Sucht dort, wo man gerade ist: im Tab, in der Liste oder über alle Sitzungen. */
function findHere(): void {
  const p = dock?.activePanel;
  if (p && /^(session|shell|browser)$/.test(p.api.component)) { setUi({ find: { panel: p.id, n: (ui.find?.n ?? 0) + 1 } }); return; }
  const f = p?.view.content.element.querySelector<HTMLInputElement>('.filter');
  if (f) { f.focus(); f.select(); } else setUi({ palette: true });
}
function fontBy(d: number): void { const n = d ? Math.max(9, Math.min(24, state.settings.fontSize + d)) : 14; api.saveSettings({ fontSize: n }); toast(t('common.fontSize', { n })); }
function shortcut(name: string): void {
  if (document.querySelector('dialog[open]') && name !== 'jump' && name !== 'next') return;
  if (name === 'jump') setUi({ palette: !ui.palette, dialog: null, menu: null });
  else if (name === 'next') next();
  else if (name === 'home') openHome();
  else if (name === 'keys') showDialog({ kind: 'keys' });
  else if (name === 'settings') showDialog({ kind: 'settings' });
  else if (name === 'find') findHere();
  else if (name === 'bigger') fontBy(1); else if (name === 'smaller') fontBy(-1); else if (name === 'normal') fontBy(0);
  else if (name === 'pane') switchPane();
  else if (name === 'sidebar') setUi({ sidebarOpen: !ui.sidebarOpen });
  else if (name === 'new') { const id = ui.active.projectId ?? state.projects[0]?.id; if (id) showDialog({ kind: 'newAgent', projectId: id }); }
  else if (!dock) return;
  else if (name === 'closeTab') { if (dock.activePanel) closePanel(dock.activePanel); }
  else if (name === 'split') { const p = dock.activePanel; if (p && p.group.panels.length > 1) p.api.moveTo({ group: p.group, position: 'right' }); }
  else if (name === 'view') switchView();
  else if (name === 'reopen') reopen();
  else if (name.startsWith('tab')) { const l = dock.activeGroup?.panels ?? [], n = Number(name.slice(3)); (n === 9 ? l.at(-1) : l[n - 1])?.api.setActive(); }
  else if (name === 'nextTab') dock.moveToNext({ includePanel: true });
  else if (name === 'prevTab') dock.moveToPrevious({ includePanel: true });
}

async function boot(): Promise<void> {
  // Vor dem ersten Text: Tasten, Wörter, Schriften und Titelleiste hängen davon ab
  setSystem(api.system()); setRecording(api.recording()); document.documentElement.dataset.system = api.system();
  api.onPatch((p) => { if (state) setState(p); });
  setState(await api.state());
  await startTerminals();
  api.onToast((kind, text) => toast(text, kind));
  api.onShortcut(shortcut);
  api.onOpenSession((id) => openSession(id));
  // Außerhalb des Terminals sucht auch Strg+F; im Terminal gehört die Taste dem Programm darin. Am Mac ist es ⌘F, und das gilt überall
  addEventListener('keydown', (e) => { if (mod(e) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && !(e.target as HTMLElement).closest?.('.term-host')) { e.preventDefault(); shortcut('find'); } });
  api.onPreview((uid, jpg) => setUi({ previews: { ...ui.previews, [uid]: jpg } }));
  api.onJoinLink((link) => showDialog({ kind: 'join', link }));
  api.onRecorded((id, projectId) => {
    const done = (): void => dock?.getPanel('recorder')?.api.close();
    showRecorded({
      listed: () => state.meetings.some((m) => m.id === id), recording: () => state.recorder.recording, open: () => { done(); openMeeting(id); },
      page: () => {
        done(); openProject(projectId, 'meetings');
        const p = dock?.activePanel;
        return () => !!p && dock?.activePanel === p && p.params?.section === 'meetings' && !document.querySelector('dialog[open], .palette');
      },
    });
  });
  api.onOpenUrl((url) => { const p = dock?.activePanel?.params as { projectId?: string } | undefined; openUrl(p?.projectId ?? ui.active.projectId ?? '', url); });
  // Nach /clear hat dasselbe Terminal eine neue Sitzungsnummer: Der Tab zieht mit
  const known = new Map<string, string>();
  api.onTermInfo((t) => {
    if (t.kind === 'shell' && !known.has(t.id)) nameShell(t.id, t.name);
    const old = known.get(t.id); known.set(t.id, t.sessionId);
    if (t.kind === 'claude' && old && old !== t.sessionId) moved(old, t.sessionId);
    if (t.kind === 'claude' && old && old !== t.sessionId) dock?.panels.find((p) => (p.params as any)?.sessionId === old)?.api.updateParameters({ sessionId: t.sessionId, projectId: t.projectId, ptyId: t.id });
  });
  // In der Vorschau gibt es keinen Hauptprozess, der die Tasten vor der Seite sieht
  if (isDemo) addEventListener('keydown', (e) => { const name = e.defaultPrevented ? '' : shortcutFor({ key: e.key, code: e.code, control: e.ctrlKey, shift: e.shiftKey, alt: e.altKey, meta: e.metaKey }); if (name) { e.preventDefault(); shortcut(name); } });
  (window as any).__werkbank = { termSize: (id: string) => { const t = termOf(id); return t && { cols: t.term.cols, rows: t.term.rows, sizedBy: t.sizedBy }; },
    termText: (id: string, all = false) => { const b = termOf(id)?.term.buffer.active, from = all ? 0 : b?.baseY ?? 0; return b ? Array.from({ length: all ? b.length : termOf(id)!.term.rows }, (_, i) => b.getLine(from + i)?.translateToString(true) ?? '') : []; }, openSession, openProject, openShell, openRecorder, openMeeting, openHome, openRemote, openUsage, openUrl, openAsset, openFile, showDialog, setUi, sessionById, state: () => state, dock: () => dock };
  createRoot(document.getElementById('root')!).render(<App />);
}
void boot();
