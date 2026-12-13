const el = {
  statusPill: document.getElementById("status-pill"),
  readyBanner: document.getElementById("ready-banner"),
  readyDetails: document.getElementById("ready-details"),
  tabWin: document.getElementById("tab-win"),
  tabLinux: document.getElementById("tab-linux"),
  panelWin: document.getElementById("panel-win"),
  panelLinux: document.getElementById("panel-linux"),
  cmdWin: document.getElementById("cmd-win"),
  cmdLinux: document.getElementById("cmd-linux"),
  copyWin: document.getElementById("copy-win"),
  copyLinux: document.getElementById("copy-linux"),
  btnRecheck: document.getElementById("btn-recheck"),
  checkDetails: document.getElementById("check-details"),
};

function selectOs(os) {
  const isLinux = os === "linux";
  el.tabWin.classList.toggle("active", !isLinux);
  el.tabWin.setAttribute("aria-selected", String(!isLinux));
  el.tabLinux.classList.toggle("active", isLinux);
  el.tabLinux.setAttribute("aria-selected", String(isLinux));
  el.panelWin.classList.toggle("hidden", isLinux);
  el.panelLinux.classList.toggle("hidden", !isLinux);
}

el.tabWin.addEventListener("click", () => selectOs("win"));
el.tabLinux.addEventListener("click", () => selectOs("linux"));

async function copyCommand(codeEl, btnEl) {
  try {
    await navigator.clipboard.writeText(codeEl.textContent.trim());
    const prev = btnEl.textContent;
    btnEl.textContent = "Copied!";
    setTimeout(() => {
      btnEl.textContent = prev;
    }, 1500);
  } catch {
    btnEl.textContent = "Select & Copy";
  }
}

el.copyWin.addEventListener("click", () => copyCommand(el.cmdWin, el.copyWin));
el.copyLinux.addEventListener("click", () => copyCommand(el.cmdLinux, el.copyLinux));
el.btnRecheck.addEventListener("click", () => checkHost());

function renderDetails(rows) {
  el.checkDetails.textContent = "";
  for (const [label, value, cls] of rows) {
    const row = document.createElement("div");
    row.className = "detail-row";
    const left = document.createElement("span");
    left.textContent = label;
    const right = document.createElement("span");
    if (cls) right.className = cls;
    right.textContent = value;
    row.append(left, right);
    el.checkDetails.appendChild(row);
  }
  el.checkDetails.classList.remove("hidden");
}

function shortFfmpegVersion(raw) {
  if (!raw) return "Installed";
  const m = raw.match(/ffmpeg version\s+([^\s]+)/i);
  return m ? m[1] : raw.slice(0, 28);
}

async function checkHost() {
  el.statusPill.className = "status-pill checking";
  el.statusPill.textContent = "Checking local host…";

  const status = await browser.runtime.sendMessage({ type: "CHECK_HOST" });
  if (!status?.connected) {
    el.statusPill.className = "status-pill err";
    el.statusPill.textContent = "Host not connected";
    el.readyBanner.classList.add("hidden");
    renderDetails([["Native Host (com.rcdl.host)", "Not installed or not registered yet", "err"]]);
    return;
  }

  const hasYtdlp = Boolean(status.ytdlp?.found);
  const hasFfmpeg = Boolean(status.ffmpeg?.found);
  const hasJS = Boolean(status.jsRuntime?.found);

  if (hasYtdlp && hasFfmpeg) {
    el.statusPill.className = "status-pill ok";
    el.statusPill.textContent = "Connected & Ready";
    el.readyDetails.textContent = `rcdl-host v${status.hostVersion || "?"} (${status.os}/${status.arch}) · yt-dlp ${status.ytdlp.version || "OK"} · ffmpeg ${shortFfmpegVersion(status.ffmpeg.version)}`;
    el.readyBanner.classList.remove("hidden");
  } else if (!hasYtdlp) {
    el.statusPill.className = "status-pill err";
    el.statusPill.textContent = "Host connected (yt-dlp missing)";
    el.readyBanner.classList.add("hidden");
  } else {
    el.statusPill.className = "status-pill warn";
    el.statusPill.textContent = "Host connected (ffmpeg missing)";
    el.readyDetails.textContent = "Host and yt-dlp are ready. Installing ffmpeg is recommended for HD MP4 merging and MP3 conversion.";
    el.readyBanner.classList.remove("hidden");
  }

  renderDetails([
    ["Native Host", `v${status.hostVersion || "?"} (${status.os}/${status.arch})`, "ok"],
    ["yt-dlp", hasYtdlp ? (status.ytdlp.version || "Installed") : "Missing", hasYtdlp ? "ok" : "err"],
    ["ffmpeg", hasFfmpeg ? shortFfmpegVersion(status.ffmpeg.version) : "Missing", hasFfmpeg ? "ok" : "warn"],
    ["JS Runtime", hasJS ? `${status.jsRuntime.name} ${status.jsRuntime.version || ""}`.trim() : "Optional (recommended for YouTube)", hasJS ? "ok" : ""],
  ]);
}

async function init() {
  try {
    const info = await browser.runtime.getPlatformInfo();
    if (info?.os === "linux") {
      selectOs("linux");
    } else {
      selectOs("win");
    }
  } catch {
    selectOs("win");
  }
  await checkHost();
}

init();
