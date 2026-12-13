import { DEFAULT_SETTINGS } from "./constants.js";

const SETTINGS_KEY = "rcdl_settings";
const HISTORY_KEY = "rcdl_history";
const MAX_HISTORY = 25;

export async function getSettings() {
  const data = await browser.storage.local.get(SETTINGS_KEY);
  return { ...DEFAULT_SETTINGS, ...(data[SETTINGS_KEY] || {}) };
}

export async function saveSettings(partial) {
  const current = await getSettings();
  const next = { ...current, ...partial };
  await browser.storage.local.set({ [SETTINGS_KEY]: next });
  return next;
}

export async function getHistory() {
  const data = await browser.storage.local.get(HISTORY_KEY);
  return Array.isArray(data[HISTORY_KEY]) ? data[HISTORY_KEY] : [];
}

export async function addHistoryEntry(entry) {
  const history = await getHistory();
  const filtered = history.filter((item) => item.id !== entry.id);
  filtered.unshift({
    id: entry.id,
    title: entry.title || entry.fileName || entry.url,
    url: entry.url,
    mode: entry.mode || "video",
    filePath: entry.filePath || "",
    fileName: entry.fileName || "",
    thumbnail: entry.thumbnail || "",
    status: entry.status || "complete", // "complete" | "error"
    error: entry.error || "",
    timestamp: Date.now(),
  });
  const trimmed = filtered.slice(0, MAX_HISTORY);
  await browser.storage.local.set({ [HISTORY_KEY]: trimmed });
  return trimmed;
}

export async function clearHistory() {
  await browser.storage.local.set({ [HISTORY_KEY]: [] });
}
