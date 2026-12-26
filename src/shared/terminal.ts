/** Was ein Terminal von selbst schickt: Antworten auf Abfragen, Blick, Maus. Geht das verloren, fehlt niemandem etwas, und als Eingabe eines Menschen zählt es nicht */
export const ITSELF = /^\x1b(\[[IO]|\[<[\d;]*[Mm]|\[M[^]{3}|\[[?>]?[\d;]*([cnRt]|\$y)|P[^]*\x1b\\|\]\d+;[^]*)$/;
