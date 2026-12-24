/** Wo xterm.js 6.0 einem Terminal schadet. Kommt ohne Fenster aus und lässt sich darum prüfen. */
import type { Terminal } from '@xterm/xterm';

/** Was xterm auf eine Abfrage von selbst antwortet: Kennung, Zustand, Cursor, Modus, Fenstergröße, Einstellung, Farbe */
const REPLY = /^\x1b(\[[?>]?[\d;]*([cnRt]|\$y)|P[^]*\x1b\\|\]\d+;[^]*)$/, FOCUS = /^\x1b\[[IO]$/;

/**
 * Schreibt in ein Terminal und reicht weiter, was darin getippt wird. left = so viel Verlauf folgt nach diesem Stück noch, undefined = es läuft.
 * Was im Verlauf gefragt wurde, ist längst erledigt: Eine Antwort darauf stünde heute als getippter Text in der Shell. Nur wo der Blick jetzt ist, will ein Programm auch danach noch wissen.
 */
export function wire(term: Terminal, say: (data: string) => void): (data: string, left?: number) => void {
  let past = false, open = false, focus = '';
  const caught = (): void => { if (focus && term.modes.sendFocusMode) say(focus); focus = ''; };
  term.onData((d) => { if (!past) say(d); else if (FOCUS.test(d)) focus = d; else if (!REPLY.test(d)) say(d); });
  return (data, left) => {
    if (left === undefined) { if (open) { open = false; term.write('', caught); } term.write(data); return; }
    // xterm verarbeitet Geschriebenes später und in Happen; gelten darf es nur für dieses Stück
    open = left > 0;
    term.write('', () => { past = true; });
    term.write(data, () => { past = false; if (!left) caught(); });
  };
}

/**
 * Bei CSI 1 J mit dem Cursor ganz unten rechts greift xterm auf die Zeile darunter zu. Gab es dort noch nie eine, wirft es, und das Terminal verarbeitet nichts mehr.
 * Bis zum Cursor ist dort der ganze Schirm, also dasselbe wie CSI 2 J. Aufgerufen wird das innen, denn Geschriebenes käme erst nach dem Rest des Stücks an die Reihe.
 * Heißt es in einer späteren Fassung anders, bleibt der Schirm stehen, aber das Terminal lebt.
 */
export function mend(term: Terminal): void {
  for (const keep of [false, true]) term.parser.registerCsiHandler({ ...(keep ? { prefix: '?' } : {}), final: 'J' }, ([n]) => {
    const b = term.buffer.active;
    if (n !== 1 || b.cursorX + 1 < term.cols || b.getLine(b.cursorY + 1)) return false;
    (term as any)._core?._inputHandler?.eraseInDisplay?.({ params: [2], length: 1 }, keep);
    return true;
  });
}
