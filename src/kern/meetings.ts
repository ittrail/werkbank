/** Aufnahmen auf der Platte: einlesen und als Protokoll für Agents aufbereiten. */
import fs from 'node:fs';
import path from 'node:path';
import { readTimeline } from '../aufnahme/ereignis';
import type { Meeting } from '../shared/types';
import { LANGS, locale, raw, t } from '../shared/i18n';
import { meetingId, norm } from '../shared/projects';

const readJson = (f: string): any => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
const clock = (t: number): string => [t / 3600, (t % 3600) / 60, t % 60].map((x) => String(Math.floor(x)).padStart(2, '0')).join(':');

export function readMeeting(dir: string, projectId: string, linked: boolean): Meeting | null {
  let names: string[];
  try { names = fs.readdirSync(dir); } catch { return null; }
  const s = readJson(path.join(dir, 'session.json'));
  const audioFiles = names.filter((n) => /_(mic|system)\.(mp3|wav|m4a|ogg)$/i.test(n));
  if (!s && !audioFiles.length) return null;
  const stamp = /(\d{4})-(\d\d)-(\d\d)_(\d\d)-(\d\d)-(\d\d)/.exec((s?.audio?.[0]?.file ?? audioFiles[0] ?? path.basename(dir)));
  const at = s?.t0_epoch ? s.t0_epoch * 1000 : stamp ? new Date(+stamp[1], +stamp[2] - 1, +stamp[3], +stamp[4], +stamp[5], +stamp[6]).getTime() : fs.statSync(dir).mtimeMs;
  const has = (f: string) => fs.existsSync(path.join(dir, f));
  const audio = s?.audio?.length ? s.audio.map((a: any) => ({ kind: a.kind, file: a.file, offsetS: a.start_offset_s ?? 0 }))
    : audioFiles.map((f) => ({ kind: /_mic\./.test(f) ? 'mic' : 'system', file: f, offsetS: 0 }));
  return {
    id: meetingId(dir, linked ? projectId : ''), projectId, name: path.basename(dir), dir, at, durationS: s?.duration_s ?? 0, linked,
    audio: audio.filter((a: { file: string }) => has(a.file)),
    videos: (s?.videos ?? []).filter((v: any) => has(v.video)).map((v: any) => ({ id: v.id, file: v.video, startS: v.start_offset_s ?? 0, stopS: v.stop_offset_s ?? s.duration_s ?? 0, width: v.region?.width ?? 0, height: v.region?.height ?? 0 })),
    shots: (s?.screenshots ?? []).filter((x: any) => has(x.file)).map((x: any) => {
      const m = readJson(path.join(dir, x.meta ?? '')) ?? {};
      return { id: x.id, file: x.file, annotated: m.annotated_file && has(m.annotated_file) ? m.annotated_file : '', t: x.t, description: x.description ?? '' };
    }),
    attention: (readJson(path.join(dir, 'attention.json'))?.intervals ?? []).map((a: any) => ({ start: a.start, end: a.end ?? s?.duration_s ?? a.start })),
    transcript: names.find((n) => /trans[kc]?ript.*\.(md|txt)$/i.test(n)) ?? '',
  };
}

export function listMeetings(dir: string, projectId: string): Meeting[] {
  let names: fs.Dirent[] = [];
  try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }
  return names.filter((d) => d.isDirectory()).map((d) => readMeeting(path.join(dir, d.name), projectId, false)).filter((m): m is Meeting => !!m);
}

/** Löst genau eine Verknüpfung: Dieselbe Aufnahme bleibt in anderen Projekten verknüpft */
export const unlink = <L extends { projectId: string; dir: string }>(links: L[], m: { projectId: string; dir: string }): L[] => links.filter((l) => l.projectId !== m.projectId || norm(l.dir) !== norm(m.dir));

/** So viele Zeilen aus dem Browser liest ein Agent noch; alle stehen in timeline.jsonl */
const MOST_ROWS = 400, MOST_BYTES = 8 * 1024 * 1024;
/** Klicks und Konsolenfehler aus dem eingebauten Browser. Die Texte stammen von Webseiten: Sie stehen nur als Code da, damit nichts daraus Überschrift, Link oder HTML wird */
function fromBrowser(dir: string): { t: number; text: string }[] {
  let text = '';
  try { const fd = fs.openSync(path.join(dir, 'timeline.jsonl'), 'r'); try { const b = Buffer.alloc(Math.min(fs.fstatSync(fd).size, MOST_BYTES)); text = b.toString('utf8', 0, fs.readSync(fd, b, 0, b.length, 0)); } finally { fs.closeSync(fd); } } catch { return []; }
  const code = (s: string): string => `\`${s.replace(/`/g, "'")}\``, rows: { t: number; text: string; same: string; n: number }[] = [];
  for (const l of readTimeline(text)) {
    const at = l.url ? t('main.protocolOn', { url: code(l.url) }) : '', was = rows.at(-1);
    if (l.kind === 'click') {
      const what = l.text ? code(l.text) : code(l.selector || l.role || '?'), image = l.image && fs.existsSync(path.join(dir, l.image)) ? t('main.protocolPicture', { file: path.join(dir, l.image) }) : '', more = [l.role, l.text && l.selector && code(l.selector)].filter(Boolean).join(', ');
      rows.push({ t: l.t, text: `${t('main.protocolClick', { what: what + (more && ` (${more})`) })}${at}${image}`, same: '', n: 1 });
    } else {
      const line = `${l.text ? t('main.protocolError', { text: code(l.text) }) : t('main.protocolErrorBare')}${l.source && ` (${code(l.source)})`}${at}`;
      if (was?.same === line) was.n++; else rows.push({ t: l.t, text: line, same: line, n: 1 });
    }
  }
  const out = rows.slice(0, MOST_ROWS).map((r) => ({ t: r.t, text: r.text + (r.n > 1 ? ` ×${r.n}` : '') }));
  if (rows.length > MOST_ROWS) out.push({ t: rows[MOST_ROWS].t, text: t('main.protocolMoreRows', { n: rows.length - MOST_ROWS }) });
  return out;
}

