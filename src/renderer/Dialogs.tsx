import { useEffect, useMemo, useRef, useState } from 'react';
import { LANGS, locale, t, type Key } from '../shared/i18n';
import type { Session, Settings } from '../shared/types';
import { Button, Dialog, Field, IconButton, Kbd, KeyText, StatusIcon, Token } from './bits';
import { Icon } from './icons';
import { canCreateOn, JoinDialog, peerFor, PeerFolders, PeerName } from './RemotePane';
import { PlanDialog } from './PlanPane';
import { rightsOf, whyNot } from './rights';
import { peerKey, peerOf, withPeer } from '../shared/peer';
import { api, showDialog, toast, useStore } from './store';
import { openRemote, appNames, appsOf, giveTo, openProject, park, startAgent, wake } from './dock-api';
import { age, gb, keys, quote, statusText } from './format';
import { canRecord, isMac, isWindows, mod, modKey, RECORD_KEYS } from './system';
import { keysOf, type Shortcut } from '../shared/tasten';
import { basename } from '../shared/projects';
import { T } from './T';

/** Namen der zwölf Markenfarben, Reihenfolge wie data-hue */
const HUES: Key[] = ['dialogs.hueRed', 'dialogs.hueOrange', 'dialogs.hueBrown', 'dialogs.hueOlive', 'dialogs.hueGreen', 'dialogs.hueTeal', 'dialogs.hueLightBlue', 'dialogs.hueBlue', 'dialogs.hueViolet', 'dialogs.hueMagenta', 'dialogs.hueRaspberry', 'dialogs.hueSlate'];

const close = () => showDialog(null);
const Cancel = () => <Button onClick={close}>{t('common.cancel')}</Button>;

export function Dialogs() {
  const { ui } = useStore(), d = ui.dialog;
  if (!d) return null;
  switch (d.kind) {
    case 'newAgent': return <NewAgent key={d.projectId} projectId={d.projectId} prompt={d.prompt} cwd={d.cwd} />;
    case 'newProject': return <NewProject />;
    case 'join': return <JoinDialog key={d.link} link={d.link} onLeave={openRemote} />;
    case 'project': return <EditProject id={d.projectId} />;
    case 'give': return <Give projectId={d.projectId} text={d.text} what={d.what} asset={d.asset} samePc={d.samePc} />;
    case 'tidy': return <Tidy />;
    case 'settings': return <SettingsDialog />;
    case 'keys': return <Keys />;
    case 'site': return <SiteDialog projectId={d.projectId} id={d.id} />;
    case 'link': return <LinkDialog projectId={d.projectId} id={d.id} />;
    case 'contact': return <ContactDialog projectId={d.projectId} id={d.id} />;
    case 'plan': return <PlanDialog projectId={d.projectId} id={d.id} prompt={d.prompt} />;
    case 'move': return <Move sessionId={d.sessionId} />;
    case 'takeOver': return <TakeOver sessionId={d.sessionId} prompt={d.prompt} />;
  }
}

