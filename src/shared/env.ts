/** Spuren des Terminals oder Dienstes, aus dem Werkbank selbst gestartet wurde: Mit TMUX oder TERM_PROGRAM hielten sich Programme für dort zu Hause, mit NOTIFY_SOCKET sprächen sie für den Dienst. */
const OUTER = /^(TERM_PROGRAM(_VERSION)?|TERM_SESSION_ID|TMUX(_PANE)?|STY|WINDOW|VTE_VERSION|LC_TERMINAL(_VERSION)?|(ITERM|KITTY|WEZTERM|GHOSTTY|KONSOLE|ALACRITTY)_\w+|NOTIFY_SOCKET|INVOCATION_ID|JOURNAL_STREAM|LISTEN_(FDS|PID|FDNAMES)|MAINPID|MANAGERPID|WATCHDOG_(PID|USEC)|SYSTEMD_EXEC_PID|MEMORY_PRESSURE_\w+|XPC_\w+)$/;
/** Gilt, wenn niemand sagt, welches Windows es ist */
export const WINDOWS_11 = 26200;
/** Build aus einer Angabe wie „10.0.26200“, 0 = nicht Windows */
export const windowsBuild = (platform: string, version: string): number => (platform === 'win32' ? Number(/^\d+\.\d+\.(\d+)/.exec(version)?.[1]) || WINDOWS_11 : 0);
/** Kann Werkbank an diesem PC aufnehmen? wayland = Linux ja, aber nicht in dieser Sitzung */
export type Recording = 'yes' | 'wayland' | 'no';
/** Unter Linux nur mit X11: Wayland verrät keinem Programm, wo seine Fenster liegen, und gibt den Bildschirm nur nach einer eigenen Frage her. Am Mac bleibt es zu, bis es dort geprüft ist; WERKBANK_RECORD öffnet es dafür */
export function recording(platform: string, env: Record<string, string | undefined>): Recording {
  if (platform === 'win32') return 'yes';
  if (platform === 'linux') return env.XDG_SESSION_TYPE === 'wayland' || (!!env.WAYLAND_DISPLAY && env.XDG_SESSION_TYPE !== 'x11') ? 'wayland' : 'yes';
  return platform === 'darwin' && !!env.WERKBANK_RECORD ? 'yes' : 'no';
}
/**
 * Umgebung ohne die Variablen einer umgebenden Claude-Sitzung, sonst hält sich die neue für eine untergeordnete.
 * extra kommt von System.env(): Ein Dienst hat ein karges PATH, mit dem Claude weder git noch node fände.
 */
export function cleanEnv(env: NodeJS.ProcessEnv, extra: Record<string, string> = {}): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...env, ...extra })) {
    if (v === undefined) continue;
    if (/^(CLAUDECODE|CLAUDE_(CODE_|PID$|EFFORT$))/i.test(k) && !/^CLAUDE_CODE_(USE_|MAX_|GIT_BASH_PATH|DISABLE_|ENABLE_)/i.test(k)) continue;
    if (/^(ELECTRON_|WERKBANK_|WT_)/i.test(k) || OUTER.test(k)) continue;
    out[k] = v;
  }
  return { ...out, TERM: 'xterm-256color', COLORTERM: 'truecolor' };
}
