import { useEffect, useMemo, useRef, useState } from 'react';
import type { IDockviewPanelProps } from 'dockview-react';
import { t, tx, type Msg } from '../shared/i18n';
import { bare, peerOf } from '../shared/peer';
import { meetingId } from '../shared/projects';
import type { Meeting, RecorderOptions } from '../shared/types';
import { Button, Empty, IconButton, Kbd, Token } from './bits';
import { Icon } from './icons';
import { api, showDialog, showMenu, toast, useStore, wb, isDemo } from './store';
import { openProject } from './dock-api';
import { clean, giveAsset, giveMeeting } from './menus';
import { Markdown } from './Markdown';
import { bytes, clock, dateTime } from './format';
import { RECORD_KEYS } from './system';
import { PeerName } from './RemotePane';
import { rightsOf, whyNot } from './rights';

/* -------------------------------------------------------------- Asset ansehen */

export function AssetPane({ params }: IDockviewPanelProps<{ assetId: string }>) {
  const { state: s } = useStore();
  const a = s.assets.find((x) => x.id === params.assetId);
  const [text, setText] = useState<string | null>(null), [zoom, setZoom] = useState(false);
  const isText = a && ['markdown', 'text', 'table'].includes(a.kind), r = rightsOf(params.assetId);
  useEffect(() => { if (isText && r.online) void api.assetText(a!.id).then(setText); }, [a?.id, a?.at, isText, r.online]);
  if (!r.online && text === null) return <div className="pane"><Empty title={t('remote.farAwayTitle', { name: r.pc })}>{t('media.farFile')}</Empty></div>;
  if (!a) return <div className="pane"><Empty title={t('media.assetGone')}>{t('media.assetGoneText')}</Empty></div>;
  const src = wb(`asset/${encodeURIComponent(a.id)}`);
  return (
    <div className="pane">
      <div className="pane-head"><Token p={s.projects.find((p) => p.id === a.projectId)} size={20} /><strong className="ellipsis">{a.name}</strong><span className="soft">{[a.by !== 'du' ? t('media.fromClaude') : r.far ? t('media.fromThere', { name: r.pc }) : t('media.fromYou'), dateTime(a.at), a.size && bytes(a.size)].filter(Boolean).join(', ')}</span><span className="grow" />
        <PeerName p={s.projects.find((p) => p.id === a.projectId)} />{r.online && <><Button kind="quiet" icon="give" onClick={() => giveAsset(a)}>{t('media.giveAgent')}</Button>{!r.far && <IconButton n="folder" label={t('media.showInExplorer')} onClick={() => api.revealAsset(a.id)} />}<IconButton n="external" label={t(r.far ? 'menus.openCopy' : 'media.openDefault')} onClick={() => api.openAsset(a.id)} /></>}</div>
      {a.kind === 'image' && <div className={`stage ${zoom ? 'zoom' : ''}`}><button onClick={() => setZoom(!zoom)} title={t(zoom ? 'media.fit' : 'media.actualSize')}><img src={src} alt={a.name} /></button></div>}
      {a.kind === 'video' && <div className="stage"><video src={src} controls /></div>}
      {a.kind === 'audio' && <div className="stage"><audio src={src} controls /></div>}
      {isText && <div className="reader-scroll" tabIndex={0}><div className="reader-col doc">{text === null ? <p className="note">{t('media.reading')}</p> : a.kind === 'markdown' ? <Markdown text={text} projectId={a.projectId} /> : a.kind === 'table' ? <Csv text={text} /> : <pre>{text}</pre>}</div></div>}
    </div>
  );
}
function Csv({ text }: { text: string }) {
  const rows = useMemo(() => { const sep = (text.split('\n')[0].match(/;/g)?.length ?? 0) > 0 ? ';' : text.includes('\t') ? '\t' : ','; return text.split(/\r?\n/).filter(Boolean).slice(0, 1000).map((l) => l.split(sep).map((c) => c.replace(/^"|"$/g, ''))); }, [text]);
  return <table className="table"><thead><tr>{rows[0]?.map((c, i) => <th key={i}>{c}</th>)}</tr></thead><tbody>{rows.slice(1).map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{c}</td>)}</tr>)}</tbody></table>;
}

