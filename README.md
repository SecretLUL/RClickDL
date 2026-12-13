# RClickDL (RCDL)

A private Firefox extension + local Go Native Messaging host for zero-friction video downloading powered by `yt-dlp` and `ffmpeg`.

**Right-click any video (even inside feeds) → `Download video` → saved directly to your Downloads folder.**

## Features

- **1-Click Right-Click UX:** Single top-level `Download video` entry in Firefox's context menu. Hold **`Shift` + Click** for **Audio Only (MP3)**, or switch to a 2-item submenu in Settings.
- **Feed-Aware Smart Detection:** Pierces transparent player overlays on **X (Twitter), YouTube (incl. Shorts & feeds), Instagram (Feed, Reels, Carousels, Stories), and TikTok (For You & profiles)** — plus smart fallback for `<video>` elements, media links, and any `yt-dlp`-supported page via right-click or the toolbar popup.
- **Strictly 1 Video per Click:** YouTube always uses `--no-playlist`; multi-video X tweets and Instagram carousels resolve the exact clicked video index.
- **Smart Cookie Authentication:** Uses Firefox's `cookies` API (respecting Multi-Account Containers & Private Windows) to pass temporary `0600` Netscape cookies automatically on X/Instagram/TikTok, and auto-retries with cookies on YouTube or other sites when auth/age/bot errors occur.
- **Compatible MP4 & Clean Filenames:** Defaults to H.264 + AAC MP4 (`-S vcodec:h264,res,acodec:m4a`) with no slow re-encoding, optional Max Quality (up to 4K), atomic moves into your Downloads folder with zero `.part` clutter, and automatic ` (1)` deduplication.
- **No Popups:** Progress shows on the toolbar badge (`42%`, `✓`, `!`) with clickable OS notifications that reveal the saved file in Explorer / your Linux file manager. Click the toolbar icon anytime for active downloads, cancel, recent history, quick page downloads, and settings.
- **Cross-Platform (Windows & Linux):** Single compiled Go binary (`rcdl-host`) with zero runtime dependencies and zero console window flashing on Windows.

---

## Quick Setup

### 1. Install the Local Native Messaging Host

#### Windows (PowerShell)
```powershell
.\scripts\install.ps1
```
Pass `-InstallDeps` to automatically install missing `yt-dlp` / `ffmpeg` via `winget`.

#### Linux (Bash)
```bash
chmod +x scripts/*.sh
./scripts/install.sh
```
Pass `--install-deps` to download the latest official `yt-dlp` binary into `~/.local/lib/rclickdl/bin/yt-dlp` if it isn't in your `PATH`.

Verify host & tools anytime:
- Windows: `"$env:LOCALAPPDATA\RClickDL\rcdl-host.exe" --check`
- Linux: `~/.local/lib/rclickdl/rcdl-host --check`

---

### 2. Install the Firefox Extension

#### Option A: Permanent Installation in Standard Firefox Release (Unlisted AMO Signing)
Because standard Firefox Release requires signed extensions, sign RClickDL privately as an **unlisted** add-on via Mozilla AMO (it will never appear in the public store):

1. Create free AMO API credentials at <https://addons.mozilla.org/developers/addon/api/key/>.
2. Sign and build the `.xpi`:

   **Windows (PowerShell):**
   ```powershell
   $env:AMO_JWT_ISSUER = "user:123456:789"
   $env:AMO_JWT_SECRET = "your-secret"
   .\scripts\package.ps1 -Sign
   ```

   **Linux (Bash):**
   ```bash
   export AMO_JWT_ISSUER="user:123456:789"
   export AMO_JWT_SECRET="your-secret"
   ./scripts/package.sh --sign
   ```
3. Drag and drop the generated `dist/*.xpi` into Firefox (or install via `about:addons` → gear icon → **Install Add-on From File…**).

#### Option B: Instant Temporary Testing (`about:debugging`)
1. Open `about:debugging#/runtime/this-firefox` in Firefox.
2. Click **Load Temporary Add-on…** and select `extension/manifest.json`.

---

## Project Layout

```text
host/           Go Native Messaging host (pure stdlib, Windows & Linux)
extension/      Firefox MV3 Vanilla JS extension (no build step required)
scripts/        Windows (.ps1) & Linux (.sh) installers and XPI packagers
```

## Updating `yt-dlp`

Sites like YouTube, X, Instagram, and TikTok change frequently. Keep `yt-dlp` current:
- **Windows:** `winget upgrade yt-dlp.yt-dlp` (or `yt-dlp -U`)
- **Linux:** `yt-dlp -U` or your distro package manager
- For YouTube JS challenges in recent `yt-dlp` releases, having `deno` or `node` on `PATH` is recommended (shown in the extension's **Local Host Status** panel).

## Uninstall

- **Windows:** `.\scripts\uninstall.ps1`
- **Linux:** `./scripts/uninstall.sh`