function NewAgent({ projectId, prompt: first, cwd: given }: { projectId: string; prompt?: string; cwd?: string }) {
  const { state: s } = useStore(), asked = rightsOf(projectId);
  // Ein mitgegebener Text kann Pfade nennen, und die gelten nur auf dem PC, von dem sie kommen
  const open = s.projects.filter((x) => rightsOf(x.id).work && (!first || peerOf(x.id) === peerOf(projectId))).sort((a, b) => a.name.localeCompare(b.name, locale()));
  const [pid, setPid] = useState(() => (asked.work ? projectId : open.filter((x) => !x.peer).sort((a, b) => b.lastActivity - a.lastActivity)[0]?.id ?? '')), [dirs, setDirs] = useState<string[]>([]), [cwd, setCwd] = useState(given ?? ''), [prompt, setPrompt] = useState(first ?? ''), [busy, setBusy] = useState(false), [browse, setBrowse] = useState(false);
  const p = s.projects.find((x) => x.id === pid), r = rightsOf(pid), peer = peerFor(p), ready = !!cwd && r.work && !busy;
  useEffect(() => { setBrowse(false); if (pid) void api.cwds(pid).then((l) => { setDirs(l); setCwd((c) => (c && c === given ? c : l[0] ?? p?.root ?? '')); }); }, [pid]);
  const go = async () => { if (!ready) return; setBusy(true); if (await startAgent(pid, cwd, prompt)) close(); else setBusy(false); };
  const pcs = [{ name: t('remote.thisPc'), list: open.filter((x) => !x.peer) }, ...s.remote.peers.map((x) => ({ name: x.name, list: open.filter((v) => v.peer && peerFor(v) === x) }))].filter((x) => x.list.length);
  const options = (l: typeof open) => l.map((x) => <option key={x.id} value={x.id}>{x.name}</option>);
  return (
    <Dialog title={t('dialogs.newAgent')} onSubmit={() => void go()} footer={<><span className="soft">{r.far ? t('dialogs.startsFar', { name: r.pc }) : s.settings.claudeArgs ? t('dialogs.startsWith', { args: s.settings.claudeArgs }) : t('dialogs.startsPlain')}</span><span className="grow" /><Cancel /><Button kind="main" type="submit" disabled={!ready}>{t('dialogs.start')}</Button></>}>
      {!asked.work && <p className="warn">{whyNot(asked)}</p>}
      {asked.work && !r.work && <p className="warn">{whyNot(r)}</p>}
      <Field label={t('common.project')}><select value={pid} onChange={(e) => setPid(e.target.value)}>{pcs.length > 1 || pcs[0]?.list[0]?.peer ? pcs.map((x) => <optgroup key={x.name} label={x.name}>{options(x.list)}</optgroup>) : options(open)}</select></Field>
      <fieldset className="folders"><legend>{t('dialogs.agentFolder')}</legend>
        {browse && peer ? <><PeerFolders key={pid} peer={peer} project={pid} start={cwd || p?.root} onChange={setCwd} /><Button onClick={() => { setBrowse(false); if (!cwd) setCwd(dirs[0] ?? ''); }}>{t('dialogs.knownFolders')}</Button></> : <>
          {[...new Set([...dirs, ...(cwd && !dirs.includes(cwd) ? [cwd] : [])])].slice(0, 9).map((d) => <label key={d}><input type="radio" name="cwd" checked={cwd === d} onChange={() => setCwd(d)} /><span><strong>{basename(d)}</strong><small>{d}</small></span></label>)}
          <Button icon="folder" onClick={() => { if (r.far) setBrowse(true); else void api.pickFolder(cwd || p?.root).then((d) => { if (d) setCwd(d); }); }}>{t('dialogs.otherFolder')}</Button></>}</fieldset>
      <Field label={t('dialogs.firstTask')} hint={t('dialogs.firstTaskHint')}><textarea rows={4} data-focus value={prompt} onChange={(e) => setPrompt(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && mod(e)) { e.preventDefault(); void go(); } }} /></Field>
    </Dialog>
  );
}

