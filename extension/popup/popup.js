const el = {
  viewMain: document.getElementById("view-main"),
  viewSettings: document.getElementById("view-settings"),
  hostDot: document.getElementById("host-dot"),
  hostBanner: document.getElementById("host-banner"),
  btnOpenFolder: document.getElementById("btn-open-folder"),
  tabDownloads: document.getElementById("tab-downloads"),
  tabSettings: document.getElementById("tab-settings"),
  btnDlVideo: document.getElementById("btn-dl-video"),
  btnDlAudio: document.getElementById("btn-dl-audio"),
  btnClearHistory: document.getElementById("btn-clear-history"),
  btnRecheck: document.getElementById("btn-recheck"),
  btnSetupGuide: document.getElementById("btn-setup-guide"),
  activeSection: document.getElementById("active-section"),
  activeList: document.getElementById("active-list"),
  historyList: document.getElementById("history-list"),
  historyEmpty: document.getElementById("history-empty"),
  saveIndicator: document.getElementById("save-indicator"),
  healthDetails: document.getElementById("health-details"),
  setMaxResolution: document.getElementById("set-maxResolution"),
  setVideoQuality: document.getElementById("set-videoQuality"),
  setAudioFormat: document.getElementById("set-audioFormat"),
  setGifFormat: document.getElementById("set-gifFormat"),
  setEmbedThumbnail: document.getElementById("set-embedThumbnail"),
  setCookiePolicy: document.getElementById("set-cookiePolicy"),
  setMenuStyle: document.getElementById("set-menuStyle"),
  setInjectCustomMenus: document.getElementById("set-injectCustomMenus"),
  setShowOnAllPages: document.getElementById("set-showOnAllPages"),
  setNotifyOnComplete: document.getElementById("set-notifyOnComplete"),
  setNotifyOnError: document.getElementById("set-notifyOnError"),
  setOutputDir: document.getElementById("set-outputDir"),
  setYtdlpPath: document.getElementById("set-ytdlpPath"),
  setFfmpegPath: document.getElementById("set-ffmpegPath"),
};

let saveTimer = null;

async function init() {
  const state = await browser.runtime.sendMessage({ type: "GET_STATE" });
  renderActive(state.active || []);
  renderHistory(state.history || []);
  populateSettings(state.settings || {});
  checkHost();
}

function switchTab(tabName) {
  const showSettings = tabName === "settings";
  el.viewMain.classList.toggle("hidden", showSettings);
  el.viewSettings.classList.toggle("hidden", !showSettings);
  el.tabDownloads.classList.toggle("active", !showSettings);
  el.tabDownloads.setAttribute("aria-selected", String(!showSettings));
  el.tabSettings.classList.toggle("active", showSettings);
  el.tabSettings.setAttribute("aria-selected", String(showSettings));
}

el.tabDownloads.addEventListener("click", () => switchTab("downloads"));
el.tabSettings.addEventListener("click", () => switchTab("settings"));

el.btnSetupGuide.addEventListener("click", () => {
  browser.runtime.sendMessage({ type: "OPEN_SETUP" });
  window.close();
});

el.btnOpenFolder.addEventListener("click", () => {
  browser.runtime.sendMessage({ type: "OPEN_FOLDER" });
});

el.btnDlVideo.addEventListener("click", async () => {
  const res = await browser.runtime.sendMessage({ type: "START_PAGE_DOWNLOAD", mode: "video" });
  if (!res?.ok && res?.error) {
    showBanner(res.error, false);
  }
});

el.btnDlAudio.addEventListener("click", async () => {
  const res = await browser.runtime.sendMessage({ type: "START_PAGE_DOWNLOAD", mode: "audio" });
  if (!res?.ok && res?.error) {
    showBanner(res.error, false);
  }
});

el.btnClearHistory.addEventListener("click", async () => {
  await browser.runtime.sendMessage({ type: "CLEAR_HISTORY" });
  renderHistory([]);
});

el.btnRecheck.addEventListener("click", () => checkHost());

// Listen for live state updates from background script
browser.runtime.onMessage.addListener((msg) => {
  if (msg?.type === "STATE_UPDATED") {
    renderActive(msg.active || []);
    refreshHistory();
  }
});

async function refreshHistory() {
  const state = await browser.runtime.sendMessage({ type: "GET_STATE" });
  renderHistory(state.history || []);
}

