# Changelog

## 1.3.0

**Before you update**

- **New installations start Claude without `--dangerously-skip-permissions`:** Claude asks before it runs commands or changes
  files. If you come from an earlier version, your launch options stay as they are. You can change them in the settings.
- **Existing connections that share all projects also show the limits of your Claude account from now on.** Every connection has a
  switch for it.

**Usage and limits**

- A line at the bottom of the window shows how much of your Claude plan is used, for each account: five hours and week, with
  the time the limits start again.
- The new page "Usage" counts tokens per hour, day, week and month, by project, session, model and agents. It also shows connected
  computers, for the projects they share.
- Werkbank gives the sessions it starts a silent status line for this. Your own status line keeps running. Claude no longer shows its
  hint "? for shortcuts" in these sessions.

**Sessions**

- A session that stopped at the limit says when the limit ends. If you turn that on, it then goes on by itself.
- Schedules: a project starts a session with your task once, daily or on certain days.
- Search also finds what Claude answered and opens the history at that spot.
- The history shows date and time above Claude's messages, and two buttons lead from one of your messages to the next.
- If you are reading further up, the history stays there when something new arrives.
- An answer counts only for the question its device shows. If two devices answer almost at the same time, the second answer no
  longer approves the next question, which nobody has seen there yet. Werkbank says so and types nothing. This needs 1.3 on both sides.

**Werkbank for macOS and Linux**

- The program with its window now also runs on macOS 13 or newer (Apple silicon and Intel) and on Linux (`.deb`, `.rpm`, AppImage, for x64 and
  arm64). Recording is only available on Windows so far.

**Recorder (Windows)**

- A new recorder can be chosen in the settings. It saves sound as M4A (Opus) and removes the voice of the other side from your
  microphone track. If you want, it writes a timeline of clicks and errors from the built-in browser; what you type is left out. The
  previous recorder stays the default.

## 1.2.1

The first version published on GitHub. Versions up to 1.1.2 were only used internally; the list
says what changed since then.

**Connections**

- Phones and tablets can connect, with the apps for iOS and Android. The invitation is also shown as a
  QR code.
- Computers without a screen can connect, with
  [werkbank-headless](https://github.com/ittrail/werkbank-headless). Projects on Linux and macOS
  open the shell of that computer.
- The public proxy is open to everyone who uses Werkbank. Its access code is built in.
- A connection is only removed when the other side has signed that it disconnected. Without the
  signature it stays and says "Disconnected, says the proxy".
- After a short interruption, whoever is typing or watching waits two seconds at most for the
  next attempt. What did not arrive is reported and does not take effect late.
- Links on the disk and other drive names no longer lead out of a shared project, and a refusal no longer
  names a path the other side may not see.
- A terminal used on two PCs is always drawn for the right width. Claude's full-screen view could be shifted when a second
  PC joined or the window was reloaded.
- A web app opened from another computer gets one checked request per browser connection.
- Before a task sent from another device is submitted, Werkbank checks whether Claude is asking something, so
  that the task does not answer the question by accident.

**On your PC**

- The history and the finds also include messages you send while Claude is working. Existing histories are
  read again once for that.
- A damaged settings file only costs what is really missing, and a full disk is reported at once.
- A terminal that ends no longer ends another program that has been given its old process number.
- Opening a terminal again no longer types answers to old queries into the shell.
- Web apps, terminals and sessions are found on Linux and macOS as well: the core no longer needs
  Electron and is shared with the service.
- Running web apps are called by their program under Linux again, "node" instead of "MainThread".
- If the other computer no longer shares a project, Werkbank says so instead of claiming that it has no sessions.
- The empty input box no longer shows a scroll bar.

**Recorder**

- Screen videos are written by the H.264 encoder of Windows. x264 and x265 are no longer part of Werkbank.
- The input log for mouse, keyboard and touch is off by default. Whoever had it on keeps it on.
- Areas chosen before the start are recorded again. Since 1.1.0 the start broke off at that point, and the
  video, the input log and the details in `session.json` were missing.
- A recording survives standby. If the disk is full, Werkbank says so, and the recording can still be ended.
- Pictures in the video carry the time at which they were really on the screen.

**Installer**

- The licence texts of everything it brings are next to `Werkbank.exe`.
