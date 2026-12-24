// Signiert, was electron-builder baut, mit Azure Artifact Signing. Wer ein anderes Zertifikat hat, trägt in electron-builder.yml sein eigenes Skript ein.
//
// - Nur, wenn AZURE_TENANT_ID, AZURE_CLIENT_ID und AZURE_CLIENT_SECRET alle gesetzt sind. Ohne sie bleibt der Bau unsigniert, mit nur einem Teil davon bricht er ab.
// - Dazu gehören dann WERKBANK_SIGNIERENDPUNKT, WERKBANK_SIGNIERKONTO und WERKBANK_SIGNIERPROFIL (Adresse, Konto und Zertifikatsprofil bei Azure) und
//   WERKBANK_SIGNIERBIBLIOTHEK, der Pfad zu Azure.CodeSigning.Dlib.dll aus dem NuGet-Paket Microsoft.ArtifactSigning.Client. Fehlt davon etwas, bricht der Bau ab.
// - signtool.exe kommt aus dem Windows SDK, WERKBANK_SIGNTOOL nennt einen anderen Ort.
// - Jede Programmdatei ohne Signatur bekommt eine, auch die mitgelieferten fremden: So lässt sich die ganze App über ihren Herausgeber erlauben
//   (WDAC, AppLocker). Wer schon eine trägt, behält sie.
// - Das Zertifikat gilt drei Tage, erst der Zeitstempel macht die Signatur dauerhaft.
// - Das Geheimnis liest die Signier-Bibliothek von Microsoft aus der Umgebung. Es steht in keiner Datei, keinem Argument und keinem Protokoll.
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const NAMEN = ['AZURE_TENANT_ID', 'AZURE_CLIENT_ID', 'AZURE_CLIENT_SECRET'], KONTO = { Endpoint: 'WERKBANK_SIGNIERENDPUNKT', CodeSigningAccountName: 'WERKBANK_SIGNIERKONTO', CertificateProfileName: 'WERKBANK_SIGNIERPROFIL' };
// Die Bibliothek probiert sonst eine ganze Reihe von Anmeldungen durch, auch die des Benutzers. Hier zählt nur die Umgebung.
const NICHT = ['ManagedIdentity', 'WorkloadIdentity', 'SharedTokenCache', 'VisualStudio', 'VisualStudioCode', 'AzureCli', 'AzurePowerShell', 'AzureDeveloperCli', 'InteractiveBrowser'].map((n) => `${n}Credential`);

function bereit(env = process.env) {
  if (!NAMEN.some((n) => env[n])) return false;
  const fehlt = [...NAMEN, ...Object.values(KONTO), 'WERKBANK_SIGNIERBIBLIOTHEK'].filter((n) => !env[n]);
  if (fehlt.length) throw new Error(`Zum Signieren fehlt in der Umgebung ${fehlt.join(', ')}`);
  return true;
}

/** Was mit einer Datei geschieht: 'signieren', 'signiert' (trägt schon eine) oder 'kein Programm' */
function lage(b) {
  if (b.length < 0x40 || b.toString('latin1', 0, 2) !== 'MZ') return 'kein Programm';
  const pe = b.readUInt32LE(0x3c), kopf = pe + 24;
  if (kopf + 2 > b.length || b.toString('latin1', pe, pe + 4) !== 'PE\0\0') return 'kein Programm';
  const eintrag = kopf + (b.readUInt16LE(kopf) === 0x20b ? 112 : 96) + 4 * 8; // Verzeichnis 4: die Tabelle der Zertifikate
  return eintrag + 8 <= b.length && b.readUInt32LE(eintrag) && b.readUInt32LE(eintrag + 4) ? 'signiert' : 'signieren';
}

function signtool() {
  if (process.env.WERKBANK_SIGNTOOL) return process.env.WERKBANK_SIGNTOOL;
  const wurzel = path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Windows Kits', '10', 'bin');
  const da = (fs.existsSync(wurzel) ? fs.readdirSync(wurzel) : []).sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((d) => path.join(wurzel, d, 'x64', 'signtool.exe')).filter((f) => fs.existsSync(f));
  if (!da.length) throw new Error(`Zum Signieren fehlt signtool.exe unter ${wurzel}`);
  return da.at(-1);
}
let angaben;
function argumente(datei) {
  if (!angaben) { angaben = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'werkbank-signieren-')), 'angaben.json'); fs.writeFileSync(angaben, JSON.stringify({ ...Object.fromEntries(Object.entries(KONTO).map(([was, name]) => [was, process.env[name]])), ExcludeCredentials: NICHT })); process.once('exit', () => fs.rmSync(path.dirname(angaben), { recursive: true, force: true })); }
  return ['sign', '/fd', 'SHA256', '/tr', 'http://timestamp.acs.microsoft.com', '/td', 'SHA256', '/dlib', process.env.WERKBANK_SIGNIERBIBLIOTHEK, '/dmdf', angaben, datei];
}

let gesagt = false;
exports.default = async ({ path: datei }) => {
  if (!bereit()) { if (!gesagt) console.log('  • unsignierter Bau: Die Angaben für Azure fehlen in der Umgebung'); gesagt = true; return; }
  if (lage(fs.readFileSync(datei)) !== 'signieren') return;
  const werkzeug = signtool();
  // Der Zeitstempeldienst antwortet ab und zu nicht: noch zweimal versuchen, dann bricht der Bau ab
  for (let n = 1; ; n++) {
    try { execFileSync(werkzeug, argumente(datei), { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }); break; }
    catch (e) { if (n === 3) throw new Error(`Signieren von ${path.basename(datei)} schlug fehl: ${String(e.stderr ?? e.message).trim()}`); await new Promise((r) => setTimeout(r, n * 3000)); }
  }
  console.log(`  • signiert: ${path.basename(datei)}`);
};
Object.assign(exports, { bereit, lage });