function showBanner(text, isWarn, actionLabel = "", onAction = null) {
  el.hostBanner.textContent = "";
  if (!text) {
    el.hostBanner.classList.add("hidden");
    return;
  }
  const msgSpan = document.createElement("span");
  msgSpan.textContent = text;
  el.hostBanner.appendChild(msgSpan);

  if (actionLabel && typeof onAction === "function") {
    const actionBtn = document.createElement("button");
    actionBtn.type = "button";
    actionBtn.className = "banner-action";
    actionBtn.textContent = actionLabel;
    actionBtn.addEventListener("click", onAction);
    el.hostBanner.appendChild(actionBtn);
  }

  el.hostBanner.classList.toggle("warn", Boolean(isWarn));
  el.hostBanner.classList.remove("hidden");
}

async function checkHost() {
  el.hostDot.className = "status-dot checking";
  el.healthDetails.textContent = "Checking local host…";

  const status = await browser.runtime.sendMessage({ type: "CHECK_HOST" });
  if (!status?.connected) {
    el.hostDot.className = "status-dot err";
    el.hostDot.title = "Native host not connected";
    showBanner("Local companion host is not installed.", false, "Setup Host →", () => {
      browser.runtime.sendMessage({ type: "OPEN_SETUP" });
      window.close();
    });
    el.healthDetails.textContent = "";
    const row = document.createElement("div");
    row.className = "health-row";
    const k = document.createElement("span");
    k.textContent = "Native Host";
    const v = document.createElement("span");
    v.className = "err";
    v.textContent = "Not installed";
    row.append(k, v);
    el.healthDetails.appendChild(row);
    return;
  }

  if (status.downloadsDir) {
    el.setOutputDir.placeholder = status.downloadsDir;
  }

  const hasYtdlp = Boolean(status.ytdlp?.found);
  const hasFfmpeg = Boolean(status.ffmpeg?.found);
  const hasJS = Boolean(status.jsRuntime?.found);

  if (hasYtdlp && hasFfmpeg) {
    el.hostDot.className = "status-dot ok";
    el.hostDot.title = `Ready (yt-dlp ${status.ytdlp.version || ""})`;
    showBanner("", false);
  } else if (!hasYtdlp) {
    el.hostDot.className = "status-dot err";
    el.hostDot.title = "yt-dlp missing";
    showBanner("yt-dlp was not found. Install yt-dlp or set its path in Settings.", false);
  } else {
    el.hostDot.className = "status-dot warn";
    el.hostDot.title = "ffmpeg missing";
    showBanner("ffmpeg not found: merging HD MP4 and MP3 conversion require ffmpeg.", true);
  }

  el.healthDetails.textContent = "";
  const rows = [
    ["Host", `v${status.hostVersion || "?"} (${status.os}/${status.arch})`, "ok"],
    ["yt-dlp", hasYtdlp ? (status.ytdlp.version || "Installed") : "Missing", hasYtdlp ? "ok" : "err"],
    ["ffmpeg", hasFfmpeg ? shortFfmpegVersion(status.ffmpeg.version) : "Missing", hasFfmpeg ? "ok" : "warn"],
    ["JS Runtime", hasJS ? `${status.jsRuntime.name} ${status.jsRuntime.version || ""}`.trim() : "Optional (YT)", hasJS ? "ok" : ""],
  ];

  for (const [label, value, cls] of rows) {
    const row = document.createElement("div");
    row.className = "health-row";
    const left = document.createElement("span");
    left.textContent = label;
    const right = document.createElement("span");
    if (cls) right.className = cls;
    right.textContent = value;
    row.append(left, right);
    el.healthDetails.appendChild(row);
  }
}

function shortFfmpegVersion(raw) {
  if (!raw) return "Installed";
  const m = raw.match(/ffmpeg version\s+([^\s]+)/i);
  return m ? m[1] : raw.slice(0, 28);
}

