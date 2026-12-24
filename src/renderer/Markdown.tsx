import { memo, useMemo } from 'react';
import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { openUrl } from './dock-api';
import { peerOf } from '../shared/peer';

marked.setOptions({ gfm: true, breaks: true });

const FORBID = { FORBID_TAGS: ['style', 'form', 'input', 'button', 'iframe', 'img', 'video', 'audio', 'svg', 'math'], FORBID_ATTR: ['style', 'id', 'class', 'name'] };
/** null = als reinen Text zeigen. Bestimmte Zeichenfolgen brauchen quadratisch lange; von einem anderen PC könnten sie Absicht sein. */
function render(text: string, far: boolean): string | null {
  if (far && text.length > 30_000) return null;
  try { return DOMPurify.sanitize(marked.parse(text, { async: false }), FORBID); } catch { return null; }
}

/** Stellt Claudes Text dar. Der Inhalt gilt als fremd: nur harmlose Tags, Links öffnen im eigenen Browser-Tab. */
export const Markdown = memo(function Markdown({ text, projectId }: { text: string; projectId: string }) {
  const html = useMemo(() => render(text, !!peerOf(projectId)), [text, projectId]);
  if (html === null) return <div className="md"><p style={{ whiteSpace: 'pre-wrap' }}>{text}</p></div>;
  return <div className="md" dangerouslySetInnerHTML={{ __html: html }} onClick={(e) => { const a = (e.target as HTMLElement).closest('a'); if (a) { e.preventDefault(); const u = a.getAttribute('href') ?? ''; if (/^https?:/.test(u)) openUrl(projectId, u, a.textContent ?? ''); } }} />;
});