/**
 * Schreibt PROTOKOLL.md: alles auf einer Zeitachse, mit absoluten Pfaden, damit ein Agent ohne Rückfrage loslegen kann.
 * Der Inhalt folgt der eingestellten Sprache. Der Dateiname bleibt, wie er bei dieser Aufnahme einmal war, weil er schon in Sitzungen stehen kann.
 */
export function writeProtocol(m: Meeting): string {
  const p = (f: string) => path.join(m.dir, f);
  const tag = (at: number) => (m.attention.some((a) => at >= a.start - 1 && at <= a.end + 1) ? ` ${t('main.protocolImportant')}` : '');
  const web = fromBrowser(m.dir);
  const rows: { t: number; text: string }[] = [
    ...web.map((r) => ({ ...r, text: r.text + tag(r.t) })),
    ...m.attention.map((a) => ({ t: a.start, text: t('main.protocolMarked', { time: clock(a.end) }) })),
    ...m.shots.map((s) => ({ t: s.t, text: t(s.description ? 'main.protocolShot' : 'main.protocolShotBare', { file: p(s.annotated || s.file), text: s.description.replace(/\s+/g, ' ') }) + tag(s.t) })),
    ...m.videos.map((v) => ({ t: v.startS, text: t('main.protocolVideo', { time: clock(v.stopS), width: String(v.width), height: String(v.height), file: p(v.file) }) })),
  ].sort((a, b) => a.t - b.t);
  const what = [m.audio.length && t('main.protocolTracks', { n: m.audio.length }), m.videos.length && t('main.protocolVideos', { n: m.videos.length }), m.shots.length && t('main.protocolShots', { n: m.shots.length }), web.length && t('main.protocolEvents', { n: web.length })].filter(Boolean).join(', ');
  const out = [
    `# ${t('main.protocolTitle', { name: m.name })}`, '',
    `- ${t('main.protocolAt', { date: new Date(m.at).toLocaleString(locale(), { dateStyle: 'full', timeStyle: 'short' }) })}`,
    `- ${t('main.protocolLength', { time: clock(m.durationS) })}`,
    `- ${t('main.protocolFolder', { dir: m.dir })}`,
    `- ${what ? t('main.protocolContent', { what }) : t('main.protocolEmpty')}`, '',
    `## ${t('main.protocolSound')}`, '',
    ...(m.audio.length ? m.audio.map((a) => `- ${t(a.kind === 'mic' ? 'main.protocolMic' : 'main.protocolSystem', { file: p(a.file), start: a.offsetS.toFixed(2) })}`) : [t('main.protocolSilent')]), '',
    ...(m.audio.length ? [`## ${t('main.protocolTranscript')}`, '', m.transcript ? `\`${p(m.transcript)}\`` : t('main.protocolNoTranscript'), ''] : []),
    `## ${t('main.protocolTimeline')}`, '',
    ...(web.length ? [t('main.protocolFromWeb'), ''] : []),
    ...(rows.length ? rows.map((r) => `- ${clock(r.t)} ${r.text}`) : [t('main.protocolNothing')]), '',
    `## ${t('main.protocolTech')}`, '',
    t('main.protocolTechText'), '',
  ];
  const file = LANGS.map((l) => p(raw('main.protocolFile', undefined, l.id))).find((f) => fs.existsSync(f)) ?? p(t('main.protocolFile'));
  // Liegt dort eine Verknüpfung, etwa aus einem geklonten Repo, schriebe das hier in ihr Ziel. Sie weicht dem Protokoll
  if (fs.lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink()) fs.unlinkSync(file);
  const c = fs.constants, fd = fs.openSync(file, c.O_WRONLY | c.O_CREAT | c.O_TRUNC | (c.O_NOFOLLOW ?? 0));
  try { fs.writeFileSync(fd, out.join('\n')); } finally { fs.closeSync(fd); }
  return file;
}
