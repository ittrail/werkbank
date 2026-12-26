# Third-party notices

Werkbank itself is under the [MIT licence](LICENSE). The packages for Windows, macOS and Linux also
bring the software listed here. The build collects the full licence texts into `LIZENZEN.txt`, which
comes with every package, and stops if a text is missing. The texts that no package brings along
are in [`lizenzen/`](lizenzen).

Apart from the two typefaces, the source code in this repository contains none of these parts. npm and
pip fetch them, in the versions from `package-lock.json` and `recorder/requirements.txt`.

## The program

| Part | Version | Licence | Source |
|---|---|---|---|
| Electron with Chromium and Node.js | 45.8.2 | MIT; Chromium's parts in `LICENSES.chromium.html` | <https://github.com/electron/electron> |
| node-pty | 1.1.0 | MIT | <https://github.com/microsoft/node-pty> |
| winpty (in node-pty, Windows) | | MIT | <https://github.com/rprichard/winpty> |
| `conpty.dll`, `OpenConsole.exe` (in node-pty, Windows) | 1.23.251008001 | MIT | <https://github.com/microsoft/terminal> |
| koffi (Windows) | 3.5.1 | MIT | <https://github.com/Koromix/koffi> |
| xterm.js and its addons fit, search, unicode11, web-links, webgl | 6.0.0 | MIT | <https://github.com/xtermjs/xterm.js> |
| React, React DOM, Scheduler | 19.3.1 | MIT | <https://github.com/facebook/react> |
| dockview | 8.11.1 | MIT | <https://github.com/dockview/dockview> |
| marked | 18.4.2 | MIT, parts BSD-3-Clause | <https://github.com/markedjs/marked> |
| DOMPurify | 3.5.2 | Apache-2.0 or MPL-2.0, used under Apache-2.0 | <https://github.com/cure53/DOMPurify> |
| ws | 8.23.4 | MIT | <https://github.com/websockets/ws> |
| uqr | 0.1.3 | MIT | <https://github.com/unjs/uqr> |
| D-DIN (Datto Inc.) | | SIL Open Font License 1.1, [text](src/renderer/schriften/D-DIN-OFL.txt) | <https://github.com/amcchord/datto-d-din> |
| Cascadia Mono (Microsoft) | | SIL Open Font License 1.1, [text](src/renderer/schriften/CascadiaMono-OFL.txt) | <https://github.com/microsoft/cascadia-code> |

Both typefaces are included unchanged and used on macOS and Linux. On Windows, Werkbank takes Bahnschrift, Segoe UI and
Cascadia Mono from the system.

The new recorder, which can be chosen in the settings, consists of Werkbank's own code and what Electron brings. It adds
no further parts.

## The previous recorder (Windows only)

Until you choose the new one, meetings are recorded by a separate program, `resources/recorder/aufnahme.exe`. Werkbank starts
it and talks to it over its standard input and output. It is written in Python and packed with
PyInstaller.

| Part | Version | Licence | Source |
|---|---|---|---|
| Python with OpenSSL, Tcl/Tk, libffi, zlib, bzip2 | 3.13 | PSF-2.0 and the licences named in its text | <https://www.python.org> |
| PyInstaller (start-up program) | 6 | GPL-2.0-or-later with an exception for packed programs | <https://github.com/pyinstaller/pyinstaller> |
| lameenc with LAME 4.0 | 1.9.0 | LGPL-3.0-or-later; LAME LGPL-2.0-or-later | <https://github.com/chrisstaite/lameenc/tree/v1.9.0>, whose `CMakeLists.txt` names the source archive of LAME |
| LiveKit Python SDK with WebRTC and FFmpeg | 1.4.0 | Apache-2.0; WebRTC BSD-3-Clause and others; FFmpeg LGPL-2.1-or-later | <https://github.com/livekit/python-sdks> |
| PyAudioWPatch with PortAudio | 0.2.12.9 | Apache-2.0; PortAudio MIT | <https://github.com/s0d3s/PyAudioWPatch> |
| NumPy with OpenBLAS | 2.5.5 | BSD-3-Clause and others; GCC runtime GPL-3.0-or-later with exception | <https://github.com/numpy/numpy> |
| Pillow | 13.0.0 | MIT-CMU | <https://github.com/python-pillow/Pillow> |
| Protocol Buffers | 7.37.1 | BSD-3-Clause | <https://github.com/protocolbuffers/protobuf> |
| aiofiles | 25.1.0 | Apache-2.0 | <https://github.com/Tinche/aiofiles> |

### FFmpeg in the LiveKit library

`livekit_ffi.dll` is the unchanged file from
[livekit-ffi 0.18.0](https://github.com/livekit/rust-sdks/releases/tag/livekit-ffi%2Fv0.18.0). It contains WebRTC
and, linked into it, the copy of FFmpeg that Chromium maintains. This library uses FFmpeg under the LGPL,
version 2.1 or later:

- It is built with the settings `Chrome/win/x64`, which say `FFMPEG_LICENSE "LGPL version 2.1 or later"`, `CONFIG_GPL 0`
  and `CONFIG_NONFREE 0`. It only contains decoders (H.264, AAC, MP3, FLAC, Vorbis, Opus, PCM) and the
  readers for their file formats, neither x264 nor x265.
- LiveKit's licence file also quotes the GPL under "ffmpeg", because Chromium collects all licence files of the
  FFmpeg project there. The parts under the GPL are not built in.
- The recorder only uses echo cancellation and noise suppression from the library, not FFmpeg. The DLL is a separate
  file and can be replaced with one you built yourself.

| Source code of | Version |
|---|---|
| FFmpeg, as in Chromium | [`ad41607c`](https://chromium.googlesource.com/chromium/third_party/ffmpeg/+/ad41607c61898cf7150e0fb20fe4bbabd44922a3) |
| WebRTC | [`a6e44487`](https://github.com/webrtc-sdk/webrtc/tree/a6e44487fb2a1bf9d6e741fe25cb21d21d478215), its `DEPS` names every other library |
| Build script with all settings | [`build_windows.cmd`](https://github.com/livekit/rust-sdks/blob/livekit-ffi/v0.18.0/webrtc-sys/libwebrtc/build_windows.cmd) |

WebRTC also brings OpenH264 (BSD-2-Clause), libvpx, libaom, dav1d, Opus and others under permissive licences. Their texts are
in LiveKit's licence file, which is part of `LIZENZEN.txt`.

### The runtime of GCC in NumPy

NumPy's OpenBLAS contains parts of the GCC runtime under the GPL, version 3 or later, with the
[GCC runtime library exception](lizenzen/recorder/GCC-exception-3.1.txt). The exception allows passing them on as part of
programs under other licences. Both texts are in `LIZENZEN.txt`.

Screen videos are written by the H.264 encoder that is part of Windows. Werkbank ships no video encoder of its own for that. The
new recorder takes the encoder of the graphics card or, without one, the one that Chromium brings (OpenH264, BSD-2-Clause).
`npm run recorder` stops if x264, x265 or the FFmpeg of PyAV gets into the packed recorder.

## Only used for building and testing

esbuild, TypeScript, electron-builder, Playwright, jsQR and their dependencies are development
tools. None of them ends up in the installer.
