/**
 * Bindet Eingaben an die Frage, die jemand vor sich hat (docs/VERBINDUNGEN.md, „Eine Taste gilt der Frage, die man sieht“). Sehen zwei Geräte dieselbe Sitzung, hat eines Frage 1 vielleicht schon
 * beantwortet, während das andere sie noch zeigt: Dessen Taste erteilte sonst die nächste Freigabe, die dort noch niemand gesehen hat. Jedes Gerät erfährt darum im Terminalstrom eine Marke,
 * sobald die Frage bei ihm steht, und schickt sie mit jeder Eingabe zurück.
 */
import { NotShown, type Seen } from '../remote/types';

/** So lange ruht das Bild, bis die Frage als gezeigt gilt. Schneller antwortet niemand auf etwas, das er gelesen hat */
const CALM = 300;
/** Malt Claude ohne Pause weiter, etwa an einem Zähler in der Frage, gilt sie so lange nach dem ersten neuen Bild */
const LONGEST = 1000;
/** Eine Taste ohne Wirkung bringt kein neues Bild. Danach ist das alte das aktuelle */
const SILENT = 3000;
/** Solange Claude noch nichts über sich sagt, fragt es vielleicht, ob es dem Ordner trauen darf */
export const STARTING = 'start';

/** Welche Frage Claude in diesem Augenblick stellt und seit wann */
export interface Asking { stamp: string; at: number }

interface Shown {
  /** Eingaben und Antworten je Gerät; '' ist dieses Fenster */
  keys: Map<string, number>; answers: Map<string, number>; total: number; /** wer zuletzt etwas eingab */ by: string; typed: number;
  stamp?: string;
  /** Seit wann ein neues Bild zu erwarten ist, wann das erste danach kam und wann das letzte */
  from: number; first: number; last: number;
  /** Die Frage steht da, und die Marke ging hinaus */
  told: boolean;
  timer?: NodeJS.Timeout;
}

export class Questions {
  private all = new Map<string, Shown>();
  /** asking liest jedes Mal frisch; tell: Die Marke hat sich geändert, siehe mark */
  constructor(private o: { asking(ptyId: string): Asking | undefined; tell(ptyId: string): void }) {}

  private of(id: string): Shown {
    let q = this.all.get(id);
    if (!q) this.all.set(id, q = { keys: new Map(), answers: new Map(), total: 0, by: '', typed: 0, from: 0, first: 0, last: 0, told: false });
    return q;
  }
  forget(id: string): void { clearTimeout(this.all.get(id)?.timer); this.all.delete(id); }

  output(id: string): void {
    const q = this.of(id), first = q.last < q.from;
    q.last = Date.now();
    if (first) q.first = q.last;
    if (first && q.stamp !== undefined && !q.told) this.arm(id, q); // gewartet wurde darauf, dass nichts kommt
  }
  /** Jemand hat etwas eingegeben: Ab hier gilt das Bild der anderen nicht mehr */
  typed(id: string, viewer: string): void {
    const q = this.of(id);
    q.keys.set(viewer, (q.keys.get(viewer) ?? 0) + 1); q.total++; q.by = viewer;
    q.from = q.typed = Date.now(); q.told = false;
    if (q.stamp !== undefined) this.arm(id, q);
  }
  /** Claudes Zustand kann sich geändert haben, oder jemand sieht neu hin */
  look(id: string): void {
    const q = this.of(id), a = this.o.asking(id);
    if (a?.stamp !== q.stamp) {
      q.stamp = a?.stamp; q.told = false;
      if (!a) { clearTimeout(q.timer); this.o.tell(id); return; }
      q.from = Math.max(q.typed, a.at);
      if (q.last >= q.from && q.first < q.from) q.first = q.from;
    }
    if (!a || q.told) return;
    if (Date.now() < this.due(q)) return this.arm(id, q);
    q.told = true; this.o.tell(id);
  }
  private due(q: Shown): number { return q.last >= q.from ? Math.min(q.last + CALM, q.first + LONGEST) : q.from + SILENT; }
  private arm(id: string, q: Shown): void {
    clearTimeout(q.timer);
    q.timer = setTimeout(() => this.look(id), Math.min(SILENT, Math.max(10, this.due(q) - Date.now())));
    q.timer.unref();
  }

  /** Was dieses Gerät mitschicken soll: Frage, Eingaben der anderen, eigene Antworten. '' = Es fragt nichts, oder die Frage steht noch nicht da */
  mark(id: string, viewer: string): string {
    const q = this.of(id);
    return q.stamp !== undefined && q.told ? [q.stamp, q.total - (q.keys.get(viewer) ?? 0), q.answers.get(viewer) ?? 0].join('.') : '';
  }
  /** Wirft, wenn die Eingabe einer Frage gälte, die dort nicht zu sehen war. Unmittelbar vor dem Schreiben aufrufen */
  check(id: string, viewer: string, seen: Seen): void {
    const q = this.of(id), a = this.o.asking(id), [stamp, others, own] = seen.q.split('.');
    const alone = others === String(q.total - (q.keys.get(viewer) ?? 0)), mine = own === String(q.answers.get(viewer) ?? 0);
    // Ist gerade nichts offen, kann eine Eingabe nichts freigeben. War sie aber für eine Frage gedacht, die eben jemand anderes beantwortet hat, stünde sie nur am Anfang des nächsten Auftrags
    const good = a ? stamp === a.stamp && alone && (!seen.once || mine) || !seen.once && !seen.q && a.stamp === STARTING : !seen.once && (!seen.q || alone);
    if (!good) throw new NotShown();
    if (seen.once) q.answers.set(viewer, (q.answers.get(viewer) ?? 0) + 1);
  }
  /** Darf eine Taste aus diesem Fenster hinein? Nein, wenn eben ein anderes Gerät geantwortet hat und die nächste Frage noch keine 300 ms dasteht. Sonst ist es ein Terminal wie jedes andere */
  here(id: string): boolean {
    const q = this.all.get(id);
    if (!q?.by) return true;
    const a = this.o.asking(id);
    if (!a || a.stamp === STARTING) return true;
    this.look(id);
    return q.told;
  }
}