function renderActive(jobs) {
  el.activeList.textContent = "";
  if (!jobs || jobs.length === 0) {
    el.activeSection.classList.add("hidden");
    return;
  }
  el.activeSection.classList.remove("hidden");

  for (const job of jobs) {
    const card = document.createElement("div");
    card.className = "card";

    const top = document.createElement("div");
    top.className = "card-row";

    const title = document.createElement("span");
    title.className = "card-title";
    title.textContent = job.title || job.url;
    title.title = job.title || job.url;

    const cancelBtn = document.createElement("button");
    cancelBtn.className = "mini-btn danger";
    cancelBtn.textContent = "Cancel";
    cancelBtn.addEventListener("click", () => {
      browser.runtime.sendMessage({ type: "CANCEL_DOWNLOAD", id: job.id });
    });

    top.append(title, cancelBtn);

    const meta = document.createElement("div");
    meta.className = "card-meta";
    const stageText = formatStage(job);
    const speedEta = [job.speed, job.eta ? `ETA ${job.eta}` : ""].filter(Boolean).join(" · ");
    const leftMeta = document.createElement("span");
    leftMeta.textContent = stageText;
    const rightMeta = document.createElement("span");
    rightMeta.textContent = speedEta;
    meta.append(leftMeta, rightMeta);

    const track = document.createElement("div");
    track.className = "progress-track";
    const fill = document.createElement("div");
    fill.className = "progress-fill";
    const pct = Math.max(4, Math.min(100, Math.round(job.percent || 0)));
    fill.style.width = `${pct}%`;
    track.appendChild(fill);

    card.append(top, meta, track);
    el.activeList.appendChild(card);
  }
}

function formatStage(job) {
  if (job.stage === "queued") return "Queued…";
  if (job.stage === "converting_gif") return "Converting to GIF…";
  if (job.stage === "merging") return job.mode === "audio" ? "Converting audio…" : job.mode === "gif" ? "Converting to GIF…" : "Merging MP4…";
  if (job.stage === "retrying_cookies") return "Retrying with browser cookies…";
  const pct = Math.round(job.percent || 0);
  return pct > 0 ? `Downloading ${pct}%` : "Starting…";
}

function createThumbFallbackIcon(kind) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", "15");
  svg.setAttribute("height", "15");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.7");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");

  if (kind === "error") {
    const c = document.createElementNS(ns, "circle");
    c.setAttribute("cx", "10");
    c.setAttribute("cy", "10");
    c.setAttribute("r", "7");
    const l1 = document.createElementNS(ns, "path");
    l1.setAttribute("d", "M10 6.5v4.2");
    const l2 = document.createElementNS(ns, "path");
    l2.setAttribute("d", "M10 13.7h.01");
    svg.append(c, l1, l2);
  } else if (kind === "audio") {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M8 14.5V5.5l8-1.5v9");
    const c1 = document.createElementNS(ns, "circle");
    c1.setAttribute("cx", "6");
    c1.setAttribute("cy", "14.5");
    c1.setAttribute("r", "2");
    const c2 = document.createElementNS(ns, "circle");
    c2.setAttribute("cx", "14");
    c2.setAttribute("cy", "13");
    c2.setAttribute("r", "2");
    svg.append(p, c1, c2);
  } else {
    const p = document.createElementNS(ns, "path");
    p.setAttribute("d", "M7 5.5l8 4.5-8 4.5z");
    p.setAttribute("fill", "currentColor");
    p.setAttribute("stroke", "none");
    svg.append(p);
  }
  return svg;
}

function buildHistoryThumb(item) {
  const wrap = document.createElement("div");
  wrap.className = "thumb-wrap";
  if (item.status === "error") {
    wrap.classList.add("err");
  } else if (item.mode === "audio") {
    wrap.classList.add("audio");
  }

  const hasValidThumb =
    typeof item.thumbnail === "string" && item.thumbnail.startsWith("data:image/");

  if (hasValidThumb && item.status !== "error") {
    const img = document.createElement("img");
    img.className = "thumb-img";
    img.src = item.thumbnail;
    img.alt = "";
    img.loading = "lazy";
    wrap.appendChild(img);
  } else {
    const kind = item.status === "error" ? "error" : item.mode === "audio" ? "audio" : "video";
    wrap.appendChild(createThumbFallbackIcon(kind));
  }

  if (item.mode === "audio" && item.status !== "error") {
    const tag = document.createElement("span");
    tag.className = "thumb-badge";
    tag.textContent = "AUDIO";
    wrap.appendChild(tag);
  } else if (item.mode === "gif" && item.status !== "error") {
    const tag = document.createElement("span");
    tag.className = "thumb-badge";
    tag.textContent = "GIF";
    wrap.appendChild(tag);
  }

  if (item.status === "complete" && item.filePath) {
    wrap.classList.add("clickable");
    wrap.title = "Reveal in file manager";
    wrap.addEventListener("click", () => {
      browser.runtime.sendMessage({ type: "REVEAL_FILE", path: item.filePath });
    });
  }

  return wrap;
}

