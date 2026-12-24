/** Liest Fenstertitel (OSC 0/2) aus einem Terminal-Datenstrom, auch wenn eine Sequenz über Blöcke verteilt ist. */
export class TitleScanner {
  private rest = '';

  /** Liefert den letzten vollständigen Titel aus diesem Block oder null. */
  push(chunk: string): string | null {
    const data = this.rest + chunk;
    let title: string | null = null;
    let from = 0;
    for (;;) {
      const start = data.indexOf('\x1b]', from);
      if (start < 0) {
        this.rest = data.endsWith('\x1b') ? '\x1b' : '';
        return title;
      }
      const end = findEnd(data, start + 2);
      if (!end) {
        // Unvollständig: aufheben, aber nie unbegrenzt (z. B. bei kaputten Sequenzen)
        this.rest = data.length - start < 4096 ? data.slice(start) : '';
        return title;
      }
      const body = data.slice(start + 2, end.at);
      const m = /^[02];([\s\S]*)$/.exec(body);
      if (m) title = m[1];
      from = end.next;
    }
  }
}

function findEnd(s: string, from: number): { at: number; next: number } | null {
  for (let i = from; i < s.length; i++) {
    if (s[i] === '\x07') return { at: i, next: i + 1 };
    if (s[i] === '\x1b') return i + 1 < s.length ? { at: i, next: i + 2 } : null;
  }
  return null;
}

/** Trennt „✳ Name“ in Zeichen und Name. Titel ohne Statuszeichen kommen unverändert zurück. */
export function splitTitle(title: string): { icon: string; name: string } {
  const m = /^([^\p{L}\p{N}\s"'„(\[<./\\-])\uFE0F?\s+(.*)$/su.exec(title);
  return m ? { icon: m[1], name: m[2].trim() } : { icon: '', name: title.trim() };
}

export const ICON_READY = '✳';
export const ICON_BUSY = ['◐', '◑'];

/** Zeichen für Sitzungen, deren Terminal wir nicht selbst sehen: gleiche Zuordnung wie Claude Code. */
export function iconFor(status: string | undefined): string {
  return status === 'busy' || status === 'starting' ? ICON_BUSY[0] : ICON_READY;
}

/** Namen, die nichts aussagen und durch den ersten Prompt ersetzt werden. */
export function isGenericName(name: string): boolean {
  return !name || /^claude( code)?$/i.test(name) || /^[a-z0-9-]+-[0-9a-f]{2}$/.test(name);
}
