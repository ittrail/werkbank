# Werkbank

A Windows program for working with many [Claude Code](https://code.claude.com) sessions at
once. It keeps your projects in one place with their sessions, terminals, files, running web
apps and recordings, and shows which session is waiting for you. Sessions that are idle can be
parked: their process ends, the history stays readable, and your next message wakes them again.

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
  <a href="docs/bilder/connections-en.webp"><img src="docs/bilder/connections-en.webp" alt="The connections page: three paired computers, for each what it may see here and what you see there" width="49%"></a>
  <a href="docs/bilder/recording-en.webp"><img src="docs/bilder/recording-en.webp" alt="A recorded meeting: player with marked passages, screenshots and transcript" width="49%"></a>
</p>

All projects, names and texts in the pictures are made up. The program is in English and German.

## Before you start: Claude does not ask

Werkbank starts Claude Code with `--dangerously-skip-permissions`. Claude then runs commands and
changes files without asking first, with all the rights of your account. If you want to be
asked, delete this option in the settings under "Launch options for Claude". Every question then
appears on the yellow sign.

## Installing

You need Windows 10 or 11 on an x64 processor, and Claude Code installed and signed in. The
installer comes with every [release](https://github.com/ittrail/werkbank/releases). It sets up
Werkbank for your Windows account only and needs no administrator rights.

There is no version with a window for macOS and Linux yet, it is planned. The
[service without a window](https://github.com/ittrail/werkbank-headless) runs on both.

## What is where

| Area | What it holds |
|---|---|
| Needs you | Sessions that wait for an answer or approval, or that have finished and not been looked at |
| Agents | All Claude sessions of the project, also those in other terminals, with the sign and name of their terminal tab |
| Assets | What you pasted or dropped, and what Claude created in the project |
| Running apps | Web servers started from the project folder, with a browser view |
| Sitebin | Sites published from the project on [Sitebin](https://github.com/ittrail/sitebin.io), with their view password (encrypted with your Windows account) |
| Links | Addresses from the sessions; star the important ones |
| Contacts | Kept by hand |
| Meetings | Recordings with sound, screen areas, screenshots and marked passages |

`F1` shows all keys. The two that matter most: `Ctrl+Space` jumps anywhere,
`Ctrl+Shift+Space` goes to the next session that needs you.

## Good to know

- **Parking ends the process.** Timed tasks (`/loop`) and text typed into the terminal but not
  sent are lost. Werkbank only parks a session by itself when it has been idle for 30 minutes, is
  not visible and holds no text you started. Sessions that run a web app stay open.
- **Closing** first shows what would end with it. "Finish work first" keeps working agents
  running in the background.
- **After a crash or restart** the board lists the sessions that were open and those that were in the
  middle of something.
- **Sessions in other terminals** can be read. "Bring here" ends them there and continues them
  in Werkbank.
- **Screen videos** are written by the H.264 encoder that comes with Windows. Windows N lacks it until you add
  the "Media Feature Pack" under "Optional features"; until then Werkbank only records sound and screenshots, and
  says so. Areas larger than 4096 × 2304 pixels (about two 4K screens) are scaled down. The scale is in the
  file next to the video.
- **The recorder's input log** writes down everything you type while it runs, passwords included. It is
  off until you turn it on in the recording settings.
- **Data** is in `C:\Users\<you>\Werkbank`. The histories belong to Claude Code (`~/.claude`),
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
For every connection you choose the projects and whether the other side may view or work.

- **"Work" means full power.** Through agents and terminals the other side can do everything your
  Windows account can, outside the chosen projects too. Only "View only" is limited to them.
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
| **werkbank** (this one) | The Windows program and the core that the service shares |
| [werkbank-headless](https://github.com/ittrail/werkbank-headless) | The service without a window for Windows, macOS and Linux |
| [werkbank-proxy](https://github.com/ittrail/werkbank-proxy) | The relay through which the devices find each other |
| [werkbank-client-kern](https://github.com/ittrail/werkbank-client-kern) | The shared Rust core of the two apps |
| [werkbank-ios](https://github.com/ittrail/werkbank-ios) | The app for iPhone and iPad |
| [werkbank-android](https://github.com/ittrail/werkbank-android) | The app for Android |

## Building from source

You need Windows, Node.js 22.12 or newer and, for the recorder, Python 3.13. The tests and the
type check read the source of the proxy, so clone it next to this repository:

```powershell
git clone https://github.com/ittrail/werkbank.git
git clone https://github.com/ittrail/werkbank-proxy.git
cd werkbank-proxy; npm ci
cd ..\werkbank; npm ci
npm start                 # builds and starts; the first time it downloads Electron
```

Without the recorder everything works except recording. `npm run setup:recorder` sets up its
Python environment (about 140 MB) in `recorder\.venv`.

The installer:

```powershell
npm run recorder          # packs the recorder into build\recorder
npm run paket             # writes release\Werkbank-Setup-<version>.exe
```

It is unsigned unless the details for Azure Artifact Signing are in the environment. The head of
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
| `node test/recorder.mjs <folder>` | Checks recording without sound; the input log is a dummy. It only records a small window of its own at the top left. `AUFNAHME=<path to aufnahme.exe>` takes the packed program |
| `node test/vorschau.mjs <folder> [view …] [lang=en]` | Takes pictures of the user interface with made-up data |

| Folder | Content |
|---|---|
| `src/kern` | The core: sessions, terminals, finds, files, sharing. No Electron, runs on Linux and macOS as well. Contract: [docs/KERN.md](docs/KERN.md) |
| `src/main` | The desktop app around it: windows, menus, dialogs, clipboard, recorder |
| `src/remote` | Connections, including the language spoken with the proxy |
| `src/renderer` | The user interface |
| `src/shared` | Types, rules for paths and titles, all texts |
| `recorder` | Recording, in Python |

For another language, copy `src/shared/i18n/de`, translate it and add it to
`src/shared/i18n/index.ts`. `npm test` reports missing texts.

Comments in the code and the documents in `docs/` are in German.

## Licence

[MIT](LICENSE). The installer also contains software under other licences:
[THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md).
