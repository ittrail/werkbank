/**
 * Kennungen entfernter Dinge. Was von einer Gegenstelle kommt, trägt vorne ihren Kurznamen: „@k3f9q2mzt1~c:\projects\x“.
 * Damit laufen lokale und entfernte Projekte durch dieselbe Oberfläche, und der Hauptprozess weiß, wohin ein Befehl gehört.
 */
import type { PeerSystem } from './types';

const MARK = /^@([a-z2-7]{10})~/;
export const peerKey = (peerId: string): string => peerId.slice(0, 10);
/** Kurzname der Gegenstelle oder '' bei lokalen Dingen */
export const peerOf = (id: string | undefined): string => MARK.exec(id ?? '')?.[1] ?? '';
/** Kennung, wie sie auf dem PC der Gegenstelle heißt */
export const bare = (id: string): string => id.replace(MARK, '');
export const withPeer = (key: string, id: string): string => (id ? `@${key}~${id}` : id);
/** Was /hallo als system nennt. Werkbank 1.1 nennt keines, und die gibt es nur unter Windows */
export const systemOf = (x: unknown): PeerSystem => (x === 'linux' || x === 'darwin' ? x : 'win32');
