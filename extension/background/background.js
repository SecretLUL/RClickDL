import { MENU_IDS, isAuthFirstUrl, isKnownMediaUrl } from "../shared/constants.js";
import { getSettings, saveSettings, getHistory, addHistoryEntry, clearHistory } from "../shared/storage.js";
import { exportCookiesForUrl } from "./cookies.js";
import { NativeClient } from "./native_client.js";
import { BadgeController } from "./badge.js";

const MENU_CONTEXTS = ["page", "video", "link", "image", "frame"];

const badge = new BadgeController();
const activeJobs = new Map(); // id -> job state
const notificationFileMap = new Map(); // notificationId -> filePath

let lastResolvedMenuTarget = null;
let jobSeq = 0;

const nativeClient = new NativeClient(handleHostEvent);

// -----------------------------------------------------------------------------
// Context Menu Setup
// -----------------------------------------------------------------------------
async function rebuildMenus() {
  const settings = await getSettings();
  await browser.menus.removeAll();

  if (settings.menuStyle === "submenu") {
    browser.menus.create({
      id: MENU_IDS.PARENT,
      title: "RClickDL",
      contexts: MENU_CONTEXTS,
      visible: true,
    });
    browser.menus.create({
      id: MENU_IDS.VIDEO,
      parentId: MENU_IDS.PARENT,
      title: "Download video",
      contexts: MENU_CONTEXTS,
    });
    browser.menus.create({
      id: MENU_IDS.AUDIO,
      parentId: MENU_IDS.PARENT,
      title: "Download audio",
      contexts: MENU_CONTEXTS,
    });
  } else {
    // Exactly 1 top-level item so Firefox shows it directly in the main context menu!
    // Shift+Click downloads audio-only.
    browser.menus.create({
      id: MENU_IDS.PRIMARY,
      title: "Download video",
      contexts: MENU_CONTEXTS,
      visible: true,
    });
  }
}

browser.runtime.onInstalled.addListener((details) => {
  rebuildMenus().catch((err) => console.error("[RCDL] rebuildMenus error:", err));
  if (details?.reason === "install") {
    openSetupIfHostMissing().catch(() => {});
  }
});

async function openSetupIfHostMissing() {
  try {
    await nativeClient.request({ type: "ping" }, 3000);
  } catch {
    await browser.tabs.create({ url: browser.runtime.getURL("setup/setup.html") });
  }
}

browser.runtime.onStartup.addListener(() => {
  rebuildMenus().catch((err) => console.error("[RCDL] rebuildMenus error:", err));
});

// Also ensure menus exist immediately when the MV3 event page wakes up.
rebuildMenus().catch(() => {});

// -----------------------------------------------------------------------------
// Smart Context-Sensitive Menu Visibility (menus.onShown)
// -----------------------------------------------------------------------------
browser.menus.onShown.addListener(async (info, tab) => {
  lastResolvedMenuTarget = null;

  const settings = await getSettings();
  const rootMenuId = settings.menuStyle === "submenu" ? MENU_IDS.PARENT : MENU_IDS.PRIMARY;

  if (!tab?.id || !tab.url || !/^https?:\/\//i.test(tab.url)) {
    await setMenuVisibility(rootMenuId, false);
    return;
  }

  let resolved = null;
  try {
    resolved = await browser.tabs.sendMessage(
      tab.id,
      {
        type: "RESOLVE_CONTEXT",
        targetElementId: info.targetElementId,
        info: {
          linkUrl: info.linkUrl || "",
          srcUrl: info.srcUrl || "",
          pageUrl: info.pageUrl || tab.url,
          mediaType: info.mediaType || "",
        },
        showOnAllPages: settings.showOnAllPages,
      },
      { frameId: typeof info.frameId === "number" ? info.frameId : 0 }
    );
  } catch {
    // Content script might not be injected yet (e.g. restricted page or newly opened tab)
    resolved = fallbackResolveWithoutContentScript(info, tab, settings);
  }

  const visible = Boolean(resolved && resolved.matched && resolved.url);
  if (visible) {
    lastResolvedMenuTarget = {
      url: resolved.url,
      mediaIndex: resolved.mediaIndex || 1,
      platform: resolved.platform || "",
      isGif: Boolean(resolved.isGif),
      pageUrl: resolved.pageUrl || info.pageUrl || tab.url,
      tabId: tab.id,
      cookieStoreId: tab.cookieStoreId,
      timestamp: Date.now(),
    };

    const primaryLabel = resolved.isGif ? "Download GIF" : "Download video";
    const labelTargetId = settings.menuStyle === "submenu" ? MENU_IDS.VIDEO : MENU_IDS.PRIMARY;
    try {
      await browser.menus.update(labelTargetId, { title: primaryLabel });
    } catch {
      // Ignore if menu closed before update completed
    }
  }

  await setMenuVisibility(rootMenuId, visible);
});

