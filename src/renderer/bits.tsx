/** Kleine Bausteine, die überall vorkommen. */
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { t, type Msg } from '../shared/i18n';
import type { Project, Session } from '../shared/types';
import { Icon } from './icons';
import { PeerDot } from './RemotePane';
import { setUi, showDialog, toast, useStore, api, type MenuItem } from './store';
import { ICON_BUSY } from '../shared/title';
import { age, keys, spoken } from './format';
import { isMac } from './system';

/** Die Projektmarke: gelochte Emaille-Scheibe mit zwei eingeschlagenen Buchstaben. */
export function Token({ p, size = 24 }: { p?: Pick<Project, 'hue' | 'mark'> & Partial<Pick<Project, 'peer' | 'offline'>>; size?: number }) {
  const small = size < 18;
  return (
    <span className="token" data-hue={p?.hue ?? 0} style={{ width: size, height: size, fontSize: size * 0.43 }} aria-hidden="true">
      <svg viewBox="0 0 24 24" width={size} height={size}><path fillRule="evenodd" d={small ? 'M12 0a12 12 0 1 0 0 24 12 12 0 0 0 0-24Zm0 4.2a3.4 3.4 0 1 1 0 6.8 3.4 3.4 0 0 1 0-6.8Z' : 'M12 0a12 12 0 1 0 0 24 12 12 0 0 0 0-24Zm0 2.1a1.75 1.75 0 1 1 0 3.5 1.75 1.75 0 0 1 0-3.5Z'} /></svg>
      {!small && <b>{p?.mark ?? '?'}</b>}
      <PeerDot p={p} size={size} />
    </span>
  );
}

/** Dasselbe Zeichen, das Claude Code in den Tab schreibt. Während der Arbeit wechselt es wie dort zwischen ◐ und ◑. */
export function StatusIcon({ s }: { s: Session }) {
  const busy = ICON_BUSY.includes(s.icon) || s.live?.status === 'starting';
  const cls = !s.live ? 'parked' : busy ? 'busy' : s.attention || s.live.status === 'waiting' ? 'needs' : s.live.status;
  return <span className={`status ${cls}`} aria-hidden="true">{busy ? <><i>{ICON_BUSY[0]}</i><i>{ICON_BUSY[1]}</i></> : <i>{s.icon + '\uFE0E'}</i>}</span>;
}

/** Aktualisiert sich selbst, damit „4 min“ nicht stehen bleibt. */
export function Age({ at }: { at: number }) {
  const [, tick] = useState(0);
  useEffect(() => { const timer = setInterval(() => tick((n) => n + 1), 30_000); return () => clearInterval(timer); }, []);
  return <time className="age" dateTime={at ? new Date(at).toISOString() : undefined}>{age(at)}</time>;
}

export function IconButton({ n, label, say, onClick, active, disabled, className = '', mouseOnly }: { n: string; label: string; /** Zum Vorlesen, wenn label Zeichen wie ⌘ enthält */ say?: string; onClick: (e: React.MouseEvent) => void; active?: boolean; disabled?: boolean; className?: string; /** Abkürzung für die Maus; mit der Tastatur geht dasselbe über das Kontextmenü der Zeile */ mouseOnly?: boolean }) {
  return <button type="button" className={`icon-btn ${className}`} title={label} aria-label={say ?? label} aria-pressed={active} tabIndex={mouseOnly ? -1 : undefined} disabled={disabled} onClick={onClick}><Icon n={n} /></button>;
}

/** Tasten im laufenden Text. Zeichen wie ⌘ bekommen einen Namen zum Vorlesen. */
export function KeyText({ k }: { k: string[] }) {
  const seen = keys(...k), said = spoken(...k);
  return seen === said ? <>{seen}</> : <><span aria-hidden="true">{seen}</span><span className="sr">{said}</span></>;
}
/** Dieselben als Taste gezeichnet, mehrere Möglichkeiten durch Beistrich getrennt. Ohne Zeichen bleibt es ein einziger Text, sonst rückten die Buchstaben um Bruchteile eines Punkts */
export function Kbd({ k, title }: { k: string[] | string[][]; title?: string }) {
  const all = (Array.isArray(k[0]) ? k : [k]) as string[][];
  return <kbd title={title}>{isMac() ? all.map((x, i) => <Fragment key={i}>{i > 0 && ', '}<KeyText k={x} /></Fragment>) : all.map((x) => keys(...x)).join(', ')}</kbd>;
}

