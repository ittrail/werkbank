// Eigener Ordner für echte Claude-Sitzungen in Tests: neben werkbank, denn dort gilt das Vertrauen des Ordners darüber.
// In einem Git-Repo fragt Claude beim ersten Start „Trust this folder?“, und das soll ein Mensch beantworten, kein Test.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const WORK = path.resolve(import.meta.dirname, '../../werkbank-probe'), WORK_ID = WORK.toLowerCase();
/** Verläufe, die Claude zu diesem Ordner schreibt */
export const HISTORY = path.join(os.homedir(), '.claude/projects', WORK.replace(/[^a-zA-Z0-9]/g, '-'));
const clear = () => { for (const d of [WORK, HISTORY]) try { fs.rmSync(d, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch { /* endet gerade noch */ } };
export function useWork() { clear(); fs.mkdirSync(WORK, { recursive: true }); process.on('exit', clear); }
