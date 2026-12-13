/**
 * Serializes Firefox cookies for a target URL (and related domain variants) into
 * standard Netscape HTTP Cookie File format for yt-dlp --cookies.
 * Respects Firefox Multi-Account Containers & Private Windows via storeId.
 */

const RELATED_ORIGINS = {
  "x.com": ["https://x.com/", "https://twitter.com/"],
  "twitter.com": ["https://twitter.com/", "https://x.com/"],
  "youtube.com": ["https://www.youtube.com/", "https://youtube.com/", "https://accounts.google.com/"],
  "youtu.be": ["https://www.youtube.com/", "https://youtube.com/"],
  "instagram.com": ["https://www.instagram.com/", "https://instagram.com/"],
  "tiktok.com": ["https://www.tiktok.com/", "https://tiktok.com/"],
};

function getQueryUrls(targetUrl) {
  const urls = new Set([targetUrl]);
  try {
    const parsed = new URL(targetUrl);
    const host = parsed.hostname.toLowerCase();
    urls.add(`${parsed.protocol}//${host}/`);

    for (const [domain, origins] of Object.entries(RELATED_ORIGINS)) {
      if (host === domain || host.endsWith("." + domain)) {
        for (const o of origins) urls.add(o);
      }
    }
  } catch {
    // ignore malformed URL
  }
  return Array.from(urls);
}

function sanitizeCookieField(value) {
  return String(value ?? "").replace(/[\r\n\t]/g, "");
}

export async function exportCookiesForUrl(targetUrl, cookieStoreId) {
  if (!browser.cookies?.getAll) {
    return "";
  }

  const queryUrls = getQueryUrls(targetUrl);
  const dedup = new Map();

  for (const url of queryUrls) {
    try {
      const details = { url };
      if (cookieStoreId) {
        details.storeId = cookieStoreId;
      }
      const list = await browser.cookies.getAll(details);
      for (const c of list) {
        const key = `${c.domain}|${c.path}|${c.name}`;
        if (!dedup.has(key)) {
          dedup.set(key, c);
        }
      }
    } catch {
      // Ignore permission or invalid-URL errors for secondary origins
    }
  }

  if (dedup.size === 0) {
    return "";
  }

  const lines = [
    "# Netscape HTTP Cookie File",
    "# Generated temporarily by RClickDL for local yt-dlp download",
    "",
  ];

  for (const c of dedup.values()) {
    const domain = sanitizeCookieField(c.domain);
    const includeSubdomains = domain.startsWith(".") ? "TRUE" : "FALSE";
    const path = sanitizeCookieField(c.path || "/");
    const secure = c.secure ? "TRUE" : "FALSE";
    const expiry = c.session || !c.expirationDate ? "0" : String(Math.floor(c.expirationDate));
    const name = sanitizeCookieField(c.name);
    const value = sanitizeCookieField(c.value);

    if (!domain || !name) continue;
    lines.push([domain, includeSubdomains, path, secure, expiry, name, value].join("\t"));
  }

  return lines.join("\n") + "\n";
}
