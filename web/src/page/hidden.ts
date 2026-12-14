// The conversations hidden from the Test tab's past sessions, by ID, kept in this browser only:
// voice keeps them, and their summaries still reach the agent's next session.
const key = "voice-guide.hidden-conversations";

type Store = Pick<Storage, "getItem" | "setItem">;

// What is stored, or none when nothing is, the stored value isn't a list of IDs, or the browser
// refuses storage, as some private windows do. The browser's storage is read where it is used, so a
// page rendered outside a browser, as in the page's tests, reads none.
export function readHidden(store?: Store): string[] {
  try {
    const ids: unknown = JSON.parse((store ?? window.localStorage).getItem(key) ?? "[]");
    return Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : [];
  } catch {
    return [];
  }
}

// Kept for the next visit where the browser allows it; refused, the conversations stay hidden
// until the page reloads.
export function saveHidden(ids: string[], store?: Store) {
  try {
    (store ?? window.localStorage).setItem(key, JSON.stringify(ids));
  } catch {}
}