async function setMenuVisibility(menuId, visible) {
  try {
    await browser.menus.update(menuId, { visible });
    await browser.menus.refresh();
  } catch {
    // Ignore if menu closed before refresh completed
  }
}

function fallbackResolveWithoutContentScript(info, tab, settings) {
  if (info.mediaType === "image" && info.srcUrl && /\.gif(\?|$)/i.test(info.srcUrl)) {
    return { matched: true, url: info.srcUrl, mediaIndex: 1, isGif: true };
  }
  if (info.mediaType === "video") {
    return { matched: true, url: info.pageUrl || tab.url, mediaIndex: 1 };
  }
  if (info.linkUrl && isKnownMediaUrl(info.linkUrl)) {
    return { matched: true, url: info.linkUrl, mediaIndex: 1 };
  }
  if (settings.showOnAllPages) {
    return { matched: true, url: info.linkUrl || info.pageUrl || tab.url, mediaIndex: 1 };
  }
  return { matched: false };
}

// -----------------------------------------------------------------------------
// Context Menu Click -> Instant Download
// -----------------------------------------------------------------------------
browser.menus.onClicked.addListener(async (info, tab) => {
  const isAudioClick =
    info.menuItemId === MENU_IDS.AUDIO ||
    (info.menuItemId === MENU_IDS.PRIMARY && Array.isArray(info.modifiers) && info.modifiers.includes("Shift"));

  const isVideoClick =
    info.menuItemId === MENU_IDS.VIDEO ||
    (info.menuItemId === MENU_IDS.PRIMARY && !isAudioClick);

  if (!isAudioClick && !isVideoClick) return;

  const settings = await getSettings();
  let mode = isAudioClick ? "audio" : "video";
  let target = lastResolvedMenuTarget;

  // Use cached resolution if fresh and from the same tab; otherwise resolve fallback.
  if (!target || target.tabId !== tab?.id || Date.now() - target.timestamp > 30000) {
    target = {
      url: info.linkUrl || info.pageUrl || tab?.url || "",
      mediaIndex: 1,
      platform: "",
      isGif: Boolean(info.srcUrl && /\.gif(\?|$)/i.test(info.srcUrl)),
      pageUrl: info.pageUrl || tab?.url || "",
      tabId: tab?.id,
      cookieStoreId: tab?.cookieStoreId,
    };
  }

  if (target.isGif && !isAudioClick) {
    mode = settings.gifFormat === "mp4" ? "video" : "gif";
  }

  if (!target.url) {
    notifyError("RClickDL", "Could not detect a downloadable video URL here.");
    return;
  }

  await startDownload({
    url: target.url,
    pageUrl: target.pageUrl,
    mediaIndex: target.mediaIndex || 1,
    platform: target.platform || "",
    mode,
    cookieStoreId: target.cookieStoreId || tab?.cookieStoreId,
    incognito: Boolean(tab?.incognito),
  });
});

// -----------------------------------------------------------------------------
// Core Download Dispatcher
// -----------------------------------------------------------------------------
async function startDownload({ url, pageUrl, mediaIndex = 1, platform = "", mode = "video", cookieStoreId, incognito = false }) {
  const settings = await getSettings();
  const id = `rcdl-${Date.now()}-${++jobSeq}`;

  let cookiesTxt = "";
  if (settings.cookiePolicy !== "never") {
    try {
      cookiesTxt = await exportCookiesForUrl(url, cookieStoreId);
    } catch {
      cookiesTxt = "";
    }
  }

  const job = {
    id,
    url,
    title: shortUrlLabel(url),
    platform,
    mode,
    stage: "queued",
    percent: 0,
    speed: "",
    eta: "",
    incognito: Boolean(incognito),
    startedAt: Date.now(),
  };

  activeJobs.set(id, job);
  badge.updateActive(activeJobs);
  broadcastState();

  try {
    nativeClient.post({
      type: "download",
      id,
      url,
      pageUrl: pageUrl || url,
      mode,
      videoQuality: settings.videoQuality,
      maxResolution: settings.maxResolution,
      audioFormat: settings.audioFormat,
      embedThumbnail: Boolean(settings.embedThumbnail),
      mediaIndex,
      outputDir: settings.outputDir,
      cookiePolicy: settings.cookiePolicy,
      useCookiesInitial: settings.cookiePolicy === "always" || (settings.cookiePolicy === "smart" && isAuthFirstUrl(url)),
      cookiesTxt,
      ytdlpPath: settings.ytdlpPath,
      ffmpegPath: settings.ffmpegPath,
    });
  } catch (err) {
    activeJobs.delete(id);
    badge.flashError(activeJobs);
    const errMsg = err?.message || "Failed to connect to RClickDL native host.";
    if (!job.incognito) {
      await addHistoryEntry({
        id,
        url,
        title: job.title,
        mode,
        status: "error",
        error: errMsg,
      });
    }
    if (settings.notifyOnError) {
      notifyError("RClickDL host error", errMsg);
    }
    broadcastState();
  }
}