/* -------------------------------------------------------------- Meeting ansehen */

const mid = (id: string): string => btoa(String.fromCharCode(...new TextEncoder().encode(id))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const src = (m: Meeting, f: string): string => wb(`meeting/${mid(m.id)}/${f.split('/').map(encodeURIComponent).join('/')}`);

export function MeetingPane({ params, api: panel }: IDockviewPanelProps<{ meetingId: string }>) {
  const { state: s } = useStore();
  // Ein Fenster aus 1.1 nennt eine verknüpfte Aufnahme noch bei ihrem Ordner
  const m = s.meetings.find((x) => x.id === params.meetingId) ?? s.meetings.find((x) => x.linked && peerOf(x.id) === peerOf(params.meetingId) && meetingId(x.dir) === bare(params.meetingId));
  const [text, setText] = useState(''), [name, setName] = useState<string | null>(null), [err, setErr] = useState<Msg>(''), r = rightsOf(params.meetingId);
  useEffect(() => { if (m) { panel.setTitle(m.name); if (m.transcript && r.online) void api.meetingText(m.id).then(setText); } }, [m?.id, m?.transcript, r.online]);
  if (!r.online) return <div className="pane"><Empty title={t('remote.farAwayTitle', { name: r.pc })}>{t('media.farFile')}</Empty></div>;
  if (!m) return <div className="pane"><Empty title={t('media.meetingGone')}>{t('media.meetingGoneText')}</Empty></div>;
  const p = s.projects.find((x) => x.id === m.projectId);
  const rename = async () => { if (name === null || name === m.name) { setName(null); return; } const r = await api.renameMeeting(m.id, name); if (r.ok) { setName(null); setErr(''); panel.updateParameters({ meetingId: r.id, projectId: m.projectId }); } else setErr(r.error); };
  return (
    <div className="pane page">
      <header className="page-head"><button className="bare" onClick={() => openProject(m.projectId, 'meetings')} title={p?.name}><Token p={p} size={52} /></button>
        <div className="page-title">{name === null ? <h2>{m.name}{r.work && <IconButton n="pen" label={t('media.rename')} onClick={() => setName(m.name)} />}</h2> : <form onSubmit={(e) => { e.preventDefault(); void rename(); }}><input className="title-input" autoFocus aria-label={t('media.nameLabel')} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void rename()} onKeyDown={(e) => { if (e.key === 'Escape') { setName(null); setErr(''); } }} />{err && <p className="error">{tx(err)}</p>}</form>}
          <p className="soft">{[dateTime(m.at), m.durationS ? clock(m.durationS) : t('media.lengthUnknown'), !m.audio.length && t('media.noSound')].filter(Boolean).join(', ')}</p><PeerName p={p} /></div>
        <span className="grow" />{r.work ? <Button kind="main" icon="give" onClick={() => void giveMeeting(m.id, m.name, m.projectId)}>{t('media.giveAgent')}</Button> : <p className="far-why">{whyNot(r)}</p>}{!r.far && <IconButton n="folder" label={t('media.openFolder')} onClick={() => api.revealMeeting(m.id)} />}
        {r.work && <IconButton n="dots" label={t('media.more')} onClick={(e) => showMenu(e, clean([{ label: t('media.rename'), run: () => setName(m.name) }, !r.far && { label: t('media.copyNotes'), run: () => void api.meetingProtocol(m.id).then((f) => { api.copy(f); toast(t('media.pathCopied')); }) }, null, { label: t(m.linked ? 'media.unlink' : 'media.toBin'), danger: !m.linked, run: () => void api.removeMeeting(m.id).then((ok) => { if (ok) panel.close(); }) }]))} />}
      </header>
      <div className="page-body" tabIndex={0}>
        <Player m={m} />
        {m.shots.length > 0 && <section><h3>{t('media.screenshots')}</h3><ul className="shots">{m.shots.map((x) => <li key={x.id}><img src={src(m, x.annotated || x.file)} alt={x.description || t('media.screenshotAt', { time: clock(x.t) })} loading="lazy" /><p><time>{clock(x.t)}</time>{x.description || <span className="soft">{t('media.noCaption')}</span>}</p></li>)}</ul></section>}
        {m.transcript ? <section><h3>{t('media.transcript')}</h3><div className="doc"><Markdown text={text} projectId={m.projectId} /></div></section> : m.audio.length > 0 && <section><h3>{t('media.transcript')}</h3>{r.work ? <><p className="note">{t('media.transcriptMissing')}</p><Button icon="agents" onClick={() => void api.meetingProtocol(m.id).then((f) => { if (f) showDialog({ kind: 'newAgent', projectId: m.projectId, prompt: t('media.transcribePrompt', { file: f }) }); })}>{t('media.transcribe')}</Button></> : <p className="note">{t('media.transcriptNone')}</p>}</section>}
      </div>
    </div>
  );
}

