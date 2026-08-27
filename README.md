# Super Pads

> A desktop editor for Roland SP-404SX SD-card sample banks.

[![Release](https://img.shields.io/github/v/release/nsh1l/super-pads?display_name=tag)](https://github.com/nsh1l/super-pads/releases/latest)
[![License](https://img.shields.io/github/license/nsh1l/super-pads)](LICENSE.md)
[![技術者倫理 遵守済み](https://img.shields.io/badge/%E6%8A%80%E8%A1%93%E8%80%85%E5%80%AB%E7%90%86-%E9%81%B5%E5%AE%88%E6%B8%88%E3%81%BF-0a0a0a?style=for-the-badge&labelColor=ffffff)](https://xn--zwqt06btym6jly7j.com/)

Super Pads reads an SP-404SX card, lets you inspect and edit pads, and writes the compatible audio files and `PAD_INFO.BIN` metadata back to the card. It is a maintained fork of the original project by [Matthew Callis](https://github.com/MatthewCallis/super-pads).

## Download v1.3.0

Download only from the [v1.3.0 GitHub release](https://github.com/nsh1l/super-pads/releases/tag/v1.3.0):

| Platform | Asset | Notes |
| --- | --- | --- |
| Windows x64 | [`Super.Pads-win.exe`](https://github.com/nsh1l/super-pads/releases/download/v1.3.0/Super.Pads-win.exe) | Portable executable; no installer required. |
| Linux x64 | [`Super.Pads-linux.AppImage`](https://github.com/nsh1l/super-pads/releases/download/v1.3.0/Super.Pads-linux.AppImage) | AppImage distribution. |
| Linux x64 | [`Super.Pads-linux.tar.bz2`](https://github.com/nsh1l/super-pads/releases/download/v1.3.0/Super.Pads-linux.tar.bz2) | Extract and run `super-pads`. |

macOS is intentionally not included in v1.3.0. Build from source on macOS if you need it; producing a distributable macOS DMG still requires native macOS validation, signing, and notarization.

## What Super Pads does

- Reads pads A1–J12 from `ROLAND/SP-404SX/SMPL/PAD_INFO.BIN`.
- Shows pad metadata, waveform previews, and audio preview controls.
- Imports audio by file picker or drag and drop, and can remove or edit existing pads.
- Converts imported or in-place audio to 44.1 kHz, 16-bit PCM mono or stereo WAV using FFmpeg.
- Writes Roland `RLND` metadata and a 120-record `PAD_INFO.BIN` compatible with the SP-404SX format.

## Before you write to a card

1. **Back up the entire SD card first.** Keep an untouched copy somewhere safe.
2. Choose the **card root** that contains the `ROLAND` directory—not the `SMPL` directory itself.
3. Select a bank and pad, make your changes, then click **Write SD Card** once the changes are ready.
4. Wait for the operation to finish before ejecting the card.

Card writes update audio files, pad metadata, and saved app state as separate filesystem operations; they are not one atomic transaction. If writing is interrupted or an error is shown, stop and restore from your backup instead of assuming the card is unchanged.

## Use

1. Start Super Pads and click **Pick Folder**.
2. Select the root of a valid SP-404SX SD card. The application re-reads the physical card contents.
3. Pick a bank and pad.
4. Edit metadata, toggle supported pad options, remove a pad, or choose/drop an audio file to import.
5. Click **Write SD Card**. Conversion failures are shown in the app and prevent later metadata/state writes in that operation.

Super Pads is tested against the SP-404SX file format. It does not claim support for the original SP-404 or SP-404A.

## v1.3.0

This release refreshes the desktop application without changing its SP-404SX binary contract:

- TypeScript source compiled to a dedicated runtime build directory.
- Bun lockfile and reproducible project scripts.
- Electron 44, current Sass, and direct bundled FFmpeg execution.
- Packaged Linux runtime and native Windows portable validation of conversion, `RLND` WAV metadata, and `PAD_INFO.BIN` output.

The source migration preserves the legacy Electron architecture. It intentionally retains a Node-capable renderer for compatibility; this is not a hardened preload/context-bridge security model.

## Build from source

Requirements:

- Node.js `>=22.12.0`
- Bun `1.3.14`
- Platform-appropriate Electron build dependencies

```sh
bun install --frozen-lockfile
bun run typecheck
bun run test
```

Build packages for the current platform or cross-package where Electron Builder supports it:

```sh
# Linux
bun run package-linux

# Windows x64 portable executable
bun run package-win

# macOS: run on macOS for final DMG/signing/notarization work
bun run package-mac-arm
bun run package-mac-x64
```

The focused worker check verifies FFmpeg conversion, Roland WAV metadata, pad labels, `PAD_INFO.BIN` size, and error preservation. For a Linux packaged-runtime probe:

```sh
bun run package-linux
xvfb-run -a node build/scripts/check-packaged-runtime.js dist/linux-unpacked/super-pads
```

## Credits

- Original application: [Matthew Callis](https://github.com/MatthewCallis/super-pads)
- `PAD_INFO.BIN` support: [uttori-audio-padinfo](https://github.com/uttori/uttori-audio-padinfo)
- Roland WAV metadata support: [uttori-audio-wave](https://github.com/uttori/uttori-audio-wave)
- SP-404SX format research: [Paul Battley](https://gist.github.com/threedaymonk/701ca30e5d363caa288986ad972ab3e0)

## License

Super Pads is released under the [MIT License](LICENSE.md).