function NewProject() {
  const { state: s } = useStore(), far = canCreateOn(s.remote.peers), [pc, setPc] = useState(''), peer = far.find((x) => x.id === pc);
  const [root, setRoot] = useState(''), [name, setName] = useState(''), [named, setNamed] = useState(false);
  return (
    <Dialog title={t('dialogs.newProject')} onSubmit={() => { if (root) void api.createProject({ name, root: peer ? withPeer(peerKey(peer.id), root) : root }).then((id) => { close(); openProject(id); }); }} footer={<><span className="grow" /><Cancel /><Button kind="main" type="submit" disabled={!root}>{t('dialogs.create')}</Button></>}>
      {far.length > 0 && <Field label={t('remote.whichPc')}><select value={pc} onChange={(e) => { setPc(e.target.value); setRoot(''); }}><option value="">{t('remote.thisPc')}</option>{far.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>}
      {peer ? <fieldset><legend>{t('dialogs.folder')}</legend><PeerFolders key={peer.id} peer={peer} onChange={(dir) => { setRoot(dir); if (!named) setName(basename(dir)); }} /></fieldset> : <Field label={t('dialogs.folder')}><span className="pick"><input readOnly value={root} placeholder={t('dialogs.noFolder')} /><Button icon="folder" onClick={() => void api.pickFolder(isWindows() ? 'C:\\Projects' : s.settings.roots[0]).then((d) => { if (d) { setRoot(d); if (!name) setName(basename(d)); } })}>{t('dialogs.pickFolder')}</Button></span></Field>}
      <Field label={t('dialogs.name')}><input value={name} onChange={(e) => { setName(e.target.value); setNamed(!!e.target.value); }} /></Field>
      <p className="soft">{t('dialogs.projectsAppear')}</p>
    </Dialog>
  );
}

function EditProject({ id }: { id: string }) {
  const { state: s } = useStore(), p = s.projects.find((x) => x.id === id)!, r = rightsOf(id);
  const [name, setName] = useState(p.name), [hue, setHue] = useState(p.hue), [dirs, setDirs] = useState(p.dirs), title = name.trim() || p.name;
  // Bei einem anderen PC reist nur, was sich dort ändern soll; die Farbe ist Ansichtssache und bleibt hier
  const save = () => api.updateProject(id, r.far ? { hue, ...(r.work && title !== p.name ? { name: title } : {}) } : { name: title, hue, dirs });
  return (
    <Dialog title={t('dialogs.editProject')} onSubmit={() => { save(); close(); }} footer={<><span className="grow" /><Cancel /><Button kind="main" type="submit">{t('common.save')}</Button></>}>
      {r.work ? <Field label={t('dialogs.name')} hint={r.far && t('dialogs.farName', { name: r.pc })}><input data-focus value={name} onChange={(e) => setName(e.target.value)} /></Field> : <p className="peer-line"><strong>{p.name}</strong><PeerName p={p} /></p>}
      <fieldset className="hues"><legend>{t('dialogs.markColour')}</legend>{HUES.map((k, h) => <span key={h} title={t(k)}><input type="radio" name="hue" aria-label={t(k)} checked={hue === h} onChange={() => setHue(h)} /><Token p={{ hue: h, mark: p.mark }} size={34} /></span>)}</fieldset>
      {r.far && <p className="soft">{t('dialogs.farColour')}</p>}
      <fieldset className="folders"><legend>{r.far ? t('dialogs.farFolders', { name: r.pc }) : t('dialogs.projectFolders')}</legend><p className="path">{p.root}</p>
        {r.far ? p.dirs.map((d) => <p key={d} className="path">{d}</p>) : <>{dirs.map((d) => <p key={d} className="path">{d}<IconButton n="close" label={t('dialogs.removeFolder', { dir: d })} onClick={() => setDirs(dirs.filter((x) => x !== d))} /></p>)}
          <Button icon="plus" onClick={() => void api.pickFolder(p.root).then((d) => { if (d && !dirs.includes(d)) setDirs([...dirs, d]); })}>{t('dialogs.addFolder')}</Button></>}</fieldset>
    </Dialog>
  );
}

/** Wählt den Agent, in dessen Eingabe der Hinweis kommt. Bei einem Asset steht der Pfad erst danach fest: Er muss auf dem PC des Agents gelten. */
function Give({ projectId, text, what, asset, samePc }: { projectId: string; text: string; what: string; asset?: string; samePc?: boolean }) {
  const { state: s } = useStore(), [q, setQ] = useState(''), [busy, setBusy] = useState(''), near = rightsOf(projectId).work, alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const nameOf = new Map(s.projects.map((x) => [x.id, x.name])), words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = s.sessions.filter((x) => x.live?.where !== 'extern' && rightsOf(x.id).work && (!samePc || peerOf(x.id) === peerOf(projectId)) && words.every((w) => `${x.title} ${nameOf.get(x.projectId) ?? ''}`.toLowerCase().includes(w)));
  const own = all.filter((x) => x.projectId === projectId).slice(0, q ? 30 : 12), others = all.filter((x) => x.projectId !== projectId).slice(0, q ? 30 : Math.max(5, 12 - own.length));
  // Neu geht im selben Projekt. Darf ich dort nicht arbeiten, dann hier, mit einer Kopie des Assets auf diesem PC
  const here = near ? projectId : samePc ? '' : [...s.projects].filter((x) => !x.peer).sort((a, b) => b.lastActivity - a.lastActivity)[0]?.id ?? '';
  /** Wer den Dialog inzwischen geschlossen hat, will nicht mehr */
  const fetch = async (key: string, session?: string): Promise<string> => { if (!asset) return text; setBusy(key); const file = await api.assetFile(asset, session); if (!alive.current) return ''; setBusy(''); return file && quote(file); };
  const pick = async (x: Session) => { const v = await fetch(x.id, x.id); if (v) { close(); giveTo(x.id, v); } };
  const fresh = async () => { const v = await fetch('neu', near ? undefined : ''); if (v) showDialog({ kind: 'newAgent', projectId: here, prompt: v + '\n\n' }); };
  const row = (x: Session) => <li key={x.id}><button type="button" disabled={!!busy} onClick={() => void pick(x)}><StatusIcon s={x} /><strong>{x.title}</strong>{x.projectId !== projectId && <span className="give-where"><Token p={s.projects.find((v) => v.id === x.projectId)} size={18} />{nameOf.get(x.projectId)}<PeerName p={s.projects.find((v) => v.id === x.projectId)} sr /></span>}<span className="soft">{busy === x.id ? t('common.sending') : x.live ? statusText(x) : t('dialogs.parkedAge', { age: age(x.lastActivity) })}</span></button></li>;
  return (
    <Dialog title={t('dialogs.give')} footer={<><span className="soft">{t('dialogs.giveHint')}</span><span className="grow" /><Cancel /></>}>
      <p>{what}{asset && all.some((x) => peerOf(x.id) !== peerOf(asset)) && <span className="soft give-copy">{t('dialogs.giveCopy')}</span>}</p>
      <input type="search" placeholder={t('dialogs.giveSearch')} aria-label={t('dialogs.giveSearch')} value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="pick-list" aria-busy={!!busy} tabIndex={busy ? 0 : undefined}>
        <ul>{here && !q && <li><button type="button" data-focus disabled={!!busy} onClick={() => void fresh()}><Icon n="plus" /><strong>{t(near ? 'dialogs.newAgent' : 'dialogs.giveNewHere')}</strong>{busy === 'neu' && <span className="soft">{t('common.sending')}</span>}</button></li>}{own.map(row)}</ul>
        {others.length > 0 && <><h3>{t('dialogs.giveOthers')}</h3><ul>{others.map(row)}</ul></>}
        {!all.length && <p className="note">{t('dialogs.giveNone')}</p>}
      </div>
    </Dialog>
  );
}

/** „seit 3 h“ und „seit gestern“ sind in manchen Sprachen verschiedene Sätze. Die Grenze ist dieselbe wie in age(). */
const quiet = (at: number): string => { const ms = Date.now() - at; return t(ms < 60_000 ? 'dialogs.quietNow' : ms < 3600_000 || new Date(at).toDateString() === new Date().toDateString() ? 'dialogs.quietFor' : 'dialogs.quietSince', { age: age(at) }); };

/** Aufräumen: die Antwort auf vierzig offene Terminals. */
function Tidy() {
  const { state: s } = useStore();
  // Gezählt wird je PC: Speicher auf dem Büro-PC macht hier nichts frei
  const [pc, setPc] = useState(''), every = useMemo(() => s.sessions.filter((x) => x.live).sort((a, b) => a.lastActivity - b.lastActivity), [s.sessions]);
  const far = s.remote.peers.filter((x) => x.status === 'verbunden' && x.granted?.level === 'arbeiten' && every.some((v) => peerOf(v.id) === peerKey(x.id)));
  const rests = every.filter((x) => x.live!.status === 'idle' && !x.keep && !appsOf(x.id).length), live = every.filter((x) => peerOf(x.id) === pc);
  const calm = rests.filter((x) => peerOf(x.id) === pc), working = live.filter((x) => !calm.includes(x));
  const [off, setOff] = useState<Set<string>>(() => new Set(rests.filter((x) => Date.now() - x.lastActivity < 3600_000 || x.attention).map((x) => x.id)));
  const [busy, setBusy] = useState(false);
  const chosen = calm.filter((x) => !off.has(x.id)), sum = chosen.reduce((n, x) => n + (x.live!.memMB ?? 0), 0), total = live.reduce((n, x) => n + (x.live!.memMB ?? 0), 0);
  const go = async () => {
    setBusy(true);
    const here = chosen.filter((x) => x.live!.where === 'hier').map((x) => x.id), ext = chosen.filter((x) => x.live!.where === 'extern').map((x) => x.id);
    if (here.length) await park(here);
    const done = ext.length ? await api.endExternal(ext) : [];
    if (ext.length) toast(done.length === ext.length ? t('dialogs.tidyDone', { n: done.length }) : t('dialogs.tidyPartly', { n: done.length, total: ext.length }));
    close();
  };
  return (
    <Dialog wide title={t('dialogs.tidy')} onSubmit={() => void go()} footer={<><span className="grow" /><Cancel /><Button kind="main" type="submit" icon="park" disabled={!chosen.length || busy}>{busy ? t('dialogs.tidyBusy') : t('dialogs.tidyGo', { n: chosen.length, mem: gb(sum) })}</Button></>}>
      {far.length > 0 && <div className="seg" role="group" aria-label={t('remote.whichPc')} style={{ justifySelf: 'start' }}>{[{ key: '', name: t('remote.thisPc') }, ...far.map((x) => ({ key: peerKey(x.id), name: x.name }))].map((x) => <button key={x.key} type="button" aria-pressed={pc === x.key} onClick={() => setPc(x.key)}>{x.name}</button>)}</div>}
      <p>{t('dialogs.tidyIntro', { n: live.length, mem: gb(total) })}</p>
      <p className="warn">{t('dialogs.tidyWarn')}</p>
      <div className="tidy-tools"><Button onClick={() => setOff(new Set())}>{t('dialogs.tidyAll')}</Button><Button onClick={() => setOff(new Set(calm.filter((x) => Date.now() - x.lastActivity < 864e5).map((x) => x.id)))}>{t('dialogs.tidyDay')}</Button><Button onClick={() => setOff(new Set(calm.map((x) => x.id)))}>{t('dialogs.tidyNone')}</Button></div>
      <ul className="tidy">{calm.map((x) => { const p = s.projects.find((v) => v.id === x.projectId); return <li key={x.id}><label><input type="checkbox" checked={!off.has(x.id)} onChange={() => { const n = new Set(off); if (!n.delete(x.id)) n.add(x.id); setOff(n); }} /><Token p={p} size={22} /><span className="two"><strong>{x.title}</strong><span>{p?.name}{!pc && <>, {t(x.live!.where === 'extern' ? 'dialogs.tidyExtern' : 'dialogs.tidyHere')}</>}</span></span><span className="soft">{quiet(x.lastActivity)}</span><span className="r">{x.live!.memMB ? gb(x.live!.memMB) : ''}</span></label></li>; })}</ul>
      {working.length > 0 && <p className="soft">{t('dialogs.tidyStay', { n: working.length })}</p>}
    </Dialog>
  );
}

function TakeOver({ sessionId, prompt }: { sessionId: string; prompt?: string }) {
  const { state: s } = useStore(), x = s.sessions.find((v) => v.id === sessionId), [busy, setBusy] = useState(false);
  if (!x) return null;
  const go = async () => {
    setBusy(true);
    const done = await api.endExternal([sessionId]);
    close();
    if (done.length) { const { openSession } = await import('./dock-api'); openSession(sessionId); await wake(sessionId, prompt); }
    else toast(t('dialogs.takeOverWorking'), 'error');
  };
  return (
    <Dialog title={t('dialogs.takeOver')} onSubmit={() => void go()} footer={<><span className="grow" /><Cancel /><Button kind="main" type="submit" icon="bring" disabled={busy}>{t(busy ? 'dialogs.takeOverBusy' : 'dialogs.takeOverGo')}</Button></>}>
      <p>{t('dialogs.takeOverText', { title: x.title })}</p>
      <p className="warn">{t('dialogs.takeOverWarn')}{appsOf(sessionId).length > 0 && ` ${t('dialogs.takeOverApps', { apps: appNames(sessionId) })}`}</p>
    </Dialog>
  );
}

function Move({ sessionId }: { sessionId: string }) {
  const { state: s } = useStore(), x = s.sessions.find((v) => v.id === sessionId), [q, setQ] = useState('');
  const list = s.projects.filter((p) => p.id !== x?.projectId && peerOf(p.id) === peerOf(sessionId) && p.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <Dialog title={t('dialogs.move')} footer={<><span className="grow" /><Cancel /></>}>
      <p>{t('dialogs.moveText', { title: x?.title ?? '' })}</p>
      <input data-focus type="search" placeholder={t('dialogs.moveSearch')} aria-label={t('dialogs.moveSearch')} value={q} onChange={(e) => setQ(e.target.value)} />
      <ul className="pick-list">{list.slice(0, 40).map((p) => <li key={p.id}><button type="button" onClick={() => { api.moveSession(sessionId, p.id); close(); }}><Token p={p} size={22} /><strong>{p.name}</strong></button></li>)}</ul>
    </Dialog>
  );
}

function SiteDialog({ projectId, id }: { projectId: string; id?: string }) {
  const { state: s } = useStore(), x = s.sitebin.find((v) => v.id === id);
  const [url, setUrl] = useState(x?.url ?? ''), [name, setName] = useState(x?.name ?? ''), [pw, setPw] = useState(''), [touched, setTouched] = useState(false);
  return (
    <Dialog title={t(x ? 'dialogs.siteEdit' : 'dialogs.siteNew')} onSubmit={() => { if (url.trim()) { api.saveSite({ id, projectId, name: name.trim(), url: url.trim(), ...(touched ? { password: pw } : {}) }); close(); } }} footer={<><span className="grow" /><Cancel /><Button kind="main" type="submit" disabled={!url.trim()}>{t('common.save')}</Button></>}>
      <Field label={t('dialogs.address')}><input data-focus={!x || undefined} value={url} onChange={(e) => setUrl(e.target.value)} placeholder={t('dialogs.siteExample')} readOnly={!!x && !x.manual} /></Field>
      <Field label={t('dialogs.name')}><input data-focus={!!x || undefined} value={name} onChange={(e) => setName(e.target.value)} /></Field>
      <Field label={t('dialogs.sitePassword')} hint={rightsOf(projectId).far ? t('dialogs.farPassword', { name: rightsOf(projectId).pc }) : t('dialogs.sitePasswordHint')}><input type="password" autoComplete="off" value={pw} placeholder={t(x?.hasPassword ? 'dialogs.sitePasswordKeep' : 'dialogs.sitePasswordNone')} onChange={(e) => { setPw(e.target.value); setTouched(true); }} /></Field>
    </Dialog>
  );
}
function LinkDialog({ projectId, id }: { projectId: string; id?: string }) {
  const { state: s } = useStore(), x = s.links.find((v) => v.id === id);
  const [url, setUrl] = useState(x?.url ?? ''), [title, setTitle] = useState(x?.title ?? '');
  return <Dialog title={t(x ? 'dialogs.linkEdit' : 'dialogs.linkNew')} onSubmit={() => { if (url.trim()) { api.saveLink({ id, projectId, url: url.trim(), title: title.trim() }); close(); } }} footer={<><span className="grow" /><Cancel /><Button kind="main" type="submit" disabled={!url.trim()}>{t('common.save')}</Button></>}><Field label={t('dialogs.address')}><input data-focus value={url} onChange={(e) => setUrl(e.target.value)} /></Field><Field label={t('dialogs.linkTitle')}><input value={title} onChange={(e) => setTitle(e.target.value)} /></Field></Dialog>;
}
function ContactDialog({ projectId, id }: { projectId: string; id?: string }) {
  const { state: s } = useStore(), x = s.contacts.find((v) => v.id === id);
  const [c, setC] = useState(x ?? { id: '', projectId, name: '', role: '', company: '', email: '', phone: '', note: '' });
  const f = (k: keyof typeof c, label: string, extra = {}) => <Field label={label}><input value={c[k]} onChange={(e) => setC({ ...c, [k]: e.target.value })} {...extra} /></Field>;
  return <Dialog title={t(x ? 'dialogs.contactEdit' : 'dialogs.contactNew')} onSubmit={() => { if (c.name.trim()) { api.saveContact(c); close(); } }} footer={<><span className="grow" /><Cancel /><Button kind="main" type="submit" disabled={!c.name.trim()}>{t('common.save')}</Button></>}>{f('name', t('dialogs.name'), { 'data-focus': true })}<div className="pair">{f('role', t('dialogs.role'))}{f('company', t('dialogs.company'))}</div><div className="pair">{f('email', t('dialogs.email'), { type: 'email' })}{f('phone', t('dialogs.phone'), { type: 'tel' })}</div><Field label={t('dialogs.note')}><textarea rows={3} value={c.note} onChange={(e) => setC({ ...c, note: e.target.value })} /></Field></Dialog>;
}

/** Eine Zeile der Übersicht: Tasten, was sie tun, und welche Tasten der Satz selbst noch nennt */
type KeyRow = [k: string[][], what: Key, also?: string[]];
const row = (what: Key, name: Shortcut): KeyRow => [[keysOf(name)], what];
/** Alles aus src/shared/tasten.ts, dazu die Tasten im Terminal und während einer Aufnahme. Was es auf diesem System nicht gibt, fehlt. */
const keyTable = (): [Key, KeyRow[]][] => [
  ['dialogs.keysJump', [row('dialogs.keyPalette', 'jump'), row('dialogs.keyNext', 'next'), row('dialogs.keyHome', 'home'), row('dialogs.keyRegions', 'pane')]],
  ['dialogs.keysTabs', [[[keysOf('nextTab')], 'dialogs.keyNextTab', ['shift']], row('dialogs.keyTabNumber', 'tab'), row('dialogs.keyCloseTab', 'closeTab'), row('dialogs.keyReopenTab', 'reopen'), row('dialogs.keySplitTab', 'split'), row('dialogs.keyView', 'view'), row('dialogs.keySidebar', 'sidebar')]],
  ['dialogs.keysWork', [row('dialogs.keyNewAgent', 'new'), row('dialogs.keyFind', 'find'), [[keysOf('bigger'), keysOf('smaller')], 'dialogs.keyFont', keysOf('normal')], row('dialogs.keySettings', 'settings')]],
  // Am Mac bricht Strg C immer ab, darum steht es dort für sich
  ['dialogs.keysTerminal', [[[[modKey(), 'V']], 'dialogs.keyPaste'], [[[modKey(), 'C']], 'dialogs.keyCopy'], ...(isMac() ? [[[['ctrl', 'C']], 'dialogs.keyInterrupt'] as KeyRow] : []), [[['shift', 'Enter']], 'dialogs.keyNewLine']]],
  ...(canRecord() ? [['dialogs.keysRecording', [[[RECORD_KEYS.region], 'dialogs.keyRegion'], [[RECORD_KEYS.screenshot], 'dialogs.keyScreenshot'], [[RECORD_KEYS.important], 'dialogs.keyImportant']]] as [Key, KeyRow[]]] : []),
];
function Keys() {
  return <Dialog wide="extra" title={t('dialogs.keys')} onSubmit={close} footer={<><span className="grow" /><Button kind="main" type="submit">{t('common.close')}</Button></>}><div className="keys-cols">{keyTable().map(([title, list]) => <section key={title} className="keys"><h3>{t(title)}</h3><dl>{list.filter(([k]) => k[0].length).map(([k, what, also]) => <div key={what}><dt><Kbd k={k} /></dt><dd>{also && isMac() ? <T k={what} p={{ keys: <KeyText k={also} /> }} /> : t(what, also ? { keys: keys(...also) } : {})}</dd></div>)}</dl></section>)}</div></Dialog>;
}

function SettingsDialog() {
  const { state: s } = useStore(), [v, setV] = useState<Settings>(s.settings);
  const hidden = s.projects.filter((p) => p.hidden), up = (p: Partial<Settings>) => setV({ ...v, ...p });
  return (
    <Dialog wide title={t('common.settings')} onSubmit={() => { api.saveSettings({ claudePath: v.claudePath, claudeArgs: v.claudeArgs, parkAfterMinutes: v.parkAfterMinutes, roots: v.roots, theme: v.theme, fontSize: v.fontSize, notify: v.notify, autostart: v.autostart, language: v.language, ...(isWindows() ? { recorder: { ...s.settings.recorder, neu: v.recorder.neu } } : {}) }); close(); }} footer={<><span className="grow" /><Cancel /><Button kind="main" type="submit">{t('common.save')}</Button></>}>
      <Field label={t('dialogs.parkAfter')} hint={t('dialogs.parkAfterHint')}><select value={v.parkAfterMinutes} onChange={(e) => up({ parkAfterMinutes: Number(e.target.value) })}>{[10, 30].map((n) => <option key={n} value={n}>{t('dialogs.parkAfterMinutes', { n })}</option>)}{[2, 8].map((n) => <option key={n} value={n * 60}>{t('dialogs.parkAfterHours', { n })}</option>)}<option value={0}>{t('dialogs.parkNever')}</option></select></Field>
      <Field label={t('dialogs.notify')} hint={t('dialogs.notifyHint')}><select value={v.notify} onChange={(e) => up({ notify: e.target.value as Settings['notify'] })}><option value="aus">{t('dialogs.notifyOff')}</option><option value="symbol">{t('dialogs.notifyIcon')}</option><option value="meldung">{t('dialogs.notifyWindows')}</option></select></Field>
      <label className="check"><input type="checkbox" checked={v.autostart} onChange={(e) => up({ autostart: e.target.checked })} />{t('dialogs.autostart')}</label>
      {isWindows() && <Field label={t('dialogs.recorder')} hint={[t('dialogs.recorderHint'), s.recorder.recording && t('dialogs.recorderLater')].filter(Boolean).join(' ')}><select value={v.recorder.neu ? 'neu' : ''} onChange={(e) => up({ recorder: { ...v.recorder, neu: !!e.target.value } })}><option value="">{t('dialogs.recorderOld')}</option><option value="neu">{t('dialogs.recorderNew')}</option></select></Field>}
      <Field label={t('dialogs.claudeArgs')} hint={t('dialogs.claudeArgsHint')}><input value={v.claudeArgs} onChange={(e) => up({ claudeArgs: e.target.value })} spellCheck={false} /></Field>
      <div className="pair" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))' }}><Field label={t('dialogs.theme')}><select value={v.theme} onChange={(e) => up({ theme: e.target.value as Settings['theme'] })}><option value="auto">{t('dialogs.themeAuto')}</option><option value="tag">{t('dialogs.themeDay')}</option><option value="nacht">{t('dialogs.themeNight')}</option></select></Field><Field label={t('dialogs.language')}><select value={v.language} onChange={(e) => up({ language: e.target.value as Settings['language'] })}><option value="auto">{t('dialogs.languageAuto')}</option>{LANGS.map((l) => <option key={l.id} value={l.id} lang={l.id}>{l.name}</option>)}</select></Field><Field label={t('dialogs.fontSize')}><input type="number" min={9} max={24} value={v.fontSize} onChange={(e) => up({ fontSize: Number(e.target.value) || 14 })} /></Field></div>
      <Field label={t('dialogs.claudePath')}><input value={v.claudePath} onChange={(e) => up({ claudePath: e.target.value })} spellCheck={false} /></Field>
      <fieldset className="folders"><legend>{t('dialogs.roots')}</legend>{v.roots.map((r) => <p key={r} className="path">{r}<IconButton n="close" label={t('dialogs.removeFolder', { dir: r })} onClick={() => up({ roots: v.roots.filter((x) => x !== r) })} /></p>)}<Button icon="plus" onClick={() => void api.pickFolder(isWindows() ? 'C:\\' : undefined).then((d) => { if (d) up({ roots: [...v.roots, d] }); })}>{t('dialogs.addFolder')}</Button></fieldset>
      {hidden.length > 0 && <fieldset className="folders"><legend>{t('dialogs.hiddenProjects')}</legend>{hidden.map((p) => <p key={p.id}><Token p={p} size={20} /> {p.name}<PeerName p={p} sr /> <Button kind="quiet" onClick={() => api.updateProject(p.id, { hidden: false })}>{t('dialogs.unhide')}</Button></p>)}</fieldset>}
      <p className="soft"><T k="dialogs.dataDir" p={{ dir: <button type="button" className="path" onClick={() => api.revealPath(s.settings.dataDir)}>{s.settings.dataDir}</button> }} /></p>
    </Dialog>
  );
}