/** Alle Spuren laufen auf einer Zeitachse: Klick springt in Ton und Bild an dieselbe Stelle. */
function Player({ m }: { m: Meeting }) {
  const end = Math.max(m.durationS, ...m.videos.map((v) => v.stopS), ...m.shots.map((x) => x.t), 1);
  const [pos, setPos] = useState(0), [playing, setPlaying] = useState(false), [vid, setVid] = useState(m.videos[0]?.id ?? '');
  const box = useRef<HTMLDivElement>(null), base = useRef({ at: 0, t: 0 });
  const v = m.videos.find((x) => x.id === vid);
  const media = () => [...(box.current?.querySelectorAll<HTMLMediaElement>('audio,video') ?? [])];
  const seek = (to: number, play = playing) => {
    const x = Math.max(0, Math.min(end, to)); setPos(x); base.current = { at: performance.now(), t: x };
    for (const e of media()) { const off = Number(e.dataset.off), local = x - off; if (local >= 0) e.currentTime = local; if (play && local >= 0) void e.play().catch(() => {}); else e.pause(); }
  };
  useEffect(() => {
    if (!playing) return;
    const i = setInterval(() => {
      const now = base.current.t + (performance.now() - base.current.at) / 1000;
      if (now >= end) { setPlaying(false); seek(end, false); return; }
      setPos(now);
      for (const e of media()) { const local = now - Number(e.dataset.off); if (local < 0 || e.ended) continue; if (e.paused) void e.play().catch(() => {}); if (Math.abs(e.currentTime - local) > 0.3) e.currentTime = local; }
    }, 200);
    return () => clearInterval(i);
  }, [playing]);
  const toggle = () => { const n = !playing; setPlaying(n); if (n) seek(pos >= end ? 0 : pos, true); else for (const e of media()) e.pause(); };
  const pct = (x: number) => `${(x / end) * 100}%`;
  if (!m.audio.length && !m.videos.length && !m.shots.length) return <p className="note">{t('media.empty')}</p>;
  return (
    <div className="player" ref={box}>
      {m.audio.map((a) => <audio key={a.file} src={isDemo ? undefined : src(m, a.file)} data-off={a.offsetS} preload="metadata" />)}
      {v && <div className="screen">
        <video key={v.id} src={isDemo ? undefined : src(m, v.file)} data-off={v.startS} preload="metadata" muted />
        {(pos < v.startS || pos > v.stopS) && <div className="off"><p>{pos < v.startS ? t('media.videoStarts', { time: clock(v.startS) }) : t('media.videoEnded', { time: clock(v.stopS) })}</p><Button onClick={() => seek(v.startS)}>{t('media.toVideoStart')}</Button></div>}
      </div>}
      {m.videos.length > 1 && <div className="seg" role="group" aria-label={t('media.screenArea')}>{m.videos.map((x, i) => <button key={x.id} aria-pressed={x.id === vid} onClick={() => { setVid(x.id); requestAnimationFrame(() => seek(pos)); }}>{t('media.area', { n: i + 1 })}</button>)}</div>}
      <div className="transport">
        <button className="play" onClick={toggle} aria-label={t(playing ? 'media.pause' : 'media.play')}><Icon n={playing ? 'pause' : 'play'} size={18} fill={!playing} /></button><span className="clock">{clock(pos)}</span>
        <div className="axis" role="slider" tabIndex={0} aria-label={t('media.timeline')} aria-valuemin={0} aria-valuemax={Math.round(end)} aria-valuenow={Math.round(pos)} aria-valuetext={clock(pos)}
          onKeyDown={(e) => { const d = { ArrowLeft: -5, ArrowRight: 5, PageUp: 60, PageDown: -60 }[e.key]; if (d) { e.preventDefault(); seek(pos + d); } if (e.key === ' ') { e.preventDefault(); toggle(); } }}
          onPointerDown={(e) => { const r = e.currentTarget.getBoundingClientRect(); seek(((e.clientX - r.left) / r.width) * end); }}>
          {m.videos.map((x) => <i key={x.id} className="lane" style={{ left: pct(x.startS), width: pct(Math.max(0.5, x.stopS - x.startS)) }} />)}
          {m.attention.map((a, i) => <i key={i} className="hot" style={{ left: pct(a.start), width: pct(Math.max(end / 300, a.end - a.start)) }} title={t('media.importantRange', { from: clock(a.start), to: clock(a.end) })} />)}
          {m.shots.map((x) => <i key={x.id} className="tick" style={{ left: pct(x.t) }} title={x.description || clock(x.t)} />)}
          <i className="head" style={{ left: pct(pos) }} />
        </div><span className="clock soft">{clock(end)}</span>
      </div>
      {(m.attention.length > 0 || m.shots.length > 0 || m.videos.length > 0) && <p className="legend">{m.attention.length > 0 && <span><i className="hot" />{t('media.legendImportant')}</span>}{m.shots.length > 0 && <span><i className="tick" />{t('media.legendScreenshot')}</span>}{m.videos.length > 0 && <span><i className="lane" />{t('media.legendVideo')}</span>}</p>}
    </div>
  );
}

