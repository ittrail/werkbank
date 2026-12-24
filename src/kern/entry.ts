/** Eine Zeile aus einem Verlauf von Claude, soweit sie zum Gespräch gehört */
export interface Entry { type: 'user' | 'assistant'; message?: { content?: any }; timestamp?: string }

/**
 * So lesen alle eine Zeile, die ein Gespräch, Funde oder Bilder daraus holen. undefined = gehört nicht dazu.
 * Was der Mensch schickt, während Claude arbeitet, steht nicht als „user“ da, sondern als Anhang „queued_command“, und wird hier eine gewöhnliche Nachricht. Nachrichten anderer Sitzungen und Meldungen
 * kommen auf demselben Weg. Darum zählt nur, was ausdrücklich vom Menschen ist: ältere Fassungen von Claude nennen bloß die Herkunft, und isMeta fehlt bei manchem, was nicht von ihm stammt.
 */
export function entryOf(j: any): Entry | undefined {
  if (j.isSidechain || j.isMeta) return undefined;
  if (j.type === 'user' || j.type === 'assistant') return j;
  const a = j.type === 'attachment' ? j.attachment : undefined;
  return a?.type === 'queued_command' && (a.origin?.kind === 'human' || a.humanTurn === true) ? { type: 'user', message: { content: a.prompt }, timestamp: j.timestamp } : undefined;
}