// -----------------------------------------------------------------------------
// Native Host Event Handler
// -----------------------------------------------------------------------------
async function handleHostEvent(msg) {
  switch (msg.type) {
    case "download_queued": {
      const job = activeJobs.get(msg.id);
      if (job) {
        job.stage = "queued";
        badge.updateActive(activeJobs);
        broadcastState();
      }
      break;
    }

    case "download_started": {
      const job = activeJobs.get(msg.id);
      if (job) {
        job.stage = "downloading";
        if (msg.title) job.title = msg.title;
        if (msg.platform) job.platform = msg.platform;
        badge.updateActive(activeJobs);
        broadcastState();
      }
      break;
    }

    case "download_progress": {
      const job = activeJobs.get(msg.id);
      if (job) {
        if (msg.stage) job.stage = msg.stage;
        if (typeof msg.percent === "number") job.percent = msg.percent;
        if (msg.speed !== undefined) job.speed = msg.speed;
        if (msg.eta !== undefined) job.eta = msg.eta;
        if (msg.title) job.title = msg.title;
        badge.updateActive(activeJobs);
        broadcastState();
      }
      break;
    }

    case "download_complete": {
      const prev = activeJobs.get(msg.id);
      activeJobs.delete(msg.id);
      badge.flashSuccess(activeJobs);

      const entry = {
        id: msg.id,
        url: prev?.url || msg.url || "",
        title: msg.title || prev?.title || msg.fileName || "Download",
        mode: msg.mode || prev?.mode || "video",
        filePath: msg.filePath || "",
        fileName: msg.fileName || "",
        thumbnail: msg.thumbnail || "",
        status: "complete",
      };
      if (!prev?.incognito) {
        await addHistoryEntry(entry);
      }
      broadcastState();

      const settings = await getSettings();
      if (settings.notifyOnComplete) {
        notifyComplete(entry);
      }
      break;
    }

    case "download_error": {
      const prev = activeJobs.get(msg.id);
      activeJobs.delete(msg.id);

      if (msg.cancelled) {
        badge.updateActive(activeJobs);
        broadcastState();
        return;
      }

      badge.flashError(activeJobs);
      const errMsg = msg.error || "Download failed";
      if (!prev?.incognito) {
        await addHistoryEntry({
          id: msg.id,
          url: prev?.url || msg.url || "",
          title: prev?.title || "Download",
          mode: prev?.mode || "video",
          status: "error",
          error: errMsg,
        });
      }
      broadcastState();

      const settings = await getSettings();
      if (settings.notifyOnError) {
        notifyError("Download failed", errMsg);
      }
      break;
    }

    case "host_disconnected": {
      if (activeJobs.size > 0) {
        const errMsg = msg.error || "Native host disconnected unexpectedly.";
        for (const job of activeJobs.values()) {
          if (!job.incognito) {
            await addHistoryEntry({
              id: job.id,
              url: job.url,
              title: job.title,
              mode: job.mode,
              status: "error",
              error: errMsg,
            });
          }
        }
        activeJobs.clear();
        badge.flashError(activeJobs);
        const settings = await getSettings();
        if (settings.notifyOnError) {
          notifyError("RClickDL host unavailable", errMsg);
        }
        broadcastState();
      }
      break;
    }
  }
}

// -----------------------------------------------------------------------------
// Notifications (Click to Reveal File in OS File Manager)
// -----------------------------------------------------------------------------
async function notifyComplete(entry) {
  try {
    const label =
      entry.mode === "audio"
        ? "Audio saved"
        : entry.mode === "gif"
        ? "GIF saved"
        : "Video saved";
    const notifId = await browser.notifications.create({
      type: "basic",
      iconUrl: browser.runtime.getURL("icons/icon-96.png"),
      title: `RClickDL — ${label}`,
      message: `${entry.fileName || entry.title}\nClick to show in folder`,
    });
    if (entry.filePath) {
      notificationFileMap.set(notifId, entry.filePath);
    }
  } catch {
    // Ignore notification errors
  }
}

async function notifyError(title, message) {
  try {
    await browser.notifications.create({
      type: "basic",
      iconUrl: browser.runtime.getURL("icons/icon-96.png"),
      title,
      message: String(message || "Unknown error"),
    });
  } catch {
    // Ignore notification errors
  }
}

