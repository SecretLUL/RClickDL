export const NATIVE_HOST_NAME = "com.rcdl.host";

export const MENU_IDS = {
  PRIMARY: "rcdl-download-primary",
  PARENT: "rcdl-download-parent",
  VIDEO: "rcdl-download-video",
  AUDIO: "rcdl-download-audio",
};

export const DEFAULT_SETTINGS = {
  videoQuality: "compatible", // "compatible" | "max" | "original"
  maxResolution: "best",      // "best" | "2160" | "1440" | "1080" | "720" | "480"
  audioFormat: "mp3",         // "mp3" | "m4a" | "opus"
  embedThumbnail: true,       // embed thumbnail as cover art for audio downloads
  gifFormat: "gif",           // "gif" (animated .gif) | "mp4" (smaller video)
  cookiePolicy: "smart",      // "smart" | "always" | "never"
  menuStyle: "single",        // "single" (1-click + Shift for audio) | "submenu"
  injectCustomMenus: true,    // auto-inject into custom player right-click menus (YouTube, X, etc.)
  showOnAllPages: false,      // true = show context menu on any page as yt-dlp fallback
  outputDir: "",              // empty = OS default Downloads folder
  ytdlpPath: "",              // empty = resolve from PATH / default locations
  ffmpegPath: "",             // empty = resolve from PATH / default locations
  notifyOnComplete: true,
  notifyOnError: true,
};

export const AUTH_FIRST_DOMAINS = [
  "x.com",
  "twitter.com",
  "instagram.com",
  "tiktok.com",
];

export const KNOWN_MEDIA_DOMAINS = [
  "youtube.com",
  "youtu.be",
  "x.com",
  "twitter.com",
  "instagram.com",
  "tiktok.com",
  "reddit.com",
  "redd.it",
  "twitch.tv",
  "vimeo.com",
  "dailymotion.com",
  "kick.com",
  "streamable.com",
  "soundcloud.com",
  "bandcamp.com",
  "bilibili.com",
  "rumble.com",
  "odysee.com",
  "arte.tv",
  "ardmediathek.de",
  "zdf.de",
  "facebook.com",
  "fb.watch",
  "threads.net",
  "threads.com",
  "bsky.app",
];

export function hostnameMatches(hostname, domainList) {
  if (!hostname) return false;
  const h = hostname.toLowerCase();
  return domainList.some((d) => h === d || h.endsWith("." + d));
}

export function isAuthFirstUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return hostnameMatches(u.hostname, AUTH_FIRST_DOMAINS);
  } catch {
    return false;
  }
}

export function isKnownMediaUrl(urlStr) {
  try {
    const u = new URL(urlStr);
    return hostnameMatches(u.hostname, KNOWN_MEDIA_DOMAINS);
  } catch {
    return false;
  }
}
