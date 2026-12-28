# Werkbank

A program for Windows, macOS and Linux for working with many [Claude Code](https://code.claude.com)
sessions at once. It keeps your projects in one place with their sessions, terminals, files, running web
apps and recordings, and shows which session is waiting for you. Sessions that are idle can be
parked: their process ends, the history stays readable, and your next message wakes them again.
It also shows how much of your Claude plan is used, and what for.

On request, several computers connect to each other, end-to-end encrypted. You can then use the
sessions on another PC, on a server without a screen or from your phone.

This is an independent project. It is not affiliated with or endorsed by Anthropic. Claude and
Claude Code are products of Anthropic, and you need your own access to them.

**Website:** <https://werkbank.ittrail.at> · **Deutsch:** [README.de.md](README.de.md) ·
[Security](SECURITY.md) · [Contributing](CONTRIBUTING.md) · [Changelog](CHANGELOG.md)

## What it looks like

<p>
  <a href="docs/bilder/board-en.webp"><img src="docs/bilder/board-en.webp" alt="The board: on the left a yellow sign with two sessions that need you and the list of projects, on the right all projects as badges and the sessions that are working" width="49%"></a>
  <a href="docs/bilder/side-by-side-en.webp"><img src="docs/bilder/side-by-side-en.webp" alt="Two sessions side by side: the terminal of a working session on the left, the history of a parked one with a box to wake it on the right" width="49%"></a>
</p>
<p>
  <a href="docs/bilder/usage-en.webp"><img src="docs/bilder/usage-en.webp" alt="The usage page: the limits of two Claude accounts, below them the tokens of the last seven days as bars and split by project" width="49%"></a>
  <a href="docs/bilder/schedules-en.webp"><img src="docs/bilder/schedules-en.webp" alt="The schedules of a project: one task that starts from Monday to Friday at 06:30" width="49%"></a>
</p>
<p>
  <a href="docs/bilder/connections-en.webp"><img src="docs/bilder/connections-en.webp" alt="The connections page: three paired computers, for each what it may see here and what you see there" width="49%"></a>
  <a href="docs/bilder/recording-en.webp"><img src="docs/bilder/recording-en.webp" alt="A recorded meeting: player with marked passages, screenshots and transcript" width="49%"></a>
</p>

All projects, names and texts in the pictures are made up. The program is in English and German.

## Before you start: whether Claude asks

Claude Code asks before it runs commands or changes files. Every question then appears on the yellow
sign, and you can also answer it from another computer or your phone.

If you want Claude to work without asking, enter `--dangerously-skip-permissions` in the settings under
"Launch options for Claude". Claude then runs commands and changes files with all the rights of your
account. **Up to version 1.2.1 this was the default.** If you update from there, your launch options
stay as they are.

## Installing

You need Claude Code, installed and signed in. The files come with every
[release](https://github.com/ittrail/werkbank/releases).

| System | File | How |
|---|---|---|
| Windows 10 and 11, x64 | `Werkbank-Setup-<version>.exe` | Run it. It installs for your Windows account only and needs no administrator rights |
| macOS 13 or newer | `Werkbank-<version>-arm64.dmg` for Apple silicon, `-x64.dmg` for Intel | Open it and drag Werkbank to "Applications" |
| Debian 12, Ubuntu 22.04 or newer, x64 and arm64 | `werkbank_<version>_<amd64\|arm64>.deb` | `sudo apt install ./werkbank_<version>_amd64.deb` |
| Fedora and other systems with RPM | `werkbank-<version>.<x86_64\|aarch64>.rpm` | `sudo dnf install ./werkbank-<version>.x86_64.rpm` |
| Other Linux with glibc 2.28 or newer | `Werkbank-<version>-<x86_64\|arm64>.AppImage` | Make it executable and start it. On Ubuntu 24.04 or newer take the `.deb`: the system blocks the sandbox of AppImages there |

The programs for Windows and macOS are signed by IT-Trail GmbH, the ones for macOS are also notarised by
Apple. The packages for Linux are not signed, so compare them with the checksums of the release.

**The versions for macOS and Linux are new.** We have tested the version for Intel chips only on a Mac
with an Apple chip, through Rosetta, and not on a real Intel Mac yet. On Linux we have tested it with
a window in Ubuntu 24.04 inside Windows (WSL), but not on a real desktop such as GNOME or KDE yet. If something does not work there, please
[tell us](https://github.com/ittrail/werkbank/issues). Recording meetings works on Windows. On Linux it works with X11 only and without
the sound of the other side, on the Mac not yet.

On a computer without a screen, use the
[service without a window](https://github.com/ittrail/werkbank-headless).

## What is where

| Area | What it holds |
|---|---|
| Needs you | Sessions that wait for an answer or approval, or that have finished and not been looked at |
| Agents | All Claude sessions of the project, also those in other terminals, with the sign and name of their terminal tab |
| Assets | What you pasted or dropped, and what Claude and its subagents created in the project. 3D models (STL, 3MF, GLB, OBJ) open here too |
| Files | The folder of the project, only for viewing |
| Running apps | Web servers started from the project folder, with a browser view |
| Schedules | Tasks that start by themselves: once, daily or on certain days |
| Sitebin | Sites published from the project on [Sitebin](https://github.com/ittrail/sitebin.io), with their view password (encrypted with your account on the computer) |
| Links | Addresses from the sessions; star the important ones |
| Contacts | Kept by hand |
| Meetings | Recordings with sound, screen areas, screenshots and marked passages. Recording needs Windows, or Linux with X11 |

`F1` shows all keys. The two that matter most: `Ctrl+Space` jumps anywhere, also by a sentence that you or
Claude once wrote. `Ctrl+Shift+Space` goes to the next session that needs you. On the Mac they are `⌘K` and
`⇧⌘K`.

## Terminal or history

A running session starts with its terminal, exactly as Claude Code draws it. At the top of the session, or with
`Ctrl+Shift+L` (`⌘L` on the Mac), you switch to the history and carry on the conversation there:

- Your messages, Claude's answers and the files that belong to them are below each other. Pictures, 3D models, sound and
  video are shown directly.
- Subagents are closed lines. Opened, they show what they did.
- If Claude is working, your message waits its turn. Questions from Claude are answered in the terminal; your draft stays.

## Limits, usage and schedules

- **Limits.** The line at the bottom of the window shows how much of your Claude plan is used and when the limits
  start again. Claude Code reports this to the sessions that Werkbank starts. For this, Werkbank gives them a silent
  status line; if you have one of your own, it keeps running.
- **Usage.** A click on the line opens the page with the tokens per hour, day, week or month, split by project,
  session, model and agents. Werkbank counts them in the histories on your computer and asks no server.
- **When a session stops at the limit,** it says when the limit ends. If you turn that on, Werkbank then sends it
  "Please continue."
- **Schedules** start an ordinary session with your task. Werkbank has to be running at that time; if it was off, it
  catches up for up to an hour. If Claude asks something, the session waits for you.

## Good to know

- **Parking ends the process.** Timed tasks (`/loop`) and text typed into the terminal but not
  sent are lost. Werkbank only parks a session by itself when it has been idle for 30 minutes, is
  not visible and holds no text you started. Sessions that run a web app stay open.
- **Closing** first shows what would end with it. "Finish work first" keeps working agents
  running in the background.
- **On the Mac,** agents keep working when you close the window. The Dock icon brings it back, `⌘Q` quits Werkbank.
- **After a crash or restart** the board lists the sessions that were open and those that were in the
  middle of something.
- **Sessions in other terminals** can be read. "Bring here" ends them there and continues them
  in Werkbank.
- **Two recorders.** On Windows you can choose a new one in the settings; on Linux there is only this one. It records sound as M4A and, if you want, writes a
  timeline of clicks and errors from Werkbank's browser. It has not been used much yet, so the previous one stays
  the default on Windows.
- **Screen videos** of the previous recorder are written by the H.264 encoder that comes with Windows. Windows N
  lacks it until you add the "Media Feature Pack" under "Optional features"; until then Werkbank only records sound
  and screenshots, and says so. Areas larger than 4096 × 2304 pixels (about two 4K screens) are scaled down. The scale is in the
  file next to the video.
- **The recorder's input log** writes down everything you type while it runs, passwords included. It is
  off until you turn it on in the recording settings.
- **Data** is in the folder `Werkbank` in your user folder. The histories belong to Claude Code (`~/.claude`),
  and Werkbank only reads them. It relies on Claude Code's own files, so a new version of Claude Code
  can break something until Werkbank follows.

## Connecting computers

Connections are off until you turn them on. Until then Werkbank sends nothing to any server.

```
Werkbank on your PC ──┐           ┌── Werkbank on another PC
                      ├── proxy ──┤
app on your phone   ──┘           └── service without a window

        encrypted from device to device with TLS 1.3
```

One side invites with a link or QR code, the other opens it, and both compare six digits.
For every connection you choose the projects, whether the other side may view or work, and whether it sees
the limits of your Claude account.

- **"Work" means full power.** Through agents and terminals the other side can do everything your
  account on the computer can, outside the chosen projects too. Only "View only" is limited to them.
- **An answer counts for the question you see.** If two devices answer almost at the same time, the second answer
  does not approve the next question by accident. This needs version 1.3 on both sides.
- **Disconnecting** works on either side and takes effect at once.
- **The proxy** passes on encrypted data. It sees which devices are online from which IP address,
  who is connected to whom, when, and how much is transferred. It sees no names, projects or
  content.

**The public proxy.** The default is the public proxy run by IT-Trail GmbH
(`werkbank-proxy.ittrail.cloud`). It stays online until further notice but can go offline at any
time. There is no service guarantee. If you want to be independent, run your own with
[werkbank-proxy](https://github.com/ittrail/werkbank-proxy).

Werkbank has the access code for the public proxy built in (`PUBLIC_CODE` in
`src/remote/types.ts`). It belongs to this proxy and is not a secret. If the code is changed one
day, only up-to-date versions get in.

How it works in detail, and why: [docs/VERBINDUNGEN.md](docs/VERBINDUNGEN.md) (German).

## The repositories

| Repository | What it is |
|---|---|
| **werkbank** (this one) | The program with a window and the core that the service shares |
| [werkbank-headless](https://github.com/ittrail/werkbank-headless) | The service without a window for Windows, macOS and Linux |
| [werkbank-proxy](https://github.com/ittrail/werkbank-proxy) | The relay through which the devices find each other |
| [werkbank-client-kern](https://github.com/ittrail/werkbank-client-kern) | The shared Rust core of the two apps |
| [werkbank-ios](https://github.com/ittrail/werkbank-ios) | The app for iPhone and iPad |
| [werkbank-android](https://github.com/ittrail/werkbank-android) | The app for Android |

## Building from source

You need Node.js 22.12 or newer and, for the previous recorder on Windows, Python 3.13. The tests and the
type check read the source of the proxy, so clone it next to this repository:

```sh
git clone https://github.com/ittrail/werkbank.git
git clone https://github.com/ittrail/werkbank-proxy.git
cd werkbank-proxy
npm ci
cd ../werkbank
npm ci
npm start                 # builds and starts; the first time it downloads Electron
```

On Windows, `npm run setup:recorder` sets up the Python environment (about 140 MB) of the previous recorder in
`recorder\.venv`. The new one needs nothing more.

The packages:

| Command | Runs on | What it writes to `release` |
|---|---|---|
| `npm run recorder`, then `npm run paket` | Windows | `Werkbank-Setup-<version>.exe` |
| `npm run paket:mac -- --ohne-signatur` | macOS | Both disk images, unsigned. Without the option it signs and notarises them, see the head of [`scripts/paket-mac.sh`](scripts/paket-mac.sh) |
| `npm run paket:linux` | macOS with Docker | `.deb`, `.rpm` and AppImage for x64 and arm64 |

The installer for Windows is unsigned unless the details for Azure Artifact Signing are in the environment. The head of
[`scripts/signieren.cjs`](scripts/signieren.cjs) lists them. Before you pass on an installer you built,
read [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md): the packed recorder contains libraries
under the LGPL. The build stops if a GPL encoder (x264, x265) gets into it.

| Command | What it does |
|---|---|
| `npm run typecheck`, `npm test` | Types and logic. Runs on macOS and Linux too |
| `npm run test:app` | The same tests with Electron as the runtime |
| `npm run e2e` | Tries out the real app, outside the visible screen. `-- --claude` also starts a real Claude session, which uses your access. `-- --aufnahme` only checks recording: choose an area, then start. A small test window appears at the top left for that |
| `node test/zwei.mjs` | Pairs two real Werkbanks through a proxy of its own and tries out what goes between them |
| `node test/film.mjs <folder>` | Checks the screen video with made-up pictures: each one has to appear at exactly its time, also after a crash, a write error and a quarter of an hour of standby. Does not touch the screen |
| `node test/recorder.mjs [--neu] <folder>` | Checks recording without sound, with `--neu` the new recorder; the input log is a dummy. It only records a small window of its own at the top left. `AUFNAHME=<path to aufnahme.exe>` takes the packed program |
| `node test/vorschau.mjs <folder> [view …] [lang=en]` | Takes pictures of the user interface with made-up data |

| Folder | Content |
|---|---|
| `src/kern` | The core: sessions, terminals, finds, files, sharing. No Electron, runs on Linux and macOS as well. Contract: [docs/KERN.md](docs/KERN.md) |
| `src/main` | The desktop app around it: windows, menus, dialogs, clipboard, recorder |
| `src/aufnahme` | The new recorder. How it works: [docs/RECORDER.md](docs/RECORDER.md) (German) |
| `src/remote` | Connections, including the language spoken with the proxy |
| `src/renderer` | The user interface |
| `src/shared` | Types, rules for paths and titles, all texts |
| `recorder` | The previous recorder, in Python |

For another language, copy `src/shared/i18n/de`, translate it and add it to
`src/shared/i18n/index.ts`. `npm test` reports missing texts.

Comments in the code and the documents in `docs/` are in German.

## Licence

[MIT](LICENSE). The packages also contain software under other licences:
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