export function Button({ children, onClick, kind = 'plain', icon, disabled, type = 'button', title }: { children: ReactNode; onClick?: (e: React.MouseEvent) => void; kind?: 'plain' | 'main' | 'danger' | 'quiet'; icon?: string; disabled?: boolean; type?: 'button' | 'submit'; title?: string }) {
  return <button type={type} className={`btn ${kind}`} onClick={onClick} disabled={disabled} title={title}>{icon && <Icon n={icon} />}<span>{children}</span></button>;
}

export function Dialog({ title, children, footer, onSubmit, wide }: { title: string; children: ReactNode; footer: ReactNode; onSubmit?: () => void; wide?: boolean | 'extra' }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current; d?.showModal(); (d?.querySelector<HTMLElement>('[data-focus]') ?? d?.querySelector<HTMLElement>('.dialog-body input, .dialog-body select') ?? d?.querySelector<HTMLElement>('button[type=submit]'))?.focus(); }, []);
  return (
    <dialog ref={ref} className={`dialog ${wide ? 'wide' : ''} ${wide === 'extra' ? 'extra' : ''}`} aria-labelledby="dialog-title" onClose={() => showDialog(null)} onMouseDown={(e) => { if (e.target === ref.current) ref.current?.close(); }}>
      <form onSubmit={(e) => { e.preventDefault(); onSubmit?.(); }}>
        <header><h2 id="dialog-title">{title}</h2><IconButton n="close" label={t('common.close')} onClick={() => ref.current?.close()} /></header>
        <div className="dialog-body">{children}</div>
        <footer>{footer}</footer>
      </form>
    </dialog>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><h3>{title}</h3>{children && <p>{children}</p>}{action}</div>;
}

export function Menu() {
  const { ui } = useStore();
  const ref = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState({ left: 0, top: 0 });
  const m = ui.menu;
  useLayoutEffect(() => {
    if (!m || !ref.current) return;
    const r = ref.current.getBoundingClientRect();
    setPos({ left: Math.max(6, Math.min(m.x, innerWidth - r.width - 6)), top: Math.max(6, Math.min(m.y, innerHeight - r.height - 6)) });
    const before = document.activeElement as HTMLElement | null;
    ref.current.querySelector('button')?.focus();
    return () => before?.focus?.();
  }, [m]);
  if (!m) return null;
  const close = () => setUi({ menu: null });
  const run = (i: MenuItem) => { close(); i.run(); };
  const move = (d: number) => { const b = [...ref.current!.querySelectorAll('button')], i = b.indexOf(document.activeElement as HTMLButtonElement); b[(i + d + b.length) % b.length]?.focus(); };
  return (
    <section aria-label={t('common.contextMenu')} className="menu-layer" onMouseDown={(e) => { if (e.target === e.currentTarget) close(); }} onContextMenu={(e) => { e.preventDefault(); close(); }}>
      <div ref={ref} className="menu" role="menu" style={pos} onKeyDown={(e) => { if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); close(); } if (e.key === 'ArrowDown') { e.preventDefault(); move(1); } if (e.key === 'ArrowUp') { e.preventDefault(); move(-1); } }}>
        {m.items.map((i, n) => i === null ? <hr key={n} /> : <button key={n} role={i.checked === undefined ? 'menuitem' : 'menuitemcheckbox'} aria-checked={i.checked} className={i.danger ? 'danger' : ''} onClick={() => run(i)}><span>{i.label}</span>{i.checked && <Icon n="check" />}{i.hint && <kbd>{i.hint}</kbd>}</button>)}
      </div>
    </section>
  );
}

export function Toasts() {
  const { ui } = useStore();
  return <div className="toasts" role="status" aria-live="polite">{ui.toasts.map((m) => <div key={m.id} className={`toast ${m.kind}`}><span>{m.text}</span>{m.action && <button className="text-btn" onClick={() => { setUi({ toasts: ui.toasts.filter((x) => x.id !== m.id) }); m.action!.run(); }}>{m.action.label}</button>}<IconButton n="close" label={t('common.closeMessage')} onClick={() => setUi({ toasts: ui.toasts.filter((x) => x.id !== m.id) })} /></div>)}</div>;
}

export function copyText(text: string, what: Msg = t('common.copied')): void { api.copy(text); toast(what); }

/** Pfeiltasten in Listen: springt zwischen den Hauptknöpfen der Zeilen. */
export function arrowNav(e: React.KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  const list = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-row]')].filter((x) => x.offsetParent);
  const i = list.indexOf(document.activeElement as HTMLElement);
  if (i < 0) return;
  e.preventDefault();
  list[Math.max(0, Math.min(list.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1)))]?.focus();
}