browser.notifications.onClicked.addListener((notifId) => {
  const filePath = notificationFileMap.get(notifId);
  if (filePath) {
    notificationFileMap.delete(notifId);
    nativeClient.request({ type: "reveal", path: filePath }).catch(() => {});
  }
  browser.notifications.clear(notifId).catch(() => {});
});

browser.notifications.onClosed.addListener((notifId) => {
  notificationFileMap.delete(notifId);
});

// -----------------------------------------------------------------------------
// Popup & Options RPC Channel
// -----------------------------------------------------------------------------
function broadcastState() {
  browser.runtime
    .sendMessage({
      type: "STATE_UPDATED",
      active: Array.from(activeJobs.values()),
    })
    .catch(() => {
      // Popup is not open; expected.
    });
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (!msg || typeof msg !== "object") return undefined;

  switch (msg.type) {
    case "START_CONTENT_DOWNLOAD":
      return (async () => {
        const rawUrl = typeof msg.url === "string" ? msg.url.trim() : "";
        if (!rawUrl || !/^https?:\/\//i.test(rawUrl)) {
          return { ok: false, error: "Invalid video URL." };
        }
        await startDownload({
          url: rawUrl,
          pageUrl: typeof msg.pageUrl === "string" && msg.pageUrl ? msg.pageUrl : sender?.tab?.url || rawUrl,
          mediaIndex: Number.isInteger(msg.mediaIndex) && msg.mediaIndex >= 1 ? msg.mediaIndex : 1,
          platform: typeof msg.platform === "string" ? msg.platform : "",
          mode: msg.mode === "audio" ? "audio" : msg.mode === "gif" ? "gif" : "video",
          cookieStoreId: sender?.tab?.cookieStoreId,
          incognito: Boolean(sender?.tab?.incognito),
        });
        return { ok: true };
      })();
    case "GET_STATE":
      return (async () => ({
        active: Array.from(activeJobs.values()),
        history: await getHistory(),
        settings: await getSettings(),
      }))();

    case "START_PAGE_DOWNLOAD":
      return (async () => {
        const tabs = await browser.tabs.query({ active: true, currentWindow: true });
        const tab = tabs[0];
        if (!tab?.url || !/^https?:\/\//i.test(tab.url)) {
          return { ok: false, error: "Current tab is not a downloadable web page." };
        }
        await startDownload({
          url: tab.url,
          pageUrl: tab.url,
          mediaIndex: 1,
          mode: msg.mode === "audio" ? "audio" : msg.mode === "gif" ? "gif" : "video",
          cookieStoreId: tab.cookieStoreId,
          incognito: Boolean(tab.incognito),
        });
        return { ok: true };
      })();

    case "CANCEL_DOWNLOAD":
      return (async () => {
        if (!msg.id) return { ok: false };
        try {
          await nativeClient.request({ type: "cancel", id: msg.id });
          return { ok: true };
        } catch (err) {
          activeJobs.delete(msg.id);
          badge.updateActive(activeJobs);
          broadcastState();
          return { ok: false, error: String(err) };
        }
      })();

    case "REVEAL_FILE":
      return nativeClient
        .request({ type: "reveal", path: msg.path || "" })
        .catch((err) => ({ ok: false, error: err?.message || String(err) }));

    case "OPEN_FOLDER":
      return (async () => {
        const settings = await getSettings();
        return nativeClient
          .request({ type: "open_folder", path: msg.path ?? settings.outputDir })
          .catch((err) => ({ ok: false, error: err?.message || String(err) }));
      })();

    case "CHECK_HOST":
      return (async () => {
        const settings = await getSettings();
        try {
          const pong = await nativeClient.request({
            type: "ping",
            ytdlpPath: settings.ytdlpPath,
            ffmpegPath: settings.ffmpegPath,
          });
          return { connected: true, ...pong };
        } catch (err) {
          return {
            connected: false,
            error: err?.message || "Native host is not installed or not reachable.",
          };
        }
      })();

    case "SAVE_SETTINGS":
      return (async () => {
        const prev = await getSettings();
        const next = await saveSettings(msg.settings || {});
        if (prev.menuStyle !== next.menuStyle) {
          await rebuildMenus();
        }
        return { ok: true, settings: next };
      })();

    case "CLEAR_HISTORY":
      return (async () => {
        await clearHistory();
        return { ok: true };
      })();

    case "OPEN_SETUP":
      return (async () => {
        await browser.tabs.create({ url: browser.runtime.getURL("setup/setup.html") });
        return { ok: true };
      })();

    default:
      return undefined;
  }
});

function shortUrlLabel(urlStr) {
  try {
    const u = new URL(urlStr);
    const label = `${u.hostname.replace(/^www\./, "")}${u.pathname}`;
    return label.length > 48 ? label.slice(0, 48) + "…" : label;
  } catch {
    return urlStr;
  }
}