function renderHistory(items) {
  el.historyList.textContent = "";
  const hasItems = Array.isArray(items) && items.length > 0;
  el.historyEmpty.classList.toggle("hidden", hasItems);
  el.btnClearHistory.classList.toggle("hidden", !hasItems);

  if (!hasItems) return;

  for (const item of items) {
    const card = document.createElement("div");
    card.className = "card";

    const top = document.createElement("div");
    top.className = "card-row history-row";

    const thumb = buildHistoryThumb(item);

    const title = document.createElement("span");
    title.className = "card-title";
    title.textContent = item.fileName || item.title || item.url;
    title.title = item.filePath || item.url;

    top.append(thumb, title);

    if (item.status === "complete" && item.filePath) {
      const showBtn = document.createElement("button");
      showBtn.className = "mini-btn";
      showBtn.textContent = "Show";
      showBtn.title = "Reveal in file manager";
      showBtn.addEventListener("click", () => {
        browser.runtime.sendMessage({ type: "REVEAL_FILE", path: item.filePath });
      });
      top.appendChild(showBtn);
    }

    card.appendChild(top);

    if (item.status === "error" && item.error) {
      const errEl = document.createElement("div");
      errEl.className = "card-error";
      errEl.textContent = item.error;
      card.appendChild(errEl);
    }

    el.historyList.appendChild(card);
  }
}

function populateSettings(s) {
  el.setMaxResolution.value = s.maxResolution || "best";
  el.setVideoQuality.value = s.videoQuality || "compatible";
  el.setAudioFormat.value = s.audioFormat || "mp3";
  el.setGifFormat.value = s.gifFormat || "gif";
  el.setEmbedThumbnail.checked = s.embedThumbnail !== false;
  el.setCookiePolicy.value = s.cookiePolicy || "smart";
  el.setMenuStyle.value = s.menuStyle || "single";
  el.setInjectCustomMenus.checked = s.injectCustomMenus !== false;
  el.setShowOnAllPages.checked = Boolean(s.showOnAllPages);
  el.setNotifyOnComplete.checked = s.notifyOnComplete !== false;
  el.setNotifyOnError.checked = s.notifyOnError !== false;
  el.setOutputDir.value = s.outputDir || "";
  el.setYtdlpPath.value = s.ytdlpPath || "";
  el.setFfmpegPath.value = s.ffmpegPath || "";
}

function readSettingsFromUI() {
  return {
    maxResolution: el.setMaxResolution.value,
    videoQuality: el.setVideoQuality.value,
    audioFormat: el.setAudioFormat.value,
    gifFormat: el.setGifFormat.value,
    embedThumbnail: el.setEmbedThumbnail.checked,
    cookiePolicy: el.setCookiePolicy.value,
    menuStyle: el.setMenuStyle.value,
    injectCustomMenus: el.setInjectCustomMenus.checked,
    showOnAllPages: el.setShowOnAllPages.checked,
    notifyOnComplete: el.setNotifyOnComplete.checked,
    notifyOnError: el.setNotifyOnError.checked,
    outputDir: el.setOutputDir.value.trim(),
    ytdlpPath: el.setYtdlpPath.value.trim(),
    ffmpegPath: el.setFfmpegPath.value.trim(),
  };
}

function scheduleSave(recheckHost = false) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    await browser.runtime.sendMessage({
      type: "SAVE_SETTINGS",
      settings: readSettingsFromUI(),
    });
    el.saveIndicator.classList.add("visible");
    setTimeout(() => el.saveIndicator.classList.remove("visible"), 1400);
    if (recheckHost) {
      checkHost();
    }
  }, 150);
}

for (const ctrl of [
  el.setMaxResolution,
  el.setVideoQuality,
  el.setAudioFormat,
  el.setGifFormat,
  el.setEmbedThumbnail,
  el.setCookiePolicy,
  el.setMenuStyle,
  el.setInjectCustomMenus,
  el.setShowOnAllPages,
  el.setNotifyOnComplete,
  el.setNotifyOnError,
]) {
  ctrl.addEventListener("change", () => scheduleSave(false));
}

for (const input of [el.setOutputDir, el.setYtdlpPath, el.setFfmpegPath]) {
  input.addEventListener("input", () => scheduleSave(input !== el.setOutputDir));
}

init();
