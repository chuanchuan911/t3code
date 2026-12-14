import * as SecureStore from "expo-secure-store";

const RECENT_URLS_KEY = "t3code.preview-hub.recent-urls";
const MAX_RECENT_URLS = 8;

export async function loadRecentPreviewUrls(): Promise<ReadonlyArray<string>> {
  try {
    const raw = await SecureStore.getItemAsync(RECENT_URLS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((item): item is string => typeof item === "string" && item.length > 0);
  } catch {
    return [];
  }
}

export async function recordRecentPreviewUrl(url: string): Promise<ReadonlyArray<string>> {
  const existing = await loadRecentPreviewUrls();
  const next = [url, ...existing.filter((item) => item !== url)].slice(0, MAX_RECENT_URLS);
  try {
    await SecureStore.setItemAsync(RECENT_URLS_KEY, JSON.stringify(next));
  } catch {}
  return next;
}
