/** Ab hier steht die Projektseite da, auch wenn die Aufnahme noch fehlt */
const PAGE = 8000, /** So lange lohnt es, danach noch auf sie zu warten */ LATE = 68_000;

/**
 * Zeigt eine eben beendete Aufnahme. Gemeldet wird sie, bevor sie in der Liste steht und bevor der Stand „nimmt auf“ endet; bei einem anderen PC oder unter Last dauert das länger.
 * Läuft wirklich schon die nächste Aufnahme, bleibt deren Fenster vorn. page öffnet die Projektseite und liefert, ob der Mensch noch genau dort ist: Wer weitergegangen ist, wird nicht zurückgeholt.
 */
export function showRecorded(o: { listed(): boolean; recording(): boolean; open(): void; page(): () => boolean }): void {
  const from = Date.now(); let here: (() => boolean) | undefined;
  const look = (): void => {
    const age = Date.now() - from, busy = o.recording();
    if (here && (busy || !here())) return;
    if (!busy && o.listed()) return o.open();
    if (!here && age >= PAGE) { if (busy) return; here = o.page(); }
    if (age < LATE) setTimeout(look, 100);
  };
  look();
}
