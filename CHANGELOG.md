# Changelog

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
