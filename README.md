# RClickDL (RCDL)

A lightweight, open-source Firefox extension + local Go Native Messaging host for zero-friction video downloading powered by `yt-dlp` and `ffmpeg`.

**Right-click any video (even inside feeds) → `Download video` → saved directly to your Downloads folder.**

## Features

- **1-Click Right-Click UX:** Single top-level `Download video` entry in Firefox's context menu. Hold **`Shift` + Click** for **Audio Only (MP3)**, or switch to a 2-item submenu in Settings.
- **Feed-Aware Smart Detection:** Pierces transparent player overlays on **X (Twitter), YouTube (incl. Shorts & feeds), Instagram (Feed, Reels, Carousels, Stories), and TikTok (For You & profiles)** — plus smart fallback for `<video>` elements, media links, and any `yt-dlp`-supported page via right-click or the toolbar popup.
- **Strictly 1 Video per Click:** YouTube always uses `--no-playlist`; multi-video X tweets and Instagram carousels resolve the exact clicked video index.
- **Smart Cookie Authentication:** Uses Firefox's `cookies` API (respecting Multi-Account Containers & Private Windows) to pass temporary `0600` Netscape cookies locally on X/Instagram/TikTok, and auto-retries with cookies on YouTube or other sites when auth/age/bot errors occur. Can be disabled completely in Settings.
- **Compatible MP4 & Clean Filenames:** Defaults to H.264 + AAC MP4 (`-S vcodec:h264,res,acodec:m4a`) with no slow re-encoding, optional Max Quality (up to 4K), atomic moves into your Downloads folder with zero `.part` clutter, and automatic ` (1)` deduplication.
- **No Popups:** Progress shows on the toolbar badge (`42%`, `✓`, `!`) with clickable OS notifications that reveal the saved file in Explorer / your Linux file manager. Click the toolbar icon anytime for active downloads, cancel, recent history, quick page downloads, and settings.
- **Cross-Platform (Windows & Linux):** Single compiled Go binary (`rcdl-host`) with zero runtime dependencies and zero console window flashing on Windows.

---

## Quick Install (2 Steps — No Go or Git Required)

### Step 1: Install the Firefox Extension
- **Firefox Add-ons (AMO):** Install directly from Mozilla Add-ons *(link will be added once published on AMO)*.
- **First launch:** If the local host isn't installed yet, RClickDL automatically opens a guided setup page with a live connection check.

### Step 2: Install the Local Companion Host (`rcdl-host`)

#### Windows (Double-Click Installer — Recommended)
Download and run **[RClickDL-Host-Setup.exe](https://github.com/SecretLUL/RClickDL/releases/latest/download/RClickDL-Host-Setup.exe)** (no admin rights, Git, or Go required).
- Installs `rcdl-host.exe` to `%LOCALAPPDATA%\RClickDL`, registers Firefox Native Messaging, and installs missing `yt-dlp` & `ffmpeg` via `winget`.
- *Note:* Because this open-source installer is unsigned, Windows SmartScreen may ask for confirmation (*More info → Run anyway*).

**Or via PowerShell (1 command):**
```powershell
irm https://raw.githubusercontent.com/SecretLUL/RClickDL/main/scripts/install.ps1 | iex
```

#### Linux (Bash)
```bash
curl -fsSL https://raw.githubusercontent.com/SecretLUL/RClickDL/main/scripts/install.sh | bash
```
Downloads the prebuilt `rcdl-host` (`amd64` / `arm64`) from [GitHub Releases](https://github.com/SecretLUL/RClickDL/releases/latest), registers Native Messaging for Firefox (and LibreWolf / Floorp / Zen / Snap / Flatpak), and checks for `yt-dlp` & `ffmpeg`.

Verify host & tools anytime:
- Windows: `"$env:LOCALAPPDATA\RClickDL\rcdl-host.exe" --check`
- Linux: `~/.local/lib/rclickdl/rcdl-host --check`

---

## Building & Development

### Build Local Host from Source
Requires Go 1.22+:
- **Windows:** `.\scripts\install.ps1` (pass `-InstallDeps` for unattended `winget` dependency install)
- **Linux:** `./scripts/install.sh` (pass `--install-deps` to auto-download `yt-dlp`)

### Temporary Testing in Firefox (`about:debugging`)
1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…** and select `extension/manifest.json`.

### Packaging for Mozilla AMO
- **Windows:** `.\scripts\package.ps1 -AmoZip` → creates `dist/rclickdl-<version>-amo.zip`
- **Linux:** `./scripts/package.sh --amo` → creates `dist/rclickdl-<version>-amo.zip`

## Project Layout

```text
host/                Go Native Messaging host (pure stdlib, Windows & Linux)
extension/           Firefox MV3 Vanilla JS extension (no build step required)
scripts/             Windows (.ps1) & Linux (.sh) standalone/local installers & packagers
.github/workflows/   Automated tests, addons-linter check, cross-compilation & GitHub Releases
```

## Updating `yt-dlp`

Sites like YouTube, X, Instagram, and TikTok change frequently. Keep `yt-dlp` current:
- **Windows:** `winget upgrade yt-dlp.yt-dlp` (or `yt-dlp -U`)
- **Linux:** `yt-dlp -U` or your distro package manager
- For YouTube JS challenges in recent `yt-dlp` releases, having `deno` or `node` on `PATH` is recommended (shown in the extension's **Local Host Status** panel).

## Privacy

See [PRIVACY.md](PRIVACY.md). RClickDL has zero external servers, telemetry, or analytics — everything runs strictly on your machine.

## Uninstall

- **Windows:** `.\scripts\uninstall.ps1`
- **Linux:** `./scripts/uninstall.sh`

## License

[MIT](LICENSE)