/* -------------------------------------------------------------- Aufnehmen */

export function RecorderPane({ params }: IDockviewPanelProps<{ projectId: string }>) {
  const { state: s, ui } = useStore();
  const r = s.recorder, o = s.settings.recorder;
  const pid = r.recording ? r.projectId : params.projectId, p = s.projects.find((x) => x.id === pid), far = rightsOf(pid);
  useEffect(() => { api.recorderOpen(); return () => api.recorderClose(); }, []);
  const set = (x: Partial<RecorderOptions>) => api.saveSettings({ recorder: { ...o, ...x } });
  // Leer = Standardgerät, „-“ = bewusst ohne. Gibt es gar kein Gerät, bleibt die Wahl von früher stehen
  // Der neue Recorder nimmt alles auf, was der PC abspielt: Da gibt es nur mit oder ohne
  const loop = o.loopback === '-' ? '' : r.neu ? 'alles' : r.loopbacks.includes(o.loopback) ? o.loopback : r.defaultLoopback, mic = o.mic === '-' ? '' : r.mics.includes(o.mic) ? o.mic : r.defaultMic;
  const silent = !loop && !mic;
  const start = () => { if (!r.neu) api.saveSettings({ recorder: { ...o, loopback: loop || (r.loopbacks.length ? '-' : o.loopback), mic: mic || (r.mics.length ? '-' : o.mic) } }); api.recorderStart(pid); };
  if (r.error) return <div className="pane"><Empty title={t('media.recorderDown')} action={<Button onClick={() => api.recorderOpen()}>{t('media.recorderRetry')}</Button>}>{tx(r.error)}</Empty></div>;
  return (
    <div className="pane page recorder">
      <header className="page-head"><Token p={p} size={52} /><div className="page-title"><h2>{t(r.recording ? 'media.recording' : 'media.newRecording')}</h2><p className="soft">{t('media.forProject', { name: p?.name ?? '' })}</p>{far.far && <p className="soft">{t(far.online ? 'media.farRecording' : 'media.farRecordingLater', { name: far.pc })}</p>}</div><span className="grow" />
        {r.recording && <span className="big-clock" role="timer">{clock(r.t)}</span>}
        {r.recording ? <Button kind="danger" icon="stop" onClick={() => api.recorderCmd('stop')}>{t('media.stop')}</Button> : <Button kind="main" icon="meetings" disabled={!r.running} onClick={start}>{t(!r.running ? 'media.preparing' : silent ? 'media.startSilent' : 'media.start')}</Button>}</header>
      <div className="page-body rec-grid" tabIndex={0}>
        <div className="rec-main">
          <div className="rec-actions">
            <button onClick={() => api.recorderCmd('add_region')} disabled={!r.running}><Icon n="region" size={20} /><strong>{t('media.screenArea')}</strong><Kbd k={RECORD_KEYS.region} /></button>
            <button onClick={() => api.recorderCmd('screenshot')} disabled={!r.recording}><Icon n="camera" size={20} /><strong>{t('media.screenshot')}</strong><Kbd k={RECORD_KEYS.screenshot} /></button>
            <button onClick={() => api.recorderCmd('attention')} disabled={!r.recording} aria-pressed={r.attentionSince !== null}><Icon n="flag" size={20} /><strong>{r.attentionSince !== null ? t('media.importantFor', { time: clock(r.t - r.attentionSince) }) : t('media.markImportant')}</strong><Kbd k={RECORD_KEYS.important} /></button>
          </div>
          {r.hotkeysBusy.length > 0 && <p className="warn">{t('media.hotkeysBusy', { n: r.hotkeysBusy.length, keys: r.hotkeysBusy.join(', ') })}</p>}
          <section><h3>{t('media.areas')}</h3>
            {r.running && !r.videoReady && !r.regions.some((x) => x.state === 'starting') && <p className="soft wait" role="status"><span className="spin" aria-hidden="true"><i>◐</i><i>◑</i></span>{t(silent ? 'media.videoLoadingSilent' : 'media.videoLoading')}</p>}
            {r.regions.length ? <ul className="regions">{r.regions.map((x, i) => <li key={x.uid} className={x.state === 'rec' ? 'on-air' : ''}>{ui.previews[x.uid] ? <img src={`data:image/jpeg;base64,${ui.previews[x.uid]}`} alt={t('media.areaPreview', { n: i + 1 })} /> : <span className="no-thumb" />}<p><strong>{t('media.area', { n: i + 1 })}</strong><span className="soft">{x.rect[2]} × {x.rect[3]}, {t(x.state === 'rec' ? 'media.areaRecording' : x.state === 'starting' ? 'media.areaStarting' : x.state === 'error' ? 'media.areaFailed' : 'media.areaIdle')}</span><IconButton n="close" label={t('media.areaRemove', { n: i + 1 })} onClick={() => api.recorderRemoveRegion(x.uid)} /></p></li>)}</ul>
              : <p className="note">{t('media.areasEmpty')}</p>}</section>
          {(r.recording || r.shots.length > 0) && <section><h3>{t('media.screenshots')}</h3>{r.shots.length ? <ul className="plain">{r.shots.map((x) => <li key={x.id}><Icon n="camera" /><time className="clock">{clock(x.t)}</time><span>{x.description || <span className="soft">{t('media.shotNoCaption')}</span>}</span>{x.marks > 0 && <span className="soft">{t('media.marks', { n: x.marks })}</span>}<span className="grow" /><Button onClick={() => api.recorderEditShot(x.id)}>{t('media.shotEdit')}</Button></li>)}</ul> : <p className="note">{t('media.shotsEmpty')}</p>}</section>}
          {r.attention.length > 0 && <section><h3>{t('media.important')}</h3><ul className="plain">{r.attention.map((a, i) => <li key={i}><Icon n="flag" /><span className="clock">{a.end === null ? t('media.rangeOpen', { from: clock(a.start) }) : t('media.range', { from: clock(a.start), to: clock(a.end) })}</span></li>)}</ul></section>}
        </div>
        <aside className="rec-side" aria-label={t('media.options')}>
          <fieldset disabled={r.recording || !r.running}><legend>{t('media.sound')}</legend>
            {r.neu ? <><Check on={!!loop} set={(v) => set({ loopback: v ? '' : '-' })}>{t('media.otherSide')}</Check><p className="soft">{t('media.otherSideAll')}</p></> : <label className="field"><span>{t('media.otherSide')}</span><select value={loop} onChange={(e) => set({ loopback: e.target.value || '-' })}><option value="">{t('media.dontRecord')}</option>{r.loopbacks.map((x) => <option key={x} value={x}>{x.replace(/ \[Loopback\]$/, '')}</option>)}</select></label>}
            {r.recording && loop && <Level v={r.levelSystem} label={t('media.otherSideLevel')} />}
            <label className="field"><span>{t('media.yourVoice')}</span><select value={mic} onChange={(e) => set({ mic: e.target.value || '-' })}><option value="">{t('media.dontRecord')}</option>{r.mics.map((x) => <option key={x}>{x}</option>)}</select></label>
            {r.recording && mic && <Level v={r.levelMic} label={t('media.yourVoiceLevel')} />}
            {!r.neu && <label className="field"><span>{t('media.format')}</span><select value={o.format} onChange={(e) => set({ format: e.target.value as 'mp3' | 'wav' })}><option value="mp3">{t('media.formatMp3')}</option><option value="wav">{t('media.formatWav')}</option></select></label>}
            <Check on={o.aec} set={(v) => set({ aec: v })}>{t('media.echo')}</Check><Check on={o.noise} set={(v) => set({ noise: v })}>{t('media.noise')}</Check></fieldset>
          <fieldset disabled={r.recording || !r.running}><legend>{t(r.neu ? 'media.picture' : 'media.pictureInput')}</legend>
            <label className="field inline"><span>{t('media.fps')}</span><input type="number" min={1} max={30} value={o.fps} onChange={(e) => set({ fps: Math.max(1, Math.min(30, Number(e.target.value) || 10)) })} /></label>
            <Check on={o.cursor} set={(v) => set({ cursor: v })}>{t('media.cursor')}</Check>
            {!r.neu && <Check on={o.inputLog} set={(v) => set({ inputLog: v })}>{t('media.inputLog')}</Check>}
            {!r.neu && o.inputLog && <p className="warn">{t('media.inputLogWarn')}</p>}
            {!r.neu && r.recording && o.inputLog && <p className="soft">{t('media.inputCount', r.inputs)}</p>}</fieldset>
          {r.neu && <fieldset disabled={r.recording || !r.running}><legend>{t('media.browser')}</legend>
            <Check on={o.timeline !== false} set={(v) => set({ timeline: v })}>{t('media.events')}</Check>
            <p className="soft">{t('media.eventsHint')}</p></fieldset>}
        </aside>
      </div>
    </div>
  );
}
const Check = ({ on, set, children }: { on: boolean; set: (v: boolean) => void; children: string }) => <label className="check"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /><span>{children}</span></label>;
const Level = ({ v, label }: { v: number; label: string }) => <div className="level" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(v * 100)}><i style={{ transform: `scaleX(${Math.min(1, v)})` }} /></div>;
