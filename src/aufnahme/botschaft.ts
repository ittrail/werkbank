/** Was Hauptprozess und Recorder-Fenster einander sagen. Alle Zeiten sind Sekunden seit Beginn der Sitzung, alle Bereiche echte Bildpunkte über alle Bildschirme. */
export type Rect = [x: number, y: number, w: number, h: number];

/** Der Bildschirm, aus dessen Strom ein Bereich kommt. Fehlt unter Windows: Dort holt sich jeder Bereich seine Bilder selbst */
export interface From { id: number; rect: Rect }

/** Hauptprozess an Recorder-Fenster */
export type ToRec =
  /** t0: Beginn auf der Uhr now() (video.ts). mic: Name des Mikrofons, '' = ohne. system: was der PC abspielt */
  | { cmd: 'start'; dir: string; stamp: string; t0: number; fps: number; cursor: boolean; system: boolean; mic: string; aec: boolean; noise: boolean }
  /** Diesen Bereich ab jetzt als videos/<id>.mp4 aufnehmen. software: ohne Grafikkarte, nachdem sie versagt hat */
  | { cmd: 'film'; uid: number; id: string; rect: Rect; screen?: From; software?: boolean }
  | { cmd: 'cut'; uid: number }
  | { cmd: 'stop' }
  /** Ein PNG von diesem Bereich, so wie er jetzt aussieht oder, mit frozen, bei der letzten Auswahl aussah */
  | { cmd: 'shot'; id: string; file: string; rect: Rect; frozen?: boolean }
  /** Ein Bild aus dem eingebauten Browser (BGRA, w × h Punkte) für die Zeitachse: verdecken, einrahmen, verkleinern, als PNG ablegen. size: so groß ist die Seite, in deren Punkten hide und frame zählen */
  | { cmd: 'picture'; n: number; file: string; data: Uint8Array; w: number; h: number; size: [number, number]; hide: Rect[]; frame?: Rect }
  /** Die Auswahl ist vorbei, ihre Bilder werden nicht gebraucht. Festgehalten werden sie mit einer eigenen Nachricht „freeze“, weil Anschlüsse dabei sind */
  | { cmd: 'thaw' }
  /** Vorschau für genau diese Bereiche */
  | { cmd: 'watch'; areas: { uid: number; rect: Rect; screen?: From }[] }
  /** Etwas liegt über dem Bildschirm, das in keine Aufnahme gehört: Bis es weg ist, steht der Film. Nur, wo die Bilder aus einem Strom kommen */
  | { cmd: 'blind'; on: boolean };

/** Und zurück */
export type FromRec =
  | { ev: 'ready' }
  /** Ein Bereich nimmt ab jetzt sofort auf */
  | { ev: 'video'; ready: boolean }
  | { ev: 'preview'; uid: number; jpg: string }
  | { ev: 'started'; uid: number; id: string; startS: number }
  | { ev: 'ended'; uid: number; id: string; stopS: number; frames: number; error?: string; why?: 'encoder' | 'missing' | 'other' }
  | { ev: 'shot'; id: string; at: number; error?: string }
  | { ev: 'picture'; n: number; error?: string }
  /** Die Mikrofone, die es gerade gibt, nach dem Laden und bei jeder Änderung */
  | { ev: 'devices'; mics: string[]; defaultMic: string }
  | { ev: 'level'; system: number; mic: number }
  /** Eine Tonspur: beim ersten Ton mit samples 0, dann am Ende oder wenn sie abbricht */
  | { ev: 'sound'; kind: 'mic' | 'system'; file: string; device: string; startS: number; rate: number; channels: number; samples: number; error?: string }
  /** Diese Quelle lässt sich nicht öffnen oder ist mitten in der Aufnahme ausgefallen. blocked: Das System erlaubt es nicht, sonst wird es weiter versucht */
  | { ev: 'silent'; kind: 'mic' | 'system'; device: string; blocked: boolean; error: string }
  /** Sie ist wieder da, oder ein anderes Gerät ist eingesprungen */
  | { ev: 'back'; kind: 'mic' | 'system'; device: string }
  /** Das Echo der Gegenseite lässt sich hier nicht entfernen */
  | { ev: 'echo' }
  /** Dieser Bildschirm liefert keine Bilder. Versucht wird es weiter */
  | { ev: 'dark'; error: string }
  | { ev: 'stopped' }
  | { ev: 'error'; text: string };
