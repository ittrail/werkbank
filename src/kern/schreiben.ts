import fs from 'node:fs';

/** Ersetzt die Datei ganz oder gar nicht. Ohne fsync kann nach einem Stromausfall die neue Datei schon da sein und ihr Inhalt noch nicht */
export function replaceFile(file: string, content: string | Uint8Array): void {
  const tmp = file + '.tmp', fd = fs.openSync(tmp, 'w');
  try { fs.writeFileSync(fd, content); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
  fs.renameSync(tmp, file);
}
