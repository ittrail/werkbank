/** Der Einladungslink, soweit ihn die Oberfläche kennen muss: seine Form und sein Bild als QR-Code. Beides entsteht hier auf dem PC, denn im Link steckt das Geheimnis der Einladung. */
import { encode } from 'uqr';

/**
 * Host des Proxys oder '', wenn der Link nicht vollständig ist. Prüft nur die Form: Version 1 Byte, Nummer 16, Geheimnis 32, Kennung 32, zusammen 81 Byte in Base64,
 * dahinter mit ~ der Zugangscode, falls der Proxy einen verlangt. Ob der Link gilt, weiß erst die andere Seite.
 */
export function joinHost(link: string): string {
  const m = /^\s*(?:https:\/\/([^/#\s]+)\/koppeln|werkbank:\/\/koppeln\/([^/#\s]+))\/?#[\w-]{108}(?:~[\w-]+)?\s*$/i.exec(link);
  return m?.[1] ?? m?.[2] ?? '';
}

/** size = Module je Kante samt Rand, px = CSS-Pixel je Modul (in großen Fenstern gibt remote.css einen dazu), path = alle dunklen Module in einem Zug */
export interface QrImage { size: number; px: number; path: string }
/**
 * Fehlerkorrektur M, und rundum die vier hellen Module, an denen eine Kamera den Code findet. Ein Modul hat ganze Pixel, sonst wären die Balken verschieden breit:
 * vier, gut ein Millimeter, aus Armlänge zu lesen; bei sehr langen Links drei.
 */
export function qrImage(text: string): QrImage {
  const { data, size } = encode(text, { ecc: 'M', border: 4 });
  let path = '';
  data.forEach((row, y) => { for (let x = 0; x < size; x++) if (row[x]) { const from = x; while (row[x]) x++; path += `M${from} ${y}H${x}v1H${from}z`; } });
  return { size, px: size > 75 ? 3 : 4, path };
}
