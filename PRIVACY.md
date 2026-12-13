# Privacy Policy — RClickDL

Last updated: 2026-12-13

RClickDL is a local, open-source Firefox extension paired with a local Go Native Messaging host (`rcdl-host`).

## Summary

- **No remote developer servers:** RClickDL does not operate any backend server, cloud service, analytics, telemetry, crash reporting, or tracking.
- **No third-party data sharing:** Your data is never sold, shared, or transmitted to the developer or any third party.
- **Strictly local execution:** All downloads are executed locally on your own computer by `rcdl-host` using `yt-dlp` and `ffmpeg`.

## What Data Is Handled (and Why)

When — and only when — you explicitly click **Download video** or **Download audio**:

1. **Video / Page URL (`browsingActivity`)**
   - The URL of the video or page you chose to download is sent locally via Firefox's `nativeMessaging` API to `rcdl-host` on your device so `yt-dlp` can download the media.
2. **Site Cookies (`websiteContent`, optional / configurable)**
   - Depending on your **Authentication / Cookies** setting (`smart` by default, or `always` / `never`), RClickDL reads cookies for the target video's domain (respecting Firefox Multi-Account Containers and Private Windows) and passes them locally to `rcdl-host`.
   - `rcdl-host` writes the cookies to a temporary `0600` file for `yt-dlp --cookies` and **immediately deletes** that temporary file when the download finishes or fails.
   - You can disable cookie forwarding completely at any time in the extension's Settings (`Never send cookies`).

## Local Storage & Private Browsing

- Your extension settings and recent download history (up to 25 items) are stored locally in Firefox's `browser.storage.local`. You can clear download history at any time in the popup.
- **Private Browsing:** Downloads initiated from Private Windows are **never** saved to persistent download history.

## Source Code & Contact

The complete source code for both the Firefox extension and the local native host is publicly auditable at:
https://github.com/SecretLUL/RClickDL
