/** Was host.ts und client.ts gemeinsam haben: Einstellungen von HTTP/2, Zeilen, ganze Inhalte und Fehler, die ein Mensch zu lesen bekommt. */
import type { ServerSessionOptions } from 'node:http2';
import { Transform, type Readable, type Stream } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';
import type { Msg } from '../shared/i18n';

/** Fehler mit einem Text für den Menschen */
export class PeerError extends Error { constructor(public msg: Msg) { super(typeof msg === 'string' ? msg : msg.k); } }

/**
 * So viel darf unterwegs sein. Was in der Leitung steckt, kann kein Tastendruck überholen: Bei 20 MBit/s sind 384 KB rund 150 ms.
 * Kleiner bremste große Dateien über weite Strecken, größer die Terminals.
 */
export const LINE_WINDOW = 384 * 1024;
export const H2: ServerSessionOptions = { settings: { initialWindowSize: 256 * 1024, enablePush: false, maxConcurrentStreams: 300, maxHeaderListSize: 32 * 1024 }, maxSessionMemory: 64 };

/** Der Client meldet sich spätestens alle BEAT ms; bleibt es DEAD ms lang ganz still, ist die Leitung tot, auch wenn es noch niemand gemerkt hat. */
export const BEAT = 5000, DEAD = 16_000;
/** So lange hält der Host nach einem Abriss Terminals und Reihenfolge der Eingaben fest */
export const GRACE = 60_000;

/** Wie viel Arbeit jemand auslösen darf: burst auf einmal, danach rate je Sekunde. false = aufgebraucht */
export function budget(burst: number, rate: number): (cost: number) => boolean {
  let left = burst, at = performance.now();
  return (cost) => {
    const now = performance.now();
    left = Math.min(burst, left + ((now - at) / 1000) * rate); at = now;
    if (left < cost) return false;
    left -= cost;
    return true;
  };
}

/**
 * Bricht einen Strom ab. Nie stream.close(code) dafür nehmen: Liegen noch ungesendete Daten darin, dreht sich Node 22 im nativen Teil endlos und
 * belegt dabei allen Speicher (gemessen: 42 GB), und Node 24 meldet den Abbruch der anderen Seite erst, wenn sie weiterliest.
 */
export const cut = (s: (Stream & { destroyed: boolean; destroy(e?: Error): unknown }) | undefined): void => { if (s && !s.destroyed) s.destroy(new Error('abgebrochen')); };

/** So viele einzelne Werte darf eine Nachricht haben. Winzige brauchen gelesen ein Vielfaches ihres Texts: Aus erlaubten 64 MB voller „{},“ würden über 2 GB. Je 20.000 Dateien und Links, mehr gehen nie hinaus, sind zusammen rund 400.000. */
const MAX_VALUES = 1.5e6;
/** JSON.parse für alles, was eine Gegenstelle schickt. Gezählt wird vor dem Lesen, denn danach ist es zu spät. */
export function parse(text: string): any {
  let n = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 34) for (;;) { // Texte überspringen: Eine lange Tabelle in einem Text ist ein einziger Wert
      i = text.indexOf('"', i + 1);
      if (i < 0) throw new Error('kein JSON');
      let k = i;
      while (text.charCodeAt(k - 1) === 92) k--;
      if ((i - k) % 2 === 0) break; // sonst gehört das Anführungszeichen zum Text
    } else if ((c === 44 || c === 91 || c === 123) && ++n > MAX_VALUES) throw new Error('zu viele Werte');
  }
  return JSON.parse(text);
}

/** Liest eine JSON-Zeile je Ereignis. Unsinn oder eine zu lange Zeile beendet den Strom. */
export function readLines(s: Readable, max: number, line: (x: any) => void): void {
  const dec = new StringDecoder('utf8');
  let parts: string[] = [], held = 0;
  s.on('data', (d: Buffer) => {
    let text = dec.write(d);
    for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n')) {
      const whole = parts.join('') + text.slice(0, i);
      parts = []; held = 0; text = text.slice(i + 1);
      let x: unknown;
      try { x = parse(whole); } catch { cut(s); return; }
      line(x);
      if (s.destroyed) return;
    }
    if (text) { parts.push(text); held += text.length; }
    if (held > max) cut(s);
  });
}

/**
 * Ist der Strom schon vorbei, bevor ihm jemand zuhört? 'ganz' heißt leer und ordentlich beendet, denn gelesen hat ja noch niemand. Was schon gemeldet ist, kommt kein zweites Mal.
 * Wer nach einem await zu lauschen beginnt, fragt deshalb zuerst hier.
 */
export function over(s: Readable): 'ganz' | 'abgerissen' | undefined {
  if (s.readableEnded && !(s as { rstCode?: number }).rstCode) return 'ganz';
  return s.destroyed ? 'abgerissen' : undefined;
}

/** Alles auf einmal, höchstens max Byte. Endet der Strom, weil die Leitung riss, scheitert es, statt halbe Inhalte zu liefern. purse begrenzt, was mehrere zugleich halten. */
export function readAll(s: Readable, max: number, purse = { left: Infinity }): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const past = over(s);
    if (past) return past === 'ganz' ? resolve(Buffer.alloc(0)) : reject(new Error(past));
    const parts: Buffer[] = [];
    let n = 0;
    s.on('data', (d: Buffer) => { n += d.length; purse.left -= d.length; if (n > max || purse.left < 0) { reject(new Error('zu groß')); cut(s); } else parts.push(d); });
    s.once('close', () => { purse.left += n; });
    // HTTP/2 meldet auch einen abgebrochenen Strom als zu Ende; nur der Grund verrät ihn
    s.once('end', () => ((s as { rstCode?: number }).rstCode ? reject(new Error('abgerissen')) : resolve(Buffer.concat(parts))));
    s.once('error', reject).once('close', () => reject(new Error('abgerissen')));
  });
}

/** Lässt genau size Byte durch. HTTP/2 meldet auch einen abgerissenen Strom als zu Ende; ohne die Zählung gälte eine halbe Datei als ganze. */
export function exactly(size: number): Transform {
  let n = 0;
  return new Transform({
    transform(d: Buffer, _e, cb) { n += d.length; if (n > size) cb(new Error('zu lang')); else cb(null, d); },
    flush(cb) { cb(n === size ? null : new Error('abgerissen')); },
  });
}

/** Meldet sich, wenn ms lang nichts mehr über die Leitung kam. ask fragt zwischendurch nach einem Lebenszeichen. */
export function watchdog(bytes: () => number, dead: () => void, ask?: () => void): () => void {
  let last = bytes(), quiet = 0;
  // Gezählt werden Schläge, nicht Zeit: Stand dieser PC selbst eine Weile still, liegt die Antwort vielleicht schon ungelesen da
  const t = setInterval(() => {
    const n = bytes();
    if (n !== last) { last = n; quiet = 0; }
    if (++quiet * BEAT > DEAD) { clearInterval(t); dead(); } else ask?.();
  }, BEAT);
  t.unref();
  return () => clearInterval(t);
}
